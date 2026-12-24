//! One bounded, in-memory signaling switch per elected interface. The native
//! leg uses MyOwnMesh's DNS-SD records and frame codec. Never accept an address,
//! network name, account, grant or executable command from a browser.
use super::{allowed, Link, PORT};
use allmystuff_protocol::LOCAL_CLAIM_NETWORK_ID;
use anyhow::{ensure, Context, Result};
use data_encoding::BASE32_NOPAD;
use ed25519_dalek::{Signature, VerifyingKey};
use futures_util::{SinkExt, StreamExt};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use myownmesh_signaling::{mdns::wire, nostr::handle::derive_room_handle, SignalingMessage};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::{broadcast, mpsc},
    task::JoinSet,
    time::timeout,
};
use tokio_tungstenite::{
    accept_hdr_async_with_config,
    tungstenite::{
        handshake::server::{Request, Response},
        protocol::WebSocketConfig,
        Message,
    },
    WebSocketStream,
};

const LIMIT: usize = 65536;
const DEADLINE: Duration = Duration::from_secs(6);
type Socket = WebSocketStream<TcpStream>;
type Sender = mpsc::Sender<String>;
type Pair = (String, String);

#[derive(Default)]
struct Switch {
    browsers: HashMap<String, Sender>,
    native: HashMap<String, (String, SocketAddr)>,
    pipes: HashMap<Pair, Sender>,
    games: HashMap<String, broadcast::Sender<Arc<Value>>>,
}
pub(super) struct Hub {
    link: Link,
    host: String,
    dns: Option<ServiceDaemon>,
    port: u16,
    room: String,
    state: Mutex<Switch>,
}

fn canonical<const N: usize>(text: &str) -> Option<[u8; N]> {
    if text.len() != (8 * N).div_ceil(5)
        || !text
            .bytes()
            .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
    {
        return None;
    }
    BASE32_NOPAD
        .decode(text.to_ascii_uppercase().as_bytes())
        .ok()?
        .try_into()
        .ok()
}
fn announce(peer: &str) -> String {
    json!({"kind":"announce","from":peer}).to_string()
}

pub(super) async fn start(
    link: Link,
    dns: ServiceDaemon,
    host: String,
    tasks: &mut JoinSet<()>,
) -> Result<Arc<Hub>> {
    let native = TcpListener::bind((link.ip, 0)).await?;
    let app = std::env::var("MYOWNMESH_TRYSTERO_APP_ID")
        .unwrap_or_else(|_| myownmesh_protocol::TRYSTERO_APP_ID.to_owned());
    let events = dns.browse(wire::SERVICE_TYPE)?;
    let hub = Arc::new(Hub {
        link,
        host,
        dns: Some(dns),
        port: native.local_addr()?.port(),
        room: derive_room_handle(&app, LOCAL_CLAIM_NETWORK_ID),
        state: Mutex::default(),
    });
    let actor = hub.clone();
    tasks.spawn(async move {
        let mut reads = JoinSet::new();
        loop {
            tokio::select! {
                Ok(event)=events.recv_async()=>actor.observe(event),
                Ok((stream,addr))=native.accept()=>{
                    if link.contains(addr.ip()) && reads.len()<64 {
                        let h=actor.clone();
                        reads.spawn(async move {let _=h.inbound(stream).await;});
                    }
                }
                _=reads.join_next(),if !reads.is_empty()=>{}
            }
        }
    });
    Ok(hub)
}
impl Drop for Hub {
    fn drop(&mut self) {
        if let Some(dns) = &self.dns {
            let _ = dns.stop_browse(wire::SERVICE_TYPE);
        }
    }
}

impl Hub {
    pub(super) fn count(&self) -> usize {
        self.state.lock().unwrap().browsers.len()
    }

    fn observe(&self, event: ServiceEvent) {
        let mut s = self.state.lock().unwrap();
        match event {
            ServiceEvent::ServiceResolved(service) => {
                // Old proxy records can outlive a failed bridge. Treating one
                // as native would block the same browser from reconnecting.
                if service
                    .get_hostname()
                    .strip_prefix("ams-")
                    .and_then(|h| h.strip_suffix(".local."))
                    .is_some_and(super::election::valid_id)
                {
                    return;
                }
                let Some(ad) = wire::parse_advert(
                    |k| service.get_property_val_str(k).map(str::to_owned),
                    &self.room,
                    "",
                ) else {
                    return;
                };
                if canonical::<32>(&ad.peer).is_none()
                    || s.browsers.contains_key(&ad.peer)
                    || (s.native.len() >= 256 && !s.native.contains_key(&ad.peer))
                {
                    return;
                }
                let Some(addr) = service
                    .get_addresses_v4()
                    .into_iter()
                    .map(|ip| SocketAddr::from((ip, service.get_port())))
                    .find(|a| {
                        allowed(self.link, *a) && !(a.ip() == self.link.ip && a.port() == self.port)
                    })
                else {
                    return;
                };
                if s.native
                    .insert(ad.peer.clone(), (service.get_fullname().to_owned(), addr))
                    .is_none()
                {
                    for tx in s.browsers.values() {
                        let _ = tx.try_send(announce(&ad.peer));
                    }
                }
            }
            ServiceEvent::ServiceRemoved(_, key) => {
                s.native.retain(|_, (instance, _)| *instance != key)
            }
            _ => {}
        }
    }
    fn register(self: &Arc<Self>, id: &str, tx: Sender) -> Result<Registration> {
        let mut s = self.state.lock().unwrap();
        ensure!(
            !s.browsers.contains_key(id) && !s.native.contains_key(id),
            "identity already present"
        );
        let name = wire::instance_name(&self.room, id);
        if let Some(dns) = &self.dns {
            let txt = wire::txt_properties(&self.room, id);
            let props: Vec<_> = txt.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
            dns.register(self.link.service(
                wire::SERVICE_TYPE,
                &name,
                &self.host,
                self.port,
                &props,
            )?)?;
        }
        s.browsers.insert(id.into(), tx.clone());
        Ok(Registration {
            hub: self.clone(),
            id: id.to_owned(),
            name,
        })
    }
    fn announce_all(&self, id: &str) {
        let s = self.state.lock().unwrap();
        let Some(tx) = s.browsers.get(id) else { return };
        for peer in s.native.keys() {
            let _ = tx.try_send(announce(peer));
        }
        for (peer, target) in &s.browsers {
            if peer != id {
                let _ = tx.try_send(announce(peer));
                let _ = target.try_send(announce(id));
            }
        }
    }
    fn deliver(&self, frame: &wire::Frame) -> bool {
        if !wire::frame_is_for_us(frame, &self.room, &frame.to)
            || frame.from != frame.msg.peer_id()
            || frame.to == frame.from
            || canonical::<32>(&frame.from).is_none()
            || matches!(frame.msg, SignalingMessage::Leave { .. })
        {
            return false;
        }
        let s = self.state.lock().unwrap();
        let Some(tx) = s.browsers.get(&frame.to) else {
            return false;
        };
        let mut value = json!(frame.msg);
        value["from"] = json!(frame.from);
        tx.try_send(value.to_string()).is_ok()
    }
    async fn inbound(self: Arc<Self>, stream: TcpStream) -> Result<()> {
        let addr = stream.peer_addr()?.ip();
        let mut stream = BufReader::new(stream);
        let frame = timeout(DEADLINE, read_frame(&mut stream)).await??;
        let key = (frame.to.clone(), frame.from.clone());
        let (tx, rx) = mpsc::channel(32);
        {
            let mut s = self.state.lock().unwrap();
            // Never adopt a TCP return path for another browser or a host
            // other than the one discovered advertising this peer locally.
            ensure!(
                s.native
                    .get(&frame.from)
                    .is_some_and(|(_, a)| a.ip() == addr)
                    && s.browsers.contains_key(&frame.to)
                    && wire::frame_is_for_us(&frame, &self.room, &frame.to)
                    && frame.from == frame.msg.peer_id()
            );
            if s.pipes.contains_key(&key) {
                drop(s);
                self.deliver(&frame);
                return Ok(());
            }
            s.pipes.insert(key.clone(), tx);
        }
        self.deliver(&frame);
        self.pipe(key, stream, rx).await;
        Ok(())
    }
    fn route(self: &Arc<Self>, id: &str, mut body: Value, tasks: &mut JoinSet<()>) -> Result<()> {
        if body["kind"] == "announce" {
            self.announce_all(id);
            return Ok(());
        }
        let to = body["to"].as_str().context("missing peer")?.to_owned();
        ensure!(id != to && canonical::<32>(&to).is_some());
        body["peer_id"] = json!(id);
        let msg: SignalingMessage = serde_json::from_value(body)?;
        ensure!(matches!(
            msg,
            SignalingMessage::Offer { .. }
                | SignalingMessage::Answer { .. }
                | SignalingMessage::Candidate { .. }
        ));
        let frame = wire::Frame {
            v: wire::PROTOCOL_VERSION,
            room: self.room.clone(),
            from: id.into(),
            to: to.clone(),
            msg,
        };
        if self.deliver(&frame) {
            return Ok(());
        }
        let key = (id.to_owned(), to.clone());
        let mut s = self.state.lock().unwrap();
        let Some(&(_, addr)) = s.native.get(&to) else {
            return Ok(());
        };
        if !s.pipes.contains_key(&key) && tasks.len() < 32 {
            let (tx, rx) = mpsc::channel(32);
            s.pipes.insert(key.clone(), tx);
            let hub = self.clone();
            let pair = key.clone();
            tasks.spawn(async move {
                match timeout(Duration::from_secs(2), TcpStream::connect(addr)).await {
                    Ok(Ok(stream)) => hub.pipe(pair, BufReader::new(stream), rx).await,
                    _ => {
                        hub.state.lock().unwrap().pipes.remove(&pair);
                    }
                }
            });
        }
        if let Some(tx) = s.pipes.get(&key) {
            let _ = tx.try_send(wire::encode_frame(&frame));
        }
        Ok(())
    }
    async fn pipe(&self, key: Pair, stream: BufReader<TcpStream>, mut rx: mpsc::Receiver<String>) {
        let (read, mut write) = tokio::io::split(stream);
        let mut reader = BufReader::new(read);
        let inbound = async {
            while let Ok(frame) = read_frame(&mut reader).await {
                if frame.from != key.1 || frame.to != key.0 || !self.deliver(&frame) {
                    break;
                }
            }
        };
        let outbound = async {
            while let Some(mut line) = rx.recv().await {
                line.push('\n');
                if !matches!(
                    timeout(DEADLINE, write.write_all(line.as_bytes())).await,
                    Ok(Ok(()))
                ) {
                    break;
                }
            }
        };
        tokio::select! {_=inbound=>{},_=outbound=>{}}
        self.state.lock().unwrap().pipes.remove(&key);
    }
}
async fn read_frame<R: tokio::io::AsyncBufRead + Unpin>(stream: &mut R) -> Result<wire::Frame> {
    let mut line = String::new();
    stream.take(LIMIT as u64 + 1).read_line(&mut line).await?;
    ensure!(line.len() <= LIMIT && line.ends_with('\n'));
    Ok(wire::decode_frame(&line)?)
}
struct Registration {
    hub: Arc<Hub>,
    id: String,
    name: String,
}
impl Drop for Registration {
    fn drop(&mut self) {
        let mut s = self.hub.state.lock().unwrap();
        s.browsers.remove(&self.id);
        s.pipes.retain(|(id, _), _| *id != self.id);
        if let Some(dns) = &self.hub.dns {
            let _ = dns.unregister(&format!("{}.{}", self.name, wire::SERVICE_TYPE));
        }
    }
}

fn endpoint(req: &Request) -> Option<String> {
    let header = |key: &str| {
        let mut values = req.headers().get_all(key).iter();
        let value = values.next()?.to_str().ok()?;
        values.next().is_none().then_some(value)
    };
    if header("host")? != format!("ams.local:{PORT}") || req.uri().query().is_some() {
        return None;
    }
    let origin = header("origin")?;
    let path = req.uri().path();
    if path == "/ams/local/v1" && origin == "https://allmystuff.works" {
        return Some(String::new());
    }
    let room = path.strip_prefix("/ams/rooms/v1/amsapp-")?;
    (matches!(
        origin,
        "https://allmystuff.works"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
            | "tauri://localhost"
    ) && room.len() == 48
        && room
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
    .then(|| format!("amsapp-{room}"))
}

pub(super) async fn web(socket: TcpStream, hub: Arc<Hub>) {
    let _ = serve_socket(socket, hub).await;
}
async fn serve_socket(socket: TcpStream, hub: Arc<Hub>) -> Result<()> {
    let mut room = String::new();
    // tungstenite fixes the error type in its handshake callback.
    #[allow(clippy::result_large_err)]
    let callback = |req: &Request, res: Response| {
        if let Some(route) = endpoint(req) {
            room = route;
            Ok(res)
        } else {
            Err(Response::builder().status(403).body(None).unwrap())
        }
    };
    let config = WebSocketConfig::default()
        .max_message_size(Some(LIMIT))
        .max_frame_size(Some(LIMIT));
    let mut ws = timeout(
        DEADLINE,
        accept_hdr_async_with_config(socket, callback, Some(config)),
    )
    .await??;
    if !room.is_empty() {
        return game(ws, hub, room).await;
    }
    let challenge = BASE32_NOPAD
        .encode(&rand::random::<[u8; 32]>())
        .to_ascii_lowercase();
    send(&mut ws, json!({"challenge":challenge}).to_string()).await?;
    let Message::Text(raw) = timeout(DEADLINE, ws.next()).await?.context("closed")?? else {
        return Ok(());
    };
    let id = authenticate(&challenge, &raw)?;
    let (tx, mut rx) = mpsc::channel(128);
    let _presence = hub.register(&id, tx)?;
    send(&mut ws, json!({"ready":LOCAL_CLAIM_NETWORK_ID}).to_string()).await?;
    let mut pipes = JoinSet::new();
    let mut budget = Budget::default();
    let mut last_announce = None;
    let mut pulse = tokio::time::interval(Duration::from_secs(15));
    let mut heard = true;
    loop {
        tokio::select! {
            _=pulse.tick()=>{
                ensure!(heard,"client disappeared"); heard=false;
                timeout(DEADLINE,ws.send(Message::Ping(Default::default()))).await??;
            }
            result=ws.next()=>{
                heard=true;
                match result.context("closed")?? {
                    Message::Text(raw)=>{
                        budget.charge(raw.len())?;
                        let body:Value=serde_json::from_str(&raw)?;
                        if body["kind"]=="announce"{
                            if last_announce.is_some_and(|i:Instant|i.elapsed()<Duration::from_secs(3)){continue}
                            last_announce=Some(Instant::now());
                        }
                        hub.route(&id,body,&mut pipes)?;
                    }
                    Message::Ping(_)|Message::Pong(_)=>budget.charge(1)?,
                    _=>return Ok(()),
                }
            }
            Some(raw)=rx.recv()=>send(&mut ws,raw).await?,
            _=pipes.join_next(),if !pipes.is_empty()=>{}
        }
    }
}

fn authenticate(challenge: &str, raw: &str) -> Result<String> {
    let proof: Value = serde_json::from_str(raw)?;
    let id = proof["device"].as_str().context("missing device")?;
    let key = VerifyingKey::from_bytes(&canonical(id).context("invalid id")?)?;
    let signature = Signature::from_bytes(
        &canonical(proof["signature"].as_str().context("unsigned")?).context("invalid proof")?,
    );
    key.verify_strict(
        format!("allmystuff/local-discovery/v1|{challenge}|{id}").as_bytes(),
        &signature,
    )?;
    Ok(id.to_owned())
}

async fn send(ws: &mut Socket, raw: String) -> Result<()> {
    ensure!(raw.len() <= LIMIT);
    timeout(DEADLINE, ws.send(Message::Text(raw.into()))).await??;
    Ok(())
}

#[derive(Default)]
struct Budget {
    window: Option<Instant>,
    frames: usize,
    bytes: usize,
}
impl Budget {
    fn charge(&mut self, n: usize) -> Result<()> {
        if self
            .window
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(5))
        {
            *self = Self {
                window: Some(Instant::now()),
                ..Default::default()
            };
        }
        self.frames += 1;
        self.bytes += n;
        ensure!(
            self.frames <= 256 && self.bytes <= 1024 * 1024,
            "signaling limit exceeded"
        );
        Ok(())
    }
}

// App rooms are a different, anonymous rendezvous. Keep the existing signed
// MyOwnMesh venue envelope and participant consent protocol. No peer registry,
// persistent messages or public relay connection.
struct Game {
    hub: Arc<Hub>,
    room: String,
    tx: broadcast::Sender<Arc<Value>>,
    events: Option<broadcast::Receiver<Arc<Value>>>,
}
impl Drop for Game {
    fn drop(&mut self) {
        let mut state = self.hub.state.lock().unwrap();
        // Remove this subscription under the same lock as joining and
        // cleanup so concurrent departures cannot orphan a room.
        drop(self.events.take());
        if self.tx.receiver_count() == 0 {
            state.games.remove(&self.room);
        }
    }
}
async fn game(mut ws: Socket, hub: Arc<Hub>, network: String) -> Result<()> {
    use myownmesh_protocol::{
        event::{NostrEvent, SIGNALING_EPHEMERAL_KIND, SIGNALING_EVENT_KIND},
        signaling::SignalingEnvelope,
    };
    let room = derive_room_handle(myownmesh_protocol::TRYSTERO_APP_ID, &network);
    let (tx, events) = {
        let mut s = hub.state.lock().unwrap();
        let tx = s
            .games
            .entry(room.clone())
            .or_insert_with(|| broadcast::channel(64).0)
            .clone();
        let rx = tx.subscribe();
        (tx, rx)
    };
    let mut slot = Game {
        hub,
        room,
        tx,
        events: Some(events),
    };
    let mut budget = Budget::default();
    let mut me = String::new();
    let mut heard = true;
    let mut tick = tokio::time::interval(Duration::from_secs(15));
    loop {
        tokio::select! {
            _=tick.tick()=>{
                ensure!(heard);heard=false;
                timeout(DEADLINE,ws.send(Message::Ping(Default::default()))).await??;
            }
            result=ws.next()=>{
                heard=true;
                let frame=result.context("closed")??;
                budget.charge(frame.len())?;
                match frame{
                    Message::Text(raw)=>{
                        let body:Value=serde_json::from_str(&raw)?;
                        if body[0]=="REQ" {
                            if body[1]=="negotiation" && me.is_empty() {
                                me=body[2]["#p"][0].as_str().context("no participant")?.to_owned();
                                ensure!(me.len()==36);
                            }
                            continue
                        }
                        ensure!(body[0]=="EVENT" && !me.is_empty());
                        let event:NostrEvent=serde_json::from_value(body[1].clone())?;
                        ensure!(event.tags.iter().any(|t|t.first().is_some_and(|v|v=="r") && t.get(1)==Some(&slot.room)));
                        let envelope:SignalingEnvelope=serde_json::from_str(&event.content)?;
                        ensure!(envelope.from==me && envelope.msg.peer_id()==me && event.verify());
                        let sub=match envelope.msg{
                            SignalingMessage::Announce{..} if event.kind==SIGNALING_EVENT_KIND && envelope.to.is_none()=>"presence",
                            SignalingMessage::Offer{offer_id,..} if event.kind==SIGNALING_EPHEMERAL_KIND && offer_id=="ams-app-room-v1" && envelope.to.is_some()=>"negotiation",
                            _=>continue,
                        };
                        let _=slot.tx.send(Arc::new(json!([me,envelope.to,["EVENT",sub,event]])));
                    }
                    Message::Ping(_)|Message::Pong(_)=>{}
                    _=>return Ok(()),
                }
            }
            msg=slot.events.as_mut().unwrap().recv()=>{
                let m=msg?;
                if !me.is_empty() && m[0]!=me && (m[1].is_null() || m[1]==me){send(&mut ws,m[2].to_string()).await?;}
            }
        }
    }
}

#[cfg(test)]
mod tests;

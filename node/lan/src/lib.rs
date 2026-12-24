//! A LAN venue is scoped to one directly attached IPv4 subnet, independently
//! of fleet membership. The candidate and browser ports never accept commands.
//! Peer authentication, ownership and grants remain entirely at the endpoints.
mod bridge;
mod election;
use anyhow::Result;
use if_addrs::IfAddr;
use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    time::Duration,
};
use tokio::{net::TcpListener, sync::watch, task::JoinSet};

const PORT: u16 = 47837;
const ELECTION: &str = "_ams-elect._tcp.local.";
const ALIAS: &str = "_ams-local._tcp.local.";
const CHECK: Duration = Duration::from_secs(12);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
struct Link {
    ip: Ipv4Addr,
    mask: Ipv4Addr,
    wired: bool,
}
impl Link {
    fn contains(self, other: IpAddr) -> bool {
        let IpAddr::V4(other) = other else {
            return false;
        };
        (other.is_private() || (self.ip.is_loopback() && other.is_loopback()))
            && (other & self.mask) == (self.ip & self.mask)
            && other != (self.ip | !self.mask)
            && other != (self.ip & self.mask)
    }
    fn service(
        self,
        ty: &str,
        name: &str,
        host: &str,
        port: u16,
        txt: &[(&str, &str)],
    ) -> Result<ServiceInfo> {
        let mut info = ServiceInfo::new(ty, name, host, IpAddr::V4(self.ip), port, txt)?;
        info.set_interfaces(vec![IfKind::Addr(self.ip.into())]);
        Ok(info)
    }
}

fn interfaces() -> Result<Vec<Link>> {
    let mut links = vec![];
    for i in if_addrs::get_if_addrs()? {
        if !i.is_oper_up() || i.is_p2p() {
            continue;
        }
        let IfAddr::V4(v) = i.addr else { continue };
        let name = i.name.to_ascii_lowercase();
        if !v.ip.is_private()
            || v.prefixlen < 8
            || v.prefixlen > 30
            || [
                "docker",
                "veth",
                "vethernet",
                "utun",
                "tun",
                "tap",
                "wg",
                "tailscale",
                "virbr",
                "vmnet",
                "vboxnet",
            ]
            .iter()
            .any(|prefix| name.starts_with(prefix))
        {
            continue;
        }
        links.push(Link {
            ip: v.ip,
            mask: v.netmask,
            wired: name.starts_with("eth")
                || name.starts_with("enp")
                || name.starts_with("eno")
                || name.starts_with("ens"),
        });
    }
    Ok(links)
}

/// Availability sampled by the existing node runtime sampler. Only a coarse
/// rank goes on the wire. Never publish a roster, user label or fleet ID.
#[derive(Clone, Copy, Default, Debug)]
pub struct Evidence {
    pub availability: f64,
    pub hours: f64,
    pub always_on: bool,
}

#[derive(Default, Clone)]
pub struct Status(std::sync::Arc<std::sync::Mutex<std::collections::BTreeMap<Ipv4Addr, Report>>>);
struct Report {
    leader: Ipv4Addr,
    active: Option<std::sync::Weak<bridge::Hub>>,
    checked: std::time::Instant,
}
impl Status {
    pub fn snapshot(&self) -> serde_json::Value {
        let state = self.0.lock().unwrap();
        let links = state
            .iter()
            .map(|(ip, r)| {
                let hub = r.active.as_ref().and_then(|value| value.upgrade());
                serde_json::json!({
                    "ip":ip,"host":hub.is_some(),"leader":r.leader,
                    "browsers":hub.map(|h|h.count()),
                    "next":1800_u64.saturating_sub(r.checked.elapsed().as_secs())
                })
            })
            .collect::<Vec<_>>();
        serde_json::json!({"links":links,"disabled":std::env::var("AMS_LAN_BRIDGE").as_deref()==Ok("off")})
    }
}
struct Published {
    status: Status,
    ip: Ipv4Addr,
}
impl Drop for Published {
    fn drop(&mut self) {
        self.status.0.lock().unwrap().remove(&self.ip);
    }
}

/// The owner drops the sender on shutdown. Interface changes do not require
/// a restart, and a failure binding one interface doesn't disable the rest.
pub async fn run(mut history: watch::Receiver<Evidence>, status: Status) {
    // Stable through score refreshes and handoffs, without publishing a
    // persistent fingerprint of the device on every network it visits.
    let id = format!("{:016x}", rand::random::<u64>());
    let mut tasks = JoinSet::new();
    let mut running = HashMap::new();
    let mut tick = tokio::time::interval(CHECK);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            change=history.changed()=> if change.is_err() {break},
            Some(done)=tasks.join_next(), if !tasks.is_empty()=> {
                if let Ok((link,result))=done {
                    running.remove(&link);
                    if let Err(error)=result {tracing::debug!(%error,"AMS local bridge unavailable");}
                }
            }
            _=tick.tick()=>{
                let Ok(current)=interfaces() else {continue};
                running.retain(|link,task:&mut tokio::task::AbortHandle| {
                    if current.contains(link) && !task.is_finished(){true}
                    else {task.abort();false}
                });
                for link in current {
                    running.entry(link).or_insert_with(|| {
                        let (name,rx,status)=(id.clone(),history.clone(),status.clone());
                        tasks.spawn(async move {(link,serve(link,name,rx,status).await)})
                    });
                }
            }
        }
    }
}

struct Dns(ServiceDaemon);
impl Drop for Dns {
    fn drop(&mut self) {
        let _ = self.0.shutdown();
    }
}

async fn serve(
    link: Link,
    id: String,
    mut history: watch::Receiver<Evidence>,
    status: Status,
) -> Result<()> {
    // Bind before standing for election. Losing nodes keep the port reserved
    // but close incoming connections until their name actually wins.
    let listener = TcpListener::bind((link.ip, PORT)).await?;
    let _report = Published {
        status: status.clone(),
        ip: link.ip,
    };
    let mut checked = std::time::Instant::now();
    let dns = Dns(ServiceDaemon::new()?);
    let daemon = &dns.0;
    daemon.disable_interface(IfKind::All)?;
    daemon.enable_interface(IfKind::Addr(link.ip.into()))?;
    let candidates = daemon.browse(ELECTION)?;
    let host = format!("ams-{id}.local.");
    let candidate = |rank: u32| -> Result<()> {
        daemon.register(link.service(
            ELECTION,
            &id,
            &host,
            PORT,
            &[("v", "1"), ("rank", &rank.to_string())],
        )?)?;
        Ok(())
    };
    let mut rank = election::rank(*history.borrow_and_update(), link.wired);
    candidate(rank)?;
    let mut race = election::Election::default();
    let mut bridge = None;
    let mut sockets = JoinSet::new();
    let mut tick =
        tokio::time::interval_at(tokio::time::Instant::now() + Duration::from_secs(3), CHECK);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut ready = false;
    loop {
        tokio::select! {
            event=candidates.recv_async()=>race.observe(event?,link,&id),
            _=tick.tick()=>{
                ready=true;
                race.verify(daemon);
            }
            change=history.changed()=>{
                if change.is_err(){return Ok(())}
                checked=std::time::Instant::now();
                rank=election::rank(*history.borrow_and_update(),link.wired);
                candidate(rank)?;
            }
            conn=listener.accept()=>{
                let (socket,addr)=conn?;
                if let Some(hub)=&bridge {
                    if link.contains(addr.ip()) && sockets.len()<48 {
                        sockets.spawn(bridge::web(socket,std::sync::Arc::clone(hub)));
                    }
                }
                continue;
            }
            _=sockets.join_next(),if !sockets.is_empty()=>continue,
        }
        if !ready {
            continue;
        }
        let elected = race.winner(&id, rank) == id;
        let leader = race.address(link.ip);
        if elected && bridge.is_none() {
            let hub = bridge::start(link, daemon.clone(), host.clone(), &mut sockets).await?;
            daemon.register(link.service(ALIAS, &id, "ams.local.", PORT, &[("v", "1")])?)?;
            tracing::info!(address=%link.ip,"AMS local bridge elected");
            bridge = Some(hub);
        } else if !elected && bridge.take().is_some() {
            let _ = daemon.unregister(&format!("{id}.{ALIAS}"));
            sockets.abort_all();
        }
        status.0.lock().unwrap().insert(
            link.ip,
            Report {
                leader,
                active: bridge.as_ref().map(std::sync::Arc::downgrade),
                checked,
            },
        );
    }
}

fn allowed(link: Link, addr: SocketAddr) -> bool {
    link.contains(addr.ip()) && addr.port() >= 1024 && addr.port() != PORT
}

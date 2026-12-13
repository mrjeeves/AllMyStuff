//! Durable, mutually approved graph connections. Discovery borrows the number
//! directory only. Neither dialled customers nor Support consent are touched.
use super::*;
use allmystuff_cec_protocol::{network_id_for_number, support_id_from_device};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub(super) const CHANNEL: &str = "allmystuff/direct/v1";
const TTL: u64 = 180;
const MAX_DEVICES: usize = 128;
const PREFIX: &str = "ams-direct-";

pub(super) fn managed(network: &str) -> bool {
    network.starts_with(PREFIX)
}

fn token() -> Result<String, String> {
    let mut bytes = [0_u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn grant_from(grant: &Grant, source: &str) -> bool {
    grant
        .capability
        .as_ref()
        .and_then(|cap| cap.as_str().split_once(':'))
        .is_some_and(|(key, scope)| !scope.is_empty() && same_node(source, key))
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn label(s: &str) -> String {
    s.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(96)
        .collect()
}

fn room(key: &str) -> String {
    network_id_for_number(&support_id_from_device(key))
}

fn person_id(key: &str) -> PersonId {
    format!("direct:{}", pubkey_part(key)).into()
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Device {
    key: String,
    label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Side {
    anchor: String,
    name: String,
    fleet: bool,
    devices: Vec<Device>,
}

impl Side {
    fn contains(&self, key: &str) -> bool {
        self.devices.iter().any(|d| d.key == pubkey_part(key))
    }

    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.devices.first().is_some_and(|d| d.key == self.anchor)
            && self.devices.len() <= MAX_DEVICES
            && (self.fleet || self.devices.len() == 1)
            && self.name.len() <= 384
            && self
                .devices
                .iter()
                .all(|d| valid_key(&d.key) && d.label.len() <= 384 && ids.insert(&d.key))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Link {
    id: String,
    local: Side,
    remote: Side,
    // One end pins each pair. Avoid two standing dials for the same pair.
    dial: bool,
}

impl Link {
    fn network(&self) -> String {
        format!("{PREFIX}{}", self.id)
    }
    fn valid(&self, me: &str) -> bool {
        valid_id(&self.id)
            && self.local.valid()
            && self.remote.valid()
            && self.local.contains(me)
            && !self
                .remote
                .devices
                .iter()
                .any(|d| self.local.contains(&d.key))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Wire {
    Invite {
        ticket: String,
        name: String,
        device: String,
        count: usize,
        fleet: bool,
    },
    Accept {
        ticket: String,
        id: String,
        side: Side,
    },
    Confirm {
        ticket: String,
        id: String,
        side: Side,
    },
    Decline {
        ticket: String,
    },
    Remove {
        id: String,
    },
    // Only from the signed owner/controller, over its own closed fleet.
    Fleet {
        link: Link,
    },
    Grants {
        grants: Vec<Grant>,
    },
}

#[derive(Clone)]
struct Pending {
    peer: String,
    ticket: String,
    expires: u64,
    // Initiators store their own selection. Recipients only fill this in
    // after the local user has explicitly approved.
    local: Option<Side>,
    accepting: Option<String>,
    inbound: bool,
    preview: Value,
}

impl Pending {
    fn matches(&self, peer: &str, ticket: &str, inbound: bool, now: u64) -> bool {
        self.peer == peer && self.ticket == ticket && self.inbound == inbound && self.expires > now
    }
}

#[derive(Default, Serialize, Deserialize, Clone)]
struct Saved {
    links: Vec<Link>,
    #[serde(default)]
    retired: Vec<String>,
}

#[derive(Default)]
struct State {
    saved: Saved,
    pending: Vec<Pending>,
    notice: String,
}

pub(super) struct Connections {
    path: Option<PathBuf>,
    inner: Mutex<State>,
    // One ordered stream of complete grant sets. A console share writes
    // several capabilities, and an older set must never overtake a revoke.
    publish: tokio::sync::Mutex<()>,
}

impl Connections {
    pub(super) fn load() -> Self {
        let path =
            allmystuff_protocol::myownmesh_state_dir().map(|d| d.join("sharing-connections.json"));
        let saved = path
            .as_deref()
            .map(crate::persist::load_json)
            .unwrap_or_default();
        Self {
            path,
            publish: Default::default(),
            inner: Mutex::new(State {
                saved,
                ..State::default()
            }),
        }
    }

    fn save(&self, data: &Saved) -> Result<(), String> {
        let path = self
            .path
            .as_ref()
            .ok_or("Sharing needs a persistent AMS profile")?;
        crate::persist::write_atomic(
            path,
            &serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())
    }

    fn add(&self, link: &Link, me: &str) -> Result<bool, String> {
        if !link.valid(me) {
            return Err("Invalid connection participants".into());
        }
        let mut st = self.inner.lock();
        if st.saved.retired.contains(&link.id) {
            return Err("Connection was removed".into());
        }
        if st.saved.links.contains(link) {
            return Ok(false);
        }
        if st.saved.links.iter().any(|l| {
            l.id == link.id
                || l.remote
                    .devices
                    .iter()
                    .any(|d| link.remote.contains(&d.key))
        }) {
            return Err("A selected device is already connected".into());
        }
        let mut next = st.saved.clone();
        next.links.push(link.clone());
        self.save(&next)?;
        st.saved = next;
        st.notice.clear();
        Ok(true)
    }

    fn remove(&self, id: &str, shares: Option<&Shares>) -> Result<Option<Link>, String> {
        let mut st = self.inner.lock();
        let mut next = st.saved.clone();
        let Some(pos) = next.links.iter().position(|l| l.id == id) else {
            return Ok(None);
        };
        let link = next.links.remove(pos);
        if let Some(shares) = shares {
            let audience: Vec<_> = link
                .remote
                .devices
                .iter()
                .map(|d| person_id(&d.key))
                .collect();
            shares.remove_audience(&audience)?;
        }
        next.retired.push(id.to_string());
        self.save(&next)?;
        st.saved = next;
        Ok(Some(link))
    }

    pub(super) fn targets(&self, network: &str) -> Vec<String> {
        self.inner
            .lock()
            .saved
            .links
            .iter()
            .find(|l| l.network() == network)
            .map(|l| l.remote.devices.iter().map(|d| d.key.clone()).collect())
            .unwrap_or_default()
    }

    fn links(&self) -> Vec<Link> {
        self.inner.lock().saved.links.clone()
    }

    pub(super) fn permits(&self, network: &str, from: &str) -> bool {
        self.inner
            .lock()
            .saved
            .links
            .iter()
            .any(|l| Some(l.id.as_str()) == network.strip_prefix(PREFIX) && l.remote.contains(from))
    }

    fn by_peer(&self, peer: &str) -> Option<Link> {
        self.inner
            .lock()
            .saved
            .links
            .iter()
            .find(|l| l.remote.contains(peer))
            .cloned()
    }

    pub(super) fn snapshot(&self) -> Value {
        let st = self.inner.lock();
        let now = crate::cec::now_secs();
        let requests: Vec<_> = st
            .pending
            .iter()
            .filter(|r| r.expires > now)
            .map(|r| {
                json!({
                    "ticket": r.ticket, "number": support_id_from_device(&r.peer),
                    "inbound": r.inbound, "expires": r.expires,
                    "code": &allmystuff_cec_protocol::support_id_from_string(&r.ticket)[..6],
                    "accepting": r.accepting.is_some(), "preview": r.preview
                })
            })
            .collect();
        let links: Vec<_> = st
            .saved
            .links
            .iter()
            .map(|l| {
                json!({"id":l.id, "local":l.local, "remote":l.remote,
                "number":support_id_from_device(&l.remote.anchor)})
            })
            .collect();
        json!({"links":links,"requests":requests,"notice":st.notice})
    }

    fn take(&self, ticket: &str) -> Option<Pending> {
        let mut st = self.inner.lock();
        let i = st.pending.iter().position(|r| r.ticket == ticket)?;
        Some(st.pending.remove(i))
    }

    fn queue(&self, p: Pending) -> Result<(), String> {
        let mut st = self.inner.lock();
        st.pending.retain(|r| r.expires > crate::cec::now_secs());
        if st.pending.len() >= 12
            || st
                .pending
                .iter()
                .any(|r| r.ticket == p.ticket || r.peer == p.peer)
            || st.saved.links.iter().any(|l| l.remote.contains(&p.peer))
        {
            return Err(
                "A request or connection already exists, or the request list is full".into(),
            );
        }
        st.notice.clear();
        st.pending.push(p);
        Ok(())
    }
}

impl Mesh {
    fn direct_me(&self) -> Result<String, String> {
        self.local_node_id()
            .map(|s| pubkey_part(&s).to_owned())
            .ok_or_else(|| "Device identity is not ready".into())
    }

    async fn direct_side(self: &Arc<Self>, fleet: bool) -> Result<Side, String> {
        let me = self.direct_me()?;
        let mut devices = vec![Device {
            key: me.clone(),
            label: label(&self.profile_label().unwrap_or_default()),
        }];
        if fleet {
            let network = self.fleet_network_id().ok_or("Join a fleet first")?;
            if !self.fleet_peer_may_manage(&network, &me).await {
                return Err("Only a fleet owner or manager can connect the fleet".into());
            }
            let mut members: Vec<_> = self
                .signed_role_holders(&network)
                .await
                .into_iter()
                .collect();
            if !members.contains(&me) {
                return Err("The signed fleet roster is not ready".into());
            }
            members.sort();
            for key in members {
                if key != me {
                    devices.push(Device {
                        label: label(&self.peer_label(&NodeId::from(key.as_str()))),
                        key,
                    });
                }
            }
        }
        let mut name = self
            .state
            .lock()
            .profile
            .as_ref()
            .map(|p| label(&p.fleet_owner))
            .unwrap_or_default();
        if name.is_empty() {
            name = devices[0].label.clone()
        }
        let side = Side {
            anchor: me,
            name,
            fleet,
            devices,
        };
        if !side.valid() {
            return Err("Check the device identity and fleet size before connecting".into());
        }
        Ok(side)
    }

    async fn direct_send(&self, network: &str, peer: &str, msg: &Wire) -> Result<(), String> {
        let payload = serde_json::to_value(msg).map_err(|e| e.to_string())?;
        let result = self
            .client
            .request_with_timeout(
                &Request::ChannelSendReliable {
                    network: network.into(),
                    peer: pubkey_part(peer).into(),
                    channel: CHANNEL.into(),
                    payload,
                    ttl_ms: 12000,
                },
                Duration::from_secs(16),
            )
            .await
            .map_err(|e| e.to_string())?;
        if result.ok {
            Ok(())
        } else {
            Err(result
                .error
                .unwrap_or_else(|| "Could not reach that device".into()))
        }
    }

    fn direct_background(&self, network: String, peer: String, msg: Wire) {
        let client = self.client.clone();
        crate::spawn(async move {
            let Ok(payload) = serde_json::to_value(msg) else {
                return;
            };
            let _ = client
                .request(&Request::ChannelSendTo {
                    network,
                    peer,
                    channel: CHANNEL.into(),
                    payload,
                })
                .await;
        });
    }

    fn direct_expiry(self: &Arc<Self>, ticket: String) {
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            tokio::time::sleep(Duration::from_secs(TTL)).await;
            if let Some(mesh) = weak.upgrade() {
                if let Some(p) = mesh.direct.take(&ticket) {
                    if !p.inbound {
                        mesh.direct.inner.lock().notice = "No reply. Both computers need a version of AMS that supports direct connections.".into();
                        mesh.release_intro(&p.peer).await;
                    }
                    mesh.emit_snapshot();
                }
            }
        });
    }

    // The numbered room is just the introduction. Never remove a room
    // belonging to an independent Support dial, or our own listener.
    async fn release_intro(self: &Arc<Self>, peer: &str) {
        let network = room(peer);
        if self.direct_me().is_ok_and(|k| room(&k) == network)
            || self
                .cec
                .dialed_records()
                .iter()
                .any(|r| room(&r.node) == network)
            || self
                .direct
                .inner
                .lock()
                .pending
                .iter()
                .any(|p| !p.inbound && room(&p.peer) == network)
        {
            return;
        }
        self.direct_leave(network).await;
    }

    async fn direct_leave(self: &Arc<Self>, network: String) {
        let _ = self
            .client
            .request(&Request::NetworkRemove {
                network,
                purge: true,
            })
            .await;
        self.sync_networks().await;
    }

    async fn direct_invite(self: &Arc<Self>, number: &str, fleet: bool) -> Result<(), String> {
        let digits = crate::cec::number_digits(number);
        if digits.len() != 9 {
            return Err("Enter a nine-digit number".into());
        }
        let local = self.direct_side(fleet).await?;
        if support_id_from_device(&local.anchor) == digits {
            return Err("Enter someone else’s number".into());
        }
        self.cec_online().await?;
        let area = allmystuff_cec_protocol::HELP_NETWORK_ID.to_string();
        let response = self
            .client
            .request(&Request::PeersList { network: area })
            .await
            .map_err(|e| e.to_string())?;
        let keys = directory_matches(response.data.as_ref(), &digits);
        if keys.is_empty() {
            return Err("Number not found. Ask them to open Sharing in an updated AllMyStuff and try again.".into());
        }
        if keys.len() != 1 {
            return Err("More than one online device has that number. Try again later.".into());
        }
        let peer = keys.into_iter().next().unwrap();
        if local.contains(&peer) || self.sender_may_control(&peer) {
            return Err("That device is already in your fleet".into());
        }
        let ticket = token()?;
        let msg = Wire::Invite {
            ticket: ticket.clone(),
            name: local.name.clone(),
            device: local.devices[0].label.clone(),
            count: local.devices.len(),
            fleet,
        };
        let preview = json!({"name":crate::cec::grouped_number(&digits), "fleet":fleet,"count":local.devices.len()});
        self.direct.queue(Pending {
            peer: peer.clone(),
            ticket: ticket.clone(),
            inbound: false,
            expires: crate::cec::now_secs() + TTL,
            preview,
            local: Some(local),
            accepting: None,
        })?;
        self.direct_expiry(ticket.clone());
        self.emit_snapshot();
        let (network, config) = crate::cec::session_network_config(&digits);
        let res = async {
            self.cec_join_silent(&network, config).await?;
            let r = self
                .client
                .request(&Request::NetworkConnectPeer {
                    network: network.clone(),
                    peer: peer.clone(),
                    pin: false,
                    wait_ms: 0,
                })
                .await
                .map_err(|e| e.to_string())?;
            if !r.ok {
                return Err(r.error.unwrap_or_else(|| "Connection unavailable".into()));
            }
            self.direct_send(&network, &peer, &msg).await
        }
        .await;
        if res.is_err() {
            self.direct.take(&ticket);
            self.release_intro(&peer).await;
            self.emit_snapshot();
        }
        res
    }

    pub async fn direct_action(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let action = args["action"].as_str().unwrap_or("");
        let ticket = args["ticket"].as_str().unwrap_or("");
        let fleet = args["fleet"].as_bool().unwrap_or(false);
        match action {
            "invite" => {
                self.direct_invite(args["number"].as_str().unwrap_or(""), fleet)
                    .await?
            }
            "accept" => {
                let local = self.direct_side(fleet).await?;
                let network = room(&local.anchor);
                let id = token()?;
                let peer = {
                    let mut st = self.direct.inner.lock();
                    let p = st
                        .pending
                        .iter_mut()
                        .find(|p| {
                            p.ticket == ticket
                                && p.inbound
                                && p.expires > crate::cec::now_secs()
                                && p.accepting.is_none()
                        })
                        .ok_or("That request is no longer available")?;
                    if local.contains(&p.peer) {
                        return Err("Already in this fleet".into());
                    }
                    p.accepting = Some(id.clone());
                    p.local = Some(local.clone());
                    p.peer.clone()
                };
                let msg = Wire::Accept {
                    ticket: ticket.into(),
                    id,
                    side: local,
                };
                if let Err(e) = self.direct_send(&network, &peer, &msg).await {
                    self.direct.take(ticket);
                    self.emit_snapshot();
                    return Err(e);
                }
            }
            "decline" => {
                let p = self.direct.take(ticket).ok_or("That request has expired")?;
                let network = if p.inbound {
                    room(&self.direct_me()?)
                } else {
                    room(&p.peer)
                };
                let _ = self
                    .direct_send(
                        &network,
                        &p.peer,
                        &Wire::Decline {
                            ticket: ticket.into(),
                        },
                    )
                    .await;
                if !p.inbound {
                    self.release_intro(&p.peer).await;
                }
            }
            "remove" => {
                let id = args["id"].as_str().unwrap_or("");
                let me = self.direct_me()?;
                let link = self
                    .direct
                    .links()
                    .into_iter()
                    .find(|l| l.id == id)
                    .ok_or("Connection not found")?;
                if link.local.anchor != me {
                    return Err("Remove this connection on the computer that accepted it".into());
                }
                self.direct_remove(&link, true).await?;
            }
            _ => return Err("Unknown Sharing action".into()),
        }
        self.emit_snapshot();
        Ok(self.direct.snapshot())
    }

    async fn direct_remove(self: &Arc<Self>, link: &Link, notify: bool) -> Result<(), String> {
        if self.direct.remove(&link.id, Some(&self.shares))?.is_none() {
            return Ok(());
        }
        self.emit_snapshot();
        let network = link.network();
        let msg = Wire::Remove {
            id: link.id.clone(),
        };
        if notify {
            // Try all connected recipients before retiring the transport.
            let sends = link
                .remote
                .devices
                .iter()
                .map(|d| self.direct_send(&network, &d.key, &msg));
            let _ = tokio::time::timeout(
                Duration::from_secs(3),
                futures_util::future::join_all(sends),
            )
            .await;
        }
        if link.local.fleet && self.direct_me()? == link.local.anchor {
            if let Some(fleet) = self.fleet_network_id() {
                for d in link.local.devices.iter().skip(1) {
                    self.direct_background(fleet.clone(), d.key.clone(), msg.clone())
                }
            }
        }
        self.direct_leave(network).await;
        Ok(())
    }

    async fn direct_start(self: &Arc<Self>, link: &Link) -> Result<(), String> {
        let network = link.network();
        if !self.state.lock().networks.contains(&network) {
            let config = json!({"id":network,"network_id":network,"label":"Direct connection","kind":"silent",
                "auto_approve":true,"signaling":{"strategy":"nostr","mdns":true}});
            self.cec_join_silent(&network, config).await?;
        }
        if !self.direct.permits(&network, &link.remote.anchor) {
            return Ok(());
        }
        for d in &link.remote.devices {
            if link.dial {
                let _ = self
                    .client
                    .request(&Request::NetworkConnectPeer {
                        network: network.clone(),
                        peer: d.key.clone(),
                        pin: true,
                        wait_ms: 0,
                    })
                    .await;
            }
            self.direct_peer_ready(&network, &d.key).await;
        }
        if link.local.fleet && link.local.anchor == self.direct_me()? {
            if let Some(fleet) = self.fleet_network_id() {
                for d in link.local.devices.iter().skip(1) {
                    self.direct_background(
                        fleet.clone(),
                        d.key.clone(),
                        Wire::Fleet { link: link.clone() },
                    );
                }
            }
        }
        Ok(())
    }

    async fn direct_install(self: &Arc<Self>, link: Link) -> Result<(), String> {
        let me = self.direct_me()?;
        if self.direct.add(&link, &me)? {
            self.emit_snapshot();
            self.direct_start(&link).await?;
        }
        Ok(())
    }

    pub(super) async fn direct_restore(self: &Arc<Self>) {
        let Ok(me) = self.direct_me() else { return };
        for l in self.direct.links() {
            if l.valid(&me) {
                if let Err(e) = self.direct_start(&l).await {
                    tracing::warn!("Sharing restore: {e}")
                }
            }
        }
    }

    pub(super) async fn direct_peer_ready(self: &Arc<Self>, network: &str, peer: &str) {
        if managed(network) {
            if self.direct.permits(network, peer) {
                self.send_presence_to_on_network(peer, network).await;
                self.direct_publish(network, peer).await;
            }
        } else if self.is_fleet_network(network) {
            let Ok(me) = self.direct_me() else { return };
            for link in self.direct.links() {
                if link.local.fleet && link.local.anchor == me && link.local.contains(peer) {
                    self.direct_background(
                        network.into(),
                        pubkey_part(peer).into(),
                        Wire::Fleet { link },
                    );
                }
            }
        }
    }

    async fn direct_publish(&self, network: &str, peer: &str) {
        let _order = self.direct.publish.lock().await;
        if !self.direct.permits(network, peer) {
            return;
        }
        let grants = self.shares.out_grants_for(&person_id(peer));
        let Ok(payload) = serde_json::to_value(Wire::Grants { grants }) else {
            return;
        };
        let _ = self
            .client
            .request(&Request::ChannelSendTo {
                network: network.into(),
                peer: pubkey_part(peer).into(),
                channel: CHANNEL.into(),
                payload,
            })
            .await;
    }

    // The source is always this node. The audience is the recipient's approved
    // fleet (or their one PC when they selected This PC). A peer's legacy
    // ShareControl::Accept cannot extend this roster.
    pub(super) async fn direct_grant(
        &self,
        person: &Person,
        node: &NodeId,
        grant: Option<Grant>,
        revoke: Option<&str>,
    ) -> Result<(), String> {
        let me = self.direct_me()?;
        if grant.as_ref().is_some_and(|g| !grant_from(g, &me)) {
            return Err("Open Sharing on the source device to share its resources".into());
        }
        let peer = node.as_str();
        let link = self
            .direct
            .by_peer(peer)
            .ok_or("This connection is no longer active")?;
        if person.id != person_id(peer) {
            return Err("The recipient does not match the connection".into());
        }
        let network = link.network();
        let audience: Vec<_> = link
            .remote
            .devices
            .iter()
            .map(|d| {
                (
                    Person {
                        id: person_id(&d.key),
                        name: link.remote.name.clone(),
                    },
                    NodeId::from(d.key.as_str()),
                )
            })
            .collect();
        {
            let st = self.direct.inner.lock();
            if !st.saved.links.contains(&link) {
                return Err("Connection removed".into());
            }
            self.shares.update_audience(&audience, grant, revoke)?;
        }
        self.emit_snapshot();
        for d in &link.remote.devices {
            self.direct_publish(&network, &d.key).await;
            self.send_presence_to_on_network(&d.key, &network).await;
        }
        Ok(())
    }

    pub(super) async fn receive_direct(
        self: &Arc<Self>,
        network: String,
        from: String,
        payload: Value,
    ) {
        let Ok(me) = self.direct_me() else { return };
        let peer = pubkey_part(&from);
        if peer == me || !valid_key(peer) {
            return;
        }
        let Ok(msg) = serde_json::from_value::<Wire>(payload) else {
            return;
        };
        let result = self.direct_receive(&me, &network, peer, msg).await;
        if let Err(e) = result {
            self.direct.inner.lock().notice = e;
            self.emit_snapshot();
        }
    }

    async fn direct_receive(
        self: &Arc<Self>,
        me: &str,
        network: &str,
        peer: &str,
        msg: Wire,
    ) -> Result<(), String> {
        let now = crate::cec::now_secs();
        match msg {
            Wire::Invite {
                ticket,
                name,
                device,
                count,
                fleet,
            } if network == room(me)
                && valid_id(&ticket)
                && (1..=MAX_DEVICES).contains(&count)
                && (fleet || count == 1)
                && !self.sender_may_control(peer) =>
            {
                let p = Pending {
                    peer: peer.into(),
                    ticket: ticket.clone(),
                    expires: now + TTL,
                    inbound: true,
                    local: None,
                    accepting: None,
                    preview: json!({"name":label(&name),"device":label(&device),"fleet":fleet,"count":count}),
                };
                if self.direct.queue(p).is_ok() {
                    self.direct_expiry(ticket);
                    self.emit_snapshot();
                }
            }
            Wire::Accept { ticket, id, side } if network == room(peer) && valid_id(&id) => {
                let Some(link) = self.direct.finish(me, peer, &ticket, &id, side, false, now)
                else {
                    return Ok(());
                };
                let msg = Wire::Confirm {
                    ticket,
                    id,
                    side: link.local.clone(),
                };
                let result = self.direct_send(network, peer, &msg).await;
                self.release_intro(peer).await;
                result?;
                self.direct_install(link).await?;
            }
            Wire::Confirm { ticket, id, side } if network == room(me) => {
                let Some(link) = self.direct.finish(me, peer, &ticket, &id, side, true, now) else {
                    return Ok(());
                };
                self.direct_install(link).await?;
            }
            Wire::Decline { ticket } => {
                let pending = {
                    let mut st = self.direct.inner.lock();
                    st.pending
                        .iter()
                        .position(|p| {
                            p.matches(peer, &ticket, p.inbound, now)
                                && network == room(if p.inbound { me } else { peer })
                        })
                        .map(|i| st.pending.remove(i))
                };
                if let Some(p) = pending {
                    if !p.inbound {
                        self.direct.inner.lock().notice = "Connection request declined.".into();
                        self.release_intro(peer).await;
                    }
                    self.emit_snapshot();
                }
            }
            Wire::Fleet { link }
                if self.is_fleet_network(network)
                    && link.local.anchor == peer
                    && link.local.fleet
                    && link.valid(me) =>
            {
                if !self.fleet_peer_may_manage(network, peer).await {
                    return Ok(());
                }
                let signed = self.signed_role_holders(network).await;
                if link.local.devices.iter().all(|d| signed.contains(&d.key)) {
                    self.direct_install(link).await?;
                }
            }
            Wire::Remove { id } => {
                if let Some(link) = self.direct.links().into_iter().find(|l| l.id == id) {
                    if (network == link.network() && peer == link.remote.anchor)
                        || (self.is_fleet_network(network)
                            && peer == link.local.anchor
                            && self.fleet_peer_may_manage(network, peer).await)
                    {
                        self.direct_remove(&link, false).await?;
                    }
                }
            }
            Wire::Grants { grants }
                if managed(network) && grants.iter().all(|g| grant_from(g, peer)) =>
            {
                let changed = {
                    let st = self.direct.inner.lock();
                    let Some(link) = st
                        .saved
                        .links
                        .iter()
                        .find(|l| network == l.network() && l.remote.contains(peer))
                    else {
                        return Ok(());
                    };
                    let person = Person {
                        id: person_id(peer),
                        name: link.remote.name.clone(),
                    };
                    self.shares
                        .record_inbound(&person, &NodeId::from(peer), grants)
                };
                if changed {
                    self.emit_snapshot()
                }
            }
            _ => {}
        }
        Ok(())
    }
}

fn valid_key(key: &str) -> bool {
    key.len() == 52
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
}

fn directory_matches(data: Option<&Value>, digits: &str) -> HashSet<String> {
    data.and_then(|v| v["peers"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|p| p["device_id"].as_str())
        .map(pubkey_part)
        .filter(|id| valid_key(id) && support_id_from_device(id) == digits)
        .map(String::from)
        .collect()
}

impl Connections {
    #[allow(clippy::too_many_arguments)] // Validate the envelope and both approval fields together.
    fn finish(
        &self,
        me: &str,
        peer: &str,
        ticket: &str,
        id: &str,
        remote: Side,
        inbound: bool,
        now: u64,
    ) -> Option<Link> {
        let mut st = self.inner.lock();
        let i = st
            .pending
            .iter()
            .position(|p| p.matches(peer, ticket, inbound, now))?;
        let p = &st.pending[i];
        if remote.anchor != peer
            || !valid_id(id)
            || (inbound
                && (p.accepting.as_deref() != Some(id)
                    || p.preview["fleet"] != remote.fleet
                    || p.preview["count"] != remote.devices.len()))
        {
            return None;
        }
        let link = Link {
            id: id.into(),
            local: p.local.clone()?,
            remote,
            dial: !inbound,
        };
        if !link.valid(me)
            || st.saved.retired.contains(&link.id)
            || st.saved.links.iter().any(|l| {
                l.id == link.id
                    || l.remote
                        .devices
                        .iter()
                        .any(|d| link.remote.contains(&d.key))
            })
        {
            return None;
        }
        st.pending.remove(i);
        Some(link)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn side(key: &str, fleet: bool) -> Side {
        let anchor = key.repeat(52);
        let mut devices = vec![Device {
            key: anchor.clone(),
            label: "Desktop".into(),
        }];
        if fleet {
            devices.push(Device {
                key: "c".repeat(52),
                label: "Laptop".into(),
            });
        }
        Side {
            anchor,
            name: "Test".into(),
            fleet,
            devices,
        }
    }

    fn store() -> Connections {
        Connections {
            path: Some(std::env::temp_dir().join(format!("ams-{}.json", token().unwrap()))),
            inner: Mutex::default(),
            publish: Default::default(),
        }
    }

    #[test]
    fn direct_handshake_requires_both_selections_and_survives_restart() {
        let pc = side("a", false);
        let fleet = side("b", true);
        let id = token().unwrap();
        let ticket = token().unwrap();
        let sender = store();
        let receiver = store();
        let now = crate::cec::now_secs();
        let mut req = Pending {
            ticket: ticket.clone(),
            peer: pc.anchor.clone(),
            local: None,
            inbound: true,
            accepting: None,
            preview: json!({"fleet":false,"count":1}),
            expires: now + TTL,
        };
        receiver.queue(req.clone()).unwrap();
        sender
            .queue(Pending {
                local: Some(pc.clone()),
                peer: fleet.anchor.clone(),
                inbound: false,
                ..req.clone()
            })
            .unwrap();
        assert_eq!(
            receiver.snapshot()["requests"][0]["code"],
            sender.snapshot()["requests"][0]["code"]
        );
        assert!(receiver
            .finish(
                &fleet.anchor,
                &pc.anchor,
                &ticket,
                &id,
                pc.clone(),
                true,
                now
            )
            .is_none());
        assert!(!receiver.permits(&format!("{PREFIX}{id}"), &pc.anchor));
        req.local = Some(fleet.clone());
        req.accepting = Some(id.clone());
        receiver.inner.lock().pending[0] = req;
        for (key, t, r, at) in [
            ("d".repeat(52), ticket.clone(), id.clone(), now),
            (pc.anchor.clone(), token().unwrap(), id.clone(), now),
            (pc.anchor.clone(), ticket.clone(), token().unwrap(), now),
            (pc.anchor.clone(), ticket.clone(), id.clone(), now + TTL),
        ] {
            assert!(receiver
                .finish(&fleet.anchor, &key, &t, &r, pc.clone(), true, at)
                .is_none());
        }
        let a = sender
            .finish(
                &pc.anchor,
                &fleet.anchor,
                &ticket,
                &id,
                fleet.clone(),
                false,
                now,
            )
            .unwrap();
        let b = receiver
            .finish(
                &fleet.anchor,
                &pc.anchor,
                &ticket,
                &id,
                pc.clone(),
                true,
                now,
            )
            .unwrap();
        assert_eq!(a.local, b.remote);
        assert_eq!(a.remote, b.local);
        assert_eq!(a.network(), b.network());
        assert_ne!(a.dial, b.dial);
        assert!(sender.add(&a, &pc.anchor).unwrap());
        assert!(receiver.add(&b, &fleet.anchor).unwrap());
        assert!(sender.permits(&a.network(), &fleet.devices[1].key));
        assert!(receiver.permits(&b.network(), &pc.anchor));
        assert!(!sender.permits(&room(&fleet.anchor), &fleet.anchor));
        assert!(!receiver.permits(&b.network(), &"d".repeat(52)));
        assert!(b.valid(&fleet.devices[1].key));
        assert!(!a.valid(&fleet.devices[1].key));
        assert!(!a.valid(&"d".repeat(52)));
        let saved: Saved = crate::persist::load_json(sender.path.as_ref().unwrap());
        assert_eq!(saved.links, vec![a.clone()]);
        sender.remove(&id, None).unwrap();
        assert!(sender.add(&a, &pc.anchor).is_err());
        assert!(!sender.permits(&a.network(), &fleet.anchor));
        for s in [sender, receiver] {
            std::fs::remove_file(s.path.unwrap()).unwrap();
        }
    }

    #[test]
    fn direct_grants_require_the_authenticated_source() {
        let pc = "a".repeat(52);
        let other = "b".repeat(52);
        let mut grant = Grant::scoped(
            &person_id(&other),
            MediaKind::Storage,
            allmystuff_graph::GrantRole::Provide,
            Some(format!("{pc}-AB123:folder:projects").into()),
            "Projects",
        );
        assert!(grant_from(&grant, &pc));
        assert!(!grant_from(&grant, &other));
        grant.capability = None;
        assert!(!grant_from(&grant, &pc));
    }

    #[test]
    fn direct_scope_cannot_smuggle_extra_devices_or_a_different_source() {
        let pc = side("a", false);
        let mut fleet = side("b", true);
        assert!(fleet.valid());
        fleet.fleet = false;
        assert!(!fleet.valid());
        fleet.fleet = true;
        fleet.devices.push(fleet.devices[0].clone());
        assert!(!fleet.valid());
        let mut link = Link {
            id: token().unwrap(),
            local: pc.clone(),
            remote: side("b", true),
            dial: true,
        };
        link.remote.devices.push(pc.devices[0].clone());
        assert!(!link.valid(&pc.anchor));
        let directory = json!({"peers":[{"device_id":pc.anchor},{"device_id":format!("{}-AB123",pc.anchor)},{"device_id":"bad"}]});
        assert_eq!(
            directory_matches(Some(&directory), &support_id_from_device(&pc.anchor)),
            HashSet::from([pc.anchor.clone()])
        );
        assert!(directory_matches(None, "000000000").is_empty());
        assert!(serde_json::from_value::<Wire>(json!({"type":"approve","control":true})).is_err());
    }
}

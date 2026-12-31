//! Durable, mutually approved graph connections. Discovery borrows the number
//! directory only. Neither dialled customers nor Support consent are touched.
use super::*;
use allmystuff_cec_protocol::{network_id_for_number, support_id_from_device};
use allmystuff_peer::sharing::{
    grant_from, mesh_inventory, source_inventory, MeshSelection, MAX_DEVICES,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub(super) const CHANNEL: &str = "allmystuff/direct/v1";
#[path = "device_styles.rs"]
mod device_styles;
#[path = "enrollment.rs"]
mod enrollment;
#[path = "incoming.rs"]
mod incoming;
#[path = "direct_privacy.rs"]
mod privacy;
const TTL: u64 = 180;
const PREFIX: &str = "ams-direct-";

pub(super) fn managed(network: &str) -> bool {
    network.starts_with(PREFIX)
}

fn token() -> Result<String, String> {
    let mut bytes = [0_u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

// A connection is bound to the fleet that approved it, even if this
// computer later leaves and joins another fleet. Never send its network id.
fn fleet_key(network: Option<&str>, anchor: &str) -> String {
    allmystuff_peer::sharing::connection_key(network.unwrap_or(anchor))
}

fn valid_selection(grants: &[Grant], source: &str) -> bool {
    use allmystuff_graph::GrantRole::{Both, Consume, Provide};
    let mut ids = HashSet::new();
    grants.len() <= 512
        && grants.iter().all(|g| {
            if !grant_from(g, source) || !ids.insert(&g.id) {
                return false;
            }
            let scope = g
                .capability
                .as_ref()
                .unwrap()
                .as_str()
                .split_once(':')
                .unwrap()
                .1;
            match (g.media, g.role, scope) {
                (MediaKind::Display, Provide, "screen")
                | (MediaKind::Audio, Provide, "system-audio")
                | (MediaKind::Input, Consume, "control")
                | (MediaKind::Clipboard, Both, "clipboard")
                | (MediaKind::Generic, Provide, "terminal") => true,
                (MediaKind::Storage, Provide, s) => s
                    .strip_prefix("folder:")
                    .is_some_and(|id| !id.is_empty() && !id.contains(':')),
                (MediaKind::Generic, Provide, s) => {
                    s.strip_prefix("site:").is_some_and(|id| !id.is_empty())
                }
                _ => false,
            }
        })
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
    format!("person:{}", pubkey_part(key)).into()
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Device {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "allmystuff_protocol::app::read_device_art"
    )]
    art: Option<allmystuff_protocol::app::DeviceArt>,
    key: String,
    label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Side {
    #[serde(default)]
    key: String,
    #[serde(default)]
    revision: u64,
    anchor: String,
    name: String,
    fleet: bool,
    devices: Vec<Device>,
}

impl Side {
    // Old clients may omit the optional artwork when they echo a roster
    // back. Equal revisions still cannot change any participant or name.
    fn same_roster(&self, other: &Self) -> bool {
        self.key == other.key
            && self.anchor == other.anchor
            && self.fleet == other.fleet
            && self.name == other.name
            && self
                .devices
                .iter()
                .map(|d| (&d.key, &d.label))
                .eq(other.devices.iter().map(|d| (&d.key, &d.label)))
    }

    fn recipient(&self) -> Person {
        Person {
            id: person_id(&self.anchor),
            name: self.name.clone(),
        }
    }
    fn audience(&self) -> Vec<NodeId> {
        self.devices
            .iter()
            .map(|d| NodeId::from(d.key.as_str()))
            .collect()
    }

    // Only the admitting manager can advance a roster. A slow replay from
    // another member can never restore an older set of recipients.
    fn merge(&mut self, update: &Self) -> Result<(), String> {
        if update.anchor != self.anchor
            || self.fleet != update.fleet
            || self.key != update.key
            || (update.revision == self.revision && !self.same_roster(update))
        {
            return Err("Connection identity changed".into());
        }
        if update.revision > self.revision {
            *self = update.clone();
        }
        Ok(())
    }

    fn contains(&self, key: &str) -> bool {
        self.devices.iter().any(|d| d.key == pubkey_part(key))
    }

    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.key.len() == 64
            && self.key.bytes().all(|b| b.is_ascii_hexdigit())
            && self.devices.first().is_some_and(|d| d.key == self.anchor)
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
    #[serde(default)]
    privacy: privacy::Privacy,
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
            && self.remote.key != self.local.key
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
    // A browser typed our Connect Number. This is only a request for
    // an invitation, accepted while Add device is listening.
    JoinRequest {
        ticket: String,
        device: String,
        expires: u64,
    },
    DeviceRequest {
        ticket: String,
        name: String,
        device: String,
        expires: u64,
    },
    DeviceReady {
        ticket: String,
        code: String,
    },
    Contact {
        ticket: String,
        token: String,
        device: String,
    },
    Invite {
        ticket: String,
        name: String,
        device: String,
        count: usize,
        fleet: bool,
    },
    // Delivery feedback only. Older clients can still accept without a receipt.
    InviteReceipt {
        ticket: String,
        queued: bool,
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
    PrivateFleet {
        link: Box<Link>,
    },
    Roster {
        side: Side,
        #[serde(default)]
        eligible: Vec<String>,
    },
    Reach {
        id: String,
        ticket: String,
        device: String,
    },
    // Sent only over our own signed fleet to a manager. Never installed
    // as grants on the managing computer.
    MeshInventory {
        entries: Vec<MeshSelection>,
        reply: Option<(String, String, Option<String>)>,
    },
    // A sibling's view of what it serves. Never installed as a permission.
    Inventory {
        id: String,
        grants: Vec<Grant>,
        request: bool,
    },
    CheckLink {
        id: String,
    },
    Edit {
        id: String,
        ticket: String,
        expected: Vec<String>,
        grants: Vec<Grant>,
    },
    Edited {
        id: String,
        ticket: String,
        error: Option<String>,
        grants: Vec<Grant>,
    },
    DeviceStyles {
        changes: device_styles::Styles,
    },
    Incoming {
        changes: incoming::Preferences,
        request: bool,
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
    received: bool,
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
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    incoming: HashMap<String, incoming::Preferences>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    styles: HashMap<String, device_styles::Styles>,
}

#[derive(Default)]
struct State {
    mesh_sources: HashMap<String, Vec<MeshSelection>>,
    saved: Saved,
    pending: Vec<Pending>,
    introductions: enrollment::Introductions,
    notice: String,
    inventories: HashMap<String, HashMap<String, Vec<Grant>>>,
    introducing: HashSet<String>,
    edits: HashMap<(String, String, String), tokio::sync::oneshot::Sender<Result<(), String>>>,
}

pub(super) struct Connections {
    path: Option<PathBuf>,
    inner: Mutex<State>,
    // One ordered stream of complete grant sets. A console share writes
    // several capabilities, and an older set must never overtake a revoke.
    pub(super) publish: tokio::sync::Mutex<()>,
}

enum Installed {
    Routes(Link),
    Appearance(Link),
}

impl Connections {
    pub(super) fn load() -> Self {
        let path =
            allmystuff_protocol::myownmesh_state_dir().map(|d| d.join("sharing-connections.json"));
        let mut saved: Saved = path
            .as_deref()
            .map(crate::persist::load_json)
            .unwrap_or_default();
        // Never resume a legacy whole-fleet transport before checking membership.
        for link in &mut saved.links {
            link.restrict_legacy();
        }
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

    fn add(
        &self,
        link: &Link,
        me: &str,
        shares: Option<&Shares>,
    ) -> Result<Option<Installed>, String> {
        if !link.valid(me) {
            return Err("Invalid connection participants".into());
        }
        let mut st = self.inner.lock();
        if st.saved.retired.contains(&link.id) {
            return Err("Connection was removed".into());
        }
        let mut next = st.saved.clone();
        let mut updated = link.clone();
        let mut departed = vec![];
        let mut appearance_only = false;
        if let Some(current) = next.links.iter_mut().find(|l| l.id == link.id) {
            updated = current.clone();
            updated.local.merge(&link.local)?;
            updated.remote.merge(&link.remote)?;
            updated.privacy.merge(link, current)?;
            if *current == updated {
                return Ok(None);
            }
            if !updated.valid(me) {
                return Err("Invalid membership change".into());
            }
            appearance_only = current.privacy.active == updated.privacy.active
                && current.privacy.ticket == updated.privacy.ticket
                && current.local.same_roster(&updated.local)
                && current.remote.same_roster(&updated.remote);
            departed = current
                .remote
                .devices
                .iter()
                .filter(|d| !updated.remote.contains(&d.key))
                .map(|d| NodeId::from(d.key.as_str()))
                .collect();
            *current = updated.clone();
        } else {
            next.links.push(updated.clone());
        }
        if next.links.iter().any(|l| {
            l.id != updated.id
                && (l.remote.key == updated.remote.key
                    || l.remote
                        .devices
                        .iter()
                        .any(|d| updated.remote.contains(&d.key)))
        }) {
            return Err("Already connected to this fleet".into());
        }
        if appearance_only {
            self.save(&next)?;
            st.saved = next;
            return Ok(Some(Installed::Appearance(updated)));
        }
        if let Some(shares) = shares {
            shares.bind_fleet(
                &updated.remote.recipient(),
                &updated.remote.audience(),
                &departed,
            )?;
        }
        self.save(&next)?;
        st.saved = next;
        if let Some(inventory) = st.inventories.get_mut(&link.id) {
            inventory.retain(|key, _| updated.local.contains(key));
        }
        st.notice.clear();
        Ok(Some(Installed::Routes(updated)))
    }

    // A newly claimed sibling can still be in an older external roster.
    // Preserve the external anchor and its other members. Anchor changes
    // retire the route through direct_remove, never by promoting a sibling.
    fn prune_members(&self, own: &HashSet<String>) -> Result<bool, String> {
        let mut st = self.inner.lock();
        let mut changed = false;
        for entries in st.mesh_sources.values_mut() {
            entries.retain_mut(|entry| {
                let n = entry.nodes.len();
                let kept = crate::shares::external_audience(&entry.person, &mut entry.nodes, own);
                changed |= !kept || n != entry.nodes.len();
                kept
            });
        }
        let mut next = st.saved.clone();
        let mut edited = false;
        for link in &mut next.links {
            if !own.contains(&link.remote.anchor) {
                let n = link.remote.devices.len();
                link.remote.devices.retain(|d| !own.contains(&d.key));
                edited |= n != link.remote.devices.len();
            }
        }
        if edited {
            self.save(&next)?;
            st.saved = next;
        }
        Ok(changed || edited)
    }

    fn remove(&self, id: &str) -> Result<Option<Link>, String> {
        let mut st = self.inner.lock();
        let mut next = st.saved.clone();
        let Some(pos) = next.links.iter().position(|l| l.id == id) else {
            return Ok(None);
        };
        let link = next.links.remove(pos);
        // A channel is only a route. The audience and grants outlive it.
        next.retired.push(id.to_string());
        self.save(&next)?;
        st.saved = next;
        st.inventories.remove(id);
        Ok(Some(link))
    }

    pub(super) fn targets(&self, network: &str) -> Vec<String> {
        self.inner
            .lock()
            .saved
            .links
            .iter()
            .find(|l| l.network() == network && l.privacy.active)
            .map(|l| l.remote.devices.iter().map(|d| d.key.clone()).collect())
            .unwrap_or_default()
    }

    pub(super) fn chat_contacts(
        &self,
        me: &str,
        network: Option<&str>,
    ) -> Vec<(String, String, String)> {
        let key = fleet_key(network, me);
        self.inner
            .lock()
            .saved
            .links
            .iter()
            .filter(|l| l.local.key == key && l.local.contains(me))
            .flat_map(|l| {
                l.remote
                    .devices
                    .iter()
                    .map(|d| (l.id.clone(), l.remote.name.clone(), d.key.clone()))
            })
            .collect()
    }

    fn links(&self) -> Vec<Link> {
        self.inner.lock().saved.links.clone()
    }

    pub(super) fn permits(&self, network: &str, from: &str) -> bool {
        self.inner.lock().saved.links.iter().any(|l| {
            l.privacy.active
                && Some(l.id.as_str()) == network.strip_prefix(PREFIX)
                && l.remote.contains(from)
        })
    }

    fn record_inventory(
        &self,
        network: &str,
        id: &str,
        peer: &str,
        grants: Vec<Grant>,
        answered: Option<(String, Option<String>)>,
    ) -> Option<Link> {
        let mut st = self.inner.lock();
        let link = st
            .saved
            .links
            .iter()
            .find(|l| {
                l.id == id
                    && l.local.contains(peer)
                    && l.local.key == fleet_key(Some(network), peer)
            })?
            .clone();
        if let Some((ticket, error)) = answered {
            let ack = st.edits.remove(&(id.into(), peer.into(), ticket))?;
            let _ = ack.send(error.map_or(Ok(()), Err));
        }
        let inventory = st.inventories.entry(id.into()).or_default();
        inventory.insert(peer.into(), grants);
        Some(link)
    }

    pub(super) fn connected_peer(&self, peer: &str) -> bool {
        self.by_peer(peer).is_some()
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
                    "accepting": r.accepting.is_some(), "received": r.received, "preview": r.preview
                })
            })
            .collect();
        let links: Vec<_> = st
            .saved
            .links
            .iter()
            .map(|l| {
                json!({"id":l.id, "local":l.local, "remote":l.remote,"privateContact":!l.privacy.active,
                "sources":st.inventories.get(&l.id),
                "number":support_id_from_device(&l.remote.anchor)})
            })
            .collect();
        let (devices, requests): (Vec<_>, Vec<_>) = requests
            .into_iter()
            .partition(|p| p["preview"]["intent"].is_string());
        json!({"links":links,"requests":requests,"deviceRequests":devices,"deviceNotice":st.introductions.notice,"contactExpires":st.introductions.expires(now),"notice":st.notice,"meshSources":st.mesh_sources})
    }

    fn take(&self, ticket: &str) -> Option<Pending> {
        let mut st = self.inner.lock();
        let i = st.pending.iter().position(|r| r.ticket == ticket)?;
        Some(st.pending.remove(i))
    }

    fn invite_receipt(
        &self,
        network: &str,
        peer: &str,
        ticket: &str,
        queued: bool,
        now: u64,
    ) -> bool {
        if network != room(peer) {
            return false;
        }
        let mut st = self.inner.lock();
        let Some(i) = st.pending.iter().position(|p| {
            p.matches(peer, ticket, false, now) && !p.received && !p.preview["intent"].is_string()
        }) else {
            return false;
        };
        if queued {
            st.pending[i].received = true;
        } else {
            st.pending.remove(i);
            st.notice = "That device can’t take a request right now. Try an owner or manager’s Connect Number.".into();
        }
        true
    }

    fn queue(&self, p: Pending) -> Result<(), String> {
        let mut st = self.inner.lock();
        st.pending.retain(|r| r.expires > crate::cec::now_secs());
        if st.pending.len() >= 12
            || st
                .pending
                .iter()
                .any(|r| r.ticket == p.ticket || r.peer == p.peer)
            || (!p.preview["intent"].is_string()
                && st.saved.links.iter().any(|l| l.remote.contains(&p.peer)))
        {
            return Err(
                "A request or connection already exists, or the request list is full".into(),
            );
        }
        if p.preview["intent"].is_string() {
            st.introductions.check(&p, crate::cec::now_secs())?;
        } else {
            st.notice.clear();
        }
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

    async fn direct_side(self: &Arc<Self>) -> Result<Side, String> {
        let me = self.direct_me()?;
        let mut devices = vec![Device {
            art: self.public_art(&me),
            key: me.clone(),
            label: label(&self.profile_label().unwrap_or_default()),
        }];
        let current = self.fleet_network_id();
        let fleet = current.is_some();
        if let Some(network) = current.as_deref() {
            if !self.fleet_peer_may_manage(network, &me).await {
                return Err("Only a fleet owner or manager can connect the fleet".into());
            }
            let mut members: Vec<_> = self
                .signed_role_holders(network)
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
                        art: self.public_art(&key),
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
            key: fleet_key(current.as_deref(), &me),
            revision: 1,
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
                        if p.preview["intent"].is_string() {
                            mesh.direct.inner.lock().introductions.notice =
                                "No reply. Keep both devices open and check for updates.".into();
                        } else {
                            mesh.direct.inner.lock().notice = if p.received {
                                "The request expired before you connected. Try again."
                            } else {
                                "No confirmation. Check the number and keep AMS open on both devices."
                            }.into();
                        }
                        mesh.release_intro(&p.peer).await;
                    }
                    mesh.emit_snapshot();
                }
            }
        });
    }

    // The numbered room is just the introduction. Never remove a room
    // belonging to an independent Support dial, or our own listener.
    pub(super) async fn release_intro(self: &Arc<Self>, peer: &str) {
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

    async fn direct_invite(
        self: &Arc<Self>,
        number: &str,
        claim: bool,
        expected: Option<&str>,
    ) -> Result<(), String> {
        let digits = crate::cec::number_digits(number);
        if digits.len() != 9 {
            return Err("Enter a nine-digit Connect Number.".into());
        }
        let local = self.direct_side().await?;
        let fleet = local.fleet;
        if support_id_from_device(&local.anchor) == digits {
            return Err("Enter the other device’s Connect Number.".into());
        }
        self.cec_online().await?;
        // A one-use introduction already provided the authenticated peer. Never
        // substitute another device whose display number happens to match.
        let peer = if let Some(id) = expected {
            if !claim || support_id_from_device(id) != digits {
                return Err("That contact no longer matches the selected number.".into());
            }
            id.to_owned()
        } else {
            let area = allmystuff_cec_protocol::HELP_NETWORK_ID.to_string();
            let response = self
                .client
                .request(&Request::PeersList { network: area })
                .await
                .map_err(|e| e.to_string())?;
            let keys = directory_matches(response.data.as_ref(), &digits);
            if keys.is_empty() {
                return Err(
                    "Connect Number not found. Ask them to open Support and check their number."
                        .into(),
                );
            }
            if keys.len() != 1 {
                return Err(
                    "More than one online device has that Connect Number. Try again later.".into(),
                );
            }
            keys.into_iter().next().unwrap()
        };
        if local.contains(&peer) || self.sender_may_control(&peer) {
            return Err("That device is already in your fleet".into());
        }
        if !claim && self.direct.by_peer(&peer).is_some() {
            return Err("Already connected to this fleet".into());
        }
        let ticket = token()?;
        let msg = if claim {
            Wire::DeviceRequest {
                ticket: ticket.clone(),
                name: local.name.clone(),
                device: local.devices[0].label.clone(),
                expires: crate::cec::now_secs() + TTL,
            }
        } else {
            Wire::Invite {
                ticket: ticket.clone(),
                name: local.name.clone(),
                device: local.devices[0].label.clone(),
                count: 1,
                fleet,
            }
        };
        let mut preview =
            json!({"name":crate::cec::grouped_number(&digits), "fleet":fleet,"count":1});
        if claim {
            preview["intent"] = json!("claim");
        }
        self.direct.queue(Pending {
            peer: peer.clone(),
            ticket: ticket.clone(),
            inbound: false,
            expires: crate::cec::now_secs() + TTL,
            preview,
            local: Some(local),
            accepting: None,
            received: false,
        })?;
        self.direct_expiry(ticket.clone());
        self.emit_snapshot();
        let res = self.send_intro(&digits, &peer, &msg).await;
        if res.is_err() {
            self.direct.take(&ticket);
            self.release_intro(&peer).await;
            self.emit_snapshot();
        }
        res
    }

    async fn send_intro(
        self: &Arc<Self>,
        digits: &str,
        peer: &str,
        msg: &Wire,
    ) -> Result<(), String> {
        let (network, config) = crate::cec::session_network_config(digits);

        self.cec_join_silent(&network, config).await?;
        let r = self
            .client
            .request(&Request::NetworkConnectPeer {
                network: network.clone(),
                peer: peer.to_owned(),
                pin: false,
                wait_ms: 0,
            })
            .await
            .map_err(|e| e.to_string())?;
        if !r.ok {
            return Err(r.error.unwrap_or_else(|| "Connection unavailable".into()));
        }
        self.direct_send(&network, peer, msg).await
    }

    pub async fn direct_action(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let action = args["action"].as_str().unwrap_or("");
        let ticket = args["ticket"].as_str().unwrap_or("");
        match action {
            "device_requests" => {
                return Ok(self.direct.fleet_invitations(crate::cec::now_secs()));
            }
            "create_contact" => return self.create_contact().await,
            "request_contact" => self.request_contact(&args["file"]).await?,
            "cancel_contact" => self.direct.inner.lock().introductions.cancel(),
            "join_device" => self.approve_device(ticket).await?,
            "invite" | "request_claim" => {
                let contact = self.direct.introduced_peer(args["contact"].as_str())?;
                self.direct_invite(
                    args["number"].as_str().unwrap_or(""),
                    action == "request_claim",
                    contact.as_deref(),
                )
                .await?
            }
            "accept" => {
                let local = self.direct_side().await?;
                let network = room(&local.anchor);
                let id = token()?;
                let peer = {
                    let mut st = self.direct.inner.lock();
                    let p = st
                        .pending
                        .iter_mut()
                        .find(|p| {
                            p.ticket == ticket
                                && !p.preview["intent"].is_string()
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
                    side: local.endpoint(),
                };
                if let Err(e) = self.direct_send(&network, &peer, &msg).await {
                    self.direct.take(ticket);
                    self.emit_snapshot();
                    return Err(e);
                }
            }
            "decline" | "decline_device" => {
                let p = if action == "decline_device" {
                    self.direct
                        .take_device(ticket, "claim", None, crate::cec::now_secs())
                } else {
                    self.direct.take(ticket)
                }
                .ok_or("That request has expired")?;
                if p.preview["intent"] == "contact" {
                    // The headless sender has already closed the introduction.
                    // Dismissing it only clears this coordinator's inbox.
                    self.emit_snapshot();
                    return Ok(self.direct.snapshot());
                }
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
            "replace" => {
                let id = args["id"].as_str().unwrap_or("");
                let source = pubkey_part(args["source"].as_str().unwrap_or(""));
                let grants = serde_json::from_value(args["grants"].clone())
                    .map_err(|_| "Invalid resources")?;
                let expected = serde_json::from_value(args["expected"].clone())
                    .map_err(|_| "Missing previous selection")?;
                self.direct_edit(id, source, expected, grants).await?;
            }
            "device_style" => return self.change_style(args).await,
            "dismiss" | "restore" => {
                let items = serde_json::from_value(args["items"].clone())
                    .map_err(|_| "Choose received items")?;
                self.change_incoming(items, action == "dismiss")?;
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
        if self.direct.remove(&link.id)?.is_none() {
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
            if let Some(fleet) = self
                .fleet_network_id()
                .filter(|n| fleet_key(Some(n), &link.local.anchor) == link.local.key)
            {
                for d in link.local.devices.iter().skip(1) {
                    self.direct_background(fleet.clone(), d.key.clone(), msg.clone())
                }
            }
        }
        self.direct_leave(network).await;
        self.mesh_inventory_changed().await;
        Ok(())
    }

    async fn direct_start(self: &Arc<Self>, link: &Link) -> Result<(), String> {
        let network = link.network();
        if !link.privacy.active {
            if self.state.lock().networks.contains(&network) {
                self.direct_leave(network).await;
            }
            return Ok(());
        }
        if link.privacy.ticket.is_some() {
            self.start_introduction(link);
        }
        if !self.state.lock().networks.contains(&network) {
            let config = json!({"id":network,"network_id":network,"label":"Direct connection","kind":"silent",
                "auto_approve":true,"signaling":{"strategy":"nostr","mdns":true}});
            self.cec_join_silent(&network, config).await?;
        }
        if !self.direct.permits(&network, &link.remote.anchor) {
            return Ok(());
        }
        for d in &link.remote.devices {
            if link.dial || link.privacy.ticket.is_some() {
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
        if let Some(fleet) = self.fleet_network_id() {
            let me = self.direct_me()?;
            for d in &link.local.devices {
                if d.key != me {
                    self.direct_inventory(link, &fleet, &d.key, true);
                    // A sibling's archive may have arrived before this link
                    // was approved here. Resume after both scopes are known.
                    self.chat_flush(d.key.clone());
                }
            }
        }
        if link.local.anchor == self.direct_me()? {
            self.publish_local_link(link);
        }
        Ok(())
    }

    fn publish_local_link(&self, link: &Link) {
        if link.local.fleet && self.direct_me().as_deref() == Ok(&link.local.anchor) {
            if let Some(fleet) = self
                .fleet_network_id()
                .filter(|n| fleet_key(Some(n), &link.local.anchor) == link.local.key)
            {
                for d in link.local.devices.iter().skip(1) {
                    self.direct_background(
                        fleet.clone(),
                        d.key.clone(),
                        Wire::PrivateFleet {
                            link: Box::new(link.for_member(&d.key)),
                        },
                    );
                }
            }
        }
    }

    async fn direct_install(self: &Arc<Self>, mut link: Link) -> Result<(), String> {
        let me = self.direct_me()?;
        link.prepare(&me)?;
        if link.local.key != fleet_key(self.fleet_network_id().as_deref(), &me) {
            return Err("The local fleet changed. Connect again.".into());
        }
        if link
            .remote
            .devices
            .iter()
            .any(|d| self.sender_may_control(&d.key))
        {
            return Err("That device is already in your fleet".into());
        }
        if let Some(change) = self.direct.add(&link, &me, Some(&self.shares))? {
            self.emit_snapshot();
            match change {
                Installed::Routes(link) => self.direct_start(&link).await?,
                Installed::Appearance(link) if link.local.anchor == me => {
                    // A color change must not reconnect a live session or
                    // replay inventories. Send the normal roster update only.
                    let network = link.network();
                    for d in &link.remote.devices {
                        self.direct_background(
                            network.clone(),
                            d.key.clone(),
                            link.roster_for(&d.key),
                        );
                    }
                    self.publish_local_link(&link);
                }
                Installed::Appearance(_) => {}
            }
        }
        Ok(())
    }

    // Reconcile on signed membership changes, not on online/offline churn.
    // Never silently transfer a connection to a different fleet.
    pub(super) fn direct_membership_changed(self: &Arc<Self>) {
        let mesh = self.clone();
        crate::spawn(async move {
            mesh.direct_refresh().await;
            let fleet = mesh.fleet_siblings();
            mesh.direct
                .inner
                .lock()
                .mesh_sources
                .retain(|peer, _| fleet.iter().any(|n| same_node(peer, n.as_str())));
            // Tell each source about additions and removals even when the
            // original invitation is old and neither endpoint reconnects.
            for r in mesh.shares.snapshots() {
                if r.in_grants.is_empty() {
                    continue;
                }
                let Some(peer) = r.person.id.as_str().strip_prefix("person:") else {
                    continue;
                };
                if mesh.direct.connected_peer(peer) || !valid_key(peer) {
                    continue;
                }
                let grants = mesh
                    .shares
                    .selection_for(peer)
                    .map(|s| s.out_grants)
                    .unwrap_or_default();
                let msg = ControlMessage::Share(ShareControl::Accept {
                    grants,
                    fleet: if mesh.shares.device_only(peer) {
                        vec![]
                    } else {
                        fleet.clone()
                    },
                });
                let _ = mesh.send_control(peer, &msg).await;
            }
        });
    }

    // Same trust inputs as sender_may_control. Never prune based on an
    // advertised owner, a display label, or an external management grant.
    fn share_members(&self) -> HashSet<String> {
        let mut own: HashSet<_> = self
            .fleet_siblings()
            .into_iter()
            .map(|id| id.to_string())
            .collect();
        for id in [self.local_node_id(), self.ownership.owner()]
            .into_iter()
            .flatten()
        {
            own.insert(pubkey_part(&id).to_owned());
        }
        own
    }

    pub(super) fn reconcile_share_membership(&self) {
        let own = self.share_members();
        let mut changed = false;
        for result in [
            self.shares
                .scope_share_policies(&self.ownership.fleet_display_id()),
            self.shares.remove_self_shares(&own),
            self.direct.prune_members(&own),
        ] {
            match result {
                Ok(edited) => changed |= edited,
                Err(err) => tracing::warn!("Cannot reconcile fleet shares: {err}"),
            }
        }
        if changed {
            self.emit_snapshot();
        }
    }

    async fn direct_refresh(self: &Arc<Self>) {
        self.reconcile_share_membership();
        let Ok(me) = self.direct_me() else { return };
        let links = self.direct.links();
        if links.is_empty() {
            return;
        }
        let network = self.fleet_network_id();
        let signed = if let Some(n) = &network {
            self.signed_role_holders(n).await
        } else {
            HashSet::new()
        };
        let local = if links.iter().any(|l| l.local.anchor == me) {
            self.direct_side().await.ok()
        } else {
            None
        };
        for mut link in links {
            let manager = link.local.anchor == me;
            if self.sender_may_control(&link.remote.anchor)
                || signed.contains(&link.remote.anchor)
                || link.local.key != fleet_key(network.as_deref(), &link.local.anchor)
                || (!signed.is_empty()
                    && (!signed.contains(&me) || !signed.contains(&link.local.anchor)))
            {
                if let Err(e) = self.direct_remove(&link, manager).await {
                    tracing::warn!("Sharing detach: {e}");
                }
                continue;
            }
            if !manager {
                continue;
            }
            let Some(mut side) = local.clone() else {
                continue;
            };
            if side.key != link.local.key
                || (side.devices.iter().map(|d| (&d.key, &d.art)).eq(link
                    .local
                    .devices
                    .iter()
                    .map(|d| (&d.key, &d.art)))
                    && side.name == link.local.name)
            {
                continue;
            }
            side.revision = link.local.revision.saturating_add(1);
            link.local = side;
            if let Err(e) = self.direct_install(link).await {
                tracing::warn!("Sharing membership: {e}");
            }
        }
    }

    pub(super) async fn direct_restore(self: &Arc<Self>) {
        let Ok(me) = self.direct_me() else { return };
        // Upgrade old links before publishing to our fleet or resuming any routes.
        {
            let mut st = self.direct.inner.lock();
            let mut next = st.saved.clone();
            for l in &mut next.links {
                if l.local.anchor == me && l.prepare(&me).is_err() {
                    return;
                }
            }
            if !next.links.is_empty() {
                if let Err(e) = self.direct.save(&next) {
                    tracing::warn!("Cannot save private connections: {e}");
                    return;
                }
                st.saved = next;
            }
        }
        self.direct_refresh().await;
        for l in self.direct.links() {
            if l.valid(&me)
                && !l
                    .remote
                    .devices
                    .iter()
                    .any(|d| self.sender_may_control(&d.key))
            {
                if let Err(e) =
                    self.shares
                        .bind_fleet(&l.remote.recipient(), &l.remote.audience(), &[])
                {
                    tracing::warn!("Cannot restore fleet sharing permissions: {e}");
                    continue;
                }
                if let Err(e) = self.direct_start(&l).await {
                    tracing::warn!("Sharing restore: {e}")
                }
            }
        }
    }

    // Only the remote roster already bound to this connection may extend
    // a bridge identity. A display name or an advertised owner cannot do it.
    pub(super) fn manager_recipients(&self, peer: &str) -> Vec<String> {
        self.direct
            .by_peer(peer)
            .map(|l| l.remote.devices.into_iter().map(|d| d.key).collect())
            .unwrap_or_else(|| vec![peer.into()])
    }

    pub(super) async fn publish_retired_shares(&self, retired: Vec<crate::shares::ShareSnapshot>) {
        self.mesh_inventory_changed().await;
        for row in retired {
            if let Some(link) = row
                .nodes
                .iter()
                .find_map(|n| self.direct.by_peer(n.as_str()))
            {
                self.direct_changed(&link).await;
            }
            for node in row.nodes {
                if !self.direct.connected_peer(node.as_str()) {
                    let _ = self.send_share_invite(&row.person, &node).await;
                }
            }
        }
    }

    pub(super) fn fleet_services_ready(self: &Arc<Self>, network: &str, peer: &str) {
        let peer = pubkey_part(peer);
        self.chat_peer_ready(network, peer);
        if self.direct_me().is_ok_and(|me| me != peer) {
            self.sync_incoming(network, peer);
            self.sync_manager_retirements(network, peer);
        }
    }

    pub(super) async fn direct_peer_ready(self: &Arc<Self>, network: &str, peer: &str) {
        if self.is_fleet_network(network) {
            self.fleet_services_ready(network, peer);
        } else {
            self.chat_peer_ready(network, peer);
        }
        if managed(network) {
            if self.direct.permits(network, peer) {
                if let Some(link) = self.direct.by_peer(peer) {
                    if self.direct_me().as_deref() == Ok(&link.local.anchor) {
                        self.direct_background(
                            network.into(),
                            pubkey_part(peer).into(),
                            link.roster_for(peer),
                        );
                    }
                }
                self.send_presence_to_on_network(peer, network).await;
                self.direct_publish(network, peer).await;
            }
        } else if self.is_fleet_network(network) {
            let Ok(me) = self.direct_me() else { return };
            if self.fleet_peer_may_manage(network, peer).await {
                self.send_mesh_inventory(network, peer, None);
            }
            for link in self.direct.links() {
                if !link.local.fleet
                    || !link.local.contains(peer)
                    || link.local.key != fleet_key(Some(network), &me)
                {
                    continue;
                }
                self.direct_inventory(&link, network, peer, true);
                if same_node(&link.local.anchor, peer) {
                    self.direct_background(
                        network.into(),
                        pubkey_part(peer).into(),
                        Wire::CheckLink {
                            id: link.id.clone(),
                        },
                    );
                }
                if link.local.anchor == me {
                    self.direct_background(
                        network.into(),
                        pubkey_part(peer).into(),
                        Wire::PrivateFleet {
                            link: Box::new(link.for_member(peer)),
                        },
                    );
                }
            }
        } else if !crate::cec::is_cec_network(network) && self.direct.by_peer(peer).is_none() {
            // Offer a full snapshot on reconnect, including a pending empty
            // selection. Only the original peer can attest its fleet.
            if let Some(person) = self.shares.publisher_for(peer) {
                let _ = self.send_share_invite(&person, &NodeId::from(peer)).await;
            }
        }
    }

    async fn direct_publish(&self, network: &str, peer: &str) {
        let _order = self.direct.publish.lock().await;
        if !self.direct.permits(network, peer) {
            return;
        }
        let Some(link) = self.direct.by_peer(peer) else {
            return;
        };
        let grants = self.shares.out_grants_for(&person_id(&link.remote.anchor));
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

    fn direct_inventory(&self, link: &Link, network: &str, peer: &str, request: bool) {
        if link.local.key != fleet_key(Some(network), &link.local.anchor) {
            return;
        }
        let grants = self.shares.out_grants_for(&person_id(&link.remote.anchor));
        self.direct_background(
            network.into(),
            pubkey_part(peer).into(),
            Wire::Inventory {
                id: link.id.clone(),
                grants,
                request,
            },
        );
    }

    // All writes, including delegated edits, commit on the source. A stale
    // editor is never allowed to silently overwrite a simultaneous change.
    async fn direct_edit(
        self: &Arc<Self>,
        id: &str,
        source: &str,
        expected: Vec<String>,
        grants: Vec<Grant>,
    ) -> Result<(), String> {
        let me = self.direct_me()?;
        let mesh = id.strip_prefix("mesh:").filter(|peer| valid_key(peer));
        let link = self
            .direct
            .links()
            .into_iter()
            .find(|l| l.id == id && l.local.contains(source));
        if link.is_none() && mesh.is_none() {
            return Err("The recipient has changed. Review sharing again.".into());
        }
        if source == me {
            if let Some(link) = link {
                return self.direct_replace(&link, expected, grants).await;
            }
            return self.mesh_replace(mesh.unwrap(), expected, grants).await;
        }
        let network = self
            .fleet_network_id()
            .ok_or("Source must belong to this fleet")?;
        if !self.fleet_peer_may_manage(&network, &me).await
            || link
                .as_ref()
                .is_some_and(|l| l.local.key != fleet_key(Some(&network), &me))
            || !self.sender_may_control(source)
        {
            return Err("Only a fleet owner or manager can edit another device’s shares".into());
        }
        let ticket = token()?;
        let key = (id.to_owned(), source.to_owned(), ticket.clone());
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.direct.inner.lock().edits.insert(key.clone(), tx);
        let edit = Wire::Edit {
            id: id.to_owned(),
            ticket,
            expected,
            grants,
        };
        let result = tokio::time::timeout(Duration::from_secs(15), async {
            self.direct_send(&network, source, &edit).await?;
            rx.await.map_err(|_| "Source disconnected")?
        })
        .await;
        self.direct.inner.lock().edits.remove(&key);
        result.unwrap_or_else(|_| {
            Err(
                "Source did not confirm. Check that it’s online and running an updated AllMyStuff."
                    .into(),
            )
        })
    }

    fn save_selection(
        &self,
        person: Person,
        nodes: Vec<NodeId>,
        me: &str,
        expected: Vec<String>,
        grants: Vec<Grant>,
    ) -> Result<(), String> {
        // Existing scopes can be preserved verbatim or removed. A manager
        // cannot create an arbitrary broad permission through this path.
        let previous = self.shares.out_grants_for(&person.id);
        let added: Vec<_> = grants
            .iter()
            .filter(|g| !previous.contains(g))
            .cloned()
            .collect();
        let mut ids = HashSet::new();
        if !valid_selection(&added, me)
            || grants.len() > 512
            || !grants.iter().all(|g| ids.insert(&g.id))
        {
            return Err("Invalid resources for this device".into());
        }
        if nodes.len() == 1 && self.limited_peer(nodes[0].as_str()) {
            self.shares
                .save_selection(&person, &nodes, expected, grants, true)
        } else {
            self.shares.set_selection(&person, &nodes, expected, grants)
        }
    }

    fn send_mesh_inventory(
        &self,
        network: &str,
        peer: &str,
        reply: Option<(String, String, Option<String>)>,
    ) {
        let entries = self
            .shares
            .snapshots()
            .into_iter()
            .filter(|r| {
                !r.out_grants.is_empty()
                    && r.nodes
                        .first()
                        .is_some_and(|n| self.direct.by_peer(n.as_str()).is_none())
            })
            .map(|r| MeshSelection {
                person: r.person,
                nodes: r.nodes,
                grants: r.out_grants,
            })
            .collect();
        self.direct_background(
            network.into(),
            pubkey_part(peer).into(),
            Wire::MeshInventory { entries, reply },
        );
    }

    pub(super) async fn mesh_inventory_changed(&self) {
        if let Some(network) = self.fleet_network_id() {
            for n in self.fleet_siblings() {
                if self.fleet_peer_may_manage(&network, n.as_str()).await {
                    self.send_mesh_inventory(&network, n.as_str(), None)
                }
            }
        }
    }

    async fn mesh_replace(
        &self,
        peer: &str,
        expected: Vec<String>,
        grants: Vec<Grant>,
    ) -> Result<(), String> {
        let me = self.direct_me()?;
        if !valid_key(peer) || self.sender_may_control(peer) {
            return Err("Choose another fleet".into());
        }
        let node = NodeId::from(peer);
        let target = self.peer_person(&node, None);
        let (person, nodes) = {
            let st = self.direct.inner.lock();
            if st.saved.links.iter().any(|l| l.remote.contains(peer)) {
                return Err("The route changed. Review this fleet again.".into());
            }
            let (person, nodes) = if self.limited_peer(peer) {
                (target, vec![node])
            } else {
                match self.shares.selection_for(peer) {
                    Some(r) => (r.person, r.nodes),
                    None => (target, vec![node]),
                }
            };
            self.save_selection(person.clone(), nodes.clone(), &me, expected, grants)?;
            (person, nodes)
        };
        self.emit_snapshot();
        self.mesh_inventory_changed().await;
        // The disk commit is authoritative even while offline. Reconnect
        // republishes it. Order complete snapshots against other edits.
        for n in nodes {
            let _ = self.send_share_invite(&person, &n).await;
        }
        Ok(())
    }

    async fn direct_replace(
        self: &Arc<Self>,
        link: &Link,
        expected: Vec<String>,
        grants: Vec<Grant>,
    ) -> Result<(), String> {
        let me = self.direct_me()?;
        if link
            .remote
            .devices
            .iter()
            .any(|d| self.sender_may_control(&d.key))
        {
            return Err("That device is already in your fleet".into());
        }
        let contact = !link.privacy.active && grants.iter().any(|g| !expected.contains(&g.id));
        {
            let state = self.direct.inner.lock();
            if !state.saved.links.contains(link) {
                return Err("Connection changed. Reopen this share.".into());
            }
            self.save_selection(
                link.remote.recipient(),
                link.remote.audience(),
                &me,
                expected,
                grants,
            )?;
        }
        if contact {
            self.reach_direct(&link.id).await?;
        }
        self.direct_changed(link).await;
        Ok(())
    }

    async fn direct_changed(&self, link: &Link) {
        self.emit_snapshot();
        if let (Some(fleet), Ok(me)) = (self.fleet_network_id(), self.direct_me()) {
            for d in &link.local.devices {
                if d.key != me {
                    self.direct_inventory(link, &fleet, &d.key, false);
                }
            }
        }
        let network = link.network();
        for d in &link.remote.devices {
            self.direct_publish(&network, &d.key).await;
            self.send_presence_to_on_network(&d.key, &network).await;
        }
    }

    // Individual edits from the device drawer target the same fleet selection.
    pub(super) async fn direct_grant(
        self: &Arc<Self>,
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
        if person.id != person_id(peer)
            && person.id.as_str() != format!("direct:{}", pubkey_part(peer))
        {
            return Err("The recipient does not match the connection".into());
        }
        let mut grants = self.shares.out_grants_for(&person_id(&link.remote.anchor));
        let expected = grants.iter().map(|g| g.id.clone()).collect();
        if let Some(g) = grant {
            grants.retain(|old| old.id != g.id);
            grants.push(g);
        } else {
            grants.retain(|old| revoke.is_some_and(|id| old.id != id));
        }
        self.direct_replace(&link, expected, grants).await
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
            Wire::JoinRequest {
                ticket,
                device,
                expires,
            } if network == room(me)
                && valid_id(&ticket)
                && expires > now
                && expires <= now + TTL + 30 =>
            {
                if self.phone_pairing.lock().is_some() && !self.ownership.claimable() {
                    self.queue_device(
                        peer,
                        ticket,
                        json!({"intent":"ask","name":label(&device),"device":label(&device)}),
                        expires.min(now + TTL),
                    );
                } else {
                    self.direct_background(
                        network.to_owned(),
                        peer.into(),
                        Wire::Decline { ticket },
                    );
                }
            }
            Wire::DeviceRequest {
                ticket,
                name,
                device,
                expires,
            } if network == room(me)
                && valid_id(&ticket)
                && expires > now
                && expires <= now + TTL + 30 =>
            {
                if self.ownership.in_fleet() || self.ownership.claimable() {
                    self.direct_background(
                        network.to_owned(),
                        peer.into(),
                        Wire::Decline { ticket },
                    );
                } else {
                    self.queue_device(
                        peer,
                        ticket,
                        json!({"intent":"claim","name":label(&name),"device":label(&device)}),
                        expires.min(now + TTL),
                    );
                }
            }
            Wire::Contact {
                ticket,
                token,
                device,
            } if network == room(me) && valid_id(&ticket) => {
                if !self.direct.inner.lock().introductions.consume(&token, now) {
                    return Ok(());
                }
                self.queue_device(
                    peer,
                    ticket,
                    json!({"intent":"contact","name":label(&device),"device":label(&device)}),
                    now + TTL,
                );
            }
            Wire::DeviceReady { ticket, code } if network == room(peer) => {
                self.complete_device(peer, &ticket, code, now).await;
            }
            Wire::Invite {
                ticket,
                name,
                device,
                count,
                fleet,
            } if network == room(me)
                && valid_id(&ticket)
                && (1..=MAX_DEVICES).contains(&count)
                && (fleet || count == 1) =>
            {
                let can_review = !self.sender_may_control(peer)
                    && match self.fleet_network_id() {
                        Some(id) => self.fleet_peer_may_manage(&id, me).await,
                        None => true,
                    };
                let p = Pending {
                    peer: peer.into(),
                    ticket: ticket.clone(),
                    expires: now + TTL,
                    inbound: true,
                    local: None,
                    accepting: None,
                    received: false,
                    preview: json!({"name":label(&name),"device":label(&device),"fleet":fleet,"count":count}),
                };
                let queued = if can_review && self.direct.queue(p).is_ok() {
                    self.direct_expiry(ticket.clone());
                    self.emit_snapshot();
                    true
                } else {
                    // A repeated delivery must not replace the original prompt or extend its lifetime.
                    self.direct.inner.lock().pending.iter().any(|p| {
                        p.matches(peer, &ticket, true, now) && !p.preview["intent"].is_string()
                    })
                };
                self.direct_background(
                    network.into(),
                    peer.into(),
                    Wire::InviteReceipt { ticket, queued },
                );
            }
            Wire::InviteReceipt { ticket, queued } => {
                if !self
                    .direct
                    .invite_receipt(network, peer, &ticket, queued, now)
                {
                    return Ok(());
                }
                if !queued {
                    self.release_intro(peer).await;
                }
                self.emit_snapshot();
            }
            Wire::Accept { ticket, id, side } if network == room(peer) && valid_id(&id) => {
                let Some(link) = self.direct.finish(me, peer, &ticket, &id, side, false, now)
                else {
                    return Ok(());
                };
                let msg = Wire::Confirm {
                    ticket,
                    id,
                    side: link.local.endpoint(),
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
                        if p.preview["intent"].is_string() {
                            self.direct.inner.lock().introductions.notice =
                                "The device declined or is unavailable.".into();
                        } else {
                            self.direct.inner.lock().notice = "Connection request declined.".into();
                        }
                        self.release_intro(peer).await;
                    }
                    self.emit_snapshot();
                }
            }
            Wire::PrivateFleet { link }
                if self.is_fleet_network(network)
                    && link.local.anchor == peer
                    && peer != me
                    && link.valid_contact()
                    && link.local.fleet
                    && link.local.key == fleet_key(Some(network), me)
                    && link.valid(me) =>
            {
                if !self.fleet_peer_may_manage(network, peer).await {
                    return Ok(());
                }
                let signed = self.signed_role_holders(network).await;
                if link.local.devices.iter().all(|d| signed.contains(&d.key)) {
                    self.direct_install(*link).await?;
                }
            }
            Wire::Roster { side, eligible }
                if managed(network) && side.anchor == peer && side.valid() =>
            {
                if let Some(mut link) = self.direct.by_peer(peer) {
                    if link.network() != network || link.remote.anchor != peer {
                        return Ok(());
                    }
                    if link.privacy.ticket.is_some() {
                        // An authenticated reply on this link confirms admission.
                        self.direct.inner.lock().introducing.remove(&link.id);
                    } else if link.receive_roster(me, side, eligible) {
                        self.direct_install(link).await?;
                    }
                }
            }
            Wire::Reach { id, ticket, device }
                if network == room(me) && valid_id(&id) && valid_id(&ticket) =>
            {
                if let Some(mut link) = self
                    .direct
                    .links()
                    .into_iter()
                    .find(|l| l.id == id && l.local.anchor == me)
                {
                    if !self.sender_may_control(peer) && link.introduce(peer, &ticket, &device) {
                        self.direct_install(link).await?;
                    }
                }
            }
            Wire::CheckLink { id }
                if self.is_fleet_network(network)
                    && self.direct.inner.lock().saved.retired.contains(&id) =>
            {
                self.direct_background(network.into(), peer.into(), Wire::Remove { id });
            }
            Wire::DeviceStyles { changes } => self.receive_styles(network, peer, changes).await?,
            Wire::Incoming { changes, request } => {
                self.receive_incoming(network, peer, changes, request)?;
            }
            Wire::MeshInventory { mut entries, reply }
                if self.is_fleet_network(network)
                    && self.sender_may_control(peer)
                    && self.fleet_peer_may_manage(network, me).await
                    && mesh_inventory(&entries, peer) =>
            {
                let own = self.share_members();
                entries.retain_mut(|entry| {
                    crate::shares::external_audience(&entry.person, &mut entry.nodes, &own)
                });
                {
                    let mut st = self.direct.inner.lock();
                    if let Some((id, ticket, error)) = reply {
                        let Some(ack) = st.edits.remove(&(id, peer.into(), ticket)) else {
                            return Ok(());
                        };
                        let _ = ack.send(error.map_or(Ok(()), Err));
                    }
                    st.mesh_sources.insert(peer.into(), entries);
                }
                self.emit_snapshot();
            }
            Wire::Edit {
                id,
                ticket,
                expected,
                grants,
            } if self.is_fleet_network(network) && valid_id(&ticket) => {
                if let Some(key) = id.strip_prefix("mesh:") {
                    if self.fleet_peer_may_manage(network, peer).await {
                        let error = self.mesh_replace(key, expected, grants).await.err();
                        self.send_mesh_inventory(network, peer, Some((id, ticket, error)));
                    }
                    return Ok(());
                }
                let Some(link) = self.direct.links().into_iter().find(|l| {
                    l.id == id
                        && l.local.contains(peer)
                        && l.local.key == fleet_key(Some(network), me)
                }) else {
                    return Ok(());
                };
                if !self.fleet_peer_may_manage(network, peer).await {
                    return Ok(());
                }
                let error = self.direct_replace(&link, expected, grants).await.err();
                let grants = self.shares.out_grants_for(&person_id(&link.remote.anchor));
                self.direct_background(
                    network.into(),
                    peer.into(),
                    Wire::Edited {
                        id,
                        ticket,
                        error,
                        grants,
                    },
                );
            }
            Wire::Inventory {
                id,
                grants,
                request,
            } if self.is_fleet_network(network) && source_inventory(&grants, peer) => {
                if let Some(link) = self
                    .direct
                    .record_inventory(network, &id, peer, grants, None)
                {
                    if request {
                        self.direct_inventory(&link, network, peer, false);
                    }
                    self.emit_snapshot();
                }
            }
            Wire::Edited {
                id,
                ticket,
                error,
                grants,
            } if self.is_fleet_network(network) && source_inventory(&grants, peer) => {
                let recorded =
                    self.direct
                        .record_inventory(network, &id, peer, grants, Some((ticket, error)));
                if recorded.is_some() {
                    self.emit_snapshot();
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
                if managed(network)
                    && !self.sender_may_control(peer)
                    && grants.iter().all(|g| grant_from(g, peer)) =>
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

pub(super) fn valid_key(key: &str) -> bool {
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
        if p.preview["intent"].is_string()
            || remote.anchor != peer
            || !valid_id(id)
            || (inbound
                && (p.accepting.as_deref() != Some(id)
                    || p.preview["fleet"] != remote.fleet
                    || p.preview["count"] != remote.devices.len()))
        {
            return None;
        }
        let mut link = Link {
            id: id.into(),
            privacy: Default::default(),
            local: p.local.clone()?,
            remote,
            dial: !inbound,
        };
        if link.prepare(me).is_err()
            || st.saved.retired.contains(&link.id)
            || st.saved.links.iter().any(|l| {
                l.id == link.id
                    || l.remote.key == link.remote.key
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
            art: None,
            key: anchor.clone(),
            label: "Desktop".into(),
        }];
        if fleet {
            devices.push(Device {
                art: None,
                key: "c".repeat(52),
                label: "Laptop".into(),
            });
        }
        Side {
            key: fleet_key(None, &anchor),
            revision: 1,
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
    fn fleet_receipts_only_update_the_live_outgoing_invite() {
        let state = store();
        let now = crate::cec::now_secs();
        let peer = "b".repeat(52);
        let network = room(&peer);
        let ticket = token().unwrap();
        let request = Pending {
            peer: peer.clone(),
            ticket: ticket.clone(),
            expires: now + TTL,
            local: None,
            accepting: None,
            inbound: false,
            received: false,
            preview: json!({"fleet":true,"count":2}),
        };
        let receipt = json!({"type":"invite_receipt","ticket":ticket,"queued":true});
        let wire: Wire = serde_json::from_value(receipt.clone()).unwrap();
        assert_eq!(serde_json::to_value(wire).unwrap(), receipt);
        state.queue(request.clone()).unwrap();
        assert!(!state.invite_receipt("wrong-room", &peer, &ticket, true, now));
        assert!(!state.invite_receipt(&network, &peer, "wrong", true, now));
        assert!(!state.invite_receipt(&network, &peer, &ticket, true, now + TTL));
        assert_eq!(state.snapshot()["requests"][0]["received"], false);
        assert!(state.invite_receipt(&network, &peer, &ticket, true, now));
        assert!(!state.invite_receipt(&network, &peer, &ticket, false, now));
        assert_eq!(state.snapshot()["requests"][0]["received"], true);
        assert_eq!(state.snapshot()["links"], json!([]));
        state.take(&ticket);
        state
            .queue(Pending {
                inbound: true,
                ..request.clone()
            })
            .unwrap();
        assert!(!state.invite_receipt(&network, &peer, &ticket, false, now));
        state.take(&ticket);
        state
            .queue(Pending {
                preview: json!({"intent":"claim"}),
                ..request.clone()
            })
            .unwrap();
        assert!(!state.invite_receipt(&network, &peer, &ticket, false, now));
        state.take(&ticket);
        state.queue(request).unwrap();
        assert!(state.invite_receipt(&network, &peer, &ticket, false, now));
        assert_eq!(state.snapshot()["requests"], json!([]));
        assert!(!state.snapshot()["notice"].as_str().unwrap().is_empty());
    }

    #[test]
    fn introductions_cannot_cross_into_ownership_or_sharing() {
        let state = store();
        let now = crate::cec::now_secs();
        let p = |ticket: &str, intent: &str, inbound| Pending {
            peer: "a".repeat(52),
            ticket: ticket.into(),
            inbound,
            local: None,
            expires: now + 30,
            accepting: None,
            received: false,
            preview: json!({"intent":intent}),
        };
        state.queue(p("one", "contact", true)).unwrap();
        assert_eq!(state.snapshot()["requests"], json!([]));
        assert!(state.take_device("one", "claim", None, now).is_none());
        assert!(state.introduced_peer(Some("one")).unwrap().is_some());
        assert!(state.introduced_peer(Some("one")).is_err());
        state.queue(p("two", "claim", true)).unwrap();
        assert!(state
            .take_device("two", "claim", Some(&"a".repeat(52)), now)
            .is_none());
        assert!(state.take_device("two", "claim", None, now + 30).is_none());
        assert!(state.take_device("two", "claim", None, now).is_some());
        assert!(state.queue(p("spam", "claim", true)).is_err());
        state.queue(p("three", "claim", false)).unwrap();
        assert!(state
            .take_device("three", "claim", Some("wrong"), now)
            .is_none());
        assert!(state
            .take_device("three", "claim", Some(&"a".repeat(52)), now)
            .is_some());
    }

    #[test]
    fn direct_handshake_requires_both_approvals_and_survives_restart() {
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
            received: false,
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
        assert_eq!(a.remote, b.local.endpoint());
        assert_eq!(a.network(), b.network());
        assert_ne!(a.dial, b.dial);
        assert!(sender.add(&a, &pc.anchor, None).unwrap().is_some());
        assert!(receiver.add(&b, &fleet.anchor, None).unwrap().is_some());
        assert_eq!(sender.chat_contacts(&pc.anchor, None).len(), 1);
        assert!(sender
            .chat_contacts(&pc.anchor, Some("different fleet"))
            .is_empty());
        assert!(sender.chat_contacts("unrelated", None).is_empty());
        assert!(!sender.permits(&a.network(), &fleet.devices[1].key));
        assert!(receiver.permits(&b.network(), &pc.anchor));
        assert!(!sender.permits(&room(&fleet.anchor), &fleet.anchor));
        assert!(!receiver.permits(&b.network(), &"d".repeat(52)));
        assert!(b.valid(&fleet.devices[1].key));
        assert!(!a.valid(&fleet.devices[1].key));
        assert!(!a.valid(&"d".repeat(52)));
        let saved: Saved = crate::persist::load_json(sender.path.as_ref().unwrap());
        assert_eq!(saved.links, vec![a.clone()]);
        let shares = Shares::load_at(None);
        let terminal = Grant::scoped(
            &person_id(&fleet.anchor),
            MediaKind::Generic,
            allmystuff_graph::GrantRole::Provide,
            Some(format!("{}:terminal", pc.anchor).into()),
            "Terminal",
        );
        shares
            .set_selection(
                &fleet.recipient(),
                &fleet.audience(),
                vec![],
                vec![terminal],
            )
            .unwrap();
        sender.remove(&id).unwrap();
        assert!(shares.any_out_grant_for_node(&fleet.devices[1].key, |g| g.label == "Terminal"));
        assert!(sender.add(&a, &pc.anchor, None).is_err());
        assert!(!sender.permits(&a.network(), &fleet.anchor));
        assert!(sender.chat_contacts(&pc.anchor, None).is_empty());
        for s in [sender, receiver] {
            std::fs::remove_file(s.path.unwrap()).unwrap();
        }
    }

    #[test]
    fn claimed_sibling_leaves_external_anchor_and_other_shares_intact() {
        let state = store();
        let link = Link {
            id: token().unwrap(),
            local: side("a", false),
            remote: side("b", true),
            dial: true,
            privacy: privacy::Privacy::default(),
        };
        state.add(&link, &link.local.anchor, None).unwrap();
        let sibling = link.remote.devices[1].key.clone();
        let entry = |nodes| MeshSelection {
            person: link.remote.recipient(),
            nodes,
            grants: vec![],
        };
        state.inner.lock().mesh_sources.insert(
            "source".into(),
            vec![
                entry(link.remote.audience()),
                entry(vec![NodeId::from(sibling.as_str())]),
            ],
        );
        let own = HashSet::from([sibling.clone()]);
        assert!(state.prune_members(&own).unwrap());
        assert!(!state.prune_members(&own).unwrap());
        assert!(!state.connected_peer(&sibling));
        assert!(state.connected_peer(&link.remote.anchor));
        let sources = state.inner.lock().mesh_sources["source"].clone();
        assert_eq!(sources.len(), 1);
        assert_eq!(
            sources[0].nodes,
            [NodeId::from(link.remote.anchor.as_str())]
        );
        std::fs::remove_file(state.path.unwrap()).unwrap();
    }

    #[tokio::test]
    async fn claim_blocks_self_share_replays_but_allows_relays_from_external_peers() {
        let mut mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let m = Arc::get_mut(&mut mesh).unwrap();
        m.ownership = Arc::new(Ownership::memory());
        m.shares = Arc::new(Shares::load_at(None));
        m.direct = store();
        let member = side("b", false);
        let person = member.recipient();
        let device = NodeId::from(format!("{}-ABCDE", member.anchor));
        let grant = Grant::scoped(
            &person.id,
            MediaKind::Display,
            allmystuff_graph::GrantRole::Provide,
            None,
            "Screen",
        );
        mesh.shares.grant(&person, &device, grant.clone());
        mesh.fleet_authorized.lock().insert(member.anchor.clone());
        mesh.reconcile_share_membership();
        assert!(mesh.shares.snapshots().is_empty());
        assert!(mesh
            .share_grant(person.clone(), device.clone(), grant.clone())
            .await
            .is_err());
        for message in [
            ShareControl::Invite {
                from: person,
                grants: vec![grant.clone()],
            },
            ShareControl::Accept {
                fleet: vec![],
                grants: vec![grant.clone()],
            },
            ShareControl::FleetShare {
                source: device.clone(),
                name: "Me".into(),
                grants: vec![grant.clone()],
            },
        ] {
            mesh.handle_share(device.clone(), message).await;
        }
        assert!(mesh.shares.snapshots().is_empty());
        let outside = NodeId::from("d".repeat(52));
        mesh.handle_share(
            device,
            ShareControl::FleetShare {
                source: outside.clone(),
                name: "Other".into(),
                grants: vec![grant],
            },
        )
        .await;
        assert_eq!(mesh.shares.snapshots()[0].nodes, [outside]);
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
    fn changed_art_does_not_reinstall_routes_or_change_grants() {
        let s = store();
        let mut link = Link {
            id: token().unwrap(),
            local: side("a", false),
            remote: side("b", true),
            dial: true,
            privacy: privacy::Privacy::default(),
        };
        let me = link.local.anchor.clone();
        assert!(matches!(
            s.add(&link, &me, None).unwrap(),
            Some(Installed::Routes(_))
        ));
        link.remote.revision += 1;
        let legacy = link.clone();
        link.remote.devices[1].art = Some(serde_json::from_value(json!({"icon":"go"})).unwrap());
        assert!(matches!(
            s.add(&link, &me, None).unwrap(),
            Some(Installed::Appearance(_))
        ));
        assert!(s.add(&legacy, &me, None).unwrap().is_none());
        assert_eq!(s.links()[0], link);
        link.remote.devices.pop();
        assert!(s.add(&link, &me, None).is_err());
        link.remote.revision += 1;
        assert!(matches!(
            s.add(&link, &me, None).unwrap(),
            Some(Installed::Routes(_))
        ));
    }

    #[test]
    fn private_contacts_wait_for_an_authenticated_sender_and_obey_removal() {
        let mut owner = Link {
            id: token().unwrap(),
            local: side("a", true),
            remote: side("b", false),
            dial: true,
            privacy: Default::default(),
        };
        let manager = owner.local.anchor.clone();
        let recipient = owner.remote.anchor.clone();
        let laptop = owner.local.devices[1].key.clone();
        let idle = "d".repeat(52);
        owner.local.devices.push(Device {
            key: idle.clone(),
            label: "Private PC".into(),
            art: None,
        });
        owner.prepare(&manager).unwrap();
        let mut guest = Link {
            id: owner.id.clone(),
            local: owner.remote.clone(),
            remote: owner.local.clone(),
            dial: false,
            privacy: Default::default(),
        };
        // A saved pre-upgrade roster and a replay from a legacy peer must
        // neither open a session nor block the first revised contact list.
        guest.restrict_legacy();
        assert!(!guest.privacy.active);
        guest.prepare(&recipient).unwrap();
        assert_eq!(guest.remote.devices.len(), 1);
        assert!(!guest.receive_roster(&recipient, owner.local.clone(), vec![]));
        let mut contact = owner.for_member(&laptop);
        let other = owner.for_member(&idle);
        assert!(contact.valid_contact());
        let pass = contact.privacy.ticket.clone().unwrap();
        assert!(!serde_json::to_string(&contact)
            .unwrap()
            .contains(other.privacy.ticket.as_ref().unwrap()));
        let wire = owner.roster_for(&recipient);
        let msg = serde_json::to_string(&wire).unwrap();
        for secret in [&pass, &laptop, &idle, "Private PC", "Laptop"] {
            assert!(!msg.contains(secret));
        }
        let Wire::Roster { side, eligible } = wire else {
            panic!()
        };
        assert_eq!(eligible.len(), MAX_DEVICES);
        let old = (side.clone(), eligible.clone());
        assert!(guest.receive_roster(&recipient, side, eligible));
        let s = store();
        s.add(&contact, &laptop, None).unwrap();
        assert!(s.targets(&contact.network()).is_empty());
        assert!(!s.permits(&contact.network(), &recipient));
        assert!(!s.snapshot().to_string().contains(&pass));
        contact.privacy.active = true;
        assert!(matches!(
            s.add(&contact, &laptop, None),
            Ok(Some(Installed::Routes(_)))
        ));
        assert!(s.permits(&contact.network(), &recipient));
        assert!(s
            .add(&owner.for_member(&laptop), &laptop, None)
            .unwrap()
            .is_none());
        assert!(s.permits(&contact.network(), &recipient));
        assert!(!guest.introduce(&idle, &pass, "Laptop"));
        assert!(!guest.introduce(&laptop, &token().unwrap(), "Laptop"));
        let mut unrelated = guest.clone();
        unrelated.id = token().unwrap();
        assert!(!unrelated.introduce(&laptop, &pass, "Laptop"));
        assert!(guest.introduce(&laptop, &pass, "Laptop"));
        assert!(!guest.introduce(&laptop, &pass, "Laptop"));
        assert!(!guest.remote.contains(&idle));
        assert_eq!(guest.remote.devices.len(), 2);
        let removed = owner.local.devices.remove(1);
        owner.local.revision += 1;
        owner.prepare(&manager).unwrap();
        let Wire::Roster { side, eligible } = owner.roster_for(&recipient) else {
            panic!()
        };
        assert!(guest.receive_roster(&recipient, side, eligible));
        assert!(!guest.receive_roster(&recipient, old.0, old.1));
        assert_eq!(guest.remote.devices.len(), 1);
        assert!(!guest.introduce(&laptop, &pass, "Laptop"));
        owner.local.devices.push(removed);
        owner.local.revision += 1;
        owner.prepare(&manager).unwrap();
        let fresh = owner.for_member(&laptop);
        assert_ne!(contact.privacy.ticket, fresh.privacy.ticket);
        s.add(&fresh, &laptop, None).unwrap();
        assert!(!s.permits(&contact.network(), &recipient));
        std::fs::remove_file(s.path.unwrap()).unwrap();
    }

    #[test]
    fn direct_roster_tracks_joins_and_evictions_without_replaying_stale_membership() {
        let s = store();
        let mut link = Link {
            id: token().unwrap(),
            local: side("a", false),
            remote: side("b", true),
            dial: true,
            privacy: privacy::Privacy::default(),
        };
        let me = link.local.anchor.clone();
        link.privacy.active = true;
        let original = link.clone();
        s.add(&link, &me, None).unwrap();
        link.remote.devices[1].key = "d".repeat(52);
        assert!(s.add(&link, &me, None).is_err()); // same revision
        link.remote.revision += 1;
        s.add(&link, &me, None).unwrap();
        assert!(s.add(&original, &me, None).unwrap().is_none());
        assert!(s.permits(&link.network(), &"d".repeat(52)));
        assert!(!s.permits(&link.network(), &"c".repeat(52)));
        link.remote.revision += 1;
        link.remote.key = fleet_key(Some("another fleet"), &me);
        assert!(s.add(&link, &me, None).is_err());
        std::fs::remove_file(s.path.unwrap()).unwrap();
    }

    #[test]
    fn direct_source_edit_rejects_wrong_resources_and_wrong_network() {
        let s = store();
        let mut link = Link {
            id: token().unwrap(),
            local: side("b", true),
            remote: side("a", false),
            dial: true,
            privacy: privacy::Privacy::default(),
        };
        let me = link.local.anchor.clone();
        link.local.key = fleet_key(Some("home"), &me);
        s.add(&link, &me, None).unwrap();
        let source = "c".repeat(52);
        let mut g = Grant::scoped(
            &person_id(&link.remote.anchor),
            MediaKind::Generic,
            allmystuff_graph::GrantRole::Provide,
            Some(format!("{source}:terminal").into()),
            "Terminal",
        );
        let sh = Shares::load_at(None);
        let recipient = link.remote.recipient();
        let nodes = link.remote.audience();
        sh.set_selection(&recipient, &nodes, vec![], vec![g.clone()])
            .unwrap();
        assert!(sh
            .set_selection(&recipient, &nodes, vec![], vec![])
            .is_err());
        sh.set_selection(&recipient, &nodes, vec![g.id.clone()], vec![])
            .unwrap();
        assert!(valid_selection(std::slice::from_ref(&g), &source));
        assert!(!valid_selection(std::slice::from_ref(&g), &me));
        assert!(s
            .record_inventory("other", &link.id, &source, vec![], None)
            .is_none());
        assert!(s
            .record_inventory("home", &link.id, &link.remote.anchor, vec![], None)
            .is_none());
        assert!(s
            .record_inventory("home", &link.id, &source, vec![g.clone()], None)
            .is_some());
        assert_eq!(s.snapshot()["links"][0]["sources"][&source][0]["id"], g.id);
        g.capability = Some(format!("{source}:files").into());
        assert!(!valid_selection(&[g], &source));
        std::fs::remove_file(s.path.unwrap()).unwrap();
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
            privacy: privacy::Privacy::default(),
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

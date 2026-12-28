//! External fleet managers. A link designates ONE signing device, so unlink
//! does not depend on an offline replica learning that a grant was withdrawn.
//! The pinned gateway checks its own signed roles. Each further hop is
//! always manager-level. No delegated action can edit trust or assign owners.
use super::*;
mod access;
mod bridge;
mod delivery;
pub(super) use delivery::Delivery;
mod handoff;
mod proxy_claim;
mod roster;
mod sharing;
const NO_LIVE: &str = "No live route";
use access::Access;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use bridge::Mode;
pub(super) use bridge::{bridge as control_only, reserved};
use handoff::{Handoff, Pin, Transfer, Update};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

pub(super) use allmystuff_peer::management::CHANNEL;
use allmystuff_peer::management::{valid_device, valid_id, Contact};
const MAX_LINKS: usize = 100;
const MAX_HOPS: usize = 5;
const DENIED: &str = "No active manager access for this device and fleet";
const STALE: &str = "Fleet or access changed. Refresh and try again.";
type Answer = Result<Value, String>;

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
struct Invite {
    contact: Contact,
    secret: String,
}
impl Invite {
    fn decode(code: &str) -> Result<Self, String> {
        let bad = "Paste a current manager code from the other fleet's owner.";
        let body = code
            .trim()
            .strip_prefix("ams-m1-")
            .filter(|s| s.len() <= 1024)
            .ok_or(bad)?;
        let bytes = URL_SAFE_NO_PAD.decode(body).map_err(|_| bad)?;
        let ticket: Invite = serde_json::from_slice(&bytes).map_err(|_| bad)?;
        if !ticket.contact.valid() || !valid_id(&ticket.secret) {
            return Err(bad.into());
        }
        Ok(ticket)
    }
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
struct Link {
    id: String,
    contact: Contact,
    // Set only for a grant. A return address confers no authority.
    issuer: String,
    include: bool,
    #[serde(default)]
    bridge: Mode,
    // Earlier previews only promised roster changes. Never silently give
    // those links a terminal, even if the viewer now supports device use.
    #[serde(default)]
    device_access: bool,
    #[serde(default)]
    pin: Pin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    moving: Option<Transfer>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Book {
    fleet: String,
    peer: String,
    grants: Vec<Link>,
    destinations: Vec<Link>,
    // Receipts outlive removal of a grant: retrying a lost reply must not restore it.
    #[serde(default)]
    received: HashSet<String>,
    #[serde(default)]
    roster: roster::State,
}
impl Book {
    // Only grants that this device signs conflict with local custody.
    // Pausing a bridge does not revoke the grant on other networks.
    fn hosts_external_management(&self) -> bool {
        !self.grants.is_empty()
    }

    fn scope(&self, home: &Contact) -> bool {
        self.fleet == home.fleet && self.peer == home.peer
    }
    fn insert(&mut self, link: Link, grant: bool) -> Result<(), String> {
        let entries = if grant {
            &mut self.grants
        } else {
            &mut self.destinations
        };
        if entries.iter().any(|e| {
            e.contact.fleet == link.contact.fleet && (grant || e.contact.peer != link.contact.peer)
        }) {
            return Err("Already linked. Remove the current link before changing devices.".into());
        }
        if entries
            .iter()
            .any(|e| e.contact.fleet == link.contact.fleet && e.moving.is_some())
        {
            return Err(handoff::IN_PROGRESS.into());
        }
        entries.retain(|e| e.contact.fleet != link.contact.fleet);
        if entries.len() >= MAX_LINKS {
            return Err("This signing device already has 100 fleets.".into());
        }
        entries.push(link);
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Admin {
    Settings,
    Roster {
        id: String,
        peers: Vec<String>,
    },
    Bridge {
        id: String,
        state: Mode,
        number: Option<String>,
    },
    Add {
        device_access: bool,
        code: String,
        include: bool,
    },
    Include {
        id: String,
        include: bool,
    },
    Remove {
        id: String,
    },
    Forget {
        id: String,
    },
}

// No Debug here. A private remote claim ID must never be logged.
#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Task {
    Browse,
    Probe,
    // Only the directly linked fleet can request a change of its far pin.
    Relocate {
        destination: String,
        source: String,
        target: String,
    },
    Access {
        access: Access,
    },
    Meshes {
        device: String,
        destination: String,
        key: Option<String>,
        enabled: Option<bool>,
        edit: Option<String>,
    },
    Attach {
        device: String,
        target: String,
        destination: String,
    },
    Promote {
        device: String,
    },
    Demote {
        device: String,
    },
    Evict {
        device: String,
    },
    Claim {
        device: String,
        destination: String,
    },
    ClaimById {
        code: String,
        destination: String,
    },
    ClaimOptions,
}

// Retain the original authorization across the long rendezvous without
// keeping a policy lock held while we wait for another computer to appear.
pub(super) struct IdClaim<'a> {
    home: &'a Contact,
    from: &'a str,
    via: &'a [String],
    id: &'a str,
    manager: bool,
}

fn id_network(code: &str) -> Result<String, String> {
    let code = code.trim();
    let network = claim_code_network_id(code);
    let normalized = network.strip_prefix("amsclaim-").ok_or(STALE)?;
    if code.len() > 64
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b' ')
        || normalized.len() != 26
        || !normalized
            .bytes()
            .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
    {
        return Err("Enter the full 26-character remote claim ID from the new device.".into());
    }
    Ok(network)
}

impl Task {
    fn operation(&self) -> &'static str {
        match self {
            Self::Browse => "browse",
            Self::Probe => "probe",
            Self::Relocate { .. } => "relocate",
            Self::Access { .. } => "device",
            Self::Meshes { .. } => "meshes",
            Self::Attach { .. } => "attach",
            Self::Promote { .. } => "promote",
            Self::Demote { .. } => "demote",
            Self::Evict { .. } => "evict",
            Self::Claim { .. } => "claim",
            Self::ClaimById { .. } => "claim_by_id",
            Self::ClaimOptions => "claim_options",
        }
    }

    fn check_destination(&self, home: &Contact) -> Result<(), String> {
        match self {
            Task::Relocate { destination, .. }
            | Task::Claim { destination, .. }
            | Task::ClaimById { destination, .. }
            | Task::Meshes { destination, .. }
            | Task::Attach { destination, .. }
                if *destination != home.fleet =>
            {
                Err(STALE.into())
            }
            _ => Ok(()),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum RequestBody {
    Delivery {
        id: String,
        phone: String,
        request: Delivery,
    },
    SharePolicy {
        policy: crate::shares::SharePolicy,
    },
    ProxyClaim {
        step: proxy_claim::Step,
    },
    RosterLocal {
        op: roster::Local,
    },
    ReadRoster {
        token: String,
        manager: bool,
    },
    Handoff {
        fleet: String,
        step: Box<Handoff>,
    },
    Rebind {
        update: Update,
        commit: bool,
        retry: bool,
    },
    Host {
        access: Access,
        issuer: String,
    },
    End {
        session: String,
    },
    Admin {
        fleet: String,
        edit: Admin,
    },
    Pair {
        ticket: Invite,
        destination: Contact,
        id: String,
    },
    Start {
        fleet: String,
        route: Vec<String>,
        task: Task,
    },
    Forward {
        fleet: String,
        via: Vec<String>,
        id: String,
        manager: bool,
        route: Vec<String>,
        task: Task,
    },
}

type Packet = allmystuff_peer::management::Packet<RequestBody, Answer>;

impl RequestBody {
    fn timeout(&self) -> Duration {
        let normal = Duration::from_secs(15);
        match self {
            Self::Delivery { .. } => Duration::from_secs(12),
            Self::ProxyClaim {
                step: proxy_claim::Step::Prepare { .. },
            } => CLAIM_REPLY_TIMEOUT + normal,
            Self::Handoff { .. } => normal * 5,
            Self::ReadRoster { .. } | Self::SharePolicy { .. } => Duration::from_secs(6),
            Self::RosterLocal {
                op: roster::Local::Confirm { .. },
            } => Duration::from_secs(3),
            Self::Admin { .. } => normal * 4,
            Self::Start {
                task: Task::Relocate { .. },
                ..
            } => normal * 8,
            Self::Forward {
                task: Task::Relocate { .. },
                ..
            } => normal * 7,
            Self::Start {
                task: Task::ClaimById { .. },
                route,
                ..
            }
            | Self::Forward {
                task: Task::ClaimById { .. },
                route,
                ..
            } => {
                // Outer hops need to outlive the signer's discovery, confirmation and cleanup.
                CLAIM_DISCOVERY_TIMEOUT
                    + CLAIM_REPLY_TIMEOUT
                    + normal * 2
                    + Duration::from_secs(3 * route.len().min(MAX_HOPS) as u64)
            }
            _ => normal,
        }
    }
}

fn random_id() -> Result<String, String> {
    let mut bytes = [0; 24];
    getrandom::getrandom(&mut bytes).map_err(|_| "Couldn't generate a secure manager code")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
type Pending = HashMap<(String, String), oneshot::Sender<Answer>>;
pub(super) struct Management {
    claims: Mutex<proxy_claim::Inbox>,
    withdrawals: Mutex<HashSet<String>>,
    bridges: Mutex<HashMap<String, String>>,
    networks: tokio::sync::Mutex<()>,
    intros: tokio::sync::Mutex<()>,
    pub(super) access: access::Sessions,
    pending: Mutex<Pending>,
    invite: Mutex<Option<(Instant, Invite)>>,
    seen: Mutex<HashMap<(String, String), Instant>>,
    incoming: Arc<Semaphore>,
    handoff: tokio::sync::Mutex<()>,
    edit: tokio::sync::Mutex<()>,
}
impl Default for Management {
    fn default() -> Self {
        Self {
            claims: Default::default(),
            withdrawals: Default::default(),
            bridges: Default::default(),
            networks: Default::default(),
            intros: Default::default(),
            access: Default::default(),
            pending: Default::default(),
            invite: Default::default(),
            seen: Default::default(),
            incoming: Arc::new(Semaphore::new(12)),
            handoff: Default::default(),
            edit: Default::default(),
        }
    }
}

fn path() -> Result<PathBuf, String> {
    allmystuff_protocol::myownmesh_state_dir()
        .map(|dir| dir.join("allmystuff-managers.json"))
        .ok_or_else(|| "No fleet settings directory".into())
}
fn load(home: &Contact) -> Result<Book, String> {
    let empty = || Book {
        fleet: home.fleet.clone(),
        peer: home.peer.clone(),
        ..Default::default()
    };
    let raw = match std::fs::read(path()?) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(empty()),
        Err(e) => return Err(format!("Couldn't read manager settings: {e}")),
    };
    let book: Book = serde_json::from_slice(&raw).map_err(|_| "Couldn't read manager settings")?;
    Ok(if book.scope(home) { book } else { empty() })
}
fn save(book: &Book) -> Result<(), String> {
    let bytes = serde_json::to_vec(book).map_err(|e| e.to_string())?;
    crate::persist::write_atomic(&path()?, &bytes)
        .map_err(|e| format!("Couldn't save manager settings: {e}"))
}

type Roles = BTreeMap<String, String>;
fn role<'a>(roles: &'a Roles, device: &str) -> Option<&'a str> {
    roles.get(pubkey_part(device)).map(String::as_str)
}
fn manager(roles: &Roles, device: &str) -> Result<bool, String> {
    match role(roles, device) {
        Some("owner") => Ok(false),
        Some("controller") => Ok(true),
        _ => Err(DENIED.into()),
    }
}

// A path is chosen by the operator. No recursive fan-out or transferring
// rosters to walk a trust graph. Cost is independent of the number of owners.
fn check_path(home: &str, via: &[String], route: &[String]) -> Result<(), String> {
    let mut seen = HashSet::from([home]);
    if via.len() + route.len() > MAX_HOPS
        || via.iter().any(|v| !seen.insert(v))
        || route.iter().any(|id| !valid_id(id))
    {
        return Err("Choose a path of at most five different fleets".into());
    }
    Ok(())
}

fn authorize(
    book: &Book,
    roles: &Roles,
    from: &str,
    id: &str,
    via: &[String],
    is_manager: bool,
) -> Result<(), String> {
    let link = book
        .grants
        .iter()
        .find(|e| e.id == id && e.contact.peer == from && Some(&e.contact.fleet) == via.last())
        .ok_or(DENIED)?;
    if link.moving.is_some()
        || role(roles, &link.issuer) != Some("owner")
        || (link.pin.manager || is_manager || via.len() > 1) && !link.include
    {
        return Err(DENIED.into());
    }
    Ok(())
}

impl Mesh {
    // Check both the current and proposed tier. Granting manager to an
    // existing owner would otherwise be an ownership change too.
    pub(super) async fn check_owner_edit(
        &self,
        network: &str,
        target: &str,
        promote_owner: bool,
        delegated_on: Option<&str>,
    ) -> Result<(), String> {
        let home = self.manager_home()?;
        let roles = self.manager_roles(&home).await?;
        if self.fleet_network_id().as_deref() != Some(network)
            || delegated_on.is_some_and(|expected| expected != network)
        {
            return Err(STALE.into());
        }
        if (promote_owner || role(&roles, target) == Some("owner"))
            && (delegated_on.is_some() || manager(&roles, &home.peer)?)
        {
            return Err("Only direct owners can change ownership".into());
        }
        Ok(())
    }

    fn manager_home(&self) -> Result<Contact, String> {
        let local = self.local_node_id().ok_or("Mesh is starting")?;
        let home = Contact {
            peer: pubkey_part(&local).into(),
            fleet: self.ownership.fleet_display_id(),
            name: self.ownership.fleet_name().chars().take(64).collect(),
        };
        if !home.valid() {
            return Err("Join a fleet first".into());
        }
        Ok(home)
    }
    pub(crate) fn hosts_external_management(&self) -> Result<bool, String> {
        Ok(load(&self.manager_home()?)?.hosts_external_management())
    }

    // Serialize enrollment with grant creation and handoff on the same host.
    // Ordinary meshes have independent authenticator settings.
    pub(crate) async fn check_enrollment(
        &self,
        network: &str,
    ) -> Result<Option<tokio::sync::MutexGuard<'_, ()>>, String> {
        if self.fleet_network_id().as_deref() != Some(network) {
            return Ok(None);
        }
        let guard = self.management.edit.lock().await;
        if self.hosts_external_management()? {
            return Err("Move or remove external management on this device before enrolling an Authenticator.".into());
        }
        Ok(Some(guard))
    }

    async fn manager_roles(&self, home: &Contact) -> Result<Roles, String> {
        let roles = self.signed_roles(home).await?;
        manager(&roles, &home.peer)?;
        Ok(roles)
    }

    async fn signed_roles(&self, home: &Contact) -> Result<Roles, String> {
        let network = self.fleet_network_id().ok_or(STALE)?;
        let data = self
            .client
            .request(&Request::GovernanceState {
                network: network.clone(),
            })
            .await
            .ok()
            .filter(|r| r.ok)
            .and_then(|r| r.data)
            .ok_or(STALE)?;
        let state = &data["state"];
        if state["network_id"] != network
            || state["kind"] != "closed"
            || self.manager_home()? != *home
        {
            return Err(STALE.into());
        }
        let mut roles = Roles::new();
        for (device, level) in state["roles"].as_object().ok_or(STALE)? {
            if roles
                .insert(
                    pubkey_part(device).to_string(),
                    level.as_str().ok_or(STALE)?.into(),
                )
                .is_some()
            {
                return Err(STALE.into());
            }
        }
        Ok(roles)
    }

    async fn send_management(
        &self,
        network: &str,
        peer: &str,
        packet: &Packet,
    ) -> Result<bool, String> {
        let payload = serde_json::to_value(packet).map_err(|_| STALE)?;
        let request = Request::ChannelSendTo {
            network: network.into(),
            channel: CHANNEL.into(),
            peer: peer.into(),
            payload,
        };
        // A daemon refusal means no channel was available. A lost IPC
        // response is ambiguous, so never redispatch on another network.
        self.client
            .request(&request)
            .await
            .map(|r| r.ok)
            .map_err(|_| "Couldn’t confirm delivery. Refresh before trying again.".into())
    }

    async fn call_manager(self: &Arc<Self>, peer: &str, body: RequestBody) -> Answer {
        let nonce = random_id()?;
        let key = (peer.to_string(), nonce.clone());
        let timeout = body.timeout();
        let packet = Packet::Ask { nonce, body };
        let (tx, rx) = oneshot::channel();
        self.management.pending.lock().insert(key.clone(), tx);
        // Cancellation must not leak the waiter, even if the IPC client disconnects.
        struct Guard<'a>(&'a Mutex<Pending>, (String, String));
        impl Drop for Guard<'_> {
            fn drop(&mut self) {
                self.0.lock().remove(&self.1);
            }
        }
        let _guard = Guard(&self.management.pending, key);
        self.send_manager_request(peer, &packet, rx, timeout).await
    }

    pub(super) fn receive_management(
        self: &Arc<Self>,
        network: String,
        from: String,
        value: Value,
    ) {
        let peer = pubkey_part(&from).to_string();
        if peer.is_empty()
            || peer.len() > 128
            || peer
                == self
                    .local_node_id()
                    .as_deref()
                    .map(pubkey_part)
                    .unwrap_or("")
        {
            return;
        }
        let Ok(packet) = serde_json::from_value::<Packet>(value) else {
            return;
        };
        let (nonce, body) = match packet {
            Packet::Reply { nonce, result } => {
                if let Some(tx) = self.management.pending.lock().remove(&(peer, nonce)) {
                    let _ = tx.send(result);
                }
                return;
            }
            Packet::Ask { nonce, body } => {
                // Never accept delegated delivery on a public, fallback, or
                // roster-failover route. Bind the operation to this exact bridge.
                if let RequestBody::Delivery { id, .. } = &body {
                    if !self.delivery_bridge(&network, &peer, id) {
                        return;
                    }
                }
                if matches!(
                    body,
                    RequestBody::Host { .. }
                        | RequestBody::Handoff { .. }
                        | RequestBody::ProxyClaim { .. }
                        | RequestBody::SharePolicy { .. }
                        | RequestBody::RosterLocal { .. }
                ) && !self.is_fleet_network(&network)
                {
                    return;
                }
                (nonce, body)
            }
        };
        if !valid_id(&nonce) {
            return;
        }
        let Ok(permit) = self.management.incoming.clone().try_acquire_owned() else {
            return;
        };
        {
            let mut seen = self.management.seen.lock();
            seen.retain(|_, t| t.elapsed() < Duration::from_secs(180));
            if seen.len() >= 1024
                || seen
                    .insert((peer.clone(), nonce.clone()), Instant::now())
                    .is_some()
            {
                return;
            }
        }
        let mesh = self.clone();
        crate::spawn(async move {
            let _permit = permit;
            let switched = match &body {
                RequestBody::Rebind {
                    update,
                    commit: true,
                    ..
                } => Some(update.id.clone()),
                _ => None,
            };
            let result = mesh.answer_management(&peer, body).await;
            let applied = result.as_ref().is_ok_and(|v| v == &Value::Bool(true));
            let _ = mesh
                .send_management(&network, &peer, &Packet::Reply { nonce, result })
                .await;
            // Reply over the original bridge before retiring that mesh.
            if let Some(id) = switched.filter(|_| applied) {
                mesh.finish_switch(&id).await;
            }
        });
    }

    pub(crate) async fn fleet_management(self: &Arc<Self>, input: Value) -> Answer {
        #[derive(Deserialize)]
        #[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
        enum Local {
            RequestClaim {
                device: String,
                approver: String,
            },
            ReviewClaim {
                id: String,
                approve: bool,
                code: Option<String>,
            },
            Invite,
            Bridges,
            Move {
                gateway: String,
                id: String,
                grant: bool,
                target: String,
            },
            Connect {
                gateway: String,
                route: Vec<String>,
                destination: String,
                device: String,
            },
            Disconnect {
                device: String,
            },
            Cancel,
            Preview {
                code: String,
            },
            Settings {
                gateway: String,
                edit: Admin,
            },
            Manage {
                gateway: String,
                route: Vec<String>,
                task: Task,
            },
        }
        let home = self.manager_home()?;
        let (gateway, body) =
            match serde_json::from_value(input).map_err(|_| "Invalid management command")? {
                Local::RequestClaim { device, approver } => {
                    return self.request_proxy_claim(&home, device, approver).await
                }
                Local::ReviewClaim { id, approve, code } => {
                    return self.review_proxy_claim(&home, id, approve, code).await
                }
                Local::Move {
                    gateway,
                    id,
                    grant,
                    target,
                } => {
                    return self
                        .move_bridge(
                            &home,
                            pubkey_part(&gateway),
                            id,
                            grant,
                            pubkey_part(&target),
                        )
                        .await;
                }
                Local::Bridges => {
                    self.manager_roles(&home).await?;
                    let book = load(&home)?;
                    return Ok(json!({"grants":book.grants,"destinations":book.destinations}));
                }
                Local::Connect {
                    gateway,
                    route,
                    destination,
                    device,
                } => {
                    return self
                        .connect_managed(gateway, route, destination, device)
                        .await
                }
                Local::Disconnect { device } => return self.disconnect_managed(&device).await,
                Local::Invite => {
                    if manager(&self.manager_roles(&home).await?, &home.peer)? {
                        return Err(DENIED.into());
                    }
                    self.manager_listen().await?;
                    let ticket = Invite {
                        contact: home,
                        secret: random_id()?,
                    };
                    let code = URL_SAFE_NO_PAD
                        .encode(serde_json::to_vec(&ticket).map_err(|e| e.to_string())?);
                    *self.management.invite.lock() = Some((Instant::now(), ticket));
                    return Ok(json!({"code":format!("ams-m1-{code}")}));
                }
                Local::Cancel => {
                    self.management.invite.lock().take();
                    return Ok(Value::Null);
                }
                Local::Preview { code } => {
                    let ticket = Invite::decode(&code)?;
                    if ticket.contact.fleet == home.fleet {
                        return Err("Choose another fleet".into());
                    }
                    return Ok(json!(ticket.contact));
                }
                Local::Settings { gateway, edit } => (
                    gateway,
                    RequestBody::Admin {
                        fleet: home.fleet.clone(),
                        edit,
                    },
                ),
                Local::Manage {
                    gateway,
                    route,
                    task,
                } => (
                    gateway,
                    RequestBody::Start {
                        fleet: home.fleet.clone(),
                        route,
                        task,
                    },
                ),
            };
        if let RequestBody::Start {
            task: Task::ClaimById { code, .. },
            ..
        } = &body
        {
            // Reject typos and unrelated credentials before sending anything off-device.
            id_network(code)?;
        }
        let gateway = pubkey_part(&gateway);
        if gateway == home.peer {
            self.answer_management(&home.peer, body).await
        } else {
            // Never send a pairing code to an unverified, UI-supplied intermediary.
            manager(&self.manager_roles(&home).await?, gateway)?;
            self.call_manager(gateway, body).await
        }
    }

    async fn answer_management(self: &Arc<Self>, from: &str, body: RequestBody) -> Answer {
        let home = self.manager_home()?;
        let (via, mut route, task, as_manager, hosting_manager, device_access) = match body {
            RequestBody::Delivery { id, phone, request } => {
                return self
                    .receive_delivery(&home, from, &id, &phone, request)
                    .await;
            }
            RequestBody::SharePolicy { policy } => {
                return self.receive_share_policy(&home, from, policy).await;
            }
            RequestBody::ProxyClaim { step } => {
                return self.receive_proxy_claim(&home, from, step).await
            }
            RequestBody::RosterLocal { op } => return self.local_roster(&home, from, op).await,
            RequestBody::ReadRoster { token, manager } => {
                return self.replica_read(&home, from, &token, manager).await
            }
            RequestBody::Handoff { fleet, step } if fleet == home.fleet => {
                return self.handoff(&home, from, *step).await;
            }
            RequestBody::Handoff { .. } => return Err(DENIED.into()),
            RequestBody::Rebind { update, commit, .. } => {
                return self.rebind(&home, from, update, commit).await;
            }
            RequestBody::End { session } => return self.end_access(from, &session).await,
            RequestBody::Host { access, issuer } => {
                return self.accept_access(&home, from, &issuer, access).await
            }
            RequestBody::Pair {
                ticket,
                destination,
                id,
            } => {
                if !destination.valid()
                    || destination.peer != from
                    || destination.fleet == home.fleet
                    || ticket.contact != home
                    || !valid_id(&id)
                {
                    return Err(DENIED.into());
                }
                let _lock = self.management.edit.lock().await;
                if manager(&self.manager_roles(&home).await?, &home.peer)? {
                    return Err(DENIED.into());
                }
                let mut slot = self.management.invite.lock();
                if !slot.as_ref().is_some_and(|(since, active)| {
                    since.elapsed() < Duration::from_secs(600) && active == &ticket
                }) {
                    return Err("Manager code expired or already used. Ask for a new one.".into());
                }
                let mut book = load(&home)?;
                book.insert(
                    Link {
                        id,
                        contact: destination,
                        issuer: String::new(),
                        bridge: Mode::On,
                        device_access: true,
                        include: false,
                        pin: Pin::default(),
                        moving: None,
                    },
                    false,
                )?;
                save(&book)?;
                slot.take();
                let mesh = self.clone();
                crate::spawn(async move {
                    if let Err(e) = mesh.restore_manager_bridges().await {
                        tracing::warn!("Manager mesh: {e}");
                    }
                });
                return Ok(json!(home));
            }
            RequestBody::Admin { fleet, edit } => {
                if fleet != home.fleet {
                    return Err(DENIED.into());
                }
                return self.manage_links(&home, from, edit).await;
            }
            RequestBody::Start {
                fleet,
                route,
                mut task,
            } => {
                if let Task::Access { access } = &mut task {
                    access.actor = from.to_string();
                }
                if fleet != home.fleet {
                    return Err(DENIED.into());
                }
                let roles = self.manager_roles(&home).await?;
                let level = manager(&roles, from)?;
                let hosting_manager = manager(&roles, &home.peer)?;
                if matches!(task, Task::Relocate { .. }) && route.len() != 1 {
                    return Err(DENIED.into());
                }
                if route.is_empty() {
                    if !matches!(task, Task::Browse) {
                        return Err(DENIED.into());
                    }
                    let book = load(&home)?;
                    let managers: Vec<_> = book
                        .grants
                        .iter()
                        .filter(|l| {
                            l.device_access
                                && authorize(
                                    &book,
                                    &roles,
                                    &l.contact.peer,
                                    &l.id,
                                    std::slice::from_ref(&l.contact.fleet),
                                    false,
                                )
                                .is_ok()
                        })
                        .map(|l| json!({"contact":l.contact,"include":l.include}))
                        .collect();
                    return Ok(
                        json!({"home":home,"destinations":book.routes(hosting_manager),"managers":managers,"devices":[]}),
                    );
                }
                (
                    Vec::new(),
                    route,
                    task,
                    level || hosting_manager,
                    hosting_manager,
                    true,
                )
            }
            RequestBody::Forward {
                fleet,
                via,
                id,
                manager: is_manager,
                route,
                task,
            } => {
                if home.fleet != fleet {
                    return Err(DENIED.into());
                }
                check_path(&home.fleet, &via, &route)?;
                // Serialize local changes with edits so a pending request has to
                // re-read policy after a revoke. Do not hold across remote hops.
                let _lock = self.management.edit.lock().await;
                let book = load(&home)?;
                let roles = self.manager_roles(&home).await?;
                authorize(&book, &roles, from, &id, &via, is_manager)?;
                let grant = book.grants.iter().find(|l| l.id == id).ok_or(DENIED)?;
                let devices_allowed = grant.device_access;
                if let Task::Relocate {
                    destination,
                    source,
                    target,
                } = task
                {
                    let direct = via.len() == 1 && route.is_empty();
                    grant.check_remote_move(
                        &home,
                        &roles,
                        &destination,
                        &source,
                        &target,
                        direct,
                    )?;
                    // The existing owner coordinates each handoff step in its
                    // own fleet. Never send the plan or its secrets outside it.
                    drop(_lock);
                    return self
                        .run_move(&home, &source, id, true, &target, Some(grant))
                        .await;
                }
                if matches!(
                    task,
                    Task::Access { .. } | Task::Attach { .. } | Task::Meshes { .. }
                ) && !devices_allowed
                {
                    return Err("This older grant covers roster management only. Ask the owner to review and replace it for device access.".into());
                }
                if route.is_empty() {
                    task.check_destination(&home)?;
                    if let Task::Access { access } = task {
                        let link = book.grants.iter().find(|l| l.id == id).ok_or(DENIED)?;
                        return self.issue_access(&home, link, &roles, access).await;
                    }
                    tracing::info!(source=%short_id(from),via=via.len(), op=task.operation(),"delegated fleet management");
                    if let Task::ClaimById { code, .. } = &task {
                        let network = id_network(code)?;
                        self.check_signer(&home, &roles).await?;
                        drop(_lock);
                        let request = IdClaim {
                            home: &home,
                            from,
                            via: &via,
                            id: &id,
                            manager: is_manager,
                        };
                        self.claim_on_rendezvous(network, Some(request)).await?;
                        return Ok(Value::Null);
                    }
                    let roster = via.len() == 1 && matches!(task, Task::Browse | Task::Probe);
                    let mut result = self
                        .manage_roster(&home, &roles, &book, task, devices_allowed)
                        .await?;
                    if roster {
                        result["include_managers"] = json!(grant.include);
                    }
                    if roster && grant.bridge == Mode::On {
                        book.roster.advertise(grant, &mut result);
                    }
                    if roster && grant.bridge == Mode::On && !book.roster.configured(&id) {
                        if let Some(rows) = result["devices"].as_array_mut() {
                            for row in rows {
                                let target = row["id"].as_str().unwrap_or_default();
                                let allowed = row["fixed"] == false
                                    && grant
                                        .check_remote_move(
                                            &home,
                                            &roles,
                                            &home.fleet,
                                            &home.peer,
                                            target,
                                            true,
                                        )
                                        .is_ok();
                                row["bridge_target"] = json!(allowed);
                            }
                        }
                    }
                    return Ok(result);
                }
                let hosting_manager = manager(&roles, &home.peer)?;
                self.management.access.relay(&task, &id, from, from)?;
                (via, route, task, true, hosting_manager, devices_allowed)
            }
        };
        check_path(&home.fleet, &via, &route)?;
        let id = route.remove(0);
        let link = load(&home)?
            .destinations
            .into_iter()
            .find(|l| l.id == id && l.routable(hosting_manager))
            .ok_or(STALE)?;
        if via.contains(&link.contact.fleet) {
            return Err("This route returns to a fleet already visited".into());
        }
        if let Task::Relocate {
            destination,
            source,
            ..
        } = &task
        {
            if !via.is_empty()
                || !route.is_empty()
                || destination != &link.contact.fleet
                || source != &link.contact.peer
                || link.bridge != Mode::On
            {
                return Err(STALE.into());
            }
        }
        if via.is_empty() && route.is_empty() && matches!(task, Task::Probe | Task::Browse) {
            let mut page = self
                .direct_roster(&home, &link, from, as_manager, matches!(task, Task::Browse))
                .await?;
            if !link.device_access {
                page["device_access"] = json!(false);
            }
            return Ok(page);
        }
        let mut via = via;
        self.management
            .access
            .relay(&task, &id, from, &link.contact.peer)?;
        via.push(home.fleet);
        let roster = matches!(task, Task::Browse | Task::Probe);
        let mut response = self
            .call_manager(
                &link.contact.peer,
                RequestBody::Forward {
                    fleet: link.contact.fleet,
                    via,
                    id,
                    manager: as_manager,
                    route,
                    task,
                },
            )
            .await?;
        // A downstream grant cannot upgrade a roster-only hop.
        if roster && (!device_access || !link.device_access) {
            if let Some(page) = response.as_object_mut() {
                page.insert("device_access".into(), Value::Bool(false));
            }
        }
        Ok(response)
    }

    async fn manage_links(self: &Arc<Self>, home: &Contact, from: &str, edit: Admin) -> Answer {
        let _guard = self.management.edit.lock().await;
        let roles = self.manager_roles(home).await?;
        let local_transport = from == home.peer && matches!(edit, Admin::Bridge { .. });
        if manager(&roles, from)? && !local_transport {
            return Err("Only a direct owner can change external access".into());
        }
        if let Admin::Roster { id, peers } = edit {
            drop(_guard);
            return self.configure_roster(home, from, id, peers).await;
        }
        let mut book = load(home)?;
        if let Admin::Remove { id }
        | Admin::Forget { id }
        | Admin::Include { id, .. }
        | Admin::Bridge { id, .. } = &edit
        {
            if book
                .grants
                .iter()
                .chain(&book.destinations)
                .any(|l| l.id == *id && l.moving.is_some())
            {
                return Err(handoff::IN_PROGRESS.into());
            }
        }
        if let Admin::Bridge { id, .. } | Admin::Include { id, .. } = &edit {
            if book.roster.configured(id) {
                return Err(roster::SINGLE.into());
            }
        }
        let revoked = match &edit {
            Admin::Remove { id } | Admin::Include { id, include: false } | Admin::Forget { id } => {
                Some(id.clone())
            }
            _ => None,
        };
        match edit {
            Admin::Settings => {
                let policy = self.shares.share_policy(&home.fleet, &home.peer);
                let pending: Vec<_> = roles
                    .keys()
                    .filter(|peer| {
                        policy.revision > 0
                            && *peer != &home.peer
                            && !policy.confirmed.contains(*peer)
                    })
                    .collect();
                // Report the running host, even when a newer desktop is on disk.
                return Ok(json!({
                    "home": home, "host_version": env!("CARGO_PKG_VERSION"),
                    "share_sync_pending":pending,
                    "grants": book.grants, "destinations": book.destinations, "roster":book.roster.settings(),
                    "inactive": book.grants.iter().filter(|l| role(&roles, &l.issuer) != Some("owner"))
                        .map(|l| &l.id).collect::<Vec<_>>()
                }));
            }
            Admin::Add {
                code,
                include,
                device_access,
            } => {
                if !device_access {
                    return Err("Review device access before granting manager rights.".into());
                }
                let ticket = Invite::decode(&code)?;
                if ticket.contact.fleet == home.fleet || ticket.contact.peer == home.peer {
                    return Err("Choose a different fleet".into());
                }
                let id = random_id()?;
                let contact = ticket.contact.clone();
                book.insert(
                    Link {
                        id: id.clone(),
                        contact: contact.clone(),
                        issuer: from.into(),
                        bridge: Mode::On,
                        device_access: true,
                        include,
                        pin: Pin::default(),
                        moving: None,
                    },
                    true,
                )?;
                self.check_signer(home, &roles).await?;
                let response = self
                    .call_manager(
                        &contact.peer,
                        RequestBody::Pair {
                            ticket,
                            destination: home.clone(),
                            id,
                        },
                    )
                    .await?;
                if response != json!(contact) {
                    return Err(STALE.into());
                }
            }
            Admin::Bridge { id, state, number } => book.set_bridge(&id, state, number)?,
            Admin::Include { id, include } => {
                let link = book.grants.iter_mut().find(|l| l.id == id).ok_or(STALE)?;
                link.include = include;
                link.issuer = from.into();
            }
            Admin::Roster { .. } => return Err(DENIED.into()),
            Admin::Remove { id } => {
                // Covers a pre-upgrade grant even if removal is the first edit.
                self.reconcile_manager_shares(home, &book)?;
                book.roster.retire(&id);
                book.grants.retain(|l| l.id != id);
            }
            Admin::Forget { id } => {
                book.roster.forget(&id);
                book.destinations.retain(|l| l.id != id);
            }
        }
        if manager(&self.manager_roles(home).await?, from)? && !local_transport {
            return Err(STALE.into());
        }
        // Retire before enabling new access. Removal unblocks fresh shares
        // only once the grant has actually been withdrawn on disk.
        if revoked.is_none() {
            self.reconcile_manager_shares(home, &book)?;
        }
        save(&book)?;
        drop(_guard);
        if let Some(id) = revoked {
            self.close_link_sessions(&id).await;
            if book.roster.configured(&id) {
                let result = self.withdraw_roster(home, &id).await;
                self.restore_manager_bridges().await?;
                return result;
            }
        }
        self.restore_manager_bridges()
            .await
            .map_err(|e| format!("Access saved. Bridge needs attention: {e}"))?;
        Ok(Value::Null)
    }

    pub(super) async fn send_managed_id_claim(
        self: &Arc<Self>,
        req: IdClaim<'_>,
        target: &str,
        network: &str,
    ) -> Result<Instant, String> {
        // Re-read the link, signed roles and MFA after discovery. Revocation
        // must still work while the signer is waiting on a remote ID.
        let _lock = self.management.edit.lock().await;
        let roles = self.manager_roles(req.home).await?;
        authorize(
            &load(req.home)?,
            &roles,
            req.from,
            req.id,
            req.via,
            req.manager,
        )?;
        self.check_signer(req.home, &roles).await?;
        if pubkey_part(target) == req.home.peer
            || role(&roles, target).is_some()
            || self
                .ownership
                .any_fleet_member(|id| pubkey_part(id) == pubkey_part(target))
            || self.claimable_on_network(network)?.as_deref() != Some(target)
        {
            return Err("This device is already a member or its offer changed.".into());
        }
        // The explicit ID authorizes only this rendezvous. No general
        // public-mesh override is accepted from a manager.
        self.send_claim(
            target.to_string(),
            network.to_string(),
            Some(&req.home.fleet),
        )
        .await
    }

    async fn manage_roster(
        self: &Arc<Self>,
        home: &Contact,
        roles: &Roles,
        book: &Book,
        task: Task,
        devices_allowed: bool,
    ) -> Answer {
        let network = self.fleet_network_id().ok_or(STALE)?;
        if matches!(task, Task::ClaimOptions) {
            // Only return offers visible to the signer. A picker doesn't need
            // the entire roster of every managed fleet.
            let unavailable = self.check_signer(home, roles).await.err();
            let destinations = book.routes(manager(roles, &home.peer)?);
            return Ok(json!({"home":home,"destinations":destinations,
                "available":self.manager_claimables(), "unavailable":unavailable}));
        }
        let data = self
            .client
            .request(&Request::RosterList {
                network: network.clone(),
            })
            .await
            .ok()
            .filter(|r| r.ok)
            .and_then(|r| r.data)
            .ok_or(STALE)?;
        let mut devices = BTreeMap::new();
        for row in data["roster"].as_array().ok_or(STALE)? {
            let device = pubkey_part(row["device_id"].as_str().ok_or(STALE)?);
            let level = role(roles, device)
                .or_else(|| row["role"].as_str())
                .unwrap_or("member");
            let label = row["label"].as_str().unwrap_or("");
            if !matches!(level, "member" | "controller" | "owner") {
                return Err(STALE.into());
            }
            devices.insert(device.to_string(), (label.to_string(), level.to_string()));
        }
        for (peer, level) in roles {
            devices
                .entry(peer.clone())
                .or_insert_with(|| (String::new(), level.clone()));
        }
        for peer in self.manager_claimables() {
            devices
                .entry(peer)
                .or_insert_with(|| (String::new(), "available".into()));
        }
        let kvms: BTreeMap<String, Option<String>> = self
            .state
            .lock()
            .session
            .as_ref()
            .map(|session| {
                session
                    .peers()
                    .filter_map(|p| {
                        let kvm = p.kvm.as_ref()?;
                        let pc = kvm
                            .attached_to
                            .as_ref()
                            .map(|id| pubkey_part(id.as_str()).to_string());
                        Some((pubkey_part(p.node.as_str()).to_string(), pc))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let target = match &task {
            Task::Browse | Task::Probe => {
                let mut list = Vec::with_capacity(devices.len());
                for (id, (name, level)) in &devices {
                    let label = if !name.trim().is_empty() {
                        name.clone()
                    } else if *id == home.peer {
                        self.profile_label().unwrap_or_default()
                    } else {
                        self.peer_label(&NodeId::from(id.as_str()))
                    };
                    let kvm_host = kvms
                        .get(id)
                        .and_then(Option::as_ref)
                        .filter(|pc| *pc != id && roles.contains_key(*pc));
                    list.push(json!({
                        "id": id, "label": label, "role": level,
                        "device_access":devices_allowed && roles.contains_key(id),
                        "kvm_host":kvm_host,
                        "fixed": kvms.contains_key(id), "signer": *id == home.peer
                    }));
                }
                let destinations = book.routes(manager(roles, &home.peer)?);
                return Ok(json!({"home":home,"host_version":env!("CARGO_PKG_VERSION"),
                        "devices":list,"destinations":destinations, "device_access":devices_allowed}));
            }
            Task::Attach { device, target, .. } => {
                // The signer sends the ordinary attach command. A delegated
                // operator can only bind hardware within this signed fleet.
                if !devices_allowed || !attachment_allowed(roles, &kvms, device, target) {
                    return Err(DENIED.into());
                }
                self.check_signer(home, roles).await?;
                self.kvm_attach(device.clone(), target.clone()).await?;
                return Ok(Value::Null);
            }
            Task::Meshes {
                device,
                key,
                enabled,
                edit,
                ..
            } => {
                if !devices_allowed
                    || !roles.contains_key(device)
                    || key.is_some() != (enabled.is_some() || edit.is_some())
                {
                    return Err(DENIED.into());
                }
                return self
                    .device_meshes(Some(device.clone()), key.clone(), *enabled, edit.clone())
                    .await;
            }
            Task::Relocate { .. }
            | Task::Access { .. }
            | Task::ClaimOptions
            | Task::ClaimById { .. } => return Err(DENIED.into()),
            Task::Claim { device, .. }
            | Task::Promote { device }
            | Task::Demote { device }
            | Task::Evict { device } => device.clone(),
        };
        let (_, level) = devices.get(&target).ok_or(STALE)?;
        if target == home.peer || !allowed(&task, level, kvms.contains_key(&target)) {
            return Err(DENIED.into());
        }
        self.check_signer(home, roles).await?;
        match task {
            Task::Promote { .. } => {
                self.grant_as(target, "manager".into(), None, Some(&network))
                    .await?
            }
            Task::Demote { .. } => self.revoke_as(target, None, Some(&network)).await?,
            Task::Evict { .. } => self.kick_as(target, None, Some(&network)).await?,
            Task::Claim { .. } => {
                self.request_claim_in(target, None, Some(&home.fleet))
                    .await?;
            }
            _ => return Err(DENIED.into()),
        }
        Ok(Value::Null)
    }

    fn manager_claimables(&self) -> Vec<String> {
        let state = self.state.lock();
        state
            .peer_claimable_networks
            .keys()
            .filter(|key| claim_route(&state.peer_claimable_networks, key, None).is_ok())
            .cloned()
            .collect()
    }

    async fn check_signer(&self, home: &Contact, roles: &Roles) -> Result<(), String> {
        let network = self.fleet_network_id().ok_or(STALE)?;
        // Never accept an MFA code across fleets, nor send a Release before
        // discovering the signer cannot authorize a change without one.
        let status = self
            .client
            .request(&Request::GovernanceMfaStatus {
                network: network.clone(),
            })
            .await
            .ok()
            .filter(|r| r.ok)
            .and_then(|r| r.data)
            .ok_or(STALE)?;
        if status["enrolled"] != false {
            return Err(
                "Turn off Authenticator on the bridge host in Fleet settings, or choose a different host.".into(),
            );
        }
        if self.manager_roles(home).await? != *roles
            || self.fleet_network_id().as_ref() != Some(&network)
        {
            return Err(STALE.into());
        }
        Ok(())
    }
}
fn attachment_allowed(
    roles: &Roles,
    kvms: &BTreeMap<String, Option<String>>,
    device: &str,
    target: &str,
) -> bool {
    kvms.contains_key(device)
        && !kvms.contains_key(target)
        && roles.get(device).is_some_and(|role| role == "member")
        && roles.contains_key(target)
}

fn allowed(task: &Task, role: &str, fixed: bool) -> bool {
    match task {
        Task::Promote { .. } => role == "member" && !fixed,
        Task::Demote { .. } => role == "controller" && !fixed,
        Task::Evict { .. } => matches!(role, "member" | "controller"),
        Task::Claim { .. } => role == "available",
        Task::Browse | Task::Probe => true,
        Task::Relocate { .. } | Task::Access { .. } | Task::Attach { .. } => false,
        Task::ClaimOptions | Task::ClaimById { .. } | Task::Meshes { .. } => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fleet(i: usize) -> Contact {
        Contact {
            peer: "a".repeat(52),
            fleet: format!("{i:064x}"),
            name: "Office".into(),
        }
    }
    fn link(i: usize) -> Link {
        Link {
            id: random_id().unwrap(),
            contact: fleet(i),
            issuer: "direct".into(),
            bridge: Mode::On,
            device_access: true,
            include: false,
            pin: Pin::default(),
            moving: None,
        }
    }
    fn roles() -> Roles {
        Roles::from([
            ("direct".into(), "owner".into()),
            ("tech".into(), "controller".into()),
            ("screen".into(), "member".into()),
        ])
    }
    #[test]
    fn mesh_switches_are_pinned_to_the_selected_fleet_and_cannot_carry_a_config() {
        let home = fleet(1);
        let mut wire = json!({"op":"meshes","destination":home.fleet,"device":"screen","key":"games","enabled":true});
        let task: Task = serde_json::from_value(wire.clone()).unwrap();
        assert!(task.check_destination(&home).is_ok());
        assert!(task.check_destination(&fleet(2)).is_err());
        assert!(!allowed(&task, "owner", false));
        wire["config"] = json!({"network_id":"private"});
        assert!(serde_json::from_value::<Task>(wire).is_err());
    }

    #[test]
    fn mutual_management_requires_two_independent_grants() {
        let mut a = Book::default();
        let mut b = Book::default();
        let mut to_a = link(1);
        let to_b = link(2);
        to_a.contact.peer = "b".repeat(52);
        a.insert(to_b.clone(), true).unwrap();
        b.insert(to_a.clone(), false).unwrap();
        let permits = |book: &Book, link: &Link| {
            authorize(
                book,
                &roles(),
                &link.contact.peer,
                &link.id,
                std::slice::from_ref(&link.contact.fleet),
                false,
            )
            .is_ok()
        };
        assert!(permits(&a, &to_b));
        assert!(!permits(&b, &to_a));
        b.insert(to_a.clone(), true).unwrap();
        a.insert(to_b.clone(), false).unwrap();
        assert!(permits(&a, &to_b) && permits(&b, &to_a));
        a.grants.clear();
        assert!(!permits(&a, &to_b) && permits(&b, &to_a));
    }

    #[test]
    fn only_hosts_of_incoming_management_block_authenticator_enrollment() {
        let mut book = Book::default();
        book.insert(link(1), false).unwrap();
        assert!(!book.hosts_external_management());
        book.insert(link(2), true).unwrap();
        book.grants[0].bridge = Mode::Off;
        assert!(book.hosts_external_management());
        book.grants.clear();
        assert!(!book.hosts_external_management());
    }

    #[test]
    fn invitations_pin_contact_and_carry_no_grant() {
        let invite = Invite {
            contact: fleet(1),
            secret: random_id().unwrap(),
        };
        let code = format!(
            "ams-m1-{}",
            URL_SAFE_NO_PAD.encode(serde_json::to_vec(&invite).unwrap())
        );
        assert!(Invite::decode(&code).unwrap() == invite);
        assert!(Invite::decode("ordinary support number").is_err());
        assert!(Invite::decode(&"0".repeat(4000)).is_err());
        let book = Book {
            destinations: vec![link(1)],
            ..Default::default()
        };
        assert!(authorize(
            &book,
            &roles(),
            &invite.contact.peer,
            &invite.secret,
            &[invite.contact.fleet],
            false
        )
        .is_err());
    }

    #[test]
    fn source_roles_must_be_explicit_and_current() {
        assert_eq!(manager(&roles(), "direct-abcde"), Ok(false));
        assert_eq!(manager(&roles(), "tech"), Ok(true));
        assert!(manager(&roles(), "screen").is_err());
        assert!(manager(&roles(), "stranger").is_err());
        assert!(manager(&Roles::default(), "direct").is_err());
    }
    #[test]
    fn manager_opt_in_applies_at_every_hop() {
        let l = link(2);
        let via = [l.contact.fleet.clone()];
        let indirect = [fleet(3).fleet, l.contact.fleet.clone()];
        let mut book = Book {
            grants: vec![l.clone()],
            ..Default::default()
        };
        let test = |b: &Book, path: &[String], managed| {
            authorize(b, &roles(), &l.contact.peer, &l.id, path, managed).is_ok()
        };
        assert!(test(&book, &via, false));
        assert!(!test(&book, &via, true));
        assert!(!test(&book, &indirect, false));
        book.grants[0].include = true;
        assert!(test(&book, &via, true));
        assert!(test(&book, &indirect, true));
        book.grants.clear();
        assert!(!test(&book, &via, false));
    }

    #[test]
    fn earlier_roster_only_links_never_silently_gain_device_access() {
        let mut old = serde_json::to_value(link(4)).unwrap();
        old.as_object_mut().unwrap().remove("device_access");
        let l: Link = serde_json::from_value(old).unwrap();
        assert!(!l.device_access);
        assert!(
            serde_json::from_value::<Admin>(json!({"op":"add","code":"old","include":false}))
                .is_err()
        );
    }
    #[test]
    fn a_name_or_a_route_alone_never_authorizes() {
        let l = link(2);
        let mut book = Book {
            grants: vec![l.clone()],
            ..Default::default()
        };
        let via = [l.contact.fleet.clone()];
        let check = |b: &Book, from: &str, id: &str, path: &[String]| {
            authorize(b, &roles(), from, id, path, false).is_ok()
        };
        assert!(!check(&book, "impostor", &l.id, &via));
        assert!(!check(&book, &l.contact.peer, &random_id().unwrap(), &via));
        assert!(!check(&book, &l.contact.peer, &l.id, &[fleet(9).fleet]));
        book.grants[0].issuer = "tech".into();
        assert!(!check(&book, &l.contact.peer, &l.id, &via));
    }
    #[test]
    fn attachment_requires_a_known_kvm_and_computer_in_the_selected_fleet() {
        let roles = Roles::from([
            ("pc".into(), "owner".into()),
            ("kvm".into(), "member".into()),
            ("other".into(), "member".into()),
        ]);
        let kvms = BTreeMap::from([
            ("kvm".into(), None),
            ("other".into(), None),
            ("outsider".into(), None),
        ]);
        let task = Task::Attach {
            device: "kvm".into(),
            target: "pc".into(),
            destination: fleet(2).fleet,
        };
        assert!(task.check_destination(&fleet(2)).is_ok());
        assert!(task.check_destination(&fleet(1)).is_err());
        assert!(attachment_allowed(&roles, &kvms, "kvm", "pc"));
        for (a, b) in [
            ("kvm", "kvm"),
            ("kvm", "other"),
            ("pc", "kvm"),
            ("outsider", "pc"),
            ("kvm", "visitor"),
        ] {
            assert!(!attachment_allowed(&roles, &kvms, a, b));
        }
    }

    #[test]
    fn only_the_closed_set_of_manager_tasks_crosses_fleets() {
        let tasks = [
            Task::Claim {
                device: "d".into(),
                destination: fleet(2).fleet,
            },
            Task::Promote { device: "d".into() },
            Task::Demote { device: "d".into() },
            Task::Evict { device: "d".into() },
        ];
        for task in &tasks {
            assert!(!allowed(task, "owner", false));
            assert!(!allowed(task, "unknown", false));
        }
        assert!(allowed(&tasks[0], "available", false));
        assert!(!allowed(&tasks[0], "member", false));
        assert!(allowed(&tasks[1], "member", false));
        assert!(!allowed(&tasks[1], "member", true));
        assert!(allowed(&tasks[2], "controller", false));
        assert!(!allowed(&tasks[2], "controller", true));
        assert!(allowed(&tasks[3], "member", true));
        assert!(allowed(&tasks[3], "controller", false));
        for task in [
            json!({"op":"owner","device":"d"}),
            json!({"op":"add","code":"x","include":true}),
            json!({"op":"promote","device":"d","role":"owner"}),
            json!({"op":"claim","device":"d","destination":fleet(2).fleet,"public_once":true}),
            json!({"op":"claim_by_id","code":"x","destination":fleet(2).fleet,"public_once":true}),
            json!({"op":"claim","device":"d"}),
            json!({"op":"claim_by_id","code":"x"}),
        ] {
            assert!(serde_json::from_value::<Task>(task).is_err());
        }
    }
    #[test]
    fn both_claim_methods_pin_the_selected_fleet_even_when_names_match() {
        let home = fleet(1);
        let other = fleet(2);
        assert_eq!(home.name, other.name);
        for task in [
            Task::Claim {
                device: "pc".into(),
                destination: other.fleet.clone(),
            },
            Task::ClaimById {
                code: "abcdefghijklmnopqrstuvwxyz".into(),
                destination: other.fleet.clone(),
            },
        ] {
            let encoded = serde_json::to_value(&task).unwrap();
            let decoded: Task = serde_json::from_value(encoded).unwrap();
            assert!(decoded.check_destination(&home).is_err());
            assert!(decoded.check_destination(&other).is_ok());
            assert!(!decoded.operation().contains("abcdefghijklmnopqrstuvwxyz"));
        }
    }

    #[test]
    fn delegated_ids_are_full_private_codes_and_get_time_for_both_phases() {
        let id = allmystuff_protocol::claim_code_from_bytes(&[123; 16]);
        let pretty = format_claim_code(&id).to_uppercase();
        assert_eq!(id_network(&pretty).unwrap(), claim_code_network_id(&id));
        for invalid in [
            "",
            "123-456-789",
            "not-a-claim",
            "00000000000000000000000000",
            &format!("{}!", id),
        ] {
            assert!(id_network(invalid).is_err());
        }
        let task = || Task::ClaimById {
            code: pretty.clone(),
            destination: fleet(2).fleet,
        };
        let start = |task| RequestBody::Start {
            fleet: fleet(1).fleet,
            route: vec![link(2).id],
            task,
        };
        let last = RequestBody::Forward {
            fleet: fleet(2).fleet,
            via: vec![fleet(1).fleet],
            id: link(2).id,
            manager: false,
            route: vec![],
            task: task(),
        };
        assert!(last.timeout() > CLAIM_DISCOVERY_TIMEOUT + CLAIM_REPLY_TIMEOUT);
        assert!(start(task()).timeout() > last.timeout());
        assert_eq!(start(Task::Browse).timeout(), Duration::from_secs(15));
        assert_eq!(start(Task::ClaimOptions).timeout(), Duration::from_secs(15));
    }

    #[test]
    fn bounded_routes_count_links_and_reject_cycles() {
        let id = random_id().unwrap();
        let chain = (1..=5).map(|i| fleet(i).fleet).collect::<Vec<_>>();
        assert!(check_path("target", &chain, &[]).is_ok());
        assert!(check_path("target", &chain[..3], &[id.clone(), id.clone()]).is_ok());
        assert!(check_path("target", &chain, &[id]).is_err());
        assert!(check_path(&chain[3], &chain, &[]).is_err());
        assert!(check_path("target", &["a".into(), "a".into()], &[]).is_err());
    }
    #[test]
    fn persistence_is_bound_to_signer_and_fleet_and_counts_links() {
        let home = fleet(1);
        let mut book = Book {
            fleet: home.fleet.clone(),
            peer: home.peer.clone(),
            ..Default::default()
        };
        for i in 2..=101 {
            book.insert(link(i), true).unwrap();
        }
        assert!(book.insert(link(2), true).is_err());
        assert!(book.insert(link(102), true).is_err());
        let saved: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert!(saved.scope(&home));
        assert!(!saved.scope(&fleet(3)));
        assert!(!saved.scope(&Contact {
            peer: "b".repeat(52),
            ..home
        }));
        assert_eq!(saved.grants.len(), 100);
    }
    #[test]
    fn browser_reads_use_the_existing_start_protocol() {
        let home = fleet(1);
        let id = link(2).id;
        for (route, op) in [(vec![], "browse"), (vec![id], "probe")] {
            let wire = json!({
                "kind": "ask", "nonce": random_id().unwrap(),
                "body": {"kind":"start", "fleet":home.fleet, "route":route, "task":{"op":op}}
            });
            let Packet::Ask {
                body:
                    RequestBody::Start {
                        fleet,
                        route: steps,
                        task,
                    },
                ..
            } = serde_json::from_value(wire).unwrap()
            else {
                panic!()
            };
            assert_eq!(fleet, home.fleet);
            assert_eq!(steps, route);
            assert!(matches!(
                (task, op),
                (Task::Browse, "browse") | (Task::Probe, "probe")
            ));
        }
    }

    #[test]
    fn wire_round_trip_matches_the_authenticated_hop() {
        let l = link(4);
        let packet = Packet::Ask {
            nonce: random_id().unwrap(),
            body: RequestBody::Forward {
                fleet: fleet(1).fleet,
                via: vec![l.contact.fleet.clone()],
                id: l.id.clone(),
                manager: false,
                route: vec![],
                task: Task::Promote {
                    device: "screen".into(),
                },
            },
        };
        let wire = serde_json::to_vec(&packet).unwrap();
        let Packet::Ask {
            body:
                RequestBody::Forward {
                    fleet,
                    via,
                    id,
                    manager,
                    route,
                    task,
                },
            ..
        } = serde_json::from_slice(&wire).unwrap()
        else {
            panic!()
        };
        let book = Book {
            grants: vec![l.clone()],
            ..Default::default()
        };
        check_path(&fleet, &via, &route).unwrap();
        authorize(&book, &roles(), &l.contact.peer, &id, &via, manager).unwrap();
        assert!(allowed(&task, "member", false));
    }
}

//! Headless backup over the same authenticated app channel used by the web app.
//! The existing app canvas is the replication queue. Derive only current bodies
//! from installed packages and complete, causally live file revisions.
use super::{pubkey_part, DeviceServiceRole, Mesh};
use crate::canvas::CanvasRecord;
use crate::fleetfiles::app_replicas::{Object, CHUNK};
use base64::{engine::general_purpose::STANDARD, Engine};
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Notify};

type Clock = HashMap<String, u64>;
type Catalog = HashMap<(Option<String>, String), Object>;
const MIB: u64 = 1024 * 1024;
const PREFIX: &str = ":page-save/v1/";
const PULL: &str = "fleet-store/";
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s))
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
#[derive(Deserialize)]
struct Header {
    path: String,
    bytes: u64,
    removed: bool,
    count: u64,
    digest: String,
    at: u64,
    clock: Clock,
}
fn covers(a: &Clock, b: &Clock) -> bool {
    b.iter()
        .all(|(actor, n)| a.get(actor).is_some_and(|m| m >= n))
}

fn revision(
    r: &CanvasRecord,
    rows: &HashMap<&str, &CanvasRecord>,
    suffix: &str,
) -> Option<(Header, Vec<String>)> {
    let h: Header = serde_json::from_value(r.value.clone()?).ok()?;
    let actor = &hash(&r.stamp.actor)[..24];
    if h.path.is_empty()
        || h.path.len() > 768
        || h.at == 0
        || h.at > 8640000000000000
        || h.count > 510
        || h.count != h.bytes.div_ceil(MIB * 96)
        || (h.removed && h.bytes != 0)
        || !h.clock.contains_key(actor)
        || h.clock
            .iter()
            .any(|(a, n)| !hex(a, 24) || *n == 0 || *n > 9007199254740991)
        || suffix != format!("{actor}/{}", hash(&h.path))
    {
        return None;
    }
    let mut blocks = Vec::new();
    for page in 0..h.count {
        let part = rows.get(format!("{}/{page}", r.id).as_str())?;
        let hashes = part.value.as_ref()?["blocks"].as_array()?;
        if part.stamp.actor != r.stamp.actor || hashes.len() > 96 {
            return None;
        }
        for v in hashes {
            let id = v.as_str()?;
            if !hex(id, 64) {
                return None;
            }
            blocks.push(id.to_owned());
        }
    }
    if blocks.len() as u64 != h.bytes.div_ceil(MIB)
        || h.digest != hash(&json!([h.bytes, h.removed, blocks]).to_string())
    {
        return None;
    }
    Some((h, blocks))
}

fn catalog(records: &[CanvasRecord]) -> Catalog {
    let rows = records
        .iter()
        .filter(|r| !r.deleted && r.kind == "preference")
        .map(|r| (r.id.as_str(), r))
        .collect::<HashMap<_, _>>();
    let mut result = Catalog::new();
    let mut areas = HashMap::new();
    for (&id, r) in &rows {
        if id.contains([':', '/']) || id.is_empty() || id.len() > 80 {
            continue;
        }
        let Some(v) = &r.value else { continue };
        let app = &v["app"];
        if app["id"] != id || app["format"] != "ams.app/v1" || !app["page"].is_object() {
            continue;
        }
        let bundle = &app["page"]["bundle"];
        if let (Some(id), Some(bytes)) = (bundle["sha256"].as_str(), bundle["bytes"].as_u64()) {
            if hex(id, 64) && (1..=9007199254740991).contains(&bytes) {
                result.insert(
                    (None, id.to_owned()),
                    Object {
                        area: None,
                        hash: id.into(),
                        bytes,
                    },
                );
            }
        }
        if let Some(instance) = v["instance"].as_str() {
            if instance.len() == 36 && instance.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
            {
                areas.insert(
                    format!("{id}/{instance}"),
                    hash(&json!([id, instance]).to_string()),
                );
            }
        }
    }
    type Versions = Vec<(Header, Vec<String>)>;
    let mut files: HashMap<(&str, String), Versions> = HashMap::new();
    for (&id, r) in &rows {
        let Some((name, suffix)) = id.strip_prefix(PREFIX).and_then(|s| s.split_once("/data/"))
        else {
            continue;
        };
        let Some(area) = areas.get(name) else {
            continue;
        };
        if suffix.len() != 89 {
            continue;
        }
        let Some((h, blocks)) = revision(r, &rows, suffix) else {
            continue;
        };
        let choices = files.entry((area, h.path.clone())).or_default();
        if choices
            .iter()
            .any(|(p, _)| covers(&p.clock, &h.clock) && p.clock != h.clock)
        {
            continue;
        }
        choices.retain(|(p, _)| !covers(&h.clock, &p.clock) || p.clock == h.clock);
        choices.push((h, blocks));
    }
    for ((area, _), versions) in files {
        for (h, blocks) in versions {
            for (i, id) in blocks.into_iter().enumerate() {
                let bytes = (h.bytes - i as u64 * MIB).min(MIB);
                let area = Some(area.to_owned());
                result.insert(
                    (area.clone(), id.clone()),
                    Object {
                        area,
                        hash: id,
                        bytes,
                    },
                );
            }
        }
    }
    result
}
type Reply = (String, Value);
struct Transfer {
    scope: String,
    id: String,
    tx: mpsc::Sender<Reply>,
}
#[derive(Default)]
pub(super) struct Replicas {
    hosts: Mutex<HashMap<String, (String, u64, Instant)>>,
    reconnected: std::sync::atomic::AtomicBool,
    catalog: Mutex<Option<(String, Arc<Catalog>)>>,
    transfer: Mutex<Option<Transfer>>,
    wake: Notify,
}
impl Replicas {
    pub(super) fn advertised(&self, scope: &str, peer: &str, room: u64) {
        let old = self
            .hosts
            .lock()
            .insert(peer.into(), (scope.into(), room, Instant::now()));
        if old.is_none_or(|(s, _, _)| s != scope) {
            self.retry();
        }
    }
    pub(super) fn changed(&self) {
        *self.catalog.lock() = None;
        self.wake.notify_one();
    }
    pub(super) fn retry(&self) {
        self.wake.notify_one()
    }
    pub(super) fn connected(&self) {
        self.reconnected
            .store(true, std::sync::atomic::Ordering::Relaxed);
        self.retry();
    }
    pub(super) fn absorb(&self, scope: &str, peer: &str, p: &Value) -> bool {
        let Some(id) = p["id"].as_str() else {
            return false;
        };
        if p.get("data").is_none() || !id.starts_with(PULL) {
            return false;
        }
        if let Some(t) = self.transfer.lock().as_ref() {
            if id == t.id && t.scope == scope {
                let _ = t.tx.try_send((peer.into(), p.clone()));
            }
        }
        true
    }
}
fn packet(obj: &Object, id: &str, index: i64) -> Value {
    let mut p = json!({"id":id,"hash":obj.hash,"index":index});
    if let Some(area) = &obj.area {
        p["area"] = json!(area)
    }
    p
}
fn matches(p: &Value, obj: &Object) -> bool {
    p["hash"] == obj.hash
        && p.get("area").is_some() == obj.area.is_some()
        && p["area"].as_str() == obj.area.as_deref()
}
#[derive(Clone)]
struct Host {
    device: String,
    role: DeviceServiceRole,
    room: u64,
}
fn selected(me: &str, hosts: &[Host], count: usize, obj: &Object) -> bool {
    // Prefer declared Always On contributors, with a stable tie-breaker per
    // object. A stale profile or an older app-only node cannot promise storage.
    let mut targets = hosts
        .iter()
        .filter(|h| h.room >= obj.bytes)
        .collect::<Vec<_>>();
    targets.sort_by_cached_key(|h| {
        let rank = match h.role {
            DeviceServiceRole::AlwaysOn => 0,
            DeviceServiceRole::Automatic => 1,
            DeviceServiceRole::Personal => 2,
        };
        (rank, hash(&format!("{}/{}", obj.hash, h.device)))
    });
    targets.dedup_by_key(|h| &h.device);
    targets.into_iter().take(count).any(|h| h.device == me)
}
impl Mesh {
    pub(super) fn replica_member(&self, scope: &str, peer: &str) -> bool {
        !scope.is_empty()
            && self.is_fleet_network(scope)
            && self.fleet_authorized.lock().contains(pubkey_part(peer))
            && !self.limited_peer(peer)
    }
    fn replica_catalog(&self, scope: &str) -> Arc<Catalog> {
        let mut cache = self.app_replicas.catalog.lock();
        if let Some((network, set)) = cache.as_ref() {
            if network == scope {
                return set.clone();
            }
        }
        let result = Arc::new(catalog(&self.apps.for_scope(scope).snapshot()));
        *cache = Some((scope.into(), result.clone()));
        result
    }
    fn current_object(&self, scope: &str, me: &str, obj: &Object) -> bool {
        self.replica_member(scope, me)
            && self.local_has_fleetfiles_allocation()
            && self
                .replica_catalog(scope)
                .get(&(obj.area.clone(), obj.hash.clone()))
                == Some(obj)
    }
    // A native reader can also fetch from this computer's own storage, even
    // when the webview has only a placeholder. Loopback never enters the mesh.
    pub(super) async fn replica_answer(&self, scope: &str, peer: &str, p: &Value) -> Option<Value> {
        if p.get("data").is_some()
            || p.get("page").is_some()
            || !self.fleetfiles_available
            || !self.replica_member(scope, peer)
        {
            return None;
        }
        let me = self.local_node_id()?;
        if !self.replica_member(scope, &me) || !self.local_has_fleetfiles_allocation() {
            return None;
        }
        let id = p["id"].as_str()?;
        let index = p["index"].as_i64()?;
        if id.len() > 64 || index < -1 {
            return None;
        }
        let area = match p.get("area") {
            Some(v) => Some(v.as_str()?.to_owned()),
            None => None,
        };
        if let Some(check) = p.get("checkStorage") {
            let ids = check.as_array()?;
            if index != -1 || ids.is_empty() || ids.len() > 96 || !hex(area.as_deref()?, 64) {
                return None;
            }
            let objects = self.replica_catalog(scope);
            let wanted = ids
                .iter()
                .filter_map(|id| {
                    objects
                        .get(&(area.clone(), id.as_str()?.to_owned()))
                        .cloned()
                })
                .collect::<Vec<_>>();
            let store = self.fleetfiles.clone();
            let fleet = scope.to_owned();
            let present = tokio::task::spawn_blocking(move || {
                wanted
                    .into_iter()
                    .filter(|o| store.app_read(&fleet, o, None).is_ok())
                    .map(|o| o.hash)
                    .collect::<Vec<_>>()
            })
            .await
            .ok()?;
            if !self.replica_member(scope, peer)
                || !self.replica_member(scope, &me)
                || !Arc::ptr_eq(&objects, &self.replica_catalog(scope))
            {
                return None;
            }
            return Some(
                json!({"id":id,"hash":"","area":area,"index":-1,"data":"storage","verified":present}),
            );
        }
        let obj = self
            .replica_catalog(scope)
            .get(&(area, p["hash"].as_str()?.to_owned()))?
            .clone();
        let store = self.fleetfiles.clone();
        let desired = obj.clone();
        let fleet = scope.to_owned();
        let data = tokio::task::spawn_blocking(move || {
            store.app_read(&fleet, &desired, u64::try_from(index).ok())
        })
        .await
        .ok()?
        .ok()?;
        if !self.current_object(scope, &me, &obj) || !self.replica_member(scope, peer) {
            return None;
        }
        let mut reply = packet(&obj, id, index);
        reply["data"] = if index < 0 {
            json!("ready")
        } else {
            json!(STANDARD.encode(data))
        };
        if index < 0 {
            reply["stored"] = json!(true)
        }
        Some(reply)
    }

    pub(super) fn start_app_repair(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            let mut failed = HashMap::<Object, Instant>::new();
            let mut previous = String::new();
            let mut announcement = None;
            while let Some(m) = weak.upgrade() {
                let Some(scope) = m.ownership.fleet_network_id() else {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                };
                let me = m.local_node_id().unwrap_or_default();
                let me = pubkey_part(&me);
                if previous != scope {
                    failed.clear();
                    announcement = None;
                    previous.clone_from(&scope)
                }
                if m.replica_member(&scope, me) && m.local_has_fleetfiles_allocation() {
                    if m.app_replicas
                        .reconnected
                        .swap(false, std::sync::atomic::Ordering::Relaxed)
                    {
                        failed.clear();
                    }
                    if announcement
                        .is_none_or(|last: Instant| last.elapsed() >= Duration::from_secs(25))
                    {
                        m.reconcile_local_storage_allocations();
                        let live = m
                            .replica_catalog(&scope)
                            .values()
                            .cloned()
                            .collect::<HashSet<_>>();
                        let store = m.fleetfiles.clone();
                        let fleet = scope.clone();
                        if let Ok(Err(e)) = tokio::task::spawn_blocking(move || {
                            store.app_sweep(&fleet, &live, crate::fleetfiles::unix_now())
                        })
                        .await
                        {
                            tracing::debug!("App storage cleanup deferred: {e}");
                        }
                        m.advertise_app_storage(&scope, None).await;
                        if announcement.is_none() {
                            tokio::time::sleep(Duration::from_millis(400)).await;
                        }
                        announcement = Some(Instant::now());
                    }
                    let entries = m.replica_catalog(&scope);
                    let plan = m.storage_plan.snapshot();
                    let offers = {
                        let mut offers = m.app_replicas.hosts.lock();
                        offers.retain(|_, (s, _, at)| {
                            s == &scope && at.elapsed() < Duration::from_secs(70)
                        });
                        offers.clone()
                    };
                    let room = m.fleetfiles.app_room();
                    let mut seen = HashSet::new();
                    let hosts = plan
                        .allocations
                        .iter()
                        .filter(|a| a.enabled)
                        .map(|a| pubkey_part(&a.device))
                        .filter(|d| seen.insert(*d) && m.replica_member(&scope, d))
                        .filter_map(|d| {
                            let room = if d == me { room } else { offers.get(d)?.1 };
                            let role = plan
                                .device_intents
                                .iter()
                                .find(|i| pubkey_part(&i.device) == d)
                                .map(|i| i.role)
                                .unwrap_or_default();
                            Some(Host {
                                device: d.to_owned(),
                                role,
                                room,
                            })
                        })
                        .collect::<Vec<_>>();
                    let copies = usize::from(plan.policy.value.replicas.max(1));
                    let mut todo = entries
                        .values()
                        .filter(|obj| {
                            selected(me, &hosts, copies, obj)
                                || (obj.bytes > room && m.fleetfiles.app_reserved(&scope, obj))
                        })
                        .cloned()
                        .collect::<Vec<_>>();
                    todo.sort_by_key(|obj| (obj.area.is_none(), obj.bytes));
                    failed.retain(|o, t| {
                        entries.contains_key(&(o.area.clone(), o.hash.clone()))
                            && t.elapsed() < Duration::from_secs(25)
                    });
                    for obj in todo {
                        if !m.current_object(&scope, me, &obj) {
                            break;
                        }
                        if failed.contains_key(&obj)
                            || m.fleetfiles.app_read(&scope, &obj, None).is_ok()
                        {
                            continue;
                        }
                        if let Err(e) = m.replicate_body(&scope, me, &obj).await {
                            tracing::debug!("App storage retry deferred: {e}");
                            if e != "Checking new saves" {
                                failed.insert(obj, Instant::now());
                            }
                        }
                        if !Arc::ptr_eq(&entries, &m.replica_catalog(&scope)) {
                            break;
                        }
                    }
                }
                tokio::select! {
                    _=m.app_replicas.wake.notified()=>{tokio::time::sleep(Duration::from_millis(180)).await;}
                    _=tokio::time::sleep(Duration::from_secs(30))=>{}
                }
            }
        });
    }
    async fn replicate_body(&self, scope: &str, me: &str, obj: &Object) -> Result<(), String> {
        let id = format!("{PULL}{:032x}", rand::random::<u128>());
        let (tx, mut rx) = mpsc::channel(32);
        *self.app_replicas.transfer.lock() = Some(Transfer {
            scope: scope.into(),
            id: id.clone(),
            tx,
        });
        let result = self.pull_body(scope, me, obj, &id, &mut rx).await;
        *self.app_replicas.transfer.lock() = None;
        result
    }
    pub(super) fn emit_bundle(&self, scope: &str, peer: &str, packet: &Value) {
        self.sink.emit(
            "allmystuff://app-bundle",
            json!({"scope":scope,"peer":peer,"packet":packet}),
        );
    }
    async fn pull_body(
        &self,
        scope: &str,
        me: &str,
        obj: &Object,
        id: &str,
        rx: &mut mpsc::Receiver<Reply>,
    ) -> Result<(), String> {
        let offer = packet(obj, id, -1);
        self.emit_bundle(scope, me, &offer);
        let _ = self
            .app_bundle_send(scope.into(), String::new(), offer)
            .await;
        self.receive_body(scope, me, obj, id, rx).await
    }

    async fn receive_body(
        &self,
        scope: &str,
        me: &str,
        obj: &Object,
        id: &str,
        rx: &mut mpsc::Receiver<Reply>,
    ) -> Result<(), String> {
        let generation = self.replica_catalog(scope);
        let peer = tokio::time::timeout(Duration::from_secs(2), async {
            while let Some((peer, p)) = rx.recv().await {
                if matches(&p, obj)
                    && p["index"] == -1
                    && p["data"] == "ready"
                    && self.replica_member(scope, &peer)
                {
                    return Some(peer);
                }
            }
            None
        })
        .await
        .ok()
        .flatten()
        .ok_or("No online source")?;
        let _slot = self
            .fleetfiles_transfer_gate
            .acquire()
            .await
            .map_err(|_| "Fleetfiles stopped")?;
        if peer != me {
            self.pace_fleetfiles_content(&peer, 0).await?;
        }
        let mut body = self.fleetfiles.app_begin(scope, obj)?;
        let total = obj.bytes.div_ceil(CHUNK);
        while body.next() < total {
            if !self.current_object(scope, me, obj) || !self.replica_member(scope, &peer) {
                return Err("App or membership changed".into());
            }
            let first = body.next();
            let end = (first + 8).min(total);
            if peer != me {
                let len = (obj.bytes - first * CHUNK).min((end - first) * CHUNK);
                self.pace_fleetfiles_content(&peer, len as usize).await?;
                if !self.replica_member(scope, &peer) || !self.current_object(scope, me, obj) {
                    return Err("App or membership changed".into());
                }
            }
            for i in first..end {
                let request = packet(obj, id, i as i64);
                self.ask_replica_source(scope, me, &peer, request).await?;
            }
            let mut batch = HashMap::new();
            let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
            while batch.len() < (end - first) as usize {
                let (source, p) = tokio::time::timeout_at(deadline, rx.recv())
                    .await
                    .ok()
                    .flatten()
                    .ok_or("Partial app copy")?;
                if source != peer || !matches(&p, obj) {
                    continue;
                }
                let Some(index) = p["index"].as_u64().filter(|i| (first..end).contains(i)) else {
                    continue;
                };
                let bytes = STANDARD
                    .decode(p["data"].as_str().ok_or("Missing data")?)
                    .map_err(|e| e.to_string())?;
                if obj.length(index) != Some(bytes.len()) {
                    return Err("Invalid app chunk".into());
                }
                batch.insert(index, bytes);
            }
            for i in first..end {
                body.append(i, &batch[&i])?
            }
            // Allow a new save to preempt a large archive. Keep completed frames.
            if obj.area.is_none() && !Arc::ptr_eq(&generation, &self.replica_catalog(scope)) {
                self.app_replicas.retry();
                return Err("Checking new saves".into());
            }
        }
        if !self.current_object(scope, me, obj) || !self.replica_member(scope, &peer) {
            return Err("App or membership changed".into());
        }
        let store = self.fleetfiles.clone();
        tokio::task::spawn_blocking(move || store.app_finish(body))
            .await
            .map_err(|e| e.to_string())?
    }
    async fn ask_replica_source(
        &self,
        scope: &str,
        me: &str,
        peer: &str,
        request: Value,
    ) -> Result<(), String> {
        if peer == me {
            self.emit_bundle(scope, me, &request);
            Ok(())
        } else {
            self.app_bundle_send(scope.into(), peer.into(), request)
                .await
        }
    }
}

#[cfg(test)]
mod tests;

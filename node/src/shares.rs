//! Shares — the persisted answer to "who am I sharing with, and for what?"
//!
//! Where [`crate::ownership::Ownership`] remembers *my own* fleet, this
//! remembers my **share relationships with other people** — durable across
//! restarts, exactly like ownership, and stored right beside it under
//! `~/.myownmesh` (`MYOWNMESH_HOME`-overridable). It is the node-side source
//! of truth: enforcement lives in the node, so the durable record of what's
//! allowed must live here too (the GUI projects it and drives it, the way it
//! does for ownership). A fresh start therefore reclassifies a peer as
//! *shared* with its grants instead of forgetting them — the durability gap
//! that made sharing no better than a room.
//!
//! A share is with a **person**, not one machine (people bring fleets), and
//! its grants split by who authored them:
//!
//!  * **outbound** (`out_grants`) — grants *I* extended: what this person may
//!    do with *my* stuff ("Alex may receive my screen"). Minted only by my own
//!    explicit action.
//!  * **inbound** (`in_grants`) — grants *they* extended to me: what I may do
//!    with *their* stuff ("I may receive Alex's camera"). Safe to record from
//!    an authenticated peer, because they only ever widen what I may pull from
//!    them, never what they may do to me.
//!
//! Authorization unions the two — the grant's `role` (`Provide`/`Consume`)
//! already encodes direction — so the projected [`Share`] feeds the existing
//! `Catalog` gate unchanged. The split exists for the negotiation trust rule
//! (an inbound offer must never mint an outbound grant) and the UI's two
//! sides; it is invisible to the route check.

use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

use allmystuff_graph::{Grant, NodeId, Person, PersonId, Share};
pub(crate) use allmystuff_peer::sharing::external_audience;
use allmystuff_peer::sharing::pubkey_part;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

/// One durable share relationship with a person. Additive + `#[serde(default)]`
/// so an older file (or none) still loads.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct PersistedShare {
    person: Person,
    /// Direct grant to one Limited device. Keep the binding after eviction
    /// and never let a future fleet inherit this device's resources.
    #[serde(default)]
    device_only: bool,
    /// The peer nodes this person brings, in canonical-pubkey form, so a
    /// device of theirs that reconnects (or appears in display form) re-binds
    /// to the same share.
    #[serde(default)]
    nodes: Vec<NodeId>,
    /// Re-send an empty snapshot on reconnect if the last grant was revoked offline.
    #[serde(default)]
    published: bool,
    /// Grants *I* extended — what they may do with my stuff.
    #[serde(default)]
    out_grants: Vec<Grant>,
    /// Grants *they* extended to me — what I may do with their stuff.
    #[serde(default)]
    in_grants: Vec<Grant>,
}

/// GUI-facing view of one durable share. `grants` preserves the existing
/// union consumed by older clients and graph hydration; the directional sets
/// carry the source-of-truth split the sharing UI needs to say what I shared
/// versus what the other person shared.
#[derive(Debug, Clone, Serialize)]
pub struct ShareSnapshot {
    pub person: Person,
    pub nodes: Vec<NodeId>,
    pub grants: Vec<Grant>,
    pub out_grants: Vec<Grant>,
    pub in_grants: Vec<Grant>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub dismissed_grants: Vec<Grant>,
}

/// The durable part of the record.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Persisted {
    #[serde(default)]
    version: u64,
    #[serde(default)]
    shares: Vec<PersistedShare>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    management: Vec<SharePolicy>,
}

type Inner = Persisted;

// Only a withdrawal of ordinary shares. This record can never grant management,
// authorize a connection, or create an ordinary share.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct SharePolicy {
    pub fleet: String,
    pub host: String,
    pub revision: u64,
    pub recipients: BTreeMap<String, Coverage>,
    // Local delivery receipts only. Never send these with the policy.
    #[serde(default, skip_serializing_if = "HashSet::is_empty")]
    pub confirmed: HashSet<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Coverage {
    pub since: u64,
    pub active: bool,
}

impl SharePolicy {
    pub fn covers(&self, key: &str) -> bool {
        self.recipients
            .get(pubkey_part(key))
            .is_some_and(|r| r.active)
    }

    // Keep the last start for each recipient after removal. A source that
    // missed both transitions must still retire once, even on a cold start.
    pub fn update(&mut self, active: &HashSet<String>) {
        if active.iter().all(|k| self.covers(k))
            && self
                .recipients
                .iter()
                .all(|(k, c)| !c.active || active.contains(k))
        {
            return;
        }
        self.revision += 1;
        self.confirmed.clear();
        for (key, c) in &mut self.recipients {
            c.active &= active.contains(key);
        }
        for key in active {
            if !self.covers(key) {
                self.recipients.insert(
                    key.clone(),
                    Coverage {
                        since: self.revision,
                        active: true,
                    },
                );
            }
        }
    }
}

fn retire(rows: &mut [PersistedShare], covered: impl Fn(&str) -> bool) {
    for row in rows {
        if !row.out_grants.is_empty() && row.nodes.iter().any(|n| covered(pubkey_part(n.as_str())))
        {
            row.out_grants.clear();
            // The peer may be offline. Republish the empty selection on reconnect.
            row.published = true;
        }
    }
}

impl Persisted {
    fn check_recipient(&self, person: &Person, nodes: &[NodeId]) -> Result<(), String> {
        let covered = |n: &NodeId| self.management.iter().any(|p| p.covers(n.as_str()));
        if nodes.iter().any(covered)
            || self.shares.iter().any(|row| {
                (row.person.id == person.id
                    || row.nodes.first().is_some_and(|anchor| {
                        nodes
                            .iter()
                            .any(|n| pubkey_part(n.as_str()) == pubkey_part(anchor.as_str()))
                    }))
                    && row.nodes.iter().any(covered)
            })
        {
            return Err(
                "This fleet manages yours. Remove external management before sharing again.".into(),
            );
        }
        Ok(())
    }
}

/// The live shares store. Cheap to share behind an `Arc`.
pub struct Shares {
    path: Option<PathBuf>,
    inner: Mutex<Inner>,
}

impl Shares {
    /// Load the record from disk (or start blank).
    pub fn load() -> Self {
        Self::load_at(store_path())
    }

    /// Load from an explicit path (`None` = in-memory, every `persist` a
    /// no-op "ok"). The seam the tests use, and what [`Shares::load`] funnels
    /// through.
    pub(crate) fn load_at(path: Option<PathBuf>) -> Self {
        // Missing → blank; corrupt → quarantined + blank, loudly (silently
        // blank would drop every standing share without a trace).
        let persisted: Persisted = path
            .as_ref()
            .map(|p| crate::persist::load_json(p))
            .unwrap_or_default();
        let store = Shares {
            path,
            inner: Mutex::new(persisted),
        };
        if let Err(e) = store.upgrade_mesh_rows() {
            tracing::warn!("Could not upgrade saved shares: {e}");
        }
        store
    }

    /// Migrate a pre-fleet device record using the actual invitation binding.
    /// Older UIs sometimes keyed it by the advertised owner. That string is
    /// not evidence of membership. Incoming copies stay with their sender.
    fn upgrade_mesh_rows(&self) -> Result<(), String> {
        let mut state = self.inner.lock();
        let mut rows = state.shares.clone();
        let mut moved = Vec::new();
        for r in &mut rows {
            if r.out_grants.is_empty() || !r.person.id.as_str().starts_with("person:") {
                continue;
            }
            let Some(n) = r.nodes.first() else { continue };
            let key = pubkey_part(n.as_str());
            // Stable peer public keys only. Leave other identifier schemes alone.
            if key.len() != 52 {
                continue;
            }
            r.published = true;
            let id: PersonId = format!("person:{key}").into();
            if r.person.id != id {
                moved.push((
                    Person {
                        id,
                        name: r.person.name.clone(),
                    },
                    r.nodes.clone(),
                    std::mem::take(&mut r.out_grants),
                ));
                r.published = false;
                r.nodes.truncate(1);
            }
        }
        for (person, nodes, grants) in moved {
            let dest = ensure_share(&mut rows, &person);
            if dest.out_grants.is_empty() {
                dest.nodes = nodes;
            }
            dest.published = true;
            for grant in grants {
                merge_grant(&mut dest.out_grants, grant);
            }
        }
        // An old, already-vouched roster is sufficient to fold exact duplicates
        // offline. Partially overlapping lists have to wait for the peer.
        let mut known = std::collections::BTreeMap::new();
        for i in 0..rows.len() {
            if rows[i].out_grants.is_empty()
                || rows[i].nodes.len() < 2
                || !rows[i].person.id.as_str().starts_with("person:")
            {
                continue;
            }
            let mut audience: Vec<_> = rows[i]
                .nodes
                .iter()
                .map(|n| pubkey_part(n.as_str()).to_owned())
                .collect();
            audience.sort();
            let idx: usize = *known.entry(audience).or_insert(i);
            if idx != i {
                for grant in std::mem::take(&mut rows[i].out_grants) {
                    merge_grant(&mut rows[idx].out_grants, grant);
                }
                rows[i].nodes.truncate(1);
                rows[i].published = false;
            }
        }
        rows.retain(|r| {
            r.published
                || !r.out_grants.is_empty()
                || !r.in_grants.is_empty()
                || r.person.id.as_str().starts_with("direct:")
        });
        self.commit(&mut state, rows)
    }

    /// A share belongs to its invited device, not to its display name. Once
    /// that anchor joins us, retire the entire selection in both directions.
    /// Never promote a vouched sibling to be the new owner of the grant.
    /// If only a sibling joined, preserve the original external selection.
    pub(crate) fn remove_self_shares(&self, own: &HashSet<String>) -> Result<bool, String> {
        let mut current = self.inner.lock();
        let mut rows = current.shares.clone();
        rows.retain_mut(|row| {
            row.device_only || external_audience(&row.person, &mut row.nodes, own)
        });
        if rows == current.shares {
            return Ok(false);
        }
        self.commit(&mut current, rows)?;
        Ok(true)
    }

    /// Every share, projected to the graph's [`Share`] shape (grants unioned
    /// across inbound + outbound) — what the snapshot hands the GUI and what
    /// stamps a peer's [`allmystuff_graph::Relationship::Shared`].
    pub fn shares(&self) -> Vec<Share> {
        let i = self.inner.lock();
        i.shares.iter().map(project).collect()
    }

    /// Every share for a control snapshot, retaining authoring direction.
    ///
    /// The old GUI inferred direction from the capability's device id after
    /// [`Self::shares`] flattened the sets. That became lossy as soon as
    /// canonical mesh ids and display ids diverged, and it can never classify
    /// an unscoped legacy grant. Keep the union for compatibility, while
    /// exposing the already-persisted directional truth alongside it.
    pub fn snapshots(&self) -> Vec<ShareSnapshot> {
        let i = self.inner.lock();
        i.shares.iter().map(snapshot).collect()
    }

    /// The person a peer node belongs to, if it's part of a share — the hook
    /// the enforcement gates use to ask "does a grant cover this?".
    pub fn person_for_node(&self, node: &str) -> Option<Person> {
        let canon = pubkey_part(node);
        let i = self.inner.lock();
        i.shares
            .iter()
            .find(|s| s.nodes.iter().any(|n| pubkey_part(n.as_str()) == canon))
            .map(|s| s.person.clone())
    }

    /// A device can be bound to both a fleet share and a direct share. Check
    /// each bound record for a locally authored grant that covers the request.
    pub fn any_out_grant_for_node(&self, node: &str, permits: impl FnMut(&Grant) -> bool) -> bool {
        let canon = pubkey_part(node);
        self.inner
            .lock()
            .shares
            .iter()
            .filter(|share| share.nodes.iter().any(|n| pubkey_part(n.as_str()) == canon))
            .flat_map(|share| &share.out_grants)
            .any(permits)
    }

    /// The union of grants (inbound + outbound) in this person's share —
    /// every grant that could authorize a route involving their devices.
    pub fn grants_for(&self, person: &PersonId) -> Vec<Grant> {
        let i = self.inner.lock();
        i.shares
            .iter()
            .find(|s| &s.person.id == person)
            .map(union_grants)
            .unwrap_or_default()
    }

    /// The **outbound** grants this person holds from me — what they may do
    /// with my stuff. This is the authoritative set an [`ShareControl::Invite`]
    /// carries to the peer (sent whole, since the peer records inbound by
    /// replacement), and the set a full "stop sharing" must revoke on the wire.
    pub fn out_grants_for(&self, person: &PersonId) -> Vec<Grant> {
        let i = self.inner.lock();
        i.shares
            .iter()
            .find(|s| &s.person.id == person)
            .map(|s| s.out_grants.clone())
            .unwrap_or_default()
    }

    /// The peer nodes this person brings (canonical pubkey form) — who to tell
    /// when a grant changes, so every device of theirs converges.
    pub fn nodes_for(&self, person: &PersonId) -> Vec<NodeId> {
        let i = self.inner.lock();
        i.shares
            .iter()
            .find(|s| &s.person.id == person)
            .map(|s| s.nodes.clone())
            .unwrap_or_default()
    }

    /// Collapse the old per-member index and any earlier device shares to one
    /// outgoing selection on this source. Only an approved roster may call
    /// this. Never infer the recipient from an advertised name or owner ID.
    pub(crate) fn bind_fleet(
        &self,
        anchor: &Person,
        members: &[NodeId],
        departed: &[NodeId],
    ) -> Result<(), String> {
        let mut current = self.inner.lock();
        let mut rows = current.shares.clone();
        let mut outgoing = Vec::new();
        let mut incoming = Vec::new();
        for row in &mut rows {
            if row.device_only {
                continue;
            }
            let old = row.person.id.as_str().strip_prefix("direct:");
            let Some(key) = row.nodes.first().map(|n| pubkey_part(n.as_str())) else {
                continue;
            };
            if departed.iter().any(|d| d.as_str() == key) {
                // A departed member cannot keep an old copy of the fleet permissions.
                row.out_grants.clear();
                if old.is_some() {
                    row.in_grants.clear();
                }
                continue;
            }
            if !members.iter().any(|n| n.as_str() == key) {
                continue;
            }
            if old.is_some() {
                incoming.push((key.to_owned(), std::mem::take(&mut row.in_grants)));
            }
            for grant in row.out_grants.drain(..) {
                merge_grant(&mut outgoing, grant);
            }
            row.nodes.truncate(1);
            row.published = false;
        }
        // Preserve each *source* separately. An inbound record can never
        // create a permission for a remote device to use this computer.
        for (key, grants) in incoming {
            if grants.is_empty() {
                continue;
            }
            let p = Person {
                id: format!("person:{key}").into(),
                name: anchor.name.clone(),
            };
            let row = ensure_share(&mut rows, &p);
            add_node(row, &NodeId::from(key.as_str()));
            for g in grants {
                merge_grant(&mut row.in_grants, g);
            }
        }
        rows.retain(|r| {
            !r.person.id.as_str().starts_with("direct:")
                || !r.in_grants.is_empty()
                || !r.out_grants.is_empty()
        });
        if !outgoing.is_empty() {
            let row = ensure_share(&mut rows, anchor);
            row.published = true;
            row.nodes = members.to_vec();
            row.out_grants = outgoing;
        }
        self.commit(&mut current, rows)
    }

    // A computer can leave one fleet and join another. Old grants stay gone,
    // but an old fleet must not control which new shares the owner can make.
    pub(crate) fn scope_share_policies(&self, fleet: &str) -> Result<bool, String> {
        let mut current = self.inner.lock();
        if current.management.iter().all(|p| p.fleet == fleet) {
            return Ok(false);
        }
        let mut next = current.clone();
        next.management.retain(|p| p.fleet == fleet);
        self.save_next(&mut current, next)?;
        Ok(true)
    }

    pub(crate) fn share_policy(&self, fleet: &str, host: &str) -> SharePolicy {
        self.inner
            .lock()
            .management
            .iter()
            .find(|p| p.fleet == fleet && p.host == host)
            .cloned()
            .unwrap_or_else(|| SharePolicy {
                fleet: fleet.into(),
                host: host.into(),
                revision: 0,
                recipients: BTreeMap::new(),
                confirmed: HashSet::new(),
            })
    }

    pub(crate) fn confirm_policy(
        &self,
        fleet: &str,
        host: &str,
        revision: u64,
        peer: &str,
    ) -> Result<(), String> {
        let mut current = self.inner.lock();
        let mut next = current.clone();
        if let Some(policy) = next
            .management
            .iter_mut()
            .find(|p| p.fleet == fleet && p.host == host && p.revision == revision)
        {
            if policy.confirmed.insert(peer.into()) {
                self.save_next(&mut current, next)?;
            }
        }
        Ok(())
    }

    /// Save the receipts and the removal in one atomic write. Empty invitations
    /// are delivery only. The enforcing node stops allowing access at commit.
    pub(crate) fn apply_share_policy(
        &self,
        policy: SharePolicy,
    ) -> Result<Vec<ShareSnapshot>, String> {
        let mut current = self.inner.lock();
        let previous = current
            .management
            .iter()
            .find(|p| p.fleet == policy.fleet && p.host == policy.host);
        if previous.is_some_and(|p| p.revision >= policy.revision) {
            return Ok(Vec::new());
        }
        let mut next = current.clone();
        retire(&mut next.shares, |key| {
            policy.recipients.get(key).is_some_and(|c| {
                c.active
                    || previous
                        .and_then(|p| p.recipients.get(key))
                        .is_none_or(|old| old.since < c.since)
            })
        });
        let retired = current
            .shares
            .iter()
            .zip(&next.shares)
            .filter(|(before, after)| before.out_grants != after.out_grants)
            .map(|(_, row)| snapshot(row))
            .collect();
        next.management
            .retain(|p| p.fleet != policy.fleet || p.host != policy.host);
        next.management.push(policy);
        self.save_next(&mut current, next)?;
        Ok(retired)
    }

    fn save_next(&self, current: &mut Inner, mut next: Inner) -> Result<(), String> {
        next.version = current.version + 1;
        if !persist(&self.path, &next) {
            return Err("Could not save sharing permissions".into());
        }
        *current = next;
        Ok(())
    }

    fn commit(&self, current: &mut Inner, mut shares: Vec<PersistedShare>) -> Result<(), String> {
        // A later direct bind or sibling confirmation can identify a previously
        // unbound recipient. Never merge an old selection into a managed fleet.
        retire(&mut shares, |key| {
            current.management.iter().any(|p| p.covers(key))
        });
        if current.shares == shares {
            return Ok(());
        }
        self.save_next(
            current,
            Inner {
                shares,
                management: current.management.clone(),
                version: 0,
            },
        )
    }

    /// The same compare-and-swap for a shared mesh and a direct channel.
    /// Existing resources keep their wire IDs for revocation by older peers.
    pub(crate) fn device_only(&self, peer: &str) -> bool {
        self.inner.lock().shares.iter().any(|r| {
            r.device_only
                && r.nodes
                    .first()
                    .is_some_and(|n| pubkey_part(n.as_str()) == pubkey_part(peer))
        })
    }

    pub(crate) fn set_selection(
        &self,
        person: &Person,
        nodes: &[NodeId],
        expected: Vec<String>,
        grants: Vec<Grant>,
    ) -> Result<(), String> {
        self.save_selection(person, nodes, expected, grants, false)
    }

    pub(crate) fn save_selection(
        &self,
        person: &Person,
        nodes: &[NodeId],
        mut expected: Vec<String>,
        grants: Vec<Grant>,
        device_only: bool,
    ) -> Result<(), String> {
        let mut current = self.inner.lock();
        if !grants.is_empty() {
            current.check_recipient(person, nodes)?;
        }
        let mut rows = current.shares.clone();
        let row = ensure_share(&mut rows, person);
        let mut previous: Vec<_> = row.out_grants.iter().map(|g| g.id.clone()).collect();
        previous.sort();
        expected.sort();
        if previous != expected {
            return Err("The share changed. Review the latest selection.".into());
        }
        if !row.out_grants.is_empty() && row.nodes != nodes {
            return Err("The recipient fleet changed. Review this selection.".into());
        }
        if device_only || row.device_only {
            if nodes.len() != 1
                || person.id.as_str() != format!("person:{}", pubkey_part(nodes[0].as_str()))
            {
                return Err("Choose one device for this share.".into());
            }
            row.device_only = true;
        }
        row.nodes = nodes.to_vec();
        row.out_grants = grants;
        row.published = true;
        self.commit(&mut current, rows)
    }

    pub(crate) fn publisher_for(&self, peer: &str) -> Option<Person> {
        let key = pubkey_part(peer);
        self.inner
            .lock()
            .shares
            .iter()
            .filter(|r| {
                (r.published || !r.out_grants.is_empty())
                    && r.nodes.iter().any(|n| pubkey_part(n.as_str()) == key)
            })
            .max_by_key(|r| (!r.out_grants.is_empty(), r.nodes[0].as_str() == key))
            .map(|r| r.person.clone())
    }

    /// A member can be reached by its own key or an anchor that vouched
    /// for it. Prefer the original invitation until duplicates converge.
    pub(crate) fn selection_for(&self, peer: &str) -> Option<ShareSnapshot> {
        let key = pubkey_part(peer);
        self.inner
            .lock()
            .shares
            .iter()
            .filter(|r| {
                !r.out_grants.is_empty() && r.nodes.iter().any(|n| pubkey_part(n.as_str()) == key)
            })
            .max_by_key(|r| r.nodes[0].as_str() == key)
            .map(snapshot)
    }

    /// Record an **outbound** grant — what this person may do with my stuff.
    /// Authored by me; de-duped by the grant's (content-derived) id so two
    /// structurally identical grants collapse to one. Returns whether the
    /// stored set changed.
    pub fn grant(&self, person: &Person, node: &NodeId, grant: Grant) -> bool {
        self.try_grant(person, node, grant).unwrap_or(false)
    }

    pub(crate) fn try_grant(
        &self,
        person: &Person,
        node: &NodeId,
        grant: Grant,
    ) -> Result<bool, String> {
        self.grant_to(person, node, grant, false)
    }

    pub(crate) fn grant_to(
        &self,
        person: &Person,
        node: &NodeId,
        grant: Grant,
        device_only: bool,
    ) -> Result<bool, String> {
        // Preserve wire IDs from older clients for reliable revocation.
        // Grant::permits interprets their screen:<monitor> scope as Screens;
        // current clients and Grant::scoped create one synthetic screen grant.
        let mut i = self.inner.lock();
        i.check_recipient(person, std::slice::from_ref(node))?;
        let s = ensure_share(&mut i.shares, person);
        let narrow = device_only && !s.device_only;
        if device_only || s.device_only {
            if person.id.as_str() != format!("person:{}", pubkey_part(node.as_str()))
                || s.nodes
                    .iter()
                    .any(|n| pubkey_part(n.as_str()) != pubkey_part(node.as_str()))
            {
                return Err("Review the device share before continuing.".into());
            }
            s.device_only = true;
        }
        add_node(s, node);
        s.published = true;
        let changed = upsert_grant(&mut s.out_grants, grant) || narrow;
        if changed {
            i.version += 1;
            persist(&self.path, &i);
        }
        Ok(changed)
    }

    /// Replace this person's **inbound** grant set with what a peer extended
    /// to me — what I may do with their stuff. Safe from an authenticated
    /// peer (it only widens what I may pull from them). Returns whether the
    /// stored set changed.
    pub fn record_inbound(&self, person: &Person, node: &NodeId, grants: Vec<Grant>) -> bool {
        self.record_invitation(person, node, grants, false)
    }
    pub(crate) fn record_invitation(
        &self,
        person: &Person,
        node: &NodeId,
        grants: Vec<Grant>,
        device_only: bool,
    ) -> bool {
        let mut i = self.inner.lock();
        if grants.is_empty() && !i.shares.iter().any(|r| r.person.id == person.id) {
            return false;
        }
        let s = ensure_share(&mut i.shares, person);
        if s.nodes.is_empty() {
            add_node(s, node);
        }
        let changed = device_only && !s.device_only;
        if changed && s.nodes.len() == 1 {
            s.device_only = true;
        }
        if !changed && s.in_grants == grants {
            return false;
        }
        s.in_grants = grants;
        i.version += 1;
        persist(&self.path, &i);
        true
    }

    /// Only the original recipient may refresh its sibling roster. Replace
    /// it so an evicted sibling loses access. Combining two saved grants
    /// requires independent confirmation of the same audience from both
    /// anchors. A voucher cannot annex another device's grants by naming it.
    pub fn vouch_siblings(&self, voucher: &str, siblings: &[NodeId]) -> bool {
        let key = pubkey_part(voucher);
        let mut current = self.inner.lock();
        let mut rows = current.shares.clone();
        let Some(idx) = rows.iter().position(|r| {
            !r.device_only
                && !r.person.id.as_str().starts_with("direct:")
                && !r.out_grants.is_empty()
                && r.nodes
                    .first()
                    .is_some_and(|n| pubkey_part(n.as_str()) == key)
        }) else {
            return false;
        };
        let r = &mut rows[idx];
        r.nodes.truncate(1);
        for n in siblings {
            add_node(r, n)
        }
        r.nodes[1..].sort_by(|a, b| a.as_str().cmp(b.as_str()));
        let members = r.nodes.clone();
        let mut merged = Vec::new();
        for (i, other) in rows.iter_mut().enumerate() {
            if i != idx
                && !other.person.id.as_str().starts_with("direct:")
                && other.nodes.len() == members.len()
                && other.nodes.iter().all(|n| members.contains(n))
            {
                merged.append(&mut other.out_grants);
                other.nodes.truncate(1);
                other.published = false;
            }
        }
        for g in merged {
            merge_grant(&mut rows[idx].out_grants, g);
        }
        current.shares != rows && self.commit(&mut current, rows).is_ok()
    }
    /// Revoke a grant by id from this person's share (either direction).
    /// The id is content-derived, so it names the same grant across a restart
    /// and on both peers. Returns whether anything was removed.
    pub fn revoke(&self, person: &PersonId, grant_id: &str) -> bool {
        !self.revoke_ids(person, grant_id).is_empty()
    }

    /// Screens is one permission, including when disk still contains several
    /// old per-monitor grants. Return every original ID so the caller can
    /// revoke those records on older peers that only understand exact IDs.
    pub fn revoke_ids(&self, person: &PersonId, grant_id: &str) -> Vec<String> {
        let mut i = self.inner.lock();
        let Some(s) = i.shares.iter_mut().find(|s| &s.person.id == person) else {
            return Vec::new();
        };
        let screen = s
            .out_grants
            .iter()
            .chain(&s.in_grants)
            .find(|g| g.id == grant_id)
            .and_then(Grant::screen_share_node)
            .map(str::to_owned);
        let mut removed = Vec::new();
        for grants in [&mut s.out_grants, &mut s.in_grants] {
            grants.retain(|g| {
                let matches = g.id == grant_id
                    || screen
                        .as_deref()
                        .is_some_and(|node| g.screen_share_node() == Some(node));
                if matches && !removed.contains(&g.id) {
                    removed.push(g.id.clone());
                }
                !matches
            });
        }
        if !removed.is_empty() {
            i.version += 1;
            persist(&self.path, &i);
        }
        removed
    }

    /// Drop a person's whole share — the durable "stop sharing with Alex".
    /// Returns whether a record was removed.
    pub fn stop_sharing(&self, person: &PersonId) -> bool {
        let mut i = self.inner.lock();
        let before = i.shares.len();
        i.shares.retain(|s| &s.person.id != person);
        let removed = i.shares.len() != before;
        if removed {
            i.version += 1;
            persist(&self.path, &i);
        }
        removed
    }
}

fn snapshot(row: &PersistedShare) -> ShareSnapshot {
    ShareSnapshot {
        person: row.person.clone(),
        nodes: row.nodes.clone(),
        grants: union_grants(row),
        out_grants: row.out_grants.clone(),
        in_grants: row.in_grants.clone(),
        dismissed_grants: Vec::new(),
    }
}

/// Project a stored share to the graph's [`Share`] (grants unioned).
fn project(s: &PersistedShare) -> Share {
    Share {
        person: s.person.clone(),
        grants: union_grants(s),
    }
}

/// Outbound + inbound grants as one set, de-duped by id (the union the
/// `Catalog` checks; role already encodes direction).
fn union_grants(s: &PersistedShare) -> Vec<Grant> {
    let mut out = s.out_grants.clone();
    for g in &s.in_grants {
        if !out.iter().any(|x| x.id == g.id) {
            out.push(g.clone());
        }
    }
    out
}

/// The mutable share for `person`, created if absent; refreshes a non-empty
/// display name. Uses an owned index so the lookup borrow is released before
/// the push.
fn ensure_share<'a>(
    shares: &'a mut Vec<PersistedShare>,
    person: &Person,
) -> &'a mut PersistedShare {
    match shares.iter().position(|s| s.person.id == person.id) {
        Some(pos) => {
            if !person.name.is_empty() {
                shares[pos].person.name = person.name.clone();
            }
            &mut shares[pos]
        }
        None => {
            shares.push(PersistedShare {
                person: person.clone(),
                device_only: false,
                nodes: Vec::new(),
                published: false,
                out_grants: Vec::new(),
                in_grants: Vec::new(),
            });
            shares.last_mut().expect("just pushed")
        }
    }
}

/// Add `node` to a share's device list, matching by canonical pubkey so a
/// machine in display form and bare form never doubles up.
fn add_node(s: &mut PersistedShare, node: &NodeId) {
    let canon = pubkey_part(node.as_str());
    if !s.nodes.iter().any(|n| pubkey_part(n.as_str()) == canon) {
        s.nodes.push(NodeId::from(canon));
    }
}

fn merge_grant(grants: &mut Vec<Grant>, grant: Grant) {
    if !grants.iter().any(|g| {
        g.id == grant.id
            || (g.media == grant.media && g.role == grant.role && g.capability == grant.capability)
    }) {
        grants.push(grant)
    }
}

/// Insert or replace `grant` by its (content-derived) id. Returns whether the
/// list changed.
fn upsert_grant(grants: &mut Vec<Grant>, grant: Grant) -> bool {
    match grants.iter().position(|g| g.id == grant.id) {
        Some(pos) => {
            if grants[pos] != grant {
                grants[pos] = grant;
                true
            } else {
                false
            }
        }
        None => {
            grants.push(grant);
            true
        }
    }
}

/// Write the durable part. Returns whether it was saved (a missing home dir —
/// an ephemeral/test environment — counts as "nothing to persist, ok").
fn persist(path: &Option<PathBuf>, inner: &Inner) -> bool {
    let Some(path) = path else { return true };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    match serde_json::to_string_pretty(inner) {
        Ok(json) => crate::persist::write_atomic(path, json.as_bytes()).is_ok(),
        Err(_) => false,
    }
}

/// `~/.myownmesh/allmystuff-shares.json`, honouring `MYOWNMESH_HOME` — the
/// same home the control socket, identity, and ownership record use.
fn store_path() -> Option<PathBuf> {
    Some(allmystuff_protocol::myownmesh_state_dir()?.join("allmystuff-shares.json"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use allmystuff_graph::{GrantRole, MediaKind};

    /// A store with no backing file — every `persist` is a no-op "ok".
    fn memory() -> Shares {
        Shares::load_at(None)
    }

    fn alex() -> Person {
        Person {
            id: "person:alex".into(),
            name: "Alex".into(),
        }
    }

    fn screen_to_alex() -> Grant {
        // Outbound: Alex may receive my screen.
        Grant::scoped(
            &alex().id,
            MediaKind::Display,
            GrantRole::Consume,
            None,
            "Receive your screen",
        )
    }

    #[test]
    fn management_retires_only_outbound_even_after_restart_and_removal() {
        let path = std::env::temp_dir().join(format!("ams-retire-{}.json", unique()));
        let shares = Shares::load_at(Some(path.clone()));
        let node = NodeId::from("alex");
        let person = alex();
        let other = Person {
            id: "person:else".into(),
            name: person.name.clone(),
        };
        let grant = screen_to_alex();
        shares.grant(&person, &node, grant.clone());
        shares.record_inbound(&person, &node, vec![grant.clone()]);
        shares.grant(&other, &"else".into(), grant.clone());
        shares.vouch_siblings("alex", &["gateway".into()]);
        let mut policy = shares.share_policy("local", "signer");
        policy.update(&HashSet::from(["gateway".to_string()]));
        assert_eq!(shares.apply_share_policy(policy.clone()).unwrap().len(), 1);
        shares
            .confirm_policy("local", "signer", policy.revision, "source")
            .unwrap();
        assert!(Shares::load_at(Some(path.clone()))
            .share_policy("local", "signer")
            .confirmed
            .contains("source"));
        assert!(!shares.any_out_grant_for_node("alex", |_| true));
        assert!(shares.any_out_grant_for_node("else", |_| true));
        assert!(shares.publisher_for("alex").is_some());
        assert!(shares.try_grant(&person, &node, grant.clone()).is_err());
        assert!(shares
            .set_selection(
                &person,
                std::slice::from_ref(&node),
                vec![],
                vec![grant.clone()]
            )
            .is_err());
        assert!(shares
            .set_selection(
                &person,
                &[node.clone(), "gateway".into()],
                vec![],
                vec![grant.clone()]
            )
            .is_err());
        assert_eq!(
            shares
                .snapshots()
                .iter()
                .find(|r| r.person.id == person.id)
                .unwrap()
                .in_grants,
            vec![grant.clone()]
        );
        policy.update(&HashSet::new());
        shares.apply_share_policy(policy).unwrap();
        shares
            .confirm_policy("local", "signer", 1, "source")
            .unwrap();
        let reopened = Shares::load_at(Some(path.clone()));
        assert!(reopened
            .share_policy("local", "signer")
            .confirmed
            .is_empty());
        assert!(!reopened.any_out_grant_for_node("alex", |_| true));
        assert!(!reopened.any_out_grant_for_node("gateway", |_| true));
        assert!(reopened
            .set_selection(
                &person,
                &[node],
                vec![grant.id.clone()],
                vec![grant.clone()]
            )
            .is_err());
        assert!(reopened.try_grant(&person, &"alex".into(), grant).unwrap());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn management_cannot_follow_a_device_to_another_fleet() {
        let shares = memory();
        let mut policy = shares.share_policy("original", "host");
        policy.update(&HashSet::from(["alex".to_owned()]));
        shares.grant(&alex(), &"alex".into(), screen_to_alex());
        shares.apply_share_policy(policy).unwrap();
        assert!(!shares.scope_share_policies("original").unwrap());
        assert!(!shares.grant(&alex(), &"alex".into(), screen_to_alex()));
        assert!(shares.scope_share_policies("new").unwrap());
        assert!(!shares.any_out_grant_for_node("alex", |_| true));
        assert!(shares.grant(&alex(), &"alex".into(), screen_to_alex()));
    }

    #[test]
    fn management_offline_source_retires_once_and_rejects_replays() {
        let shares = memory();
        let node = NodeId::from("alex");
        let grant = screen_to_alex();
        let mut policy = shares.share_policy("local", "signer");
        policy.update(&HashSet::from(["alex".to_owned()]));
        let active = policy.clone();
        policy.update(&HashSet::new());
        let direct = Person {
            id: "direct:alex".into(),
            name: "Alex".into(),
        };
        shares.grant(&direct, &node, grant.clone());
        shares.apply_share_policy(policy.clone()).unwrap();
        assert!(!shares.any_out_grant_for_node("alex", |_| true));
        shares.grant(&direct, &node, grant);
        shares.apply_share_policy(active).unwrap();
        shares.apply_share_policy(policy.clone()).unwrap();
        policy.update(&HashSet::from(["else".to_owned()]));
        shares.apply_share_policy(policy.clone()).unwrap();
        assert!(shares.any_out_grant_for_node("alex", |_| true));
        policy.update(&HashSet::from(["alex".to_owned()]));
        shares.apply_share_policy(policy).unwrap();
        assert!(!shares.any_out_grant_for_node("alex", |_| true));
    }

    #[test]
    fn mesh_upgrade_uses_the_invited_key_and_not_the_advertised_owner() {
        let path = std::env::temp_dir().join(format!("ams-mesh-upgrade-{}.json", unique()));
        let key = "b".repeat(52);
        let node = NodeId::from(key.as_str());
        let id = PersonId::from(format!("person:{key}"));
        let original = Shares::load_at(Some(path.clone()));
        original.grant(&alex(), &node, old_screen("old", "mine:screen:5"));
        original.record_inbound(
            &alex(),
            &"alex".into(),
            vec![old_screen("their", "alex:screen")],
        );
        let upgraded = Shares::load_at(Some(path.clone()));
        assert!(!upgraded.any_out_grant_for_node("alex", |_| true));
        assert!(upgraded.any_out_grant_for_node(&key, |g| g.id == "old"));
        assert!(upgraded.vouch_siblings(&key, &["phone".into()]));
        assert!(upgraded.any_out_grant_for_node("phone", |g| g.id == "old"));
        assert_eq!(upgraded.grants_for(&alex().id)[0].id, "their");
        assert_eq!(upgraded.out_grants_for(&id).len(), 1);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn migration_is_durable_idempotent_and_separates_direction_and_device() {
        let path = std::env::temp_dir().join(format!("ams-upgrade-{}.json", unique()));
        let store = Shares::load_at(Some(path.clone()));
        let anchor = alex();
        let members = vec![NodeId::from("alex"), NodeId::from("desk")];
        let old = Person {
            id: "direct:desk".into(),
            name: "Alex".into(),
        };
        let other = Person {
            id: "person:other".into(),
            name: "Alex".into(),
        };
        let grant = old_screen("desk-monitor", "mine:screen:17");
        store.grant(&other, &"other".into(), old_screen("other", "mine:screen"));
        store.grant(&old, &members[1], grant.clone());
        store.grant(
            &anchor,
            &members[0],
            old_screen("same-monitor", "mine:screen:17"),
        );
        store.record_inbound(
            &old,
            &members[1],
            vec![old_screen("incoming", "desk:screen")],
        );
        store.bind_fleet(&anchor, &members, &[]).unwrap();
        let first = std::fs::read(&path).unwrap();
        let store = Shares::load_at(Some(path.clone()));
        store.bind_fleet(&anchor, &members, &[]).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), first);
        assert_eq!(store.out_grants_for(&anchor.id).len(), 1);
        assert_eq!(
            store.grants_for(&PersonId::from("person:desk"))[0].id,
            "incoming"
        );
        assert!(store.grants_for(&old.id).is_empty());
        assert!(store.any_out_grant_for_node("desk", |g| g.media == MediaKind::Display));
        assert!(!store.any_out_grant_for_node("desk", |g| g.id == "incoming" || g.id == "other"));
        assert!(store
            .set_selection(&anchor, &members, vec![], vec![])
            .is_err());
        store
            .bind_fleet(&anchor, &["alex".into(), "new".into()], &["desk".into()])
            .unwrap();
        assert!(!store.any_out_grant_for_node("desk", |_| true));
        assert!(store.any_out_grant_for_node("new", |_| true));
        let expected = store
            .out_grants_for(&anchor.id)
            .into_iter()
            .map(|g| g.id)
            .collect();
        store
            .set_selection(&anchor, &["alex".into(), "new".into()], expected, vec![])
            .unwrap();
        assert!(!store.any_out_grant_for_node("alex", |_| true));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn mesh_upgrade_requires_reciprocal_membership_and_handles_eviction() {
        let sh = memory();
        let b = Person {
            id: "person:b".into(),
            name: "Alex".into(),
        };
        sh.grant(&alex(), &"alex".into(), old_screen("a", "local:screen"));
        sh.grant(&b, &"b".into(), old_screen("b", "local:screen"));
        assert!(sh.vouch_siblings("alex", &["b".into(), "phone".into()]));
        assert!(!sh.any_out_grant_for_node("phone", |g| g.id == "b"));
        assert!(!sh.vouch_siblings("phone", &["outsider".into()]));
        assert!(sh.vouch_siblings("b", &["alex".into(), "phone".into()]));
        assert!(sh.out_grants_for(&alex().id).is_empty());
        assert_eq!(sh.out_grants_for(&b.id).len(), 1);
        assert!(sh.vouch_siblings("b", &["alex".into()]));
        assert!(!sh.any_out_grant_for_node("phone", |_| true));
    }

    #[test]
    fn claiming_an_anchor_retires_legacy_and_incoming_shares_without_transferring_access() {
        let path = std::env::temp_dir().join(format!("ams-self-share-{}.json", unique()));
        let store = Shares::load_at(Some(path.clone()));
        let member = "m".repeat(52);
        let device = NodeId::from(format!("{member}-ABCDE"));
        let legacy = Person {
            id: member.clone().into(),
            name: "Alex".into(),
        };
        store.grant(&legacy, &device, screen_to_alex());
        assert!(store.vouch_siblings(&member, &["prior-sibling".into()]));
        let incoming = Person {
            id: format!("person:{member}").into(),
            name: "Alex".into(),
        };
        store.record_inbound(&incoming, &device, vec![screen_to_alex()]);
        store.grant(&alex(), &"external".into(), screen_to_alex());
        store.record_inbound(&alex(), &"external".into(), vec![screen_to_alex()]);
        assert!(store.vouch_siblings("external", &[device, "other".into()]));
        let own = HashSet::from([member]);
        assert!(store.remove_self_shares(&own).unwrap());
        assert!(!store.remove_self_shares(&own).unwrap());
        let restored = Shares::load_at(Some(path.clone()));
        let rows = restored.snapshots();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].person.id, alex().id);
        assert_eq!(
            rows[0].nodes,
            [NodeId::from("external"), NodeId::from("other")]
        );
        assert_eq!(rows[0].out_grants.len(), 1);
        assert_eq!(rows[0].in_grants.len(), 1);
        assert!(restored.selection_for("prior-sibling").is_none());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn own_key_without_a_binding_is_retired_but_display_names_cannot_remove_shares() {
        let own = HashSet::from(["alex".to_string()]);
        for key in ["person:alex", "direct:alex-12345", "alex"] {
            let person = Person {
                id: key.into(),
                name: "Same name".into(),
            };
            assert!(!external_audience(&person, &mut vec![], &own));
            assert!(external_audience(
                &person,
                &mut vec!["external".into()],
                &own
            ));
        }
    }

    fn old_screen(id: &str, capability: &str) -> Grant {
        Grant {
            id: id.into(),
            media: MediaKind::Display,
            role: GrantRole::Provide,
            capability: Some(capability.into()),
            label: "Old monitor share".into(),
        }
    }

    #[test]
    fn durable_screens_survive_reload_and_revoke_all_old_monitor_ids() {
        let path =
            std::env::temp_dir().join(format!("ams-screens-share-{}.json", std::process::id()));
        let legacy = Persisted {
            version: 1,
            management: Vec::new(),
            shares: vec![PersistedShare {
                person: alex(),
                device_only: false,
                nodes: vec!["alex".into()],
                published: false,
                out_grants: vec![
                    old_screen("old-primary", "me-A1234:screen"),
                    old_screen("old-third", "me-A1234:screen:1022298667"),
                    old_screen("other-machine", "other:screen:123"),
                ],
                in_grants: vec![],
            }],
        };
        std::fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let shares = Shares::load_at(Some(path.clone()));
        assert!(shares.out_grants_for(&alex().id).iter().any(|g| {
            g.permits(
                MediaKind::Display,
                GrantRole::Provide,
                &"me-A1234:screen:80937205".into(),
            )
        }));
        // Original IDs survive loading so old peers can still revoke them.
        let removed = shares.revoke_ids(&alex().id, "old-third");
        assert_eq!(removed, vec!["old-primary", "old-third"]);
        let reloaded = Shares::load_at(Some(path.clone()));
        let remaining = reloaded.out_grants_for(&alex().id);
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "other-machine");
        assert!(!remaining[0].permits(
            MediaKind::Display,
            GrantRole::Provide,
            &"me-A1234:screen:80937205".into()
        ));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn old_clients_can_revoke_using_their_original_monitor_ids() {
        let shares = memory();
        let peer = NodeId::from("alex");
        shares.grant(&alex(), &peer, old_screen("old-one", "me:screen:1"));
        shares.grant(&alex(), &peer, old_screen("old-two", "me:screen:2"));
        assert!(shares.out_grants_for(&alex().id).iter().all(|g| {
            g.permits(
                MediaKind::Display,
                GrantRole::Provide,
                &"me:screen:999".into(),
            )
        }));
        assert_eq!(
            shares.revoke_ids(&alex().id, "old-two"),
            vec!["old-one", "old-two"]
        );
        assert!(shares.out_grants_for(&alex().id).is_empty());
        assert!(shares.snapshots()[0].in_grants.is_empty());
    }

    #[test]
    fn an_outbound_grant_is_recorded_and_dedups_by_id() {
        let sh = memory();
        let node = NodeId::from("alexkey-AAAAA");
        assert!(sh.grant(&alex(), &node, screen_to_alex()));
        // The exact same grant again is a no-op.
        assert!(!sh.grant(&alex(), &node, screen_to_alex()));
        // Same scope, new label → same id: refreshes in place (still one
        // grant, newest label wins) rather than adding a duplicate.
        let relabelled = Grant::scoped(
            &alex().id,
            MediaKind::Display,
            GrantRole::Consume,
            None,
            "Cast to them",
        );
        assert!(sh.grant(&alex(), &node, relabelled));
        let grants = sh.grants_for(&alex().id);
        assert_eq!(grants.len(), 1, "de-duped by content-derived id");
        assert_eq!(grants[0].media, MediaKind::Display);
        assert_eq!(grants[0].label, "Cast to them");
    }

    #[test]
    fn revoke_removes_by_id_and_stop_sharing_drops_the_person() {
        let sh = memory();
        let node = NodeId::from("alex");
        sh.grant(&alex(), &node, screen_to_alex());
        assert!(sh.revoke(&alex().id, &screen_to_alex().id));
        assert!(sh.grants_for(&alex().id).is_empty());
        // Re-add, then stop sharing with the person entirely.
        sh.grant(&alex(), &node, screen_to_alex());
        assert!(sh.stop_sharing(&alex().id));
        assert!(sh.shares().is_empty());
        // Idempotent: nothing left to stop or revoke.
        assert!(!sh.stop_sharing(&alex().id));
        assert!(!sh.revoke(&alex().id, &screen_to_alex().id));
    }

    #[test]
    fn person_for_node_collapses_display_and_bare_pubkey() {
        let sh = memory();
        sh.grant(&alex(), &NodeId::from("alexkey-AB12C"), screen_to_alex());
        // The same machine in either form resolves to the same person.
        assert_eq!(sh.person_for_node("alexkey").unwrap().id, alex().id);
        assert_eq!(sh.person_for_node("alexkey-AB12C").unwrap().id, alex().id);
        assert!(sh.person_for_node("stranger").is_none());
    }

    #[test]
    fn folder_grants_on_a_direct_share_survive_an_earlier_fleet_binding() {
        let shares = memory();
        let fleet = alex();
        let device = Person {
            id: "person:alexdesk".into(),
            name: "Alex's desktop".into(),
        };
        let desktop = NodeId::from("alexdesk-A1234");
        let folder_grant = |person: &Person, capability: &str| {
            Grant::scoped(
                &person.id,
                MediaKind::Storage,
                GrantRole::Provide,
                Some(capability.into()),
                "Shared folder",
            )
        };
        let fleet_grant = folder_grant(&fleet, "source:folder:drive");
        let direct_grant = folder_grant(&device, "source:folder:footage");
        let inbound_grant = folder_grant(&device, "alexdesk:folder:incoming");
        shares.grant(&fleet, &"alexowner".into(), fleet_grant.clone());
        assert!(shares.vouch_siblings("alexowner", std::slice::from_ref(&desktop)));
        shares.grant(&device, &desktop, direct_grant.clone());
        shares.record_inbound(&device, &desktop, vec![inbound_grant.clone()]);

        // The first record represents the fleet, so a single-person lookup
        // would miss the directly granted folder for this same desktop.
        assert_eq!(shares.person_for_node("alexdesk").unwrap().id, fleet.id);
        assert!(shares.any_out_grant_for_node("alexdesk", |grant| grant == &fleet_grant));
        assert!(shares.any_out_grant_for_node("alexdesk", |grant| grant == &direct_grant));
        assert!(!shares.any_out_grant_for_node("alexdesk", |grant| grant == &inbound_grant));
        assert!(!shares.any_out_grant_for_node("alexowner", |grant| grant == &direct_grant));
        assert!(!shares.any_out_grant_for_node("stranger", |_| true));

        assert!(shares.revoke(&device.id, &direct_grant.id));
        assert!(!shares.any_out_grant_for_node("alexdesk", |grant| grant == &direct_grant));
        assert!(shares.any_out_grant_for_node("alexdesk", |grant| grant == &fleet_grant));
    }

    #[test]
    fn inbound_and_outbound_grants_union_in_the_projection() {
        let sh = memory();
        let node = NodeId::from("alex");
        sh.grant(&alex(), &node, screen_to_alex()); // outbound
        let cam = Grant::scoped(
            &alex().id,
            MediaKind::Video,
            GrantRole::Provide,
            None,
            "Send their camera",
        );
        assert!(sh.record_inbound(&alex(), &node, vec![cam]));
        // Same inbound set again → no change.
        let cam_again = Grant::scoped(
            &alex().id,
            MediaKind::Video,
            GrantRole::Provide,
            None,
            "Send their camera",
        );
        assert!(!sh.record_inbound(&alex(), &node, vec![cam_again]));

        let projected = sh.shares();
        assert_eq!(projected.len(), 1);
        // Both directions present in the one Share the catalog gate sees.
        assert_eq!(projected[0].grants.len(), 2);
        assert_eq!(projected[0].person.id, alex().id);
    }

    #[test]
    fn snapshot_preserves_share_direction_with_compatible_union() {
        let sh = memory();
        let node = NodeId::from("alex");
        let outbound = screen_to_alex();
        sh.grant(&alex(), &node, outbound.clone());
        let inbound = Grant::scoped(
            &alex().id,
            MediaKind::Video,
            GrantRole::Provide,
            None,
            "Send their camera",
        );
        sh.record_inbound(&alex(), &node, vec![inbound.clone()]);

        let snapshots = sh.snapshots();
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].out_grants, vec![outbound.clone()]);
        assert_eq!(snapshots[0].in_grants, vec![inbound.clone()]);
        assert!(snapshots[0].grants.contains(&outbound));
        assert!(snapshots[0].grants.contains(&inbound));
    }

    #[test]
    fn out_grants_and_nodes_back_the_wire_invite() {
        let sh = memory();
        let node = NodeId::from("alexkey-AB12C");
        sh.grant(&alex(), &node, screen_to_alex()); // outbound
        let cam = Grant::scoped(
            &alex().id,
            MediaKind::Video,
            GrantRole::Provide,
            None,
            "Send their camera",
        );
        sh.record_inbound(&alex(), &node, vec![cam]); // inbound, not mine to offer

        // An Invite carries only what *I* extend (outbound), never what they
        // extended to me — otherwise I'd "offer" their own grant back at them.
        let out = sh.out_grants_for(&alex().id);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].media, MediaKind::Display);

        // And the devices to send it to, in canonical-pubkey form.
        let nodes = sh.nodes_for(&alex().id);
        assert_eq!(nodes.len(), 1);
        assert_eq!(nodes[0].as_str(), "alexkey");

        // Unknown person → empty, never a panic.
        assert!(sh.out_grants_for(&"person:nobody".into()).is_empty());
        assert!(sh.nodes_for(&"person:nobody".into()).is_empty());
    }

    #[test]
    fn limited_grant_survives_eviction_and_restart_without_expanding_to_a_fleet() {
        let path = std::env::temp_dir().join(format!("limited-share-{}.json", std::process::id()));
        let person = Person {
            id: "person:kvm".into(),
            name: "Rack KVM".into(),
        };
        let nodes = vec![NodeId::from("kvm")];
        let sh = Shares::load_at(Some(path.clone()));
        sh.save_selection(&person, &nodes, vec![], vec![screen_to_alex()], true)
            .unwrap();
        sh.remove_self_shares(&["kvm".into()].into()).unwrap();
        assert!(!sh.vouch_siblings("kvm", &["other".into()]));
        sh.remove_self_shares(&HashSet::new()).unwrap();
        let sh = Shares::load_at(Some(path.clone()));
        assert!(sh.device_only("kvm"));
        assert!(!sh.vouch_siblings("kvm", &["other".into()]));
        assert_eq!(sh.nodes_for(&person.id), nodes);
        assert_eq!(sh.out_grants_for(&person.id), vec![screen_to_alex()]);
        assert!(!sh.any_out_grant_for_node("other", |_| true));
        assert!(sh.revoke(&person.id, &screen_to_alex().id));
        assert!(!sh.any_out_grant_for_node("kvm", |_| true));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_share_partner_vouches_its_fleet_into_the_share_and_nobody_else_can() {
        let sh = memory();
        let desk = NodeId::from("alexdesk-AB12C");
        sh.grant(&alex(), &desk, screen_to_alex());
        // Only the device we invited resolves — the gap that made a share work
        // from one machine of theirs and be refused from the rest.
        assert!(sh.person_for_node("alexlaptop").is_none());

        // The device already in the share vouches for its siblings.
        let siblings = vec![NodeId::from("alexlaptop-99XYZ"), NodeId::from("alexphone")];
        assert!(sh.vouch_siblings("alexdesk", &siblings));
        assert_eq!(sh.person_for_node("alexlaptop").unwrap().id, alex().id);
        assert_eq!(sh.person_for_node("alexphone").unwrap().id, alex().id);
        // Bound canonically, so either id form of the same machine resolves.
        assert_eq!(
            sh.person_for_node("alexlaptop-99XYZ").unwrap().id,
            alex().id
        );
        // Idempotent — the same vouch again changes nothing.
        assert!(!sh.vouch_siblings("alexdesk", &siblings));

        // A voucher in no share of ours binds nothing: a stranger can't inject
        // devices, and no device can add itself.
        assert!(!sh.vouch_siblings("stranger", &[NodeId::from("mallory")]));
        assert!(sh.person_for_node("mallory").is_none());
        assert!(!sh.vouch_siblings("mallory", &[NodeId::from("mallory")]));
        assert!(sh.person_for_node("mallory").is_none());

        // Vouching only ever widens the voucher's OWN share. A second person's
        // partner can't reach into the first's.
        let bob = Person {
            id: "person:bob".into(),
            name: "Bob".into(),
        };
        sh.grant(&bob, &NodeId::from("bobbox"), screen_to_alex());
        assert!(sh.vouch_siblings("bobbox", &[NodeId::from("bob2")]));
        assert_eq!(sh.person_for_node("bob2").unwrap().id, bob.id);
        // …and Alex's share didn't grow Bob's machine.
        assert!(!sh
            .nodes_for(&alex().id)
            .iter()
            .any(|n| n.as_str() == "bob2"));
    }

    #[test]
    fn grants_survive_a_reload_from_disk() {
        let dir = std::env::temp_dir().join(format!("ams-shares-test-{}", unique()));
        let path = Some(dir.join("allmystuff-shares.json"));
        {
            let sh = Shares::load_at(path.clone());
            assert!(sh.grant(&alex(), &NodeId::from("alexkey-AAAAA"), screen_to_alex()));
        }
        // A fresh load from the same path still sees the grant — the
        // durability the whole feature turns on.
        let reloaded = Shares::load_at(path);
        let grants = reloaded.grants_for(&alex().id);
        assert_eq!(grants.len(), 1);
        assert_eq!(reloaded.person_for_node("alexkey").unwrap().id, alex().id);
        let _ = std::fs::remove_dir_all(dir);
    }

    fn unique() -> u128 {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    }
}

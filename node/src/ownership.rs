//! Device ownership — the persisted answer to "whose machine is this?"
//!
//! AllMyStuff's rule (the one the user asked for): you can't *flat-out take
//! ownership* of a device on the mesh. A claim only takes if the device is
//! in **claim mode** — started with `ALLMYSTUFF_CLAIMABLE=1`, or with its
//! owner having toggled "allow adoption" in its own UI. Otherwise the device
//! defines its own owner (whatever it has recorded, or nobody), and a peer
//! can look but not grab.
//!
//! Two pieces of state, treated differently on purpose:
//!
//!  * **owner** — *persisted* next to the mesh identity under `~/.myownmesh`
//!    (`MYOWNMESH_HOME`-overridable), so a device remembers who owns it
//!    across restarts exactly like the mesh remembers its keys.
//!  * **claim mode** — *not* persisted. It's a transient "I'm offering this
//!    device right now" state, re-asserted each start by the
//!    `ALLMYSTUFF_CLAIMABLE` flag, so a box never sits silently adoptable
//!    across reboots after you toggled it on once.

use allmystuff_peer::sharing::pubkey_part;
use allmystuff_protocol::derive_fleet_network_id;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use allmystuff_graph::NodeId;
use allmystuff_protocol::OwnedMember;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

/// The durable part of the record. The owner *and* the owned-fleet roster
/// survive a restart (only claim mode is transient). Additive +
/// `#[serde(default)]` so an older file (or none) still loads.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Persisted {
    #[serde(default)]
    owner: Option<String>,
    /// The shared key of the fleet this device belongs to, if any. Minted the
    /// first time this device claims another, or handed down by its owner when
    /// this device is itself adopted.
    #[serde(default)]
    fleet_key: Option<String>,
    /// Whether this device **minted** the fleet key (vs. having it handed down
    /// when adopted). Only a minter founds the fleet's closed-network genesis;
    /// a device merely holding an adopted key must never self-elect a *parallel*
    /// genesis. `Option` so a legacy file (no field) migrates on load — an
    /// existing un-owned key-holder is assumed to be its own minter.
    #[serde(default)]
    minted: Option<bool>,
    /// The fleet's display name ("Casey") — cosmetic, empty when unnamed.
    /// Handed down with the fleet key when this device is adopted; the
    /// owner's copy is authoritative.
    #[serde(default)]
    fleet_name: String,
    /// A local change counter, bumped whenever this device's view of the
    /// fleet mutates (claim, kick, rename, adopt). Cosmetic — surfaced to
    /// the GUI as the roster "version" so newer renders win. No longer a
    /// gossip convergence clock (the closed network's signed roster is the
    /// authority now).
    #[serde(default)]
    fleet_version: u64,
    /// The owner's local record of the devices it has claimed into its
    /// fleet, in canonical-pubkey form. The **owner** keeps this so it can
    /// (re-)admit every member into the fleet's closed-network signed
    /// roster on startup; a non-owner member leaves it empty and reads
    /// membership from the signed roster itself. Not gossiped.
    #[serde(default)]
    fleet_members: Vec<OwnedMember>,
    /// Read only to retire the legacy permanent permission on upgrade.
    #[serde(default, skip_serializing)]
    public_claims: bool,
    /// The device's current claim code (claimee side): the random
    /// rendezvous secret behind its `amsclaim-<code>` network while it
    /// sits claimable with public claims enabled. Persisted so the code
    /// an operator read off the device survives a restart; rotated
    /// after every successful claim.
    #[serde(default)]
    claim_code: Option<String>,
}

/// Live state behind one lock, so a claim's check-and-set is atomic.
#[derive(Clone, Debug, Default)]
struct Inner {
    // Runtime only. An authoritative removal must take effect even on a read-only disk.
    pending_revocation: bool,
    owner: Option<String>,
    claim_mode: bool,
    // Runtime only. The ordinary LAN offer, if any, resumes after expiry.
    public_offer: Option<(std::time::Instant, Vec<String>)>,
    // An approved Connect Number request is only for this authenticated device.
    approved_peer: Option<String>,
    fleet_key: Option<String>,
    /// True iff this device minted `fleet_key` (gates founding — see
    /// [`Ownership::is_fleet_founder`]).
    minted: bool,
    fleet_name: String,
    fleet_version: u64,
    fleet_members: Vec<OwnedMember>,
    claim_code: Option<String>,
}

pub(crate) struct FleetDeparture {
    pub network: Option<String>,
    pub owner: Option<String>,
    pub members: Vec<String>,
}

pub(crate) enum FleetRelease<'a> {
    Owner(&'a str),
    EvictedFrom(&'a str),
}

impl Inner {
    fn network(&self) -> Option<String> {
        self.fleet_key.as_deref().map(derive_fleet_network_id)
    }

    fn departure(&self) -> FleetDeparture {
        FleetDeparture {
            network: self.network(),
            owner: self.owner.clone(),
            members: self
                .fleet_members
                .iter()
                .map(|m| m.device.to_string())
                .collect(),
        }
    }

    fn without_fleet(&self) -> Self {
        Self {
            pending_revocation: self.pending_revocation,
            claim_code: self.claim_code.clone(),
            ..Self::default()
        }
    }

    fn offer(&self) -> Option<&[String]> {
        let (until, networks) = self.public_offer.as_ref()?;
        (std::time::Instant::now() < *until).then_some(networks)
    }

    fn claimable(&self) -> bool {
        self.owner.is_none()
            && self.fleet_key.is_none()
            && (self.claim_mode || self.offer().is_some())
    }
}

/// The live ownership store. Cheap to share behind an `Arc`.
pub struct Ownership {
    path: Option<PathBuf>,
    inner: Mutex<Inner>,
}

impl Ownership {
    #[cfg(test)]
    pub(crate) fn memory() -> Self {
        Self {
            path: None,
            inner: Mutex::new(Inner::default()),
        }
    }

    /// Load the record from disk (or start blank). The start-time
    /// `ALLMYSTUFF_CLAIMABLE` flag seeds claim mode for this run, but only
    /// while the device is still unowned.
    pub fn load() -> Self {
        Self::try_load().expect("cannot open the existing ownership record")
    }

    pub fn try_load() -> anyhow::Result<Self> {
        let path = store_path().ok_or_else(|| anyhow::anyhow!("ownership storage unavailable"))?;
        Self::load_from(Some(path))
    }

    pub(crate) fn profile_dir(&self) -> Option<&std::path::Path> {
        self.path.as_deref()?.parent()
    }

    fn load_from(path: Option<PathBuf>) -> anyhow::Result<Self> {
        // A missing file is first use. A locked, corrupt or incomplete record
        // must not turn an owned machine into a new claimable device.
        let mut migrate = false;
        let persisted: Persisted = if let Some(p) = &path {
            let profile = profile_for(p)?;
            match std::fs::read(p) {
                Ok(bytes) => {
                    migrate = profile.protected() && !myownmesh_secrets::Store::is_record(&bytes);
                    let plain = profile.decode("ams/ownership/v1", &bytes)?;
                    serde_json::from_slice(&plain)?
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Persisted::default(),
                Err(e) => return Err(e.into()),
            }
        } else {
            Persisted::default()
        };
        // Resolve `minted`, migrating a legacy file (no field): an existing
        // un-owned key-holder is assumed to be its own minter, so the real
        // founder keeps founding, while any future *adopted* key (which sets the
        // flag false explicitly) never self-elects a parallel genesis.
        let minted = persisted
            .minted
            .unwrap_or_else(|| persisted.owner.is_none() && persisted.fleet_key.is_some());
        let inner = Inner {
            pending_revocation: false,
            claim_mode: persisted.owner.is_none() && env_claim_flag(),
            public_offer: None,
            approved_peer: None,
            owner: persisted.owner,
            fleet_key: persisted.fleet_key,
            minted,
            fleet_name: persisted.fleet_name,
            fleet_version: persisted.fleet_version,
            fleet_members: persisted.fleet_members,
            claim_code: persisted.claim_code,
        };
        // A protected profile must commit the migration before serving.
        // Portable profiles can defer retiring a legacy public grant on a
        // read-only disk. The runtime never honors that grant.
        if migrate {
            anyhow::ensure!(
                persist(&path, &inner),
                "cannot protect the existing ownership record"
            );
        } else if persisted.public_claims && !persist(&path, &inner) {
            tracing::warn!("could not retire legacy public claiming on disk");
        }
        Ok(Ownership {
            path,
            inner: Mutex::new(inner),
        })
    }

    /// The recorded owner's node id, if any.
    pub fn owner(&self) -> Option<String> {
        self.inner.lock().owner.clone()
    }

    /// Whether this device is currently offering itself for adoption: no
    /// owner yet **and** claim mode is on. This is the *only* condition under
    /// which a claim is accepted. A device already **in a fleet** — claimed
    /// (it has an owner) *or* the founder of one (it holds a fleet key) — is
    /// never claimable: a claimed device can't be re-adopted, and a fleet
    /// owner offering itself for adoption would be conscripted into another
    /// fleet while still owning its own.
    pub fn claimable(&self) -> bool {
        self.inner.lock().claimable()
    }

    /// Turn claim mode on or off at runtime. Only meaningful for a device
    /// that's free to be adopted — not owned, and not already the founder of
    /// its own fleet (see [`Ownership::claimable`]).
    pub fn set_claim_mode(&self, on: bool) {
        let mut i = self.inner.lock();
        i.public_offer = None;
        i.approved_peer = None;
        i.claim_mode = on && i.owner.is_none() && i.fleet_key.is_none();
    }

    pub(crate) fn offer_once(&self, networks: Vec<String>, until: std::time::Instant) -> bool {
        let mut i = self.inner.lock();
        if i.owner.is_some() || i.fleet_key.is_some() || networks.is_empty() || i.offer().is_some()
        {
            return false;
        }
        i.approved_peer = None;
        i.public_offer = Some((until, networks));
        true
    }

    pub(crate) fn offering_publicly(&self) -> bool {
        self.inner.lock().offer().is_some()
    }

    /// A private ID does not grant permission to every neighbour on the LAN.
    pub(crate) fn offering_locally(&self) -> bool {
        let i = self.inner.lock();
        i.claim_mode && i.claimable()
    }

    pub(crate) fn offered_on(&self, network: &str) -> bool {
        self.inner
            .lock()
            .offer()
            .is_some_and(|nets| nets.iter().any(|id| id == network))
    }

    pub(crate) fn expire_offer(&self, deadline: std::time::Instant) -> bool {
        let mut i = self.inner.lock();
        if !matches!(&i.public_offer, Some((until, _)) if *until == deadline && *until <= std::time::Instant::now())
        {
            return false;
        }
        i.public_offer = None;
        i.approved_peer = None;
        true
    }

    /// The private rendezvous is a temporary offer confined to its
    /// own network. A LAN or shared-mesh offer never opens this path.
    pub(crate) fn offer_id(&self, until: std::time::Instant) -> bool {
        self.offer_to(None, until)
    }

    pub(crate) fn offer_to(&self, peer: Option<String>, until: std::time::Instant) -> bool {
        let mut i = self.inner.lock();
        if i.owner.is_some()
            || i.fleet_key.is_some()
            || i.offer().is_some()
            || i.claim_code.is_some()
        {
            return false;
        }
        let mut next = i.clone();
        let code = new_claim_code();
        let network = allmystuff_protocol::claim_code_network_id(&code);
        next.claim_mode = false;
        next.approved_peer = peer;
        next.claim_code = Some(code);
        next.public_offer = Some((until, vec![network]));
        self.commit(&mut i, next)
    }

    pub(crate) fn cancel_approved_offer(&self, deadline: std::time::Instant) -> bool {
        let mut i = self.inner.lock();
        if i.approved_peer.is_none()
            || !matches!(i.public_offer, Some((until,_)) if until == deadline)
        {
            return false;
        }
        i.public_offer = None;
        i.approved_peer = None;
        true
    }

    pub(crate) fn approved_peer(&self) -> Option<String> {
        let i = self.inner.lock();
        i.offer()?;
        i.approved_peer.clone()
    }

    pub(crate) fn approved_code(&self, peer: &str, deadline: std::time::Instant) -> Option<String> {
        let i = self.inner.lock();
        if i.approved_peer.as_deref() != Some(peer)
            || !matches!(i.public_offer, Some((until,_)) if until == deadline)
        {
            return None;
        }
        i.offer()?;
        i.claim_code.clone()
    }

    pub(crate) fn active_claim_code(&self) -> Option<String> {
        let i = self.inner.lock();
        let code = i.claim_code.as_ref()?;
        let network = allmystuff_protocol::claim_code_network_id(code);
        (i.claimable() && i.offer()?.contains(&network)).then(|| code.clone())
    }

    /// Publish edits only after their durable write, under the same lock.
    fn commit(&self, current: &mut Inner, next: Inner) -> bool {
        if !persist(&self.path, &next) {
            return false;
        }
        *current = next;
        current.pending_revocation = false;
        true
    }

    /// The device's current claim code, if one has been minted.
    pub fn claim_code(&self) -> Option<String> {
        self.inner.lock().claim_code.clone()
    }

    /// Retire a completed or cancelled rendezvous so it cannot be reused.
    pub fn rotate_claim_code(&self) {
        let mut i = self.inner.lock();
        if i.claim_code.take().is_some() {
            let _ = persist(&self.path, &i);
        }
    }

    /// Accept a claim from `claimer` — but only if the device is currently
    /// claimable **and** the new owner can be durably recorded. Both the
    /// check and the set happen under one lock so a claim can't race another
    /// or be acknowledged without being persisted.
    ///
    /// Accepting also **resets any fleet state**: this device is joining its
    /// new owner's fleet from scratch. A key left over from an earlier
    /// ownership would derive a different (stale) closed network; the owner
    /// hands down the real fleet key right after the claim
    /// ([`OwnershipControl::FleetKey`] → [`Ownership::adopt_fleet_key`]).
    pub fn try_accept_claim(&self, claimer: &str) -> Result<(), &'static str> {
        let mut current = self.inner.lock();
        if current.owner.is_some()
            || (!current.claim_mode && current.offer().is_none())
            || current
                .approved_peer
                .as_deref()
                .is_some_and(|peer| current.fleet_key.is_some() || peer != pubkey_part(claimer))
        {
            return Err("this device isn't in claim mode");
        }
        let mut next = current.without_fleet();
        next.owner = Some(claimer.to_string());
        if !self.commit(&mut current, next) {
            return Err("Couldn't save the new owner on the device being claimed");
        }
        Ok(())
    }

    // ---- owned fleet (a closed MyOwnMesh network) -----------------------
    //
    // Claiming a device links the two machines under a shared **fleet key**.
    // The owner mints the key on its first claim and hands it down to each
    // device it adopts ([`Ownership::adopt_fleet_key`]). Both sides derive
    // the same closed-network id from the key; the owner founds that network
    // (electing itself Owner) and admits members, and its **signed roster**
    // is the authority for membership and control. There is no gossiped
    // `OwnedRoster` any more — the key handoff plus the signed roster replace
    // it entirely.

    /// The shared fleet key this device holds, if it belongs to a fleet.
    pub fn fleet_key(&self) -> Option<String> {
        self.inner.lock().fleet_key.clone()
    }

    /// The local fleet change counter (surfaced to the GUI as the roster
    /// version). Cosmetic; not a convergence clock.
    pub fn fleet_version(&self) -> u64 {
        self.inner.lock().fleet_version
    }

    /// Verify the sender and persist the handoff under one lock. An unchanged
    /// key/name can still carry a venue update. A failed write must stop both.
    pub(crate) fn adopt_fleet_key(
        &self,
        sender: &str,
        key: &str,
        name: &str,
    ) -> Result<bool, &'static str> {
        let mut current = self.inner.lock();
        if current.owner.as_deref().map(pubkey_part) != Some(pubkey_part(sender)) {
            return Err("Fleet key sender isn't the recorded owner");
        }
        if key.is_empty() {
            return Err("Missing fleet key");
        }
        let new_key = current.fleet_key.as_deref() != Some(key);
        if !new_key && (name.is_empty() || current.fleet_name == name) {
            return Ok(false);
        }
        let mut next = current.clone();
        if new_key {
            next.public_offer = None;
            next.fleet_key = Some(key.to_string());
            next.minted = false;
        }
        if !name.is_empty() {
            next.fleet_name = name.to_string();
        }
        next.fleet_version = current.fleet_version.saturating_add(1);
        if !self.commit(&mut current, next) {
            return Err("Couldn't save the fleet key on this device");
        }
        Ok(true)
    }

    /// Stable across renames, claimant changes and restarts. Keep this
    /// namespace separate from network IDs and approved Sharing connections.
    pub fn fleet_display_id(&self) -> String {
        allmystuff_peer::fleet_display_id(self.inner.lock().fleet_key.as_deref())
    }

    /// The closed MyOwnMesh network that backs this fleet, derived
    /// deterministically from the fleet key so every co-owned device computes
    /// the **same** id without being told it — that is what makes the move to
    /// closed-network governance self-migrating. `None` when not in a fleet.
    ///
    /// This network's signed roster is the authority for who may control this
    /// device (see `Mesh::sender_may_control`).
    pub fn fleet_network_id(&self) -> Option<String> {
        self.inner.lock().network()
    }

    /// The fleet display name, if any (for naming the closed network).
    pub fn fleet_name(&self) -> String {
        self.inner.lock().fleet_name.clone()
    }

    /// Whether this device is the fleet's **owner** — it minted the key and is
    /// owned by no-one — i.e. the device responsible for founding the fleet's
    /// closed network and admitting members into its signed roster.
    pub fn is_fleet_owner(&self) -> bool {
        let i = self.inner.lock();
        i.owner.is_none() && i.fleet_key.is_some()
    }

    /// Whether this device may **found** the fleet's closed-network genesis: it
    /// owns the fleet (un-owned key-holder) *and* it **minted** the key. A
    /// device that merely adopted a key is a fleet owner structurally but must
    /// not self-elect a *second, parallel* genesis — that's the split-brain the
    /// engine then (correctly) refuses to merge. Distinct fleets stay distinct;
    /// consolidating two is a deliberate leave-and-rejoin, never an auto-merge.
    pub fn is_fleet_founder(&self) -> bool {
        let i = self.inner.lock();
        i.owner.is_none() && i.fleet_key.is_some() && i.minted
    }

    /// Canonical member device-ids of the fleet — for the owner to admit into
    /// the closed-network roster. Empty when not in a fleet.
    pub fn fleet_member_ids(&self) -> Vec<String> {
        self.inner
            .lock()
            .fleet_members
            .iter()
            .map(|m| m.device.as_str().to_string())
            .collect()
    }

    /// Allocation-free membership probe for per-event gates — the input
    /// path runs its owner/fleet check on every mouse move, and
    /// [`Self::fleet_member_ids`] clones the whole roster per call (fine
    /// for a roster op, not for 60 Hz input). Same lock, same iteration,
    /// no `Vec`.
    pub fn any_fleet_member(&self, pred: impl Fn(&str) -> bool) -> bool {
        self.inner
            .lock()
            .fleet_members
            .iter()
            .any(|m| pred(m.device.as_str()))
    }

    /// The owner's local member records (device + label). The owner's durable,
    /// persisted view of who's in its fleet — kept consistent with the signed
    /// roster (a left/evicted device is dropped from both), so it's safe to
    /// fold into the roster shown to the GUI to cover a startup lag or a
    /// transient signed-roster read failure. Empty for a non-owner member.
    pub fn fleet_members(&self) -> Vec<OwnedMember> {
        self.inner.lock().fleet_members.clone()
    }

    /// Found a single-device fleet. Keep the membership check and durable
    /// write under the same lock as inbound claims.
    pub fn start_fleet(&self, device: &str, label: &str, name: &str) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 120 {
            return Err("Enter an owner name between 1 and 120 characters".into());
        }
        let mut current = self.inner.lock();
        if current.owner.is_some() || current.fleet_key.is_some() {
            return Err("This device is already in a fleet".into());
        }
        if current.claimable() {
            return Err("Turn off claim mode before starting a fleet".into());
        }
        let mut next = current.clone();
        next.fleet_key = Some(new_fleet_key());
        next.minted = true;
        next.fleet_name = name.to_owned();
        next.fleet_version = current.fleet_version.saturating_add(1);
        next.fleet_members.clear();
        upsert_member_into(&mut next.fleet_members, device, label);
        if !self.commit(&mut current, next) {
            return Err("Couldn't save the fleet on this device".into());
        }
        Ok(())
    }

    /// A claim confirmation is a single edit, including the first claim's
    /// new key. Never hand out a key or sign an admission based on half a roster.
    pub(crate) fn record_claim(
        &self,
        me: &str,
        my_label: &str,
        device: &str,
        label: &str,
        expected_fleet: Option<&str>,
    ) -> Result<String, &'static str> {
        let mut current = self.inner.lock();
        // Check the selected destination under the same lock as the roster edit.
        if expected_fleet
            .is_some_and(|id| allmystuff_peer::fleet_display_id(current.fleet_key.as_deref()) != id)
        {
            return Err("The selected fleet changed while waiting for this device");
        }
        let mut next = current.clone();
        if next.fleet_key.is_none() {
            if next.owner.is_some() {
                return Err(
                    "Wait for this device to receive its fleet key before claiming another device",
                );
            }
            next.claim_mode = false;
            next.public_offer = None;
            next.fleet_key = Some(new_fleet_key());
            next.minted = true;
        }
        let local_changed = upsert_member_into(&mut next.fleet_members, me, my_label);
        let peer_changed = upsert_member_into(&mut next.fleet_members, device, label);
        if current.fleet_key.is_none() || local_changed || peer_changed {
            next.fleet_version = current.fleet_version.saturating_add(1);
            if !self.commit(&mut current, next) {
                return Err("Couldn't save the new fleet member on this device");
            }
        }
        Ok(current
            .fleet_key
            .clone()
            .expect("existing or just committed key"))
    }

    /// Whether this device is in a fleet **at all** — the single membership
    /// predicate every other check derives from. True when it holds a fleet key
    /// (a founder, or an adopted member) *or* it's been claimed (has an owner).
    /// The `owner` arm is what makes an owned-but-keyless device — claimed, but
    /// still awaiting its owner's key handoff — count as in a fleet, so the
    /// drawer, the settings pane and `leave` all agree instead of one saying
    /// "in a fleet" while another insists it isn't.
    pub fn in_fleet(&self) -> bool {
        let i = self.inner.lock();
        i.owner.is_some() || i.fleet_key.is_some()
    }

    /// Snapshot the recipients in the same transaction as the leave. Only
    /// a successful save gives the caller permission to send any notices.
    pub(crate) fn leave_fleet(&self) -> Result<FleetDeparture, &'static str> {
        let mut current = self.inner.lock();
        if current.owner.is_none() && current.fleet_key.is_none() {
            return Err("this device isn't in a fleet");
        }
        let departure = current.departure();
        let next = current.without_fleet();
        if !self.commit(&mut current, next) {
            return Err("Couldn't save the change on this device. You haven't left the fleet.");
        }
        Ok(departure)
    }

    /// A manager may have no local re-admit record for a signed member.
    /// In that case there is nothing to write, but Evict must still run.
    pub(crate) fn kick_member(&self, network: &str, device: &str) -> Result<(), String> {
        let mut current = self.inner.lock();
        if current.network().as_deref() != Some(network) {
            return Err("This device is no longer in that fleet".into());
        }
        let mut next = current.clone();
        next.fleet_members
            .retain(|m| pubkey_part(m.device.as_str()) != pubkey_part(device));
        if next.fleet_members.len() != current.fleet_members.len() {
            next.fleet_version = current.fleet_version.saturating_add(1);
            if !self.commit(&mut current, next) {
                return Err("Couldn't save the fleet member removal on this device".into());
            }
        }
        Ok(())
    }

    /// Unlike a local edit, an authenticated release or a signed eviction
    /// already happened. Apply it immediately and retry only the disk cleanup.
    pub(crate) fn release(self: &Arc<Self>, source: FleetRelease<'_>) -> Option<FleetDeparture> {
        let mut current = self.inner.lock();
        let network = current.network();
        let matches = match source {
            FleetRelease::Owner(id) => {
                current.owner.as_deref().map(pubkey_part) == Some(pubkey_part(id))
            }
            FleetRelease::EvictedFrom(id) => network.as_deref() == Some(id),
        };
        if !matches {
            return None;
        }
        let departure = current.departure();
        *current = current.without_fleet();
        self.save_revocation(&mut current);
        Some(departure)
    }

    // A member has already left. Don't let a disk error prevent recording
    // their authenticated departure in signed governance.
    pub(crate) fn record_departure(self: &Arc<Self>, network: &str, device: &str) -> bool {
        self.revoke_members(network, |m| {
            pubkey_part(m.device.as_str()) == pubkey_part(device)
        })
        .is_some()
    }

    /// Compare claims and signed evictions under the lock. A fresh claim
    /// after an eviction supersedes the old tombstone.
    pub(crate) fn prune_evicted(
        self: &Arc<Self>,
        network: &str,
        evicted: &std::collections::HashMap<String, u64>,
    ) -> bool {
        self.revoke_members(network, |m| {
            evicted
                .get(pubkey_part(m.device.as_str()))
                .is_some_and(|&at| m.claimed_at.is_none_or(|claimed| claimed <= at))
        }) == Some(true)
    }

    /// None means the fleet changed during the asynchronous governance read.
    fn revoke_members(
        self: &Arc<Self>,
        network: &str,
        revoked: impl Fn(&OwnedMember) -> bool,
    ) -> Option<bool> {
        let mut current = self.inner.lock();
        if current.network().as_deref() != Some(network) {
            return None;
        }
        let before = current.fleet_members.len();
        current.fleet_members.retain(|member| !revoked(member));
        let changed = current.fleet_members.len() != before;
        if changed {
            current.fleet_version = current.fleet_version.saturating_add(1);
            self.save_revocation(&mut current);
        }
        Some(changed)
    }

    /// The daemon will delete the entire record. A queued retry must never
    /// recreate it after a factory reset.
    pub(crate) fn prepare_factory_reset(&self) {
        let mut current = self.inner.lock();
        current.pending_revocation = false;
        *current = current.without_fleet();
        if !persist(&self.path, &current) {
            tracing::warn!("Couldn't clear local fleet state before factory reset");
        }
    }

    fn save_revocation(self: &Arc<Self>, current: &mut Inner) {
        if persist(&self.path, current) {
            current.pending_revocation = false;
        } else if !current.pending_revocation {
            current.pending_revocation = true;
            tracing::error!("Fleet removal took effect but couldn't be saved. Retrying while the node is running.");
            let weak = Arc::downgrade(self);
            crate::spawn(async move {
                let mut delay = 1;
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
                    let Some(store) = weak.upgrade() else { break };
                    if store.retry_revocation() {
                        break;
                    }
                    delay = (delay * 2).min(60);
                }
            });
        }
    }

    // Never write a snapshot captured before a later claim or rename.
    fn retry_revocation(&self) -> bool {
        let mut current = self.inner.lock();
        if current.pending_revocation && persist(&self.path, &current) {
            current.pending_revocation = false;
            tracing::info!("Fleet removal saved");
        }
        !current.pending_revocation
    }

    /// Name (or rename) the fleet locally. Bumps the version so the GUI
    /// refreshes; the closed network's label is updated by the caller. You
    /// can't name a fleet this device isn't in.
    pub fn set_fleet_name(&self, name: &str) -> Result<(), String> {
        let name = name.trim();
        let mut i = self.inner.lock();
        if i.fleet_key.is_none() {
            return Err("this device isn't in a fleet".into());
        }
        if i.fleet_name != name {
            let mut next = i.clone();
            next.fleet_name = name.to_string();
            next.fleet_version = i.fleet_version.saturating_add(1);
            if !self.commit(&mut i, next) {
                return Err("Couldn't save the fleet name on this device".into());
            }
        }
        Ok(())
    }
}

/// Add or refresh `device` in `members`, matching by canonical pubkey. The
/// newest non-empty label wins. Returns whether the list changed. Uses an
/// owned index (`position`) so the lookup borrow is released before the push.
fn upsert_member_into(members: &mut Vec<OwnedMember>, device: &str, label: &str) -> bool {
    let canon = pubkey_part(device);
    match members
        .iter()
        .position(|m| pubkey_part(m.device.as_str()) == canon)
    {
        Some(pos) => {
            if !label.is_empty() && members[pos].label != label {
                members[pos].label = label.to_string();
                true
            } else {
                false
            }
        }
        None => {
            members.push(OwnedMember {
                device: NodeId::from(canon),
                label: label.to_string(),
                // Stamped on first add only. A later upsert is a label refresh,
                // not a fresh claim, so it must not move this — the stamp is
                // what tells `ensure_fleet_network` whether a signed eviction
                // predates the claim, and a gossip-driven label touch would
                // otherwise keep pushing it past every tombstone.
                // An unset clock stamps this low, which reads as older than any
                // eviction — the conservative direction (prune), not the one
                // that resurrects a device.
                claimed_at: Some(crate::cec::now_secs()),
            });
            true
        }
    }
}

/// Mint a fresh fleet key: 32 bytes of system randomness, hex-encoded. This
/// is an opaque grouping secret today; it carries no structure other apps
/// rely on.
fn new_fleet_key() -> String {
    let mut bytes = [0u8; 32];
    // The system RNG not being available is catastrophic and vanishingly
    // unlikely; failing loudly beats minting a predictable fleet key.
    getrandom::getrandom(&mut bytes).expect("system RNG unavailable for fleet key");
    let mut s = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(s, "{b:02x}");
    }
    s
}

/// Only the in-memory test store can acknowledge a write without a path.
fn persist(path: &Option<PathBuf>, inner: &Inner) -> bool {
    let Some(path) = path else { return cfg!(test) };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let persisted = Persisted {
        owner: inner.owner.clone(),
        fleet_key: inner.fleet_key.clone(),
        minted: Some(inner.minted),
        fleet_name: inner.fleet_name.clone(),
        fleet_version: inner.fleet_version,
        fleet_members: inner.fleet_members.clone(),
        public_claims: false,
        claim_code: inner.claim_code.clone(),
    };
    let Ok(plain) = serde_json::to_vec_pretty(&persisted) else {
        return false;
    };
    let plain = zeroize::Zeroizing::new(plain);
    let result = profile_for(path)
        .and_then(|profile| profile.encode("ams/ownership/v1", &plain))
        .and_then(|bytes| crate::persist::write_atomic(path, &bytes));
    if let Err(error) = result {
        tracing::error!(%error,"cannot save ownership record");
        return false;
    }
    true
}

fn profile_for(path: &Path) -> std::io::Result<myownmesh_secrets::Store> {
    let home = path
        .parent()
        .ok_or_else(|| std::io::Error::other("missing profile directory"))?;
    myownmesh_secrets::Store::load(&home.join(".secrets"))
}

/// `~/.myownmesh/allmystuff-ownership.json`, honouring `MYOWNMESH_HOME` —
/// the same home the control socket and identity use.
fn store_path() -> Option<PathBuf> {
    Some(allmystuff_protocol::myownmesh_state_dir()?.join("allmystuff-ownership.json"))
}

/// The start-time claim flag: `ALLMYSTUFF_CLAIMABLE` set to a truthy value.
fn env_claim_flag() -> bool {
    env_truthy("ALLMYSTUFF_CLAIMABLE")
}

fn env_truthy(var: &str) -> bool {
    std::env::var(var)
        .map(|v| {
            matches!(
                v.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

/// Mint a fresh claim code: [`allmystuff_protocol::CLAIM_CODE_BYTES`]
/// bytes of system randomness in the FROZEN base32 encoding.
fn new_claim_code() -> String {
    let mut bytes = [0u8; allmystuff_protocol::CLAIM_CODE_BYTES];
    getrandom::getrandom(&mut bytes).expect("system RNG unavailable for claim code");
    allmystuff_protocol::claim_code_from_bytes(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A store with no backing file — every `persist` is a no-op "ok", so the
    /// fleet logic can be exercised without a home dir.
    fn memory() -> Ownership {
        Ownership {
            path: None,
            inner: Mutex::new(Inner::default()),
        }
    }

    #[test]
    fn one_time_offer_is_network_scoped_and_consumed_by_adoption() {
        use std::time::{Duration, Instant};
        let o = memory();
        let until = Instant::now() + Duration::from_secs(300);
        assert!(o.offer_once(vec!["studio".into()], until));
        assert!(o.claimable() && o.offered_on("studio"));
        assert!(!o.offered_on("other"));
        assert!(!o.expire_offer(until));
        o.try_accept_claim("owner").unwrap();
        assert!(!o.offering_publicly() && !o.claimable());
        assert!(!o.offer_once(vec!["studio".into()], until));
    }

    #[test]
    fn stale_offer_timer_cannot_cancel_a_new_offer_or_a_lan_offer() {
        use std::time::{Duration, Instant};
        let o = memory();
        let now = Instant::now();
        assert!(o.offer_once(vec!["old".into()], now));
        assert!(!o.claimable() && o.try_accept_claim("late").is_err());
        assert!(o.offer_once(vec!["new".into()], now + Duration::from_secs(60)));
        assert!(!o.expire_offer(now));
        assert!(o.offered_on("new"));
        o.set_claim_mode(false);
        assert!(!o.claimable() && !o.offering_publicly());
        o.set_claim_mode(true);
        assert!(o.offer_once(vec!["old".into()], now));
        assert!(o.expire_offer(now));
        assert!(o.claimable() && !o.offering_publicly());
    }

    #[test]
    fn invalid_ownership_is_never_replaced_by_claimable_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ownership.json");
        for invalid in ["broken", "mom:protected:1:AA", "mom:protected:9:invalid"] {
            std::fs::write(&path, invalid).unwrap();
            assert!(Ownership::load_from(Some(path.clone())).is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), invalid);
        }
    }

    #[cfg(windows)]
    #[test]
    fn sealed_ownership_survives_restart_and_recovery_and_fails_closed() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("ownership.json");
        let secrets = dir.path().join(".secrets");
        let backup = dir.path().join("backup");
        let pass = b"test only passphrase";
        let load = || Ownership::load_from(Some(path.clone()));
        std::fs::write(
            &path,
            r#"{"owner":"boss","fleet_key":"previous-fleet-key","claim_code":"123456"}"#,
        )?;
        let legacy = load()?;
        myownmesh_secrets::Store::provision(&secrets, "windows-machine", &backup, pass)?;
        let current = load()?;
        assert_eq!(legacy.owner(), current.owner());
        assert_eq!(current.fleet_key().as_deref(), Some("previous-fleet-key"));
        assert!(!current.claimable());
        let saved = std::fs::read_to_string(&path)?;
        assert!(myownmesh_secrets::Store::is_record(saved.as_bytes()));
        assert!(!saved.contains("previous-fleet-key"));
        myownmesh_secrets::Store::recover(&secrets, "windows-user", &backup, pass)?;
        assert_eq!(load()?.fleet_key(), legacy.fleet_key());
        std::fs::write(&path, format!("{saved}A"))?;
        assert!(load().is_err());
        std::fs::write(&path, &saved)?;
        std::fs::remove_file(secrets.join("profile-key.json"))?;
        assert!(load().is_err());
        assert_eq!(std::fs::read_to_string(path)?, saved);
        Ok(())
    }

    #[test]
    fn upgrade_retires_permanent_permission_without_losing_fleet() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ownership.json");
        std::fs::write(
            &path,
            r#"{"owner":"boss","fleet_key":"k","public_claims":true}"#,
        )
        .unwrap();
        let o = Ownership::load_from(Some(path.clone())).unwrap();
        assert!(!o.claimable());
        assert_eq!(o.fleet_key().as_deref(), Some("k"));
        let saved: Persisted = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert!(!saved.public_claims);
        assert_eq!(saved.owner.as_deref(), Some("boss"));
    }

    #[test]
    fn private_offer_is_bounded_exclusive_and_never_publishes_to_other_meshes() {
        use std::time::{Duration, Instant};
        let o = memory();
        let expired = Instant::now();
        assert!(o.offer_id(expired));
        assert!(o.active_claim_code().is_none());
        assert!(o.expire_offer(expired));
        o.rotate_claim_code();
        let until = Instant::now() + Duration::from_secs(300);
        assert!(o.offer_id(until));
        let code = o.active_claim_code().unwrap();
        assert!(o.offered_on(&allmystuff_protocol::claim_code_network_id(&code)));
        assert!(!o.offered_on("studio"));
        assert!(!o.offer_id(until));
        o.set_claim_mode(false);
        assert!(!o.claimable());
        assert!(o.active_claim_code().is_none());
        let mut blocked = memory();
        blocked.path = Some(std::env::current_exe().unwrap().join("ownership.json"));
        assert!(!blocked.offer_id(until));
        assert!(!blocked.claimable());
    }

    /// An old ownership file (no new fields) loads with the policy off
    /// and no claim code.
    #[test]
    fn legacy_persisted_file_defaults_new_fields() {
        let legacy: Persisted =
            serde_json::from_str(r#"{"owner":"boss","fleet_key":"k"}"#).expect("legacy parses");
        assert!(!legacy.public_claims);
        assert!(legacy.claim_code.is_none());
    }

    #[test]
    fn number_approval_only_accepts_the_selected_peer_once() {
        let o = Ownership::memory();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
        assert!(o.offer_to(Some("alice".into()), until));
        assert!(o.approved_code("alice", until).is_some());
        assert!(o.approved_code("bob", until).is_none());
        assert!(o
            .approved_code("alice", std::time::Instant::now())
            .is_none());
        assert!(!o.offering_locally());
        assert!(o.try_accept_claim("bob").is_err());
        assert!(o.try_accept_claim("alice-ABCDE").is_ok());
        assert!(o.try_accept_claim("alice").is_err());
        assert!(!o.offer_to(Some("bob".into()), std::time::Instant::now()));
    }

    #[test]
    fn claim_code_mints_persists_and_rotates() {
        let o = memory();
        assert!(o.claim_code().is_none());
        o.set_claim_mode(true);
        assert!(o.offering_locally());
        let until = std::time::Instant::now() + std::time::Duration::from_secs(300);
        assert!(o.offer_id(until));
        assert!(!o.offering_locally());
        let first = o.active_claim_code().unwrap();
        assert_eq!(first.len(), 26, "16 bytes of base32");
        assert_eq!(
            o.active_claim_code().unwrap(),
            first,
            "stable until rotated"
        );
        o.set_claim_mode(false);
        o.rotate_claim_code();
        assert!(o.claim_code().is_none());
        assert!(o.offer_id(until));
        let second = o.active_claim_code().unwrap();
        assert_ne!(second, first, "rotation mints a fresh secret");
    }

    /// AMS-08: the ownership file holds the plaintext fleet key, so `persist`
    /// must leave it owner-only (0600) — even when an older build left it
    /// world-readable.
    #[cfg(unix)]
    #[test]
    fn ownership_file_is_written_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let path = std::env::temp_dir().join(format!("ams-own-{}.json", std::process::id()));
        // Pre-create it world-readable to prove we tighten an existing file.
        std::fs::write(&path, b"{}").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();

        assert!(persist(&Some(path.clone()), &Inner::default()));
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "the fleet key at rest must be owner-only");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn pubkey_part_strips_the_display_suffix() {
        assert_eq!(pubkey_part("abcdef-AB12C"), "abcdef");
        // Not a 5-char alphanumeric suffix → left alone.
        assert_eq!(pubkey_part("abcdef-toolong"), "abcdef-toolong");
        assert_eq!(pubkey_part("bare"), "bare");
    }

    #[test]
    fn fleet_key_is_64_hex_chars_and_fresh_each_time() {
        let a = new_fleet_key();
        let b = new_fleet_key();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b, "two mints must not collide");
    }

    #[test]
    fn delayed_claim_cannot_create_or_join_a_different_fleet() {
        let node = memory();
        let claim = |id: &str| node.record_claim("me", "Me", "spare", "Spare", Some(id));
        assert!(claim("missing").is_err());
        assert!(!node.in_fleet());
        node.record_claim("me", "Me", "desk", "Desk", None).unwrap();
        let id = node.fleet_display_id();
        assert!(claim("other").is_err());
        assert!(!node.any_fleet_member(|d| d == "spare"));
        assert!(claim(&id).is_ok());
    }

    #[test]
    fn display_id_matches_kvm_and_tracks_membership_not_names() {
        let node = memory();
        assert!(node.fleet_display_id().is_empty());
        let key = "0123456789abcdef".repeat(4);
        assert!(node.adopt_fleet_key("owner", &key, "Studio").is_err());
        node.set_claim_mode(true);
        node.try_accept_claim("owner").unwrap();
        node.adopt_fleet_key("owner", &key, "Studio").unwrap();
        let id = node.fleet_display_id();
        assert_eq!(
            id,
            "f67f1bfc20a7d4a08d3d7991560ca83ce1ca4266771cddff58e868d2eea6a4b4"
        );
        assert_ne!(Some(&id), node.fleet_network_id().as_ref());
        node.adopt_fleet_key("owner", &key, "Renamed").unwrap();
        assert_eq!(node.fleet_display_id(), id);
        node.adopt_fleet_key("owner", &"a".repeat(64), "Renamed")
            .unwrap();
        assert_ne!(node.fleet_display_id(), id);
        node.leave_fleet().unwrap();
        assert!(node.fleet_display_id().is_empty());
    }

    #[test]
    fn only_the_key_minter_is_a_founder() {
        // Minter: start_fleet mints, so this device founds the genesis.
        let minter = memory();
        minter.start_fleet("me", "My device", "Test").unwrap();
        assert!(minter.is_fleet_owner());
        // the key-minter founds the genesis
        assert!(minter.is_fleet_founder());

        // Adopter: holds an un-owned key it was *handed*, but didn't mint — so
        // it's structurally a fleet owner, yet must never self-elect a parallel
        // genesis (the split-brain the engine then refuses to merge).
        let adopter = memory();
        adopter.set_claim_mode(true);
        adopter.try_accept_claim("owner").unwrap();
        assert!(adopter
            .adopt_fleet_key("owner", "some-handed-down-key", "Casey")
            .unwrap());
        adopter.inner.lock().owner = None; // Simulate a legacy orphaned key.
                                           // un-owned key-holder => structurally a fleet owner
        assert!(adopter.is_fleet_owner());
        // ...but an adopted key must not found a second, parallel genesis
        assert!(!adopter.is_fleet_founder());
    }

    #[test]
    fn legacy_record_without_minted_is_assumed_its_own_founder() {
        // A pre-`minted` file: an un-owned key-holder with no `minted` field is
        // migrated to founder, so the real minter keeps founding after upgrade.
        let legacy: Persisted = serde_json::from_str(r#"{"fleet_key":"abc"}"#).unwrap();
        // legacy file carries no minted field
        assert_eq!(legacy.minted, None);
        let resolved = legacy
            .minted
            .unwrap_or_else(|| legacy.owner.is_none() && legacy.fleet_key.is_some());
        // an existing un-owned key-holder migrates to founder
        assert!(resolved);

        // A legacy *claimed* device (owner set) is never a founder.
        let claimed: Persisted =
            serde_json::from_str(r#"{"owner":"laptop","fleet_key":"abc"}"#).unwrap();
        let resolved_claimed = claimed
            .minted
            .unwrap_or_else(|| claimed.owner.is_none() && claimed.fleet_key.is_some());
        // a claimed device never founds
        assert!(!resolved_claimed);
    }

    #[test]
    fn upsert_stamps_the_first_add_and_a_label_refresh_never_moves_it() {
        // The stamp dates this owner's CLAIM of the device, and the eviction
        // prune in `ensure_fleet_network` compares it against the tombstone. A
        // later upsert is a label refresh driven by roster gossip, not a fresh
        // claim — if it moved the stamp, a device would drift past every
        // eviction just by being talked about.
        let mut members = Vec::new();
        assert!(upsert_member_into(&mut members, "k1", "Laptop"));
        let stamped = members[0].claimed_at.expect("first add must be stamped");

        assert!(upsert_member_into(&mut members, "k1", "My laptop"));
        assert_eq!(
            members[0].claimed_at,
            Some(stamped),
            "a label refresh moved the claim stamp"
        );
    }

    #[test]
    fn a_record_without_a_claim_stamp_still_loads() {
        // Records written before the field existed must keep loading: this is
        // the owner's fleet list, and a parse failure would drop real members.
        // `None` reads as older than any eviction, so such a device keeps the
        // previous always-prune behaviour rather than being resurrected by an
        // upgrade.
        let m: OwnedMember = serde_json::from_str(r#"{"device":"k1","label":"Laptop"}"#).unwrap();
        assert_eq!(m.claimed_at, None);
    }

    #[test]
    fn upsert_dedups_by_canonical_pubkey_and_refreshes_labels() {
        let mut members = Vec::new();
        assert!(upsert_member_into(&mut members, "k1-AB12C", "Laptop"));
        // Same machine via its bare pubkey: no new member, just maybe a label.
        assert!(!upsert_member_into(&mut members, "k1", "Laptop"));
        assert!(upsert_member_into(&mut members, "k1", "My laptop")); // label change
        assert_eq!(members.len(), 1);
        assert_eq!(members[0].label, "My laptop");
    }

    #[test]
    fn claiming_records_members_and_handoff_adopts_the_key() {
        // Owner mints a key and records itself + a claimed device in its
        // local re-admit list. The key derives the fleet's closed network.
        let owner = memory();
        let key = owner
            .record_claim("owner-AAAAA", "Owner", "nuc-BBBBB", "Spare NUC", None)
            .unwrap();
        assert!(!key.is_empty());
        assert_eq!(owner.fleet_member_ids().len(), 2);
        let net = owner.fleet_network_id().expect("owner has a fleet network");

        // The claimed device starts blank, then adopts the key the owner
        // hands down — deriving the *same* closed-network id.
        let target = memory();
        target.set_claim_mode(true);
        target.try_accept_claim("owner").unwrap();
        assert!(target.adopt_fleet_key("owner", &key, "Casey").unwrap());
        assert_eq!(target.fleet_key().as_deref(), Some(key.as_str()));
        assert_eq!(target.fleet_network_id().as_deref(), Some(net.as_str()));
        assert_eq!(target.fleet_name(), "Casey");
        // Re-adopting the same key is a no-op.
        assert!(!target.adopt_fleet_key("owner", &key, "Casey").unwrap());
        // An empty key is rejected.
        assert!(target.adopt_fleet_key("owner", "", "x").is_err());
    }

    #[test]
    fn accepting_a_claim_resets_stale_fleet_state() {
        // The device holds a fleet key from an earlier life (previous owner,
        // re-minted identity, old test run). Accepting a new claim must drop
        // it — otherwise this device would derive a stale closed network and
        // never join the new owner's fleet.
        let dev = memory();
        dev.inner.lock().claim_mode = true;
        dev.inner.lock().fleet_key = Some("stale-key".into());
        dev.inner.lock().fleet_version = 9;
        dev.inner.lock().fleet_members.push(OwnedMember {
            device: "old-owner".into(),
            label: "Old".into(),
            claimed_at: None,
        });

        dev.try_accept_claim("new-owner").unwrap();
        assert!(dev.fleet_key().is_none(), "stale fleet must be gone");

        // The new owner hands down a fresh key — adopted cleanly.
        assert!(dev.adopt_fleet_key("new-owner", "fresh-key", "").unwrap());
        assert_eq!(dev.fleet_key().as_deref(), Some("fresh-key"));
    }

    #[test]
    fn starting_a_fleet_names_its_founder_and_refuses_a_second_start() {
        let device = Ownership::memory();
        assert!(device.start_fleet("local", "Desk", " ").is_err());
        assert!(!device.in_fleet());
        device.set_claim_mode(true);
        assert!(device.start_fleet("local", "Desk", "Taylor").is_err());
        assert!(device.claimable());
        device.set_claim_mode(false);
        device.start_fleet("local", "Desk", " Taylor ").unwrap();
        assert!(device.is_fleet_founder());
        assert_eq!(device.fleet_name(), "Taylor");
        assert_eq!(device.fleet_member_ids(), ["local"]);
        let key = device.fleet_key();
        assert!(device.start_fleet("local", "Desk", "Other").is_err());
        assert_eq!(device.fleet_key(), key);
        assert_eq!(device.fleet_name(), "Taylor");
    }

    #[test]
    fn failed_rename_keeps_the_last_saved_name_and_version() {
        let mut owner = memory();
        owner.start_fleet("device", "Studio PC", "Taylor").unwrap();
        let version = owner.fleet_version();
        owner.path = Some(std::env::current_exe().unwrap().join("ownership.json"));
        assert!(owner.set_fleet_name("Casey").is_err());
        assert_eq!(owner.fleet_name(), "Taylor");
        assert_eq!(owner.fleet_version(), version);
    }

    #[test]
    fn renaming_needs_a_fleet_and_bumps_the_version() {
        let owner = memory();
        // Can't name a fleet you aren't in.
        assert!(owner.set_fleet_name("Casey").is_err());

        owner.start_fleet("me", "My device", "Test").unwrap();
        let before = owner.fleet_version();
        owner.set_fleet_name("  Casey  ").unwrap();
        assert_eq!(owner.fleet_name(), "Casey", "name is trimmed");
        assert_eq!(owner.fleet_version(), before + 1);

        // Renaming to the same name is a no-op that doesn't bump the version.
        let v = owner.fleet_version();
        owner.set_fleet_name("Casey").unwrap();
        assert_eq!(owner.fleet_version(), v);
    }

    #[test]
    fn leaving_drops_the_credential_and_returns_the_network_id() {
        let dev = memory();
        dev.start_fleet("me", "My device", "Test").unwrap();
        let key = dev.fleet_key().unwrap();
        let net = derive_fleet_network_id(&key);
        assert!(dev.in_fleet());

        let left = dev.leave_fleet().expect("was in a fleet");
        assert_eq!(
            left.network.as_deref(),
            Some(net.as_str()),
            "returns the network to tear down"
        );
        assert!(dev.fleet_key().is_none());
        assert!(!dev.in_fleet());
        // Not in a fleet any more → leaving again errors (nothing to leave).
        assert!(dev.leave_fleet().is_err());
    }

    #[test]
    fn an_owned_but_keyless_device_is_in_a_fleet_and_can_leave() {
        // A device claimed by an owner whose fleet-key handoff never landed:
        // it has an owner but no key. It's still in a fleet, and leaving must
        // succeed (clearing the owner) rather than insisting it isn't.
        let dev = memory();
        dev.set_claim_mode(true);
        dev.try_accept_claim("desktop-AAAAA").unwrap();
        assert!(dev.fleet_key().is_none());
        assert!(dev.in_fleet(), "claimed without a key is still in a fleet");

        let left = dev.leave_fleet().expect("a claimed device can leave");
        assert!(left.network.is_none(), "no closed network was ever joined");
        assert!(dev.owner().is_none(), "leaving releases the owner");
        assert!(!dev.in_fleet());
    }

    #[test]
    fn kicking_forgets_the_member_from_the_re_admit_list() {
        let owner = memory();
        let key = owner
            .record_claim("owner-AAAAA", "Owner", "nuc-BBBBB", "Spare NUC", None)
            .unwrap();
        assert_eq!(owner.fleet_member_ids().len(), 2);

        let net = owner.fleet_network_id().unwrap();
        owner.kick_member(&net, "nuc-BBBBB").expect("in a fleet");
        assert_eq!(net, derive_fleet_network_id(&key));
        assert_eq!(owner.fleet_member_ids().len(), 1);
        assert!(!owner
            .fleet_member_ids()
            .iter()
            .any(|d| pubkey_part(d) == "nuc"));

        // Kicking when not in a fleet is an error.
        let stray = memory();
        assert!(stray.kick_member(&net, "whoever").is_err());
    }

    #[test]
    fn fleet_network_id_is_a_deterministic_word_salad() {
        let key = new_fleet_key();
        let a = derive_fleet_network_id(&key);
        // Deterministic: the same key always derives the same name — this is
        // what makes every co-owned device converge on one network.
        assert_eq!(a, derive_fleet_network_id(&key));

        // The protocol crate checks the frozen words. Check the shape here.
        let parts: Vec<&str> = a.split('-').collect();
        assert_eq!(parts.len(), 3, "{a} should be adjective-name-suffix");
        assert_eq!(parts[2].len(), 5, "5-char suffix in {a}");

        // A valid (lowercase) MyOwnMesh network id, and distinct keys differ.
        assert!(a
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
        assert_ne!(a, derive_fleet_network_id(&new_fleet_key()));
    }

    #[test]
    fn a_device_in_a_fleet_is_not_claimable() {
        // Fresh + claim mode on → claimable.
        let dev = memory();
        dev.set_claim_mode(true);
        assert!(dev.claimable());

        // Founding a fleet (minting a key on first claim) disables it: an
        // owner can't be conscripted into someone else's fleet.
        dev.record_claim("me", "My device", "nuc", "NUC", None)
            .unwrap();
        assert!(!dev.claimable(), "a fleet owner isn't claimable");
        dev.set_claim_mode(true);
        assert!(!dev.claimable(), "and can't be toggled back on");

        // A claimed device (has an owner) isn't claimable either.
        let member = memory();
        member.inner.lock().claim_mode = true;
        member.try_accept_claim("owner").unwrap();
        assert!(!member.claimable());
    }

    fn blocked_path() -> PathBuf {
        // An existing executable cannot be a directory, even as root.
        std::env::current_exe().unwrap().join("ownership.json")
    }

    #[test]
    fn failed_claim_and_handoff_keep_the_offer_and_last_saved_identity() {
        let mut device = memory();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
        assert!(device.offer_once(vec!["public".into()], until));
        device.path = Some(blocked_path());
        assert!(device
            .try_accept_claim("owner")
            .unwrap_err()
            .contains("save"));
        assert!(device.offered_on("public"));
        assert!(!device.in_fleet());

        device.path = None;
        device.try_accept_claim("owner").unwrap();
        assert!(device.adopt_fleet_key("other", "key", "Studio").is_err());
        device.path = Some(blocked_path());
        assert!(device.adopt_fleet_key("owner", "key", "Studio").is_err());
        assert!(device.leave_fleet().is_err());
        assert_eq!(device.owner().as_deref(), Some("owner"));
        assert!(device.fleet_key().is_none());
        assert_eq!(device.fleet_version(), 0);
        assert!(device.fleet_name().is_empty());

        device.path = None;
        assert!(device.adopt_fleet_key("owner", "key", "Studio").unwrap());
        let id = device.fleet_display_id();
        device.path = Some(blocked_path());
        assert!(!device.adopt_fleet_key("owner", "key", "Studio").unwrap());
        assert!(device.adopt_fleet_key("owner", "new", "Updated").is_err());
        assert_eq!(device.fleet_name(), "Studio");
        assert_eq!(device.fleet_display_id(), id);
        assert_eq!(device.fleet_version(), 1);
    }

    #[test]
    fn claim_kick_and_leave_publish_only_the_complete_saved_roster() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ownership.json");
        let saved = || crate::persist::load_json::<Persisted>(&path);
        let mut owner = memory();
        owner.path = Some(blocked_path());
        assert!(owner.record_claim("me", "Me", "pc", "PC", None).is_err());
        assert!(!owner.in_fleet());
        assert!(owner.fleet_members().is_empty());
        assert_eq!(owner.fleet_version(), 0);
        owner.path = Some(path.clone());
        let key = owner.record_claim("me", "Me", "pc", "PC", None).unwrap();
        let net = owner.fleet_network_id().unwrap();
        assert_eq!(saved().fleet_key, Some(key.clone()));
        assert_eq!(saved().fleet_members.len(), 2);
        assert_eq!(saved().fleet_version, 1);

        owner.path = Some(blocked_path());
        assert!(owner
            .record_claim("me", "Updated", "other", "Laptop", None)
            .is_err());
        assert!(owner.kick_member(&net, "pc-AAAAA").is_err());
        assert!(owner.kick_member(&net, "signed-only").is_ok());
        assert!(owner.leave_fleet().is_err());
        assert_eq!(owner.fleet_key(), Some(key));
        assert_eq!(owner.fleet_member_ids(), ["me", "pc"]);
        assert_eq!(owner.fleet_members()[0].label, "Me");
        assert_eq!(owner.fleet_version(), saved().fleet_version);
        assert!(owner.is_fleet_founder());

        owner.path = Some(path.clone());
        owner.kick_member(&net, "pc-AAAAA").unwrap();
        assert_eq!(owner.fleet_member_ids(), ["me"]);
        let departure = owner.leave_fleet().unwrap();
        assert_eq!(departure.network, Some(net));
        assert_eq!(departure.members, ["me"]);
        assert!(saved().fleet_key.is_none());
        assert!(saved().fleet_members.is_empty());
    }

    #[test]
    fn signed_removals_take_effect_during_write_failure_and_retry_current_state() {
        // The engine keeps its first registered handle for the process lifetime.
        static RUNTIME: std::sync::LazyLock<tokio::runtime::Runtime> =
            std::sync::LazyLock::new(|| {
                tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(1)
                    .enable_all()
                    .build()
                    .unwrap()
            });
        crate::set_runtime(RUNTIME.handle().clone());
        let dir = tempfile::tempdir().unwrap();
        let blocker = dir.path().join("state");
        let path = blocker.join("ownership.json");
        let mut owner = memory();
        owner.record_claim("me", "Me", "old", "Old", None).unwrap();
        owner.record_claim("me", "Me", "new", "New", None).unwrap();
        let network = owner.fleet_network_id().unwrap();
        let evicted = [("old".to_string(), u64::MAX), ("new".to_string(), 0)].into();
        std::fs::write(&blocker, []).unwrap();
        owner.path = Some(path.clone());
        let owner = Arc::new(owner);
        assert!(!owner.prune_evicted("previous", &evicted));
        assert!(owner.prune_evicted(&network, &evicted));
        assert_eq!(owner.fleet_member_ids(), ["me", "new"]);
        assert!(!owner.retry_revocation());
        assert!(owner.record_departure(&network, "new"));
        assert!(!owner.record_departure("previous", "me"));
        std::fs::remove_file(&blocker).unwrap();
        // Let the real backoff worker flush both removals in a single retry.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        while owner.inner.lock().pending_revocation {
            assert!(
                std::time::Instant::now() < deadline,
                "revocation retry timed out"
            );
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        let saved: Persisted = crate::persist::load_json(&path);
        assert_eq!(saved.fleet_members.len(), 1);
        assert_eq!(saved.fleet_version, owner.fleet_version());

        std::fs::rename(&blocker, dir.path().join("saved")).unwrap();
        std::fs::write(&blocker, []).unwrap();
        assert!(owner
            .release(FleetRelease::EvictedFrom("previous"))
            .is_none());
        assert!(owner.release(FleetRelease::EvictedFrom(&network)).is_some());
        assert!(!owner.in_fleet());
        assert!(!owner.retry_revocation());
        std::fs::remove_file(&blocker).unwrap();
        owner.start_fleet("me", "Me", "Next").unwrap();
        assert!(owner.retry_revocation());
        let fresh: Persisted = crate::persist::load_json(&path);
        assert_eq!(fresh.fleet_name, "Next");
        assert_eq!(fresh.fleet_key, owner.fleet_key());
    }

    #[test]
    fn release_clears_owner_and_fleet_together() {
        let dev = memory();
        dev.inner.lock().claim_mode = true;
        dev.try_accept_claim("owner").unwrap();
        dev.adopt_fleet_key("owner", "shared-key", "Casey").unwrap();
        assert!(dev.fleet_key().is_some());

        let dev = Arc::new(dev);
        assert!(dev.release(FleetRelease::Owner("other")).is_none());
        assert!(dev.release(FleetRelease::Owner("owner")).is_some());
        assert_eq!(dev.owner(), None);
        assert!(
            dev.fleet_key().is_none(),
            "membership follows ownership — a released device leaves the fleet"
        );
    }
}

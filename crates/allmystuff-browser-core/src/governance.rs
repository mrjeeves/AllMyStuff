//! Portable subset of MyOwnMesh's network_state and topology wire types.
//!
//! Ported from MyOwnMesh 0.3.22 (59143cb), checked against 0.4.2 (4f7233d).
//! MIT, Copyright (c) 2026 Chris Paul. The wire types,
//! signed payload, quorum, replay and member-tier reduction match upstream.
//! Browser owners and members both use these canonical payloads and checks.
//! Web Crypto signs locally and the browser stores the verified log in IndexedDB.
#![allow(dead_code)]

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

const SIGN_DOMAIN_TAG_STATE: &str = "myownmesh-network-state-v1:";
const NETWORK_STATE_VERSION: u32 = 2;

pub(crate) enum Error {
    Protocol(String),
    SignatureInvalid,
}
type Result<T> = std::result::Result<T, Error>;

fn verify(device_id: &str, payload: &[u8], signature: &str) -> Result<bool> {
    let decode = |text: &str| {
        data_encoding::BASE32_NOPAD
            .decode(text.to_ascii_uppercase().as_bytes())
            .map_err(|_| Error::SignatureInvalid)
    };
    let public: [u8; 32] = decode(device_id)?
        .try_into()
        .map_err(|_| Error::SignatureInvalid)?;
    let key = VerifyingKey::from_bytes(&public).map_err(|_| Error::SignatureInvalid)?;
    let signature =
        Signature::from_slice(&decode(signature)?).map_err(|_| Error::SignatureInvalid)?;
    Ok(key.verify(payload, &signature).is_ok())
}

/// Topology selector for a single network. Wire-form matches the
/// JSON-tagged shape; embedders construct these directly.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case", tag = "kind")]
pub enum TopologyMode {
    /// A *shaped* auto-healing ring with `n_preferred` neighbors (2
    /// immediate + (n-2) shortcuts; missing/null defaults to 3): each
    /// node dials only the union of the two sides' preferred sets,
    /// both-sides-shelved non-edges are closed, and broadcasts flood
    /// hop-by-hop with per-node dedup (see
    /// [`crate::topology::Topology::edge`]). This shapes the
    /// signaling/control fabric only — a media session dials its pair
    /// directly, on demand, regardless of mode.
    Ring {
        #[serde(default)]
        n_preferred: Option<u32>,
    },
    /// All spokes connect to a single, config-named hub — and only the
    /// hub. Spoke↔spoke frames route through it.
    Star { hub: String },
    /// A hub *tier*: the named hubs hold a full mesh among themselves,
    /// and every other member (spoke) connects to `spoke_redundancy`
    /// of them, assigned by rendezvous hashing so the mapping is
    /// deterministic on every node and stable as hubs come and go.
    /// Spoke↔spoke frames route spoke → hub (→ hub) → spoke. This is
    /// the hierarchical hub-and-spoke shape: per-spoke connection
    /// count is O(redundancy), per-hub O(spokes/hubs + hubs), and
    /// nobody pays N².
    Hubs {
        hubs: Vec<String>,
        /// How many hubs each spoke maintains a connection to
        /// (default [`TopologyMode::DEFAULT_SPOKE_REDUNDANCY`],
        /// clamped to the hub count). 1 is minimal; 2 keeps every
        /// spoke reachable through a single hub restart.
        #[serde(default)]
        spoke_redundancy: Option<u32>,
    },
    /// Full mesh — every pair connects and stays connected. The
    /// default, and the truthful name for what every pre-0.2.34
    /// network ran (the old "ring" only shelved app frames; it never
    /// shaped connections). N² cost — fine for small fleets; pick
    /// [`TopologyMode::Ring`] or [`TopologyMode::Hubs`] deliberately
    /// when a network outgrows it.
    FullMesh,
}

// ---- kinds + roles --------------------------------------------------

/// Governance kind of a network. `Open` (default) has no role
/// enforcement; any current member can author roster edits. `Closed`
/// gates roster edits and kind transitions behind the signed authority
/// chain in [`NetworkState`]. `Silent` is governance-identical to `Open`
/// (permissionless roster, auto-accept — there is no signed cert chain to
/// enforce) but changes two *connection* behaviours: the engine never
/// auto-dials a peer just because it announced on signaling (it records the
/// peer as `Sighted` without opening a WebRTC session — a session is opened
/// only by an explicit [`crate::JoinedNetwork::connect_peer`] or by
/// answering an inbound offer), and it never gossips the roster. That makes
/// "nothing connects until a deliberate dial" true at the transport layer —
/// the shape a remote-support ("AnyDesk-style") product needs on a shared
/// open mesh. See `docs/NETWORK-TYPES.md`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NetworkKind {
    #[default]
    Open,
    Closed,
    Silent,
}

impl NetworkKind {
    /// True for the kinds whose governance is permissionless / auto-accept
    /// (`Open` and `Silent`) — i.e. NOT the signed-authority `Closed` model.
    /// Every governance branch that asks "open vs closed?" routes `Silent`
    /// down the open path through this predicate.
    pub fn is_open_governance(self) -> bool {
        matches!(self, NetworkKind::Open | NetworkKind::Silent)
    }
}

/// Authority tier within a closed network. `Member` is the default
/// for every roster entry and the only role on an `open` network.
/// Ordering is intentional: `as u8` comparisons reflect the authority
/// hierarchy without a lookup table.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    /// No roster-edit authority. May *propose* additions to an
    /// owner/controller for co-signature.
    #[default]
    Member,
    /// Can admit/demote `member`s **and** mint or demote other
    /// `controller`s (managers make managers). Cannot grant `owner`.
    Controller,
    /// Can grant/demote any role (owners make owners) and approve
    /// network-kind transitions. Flat peer authority — a single owner
    /// signature suffices; there is no unanimous-owner requirement.
    Owner,
}

impl Role {
    /// Numeric tier — strictly monotonic with authority. Used by
    /// quorum checks ("can `granter` grant `target`?").
    pub fn rank(self) -> u8 {
        match self {
            Role::Member => 1,
            Role::Controller => 2,
            Role::Owner => 3,
        }
    }

    /// True if a peer holding `self` has authority to grant `target`
    /// in a closed network. Members can grant nothing. Otherwise
    /// the rank must be ≥ the target rank.
    pub fn can_grant(self, target: Role) -> bool {
        if self == Role::Member {
            return false;
        }
        self.rank() >= target.rank()
    }
}

// ---- transitions ----------------------------------------------------

/// A single ratified change to a closed-network's governance state.
/// The signer set is captured alongside so a later reader can
/// re-verify the authority chain back to the founder.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Transition {
    /// Unix-seconds at which the proposer floated this transition.
    pub at: u64,
    pub variant: TransitionVariant,
    /// Pubkeys of every member whose ed25519 signature is in
    /// `signatures`, in the same order. Always non-empty for a
    /// ratified transition — at minimum, the proposer signed.
    pub signers: Vec<String>,
    /// Base32-lowercase ed25519 signatures over the canonical
    /// transition payload (see [`transition_payload`]). Position
    /// matches `signers`.
    pub signatures: Vec<String>,
}

/// The shape of a transition. Each variant is signed as a single
/// canonical byte string to keep the protocol parseable across
/// future field additions: new fields must be opted into by a new
/// variant rather than tacked onto an existing one.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TransitionVariant {
    /// Change the network's governance kind.
    KindChange { to: NetworkKind },
    /// Grant or change a peer's role.
    RoleGrant { target: String, role: Role },
    /// Drop a peer's role tag back to `Member` (or remove from the
    /// closed-network's controlling set).
    RoleRevoke { target: String },
    /// Evict a peer from the closed network entirely: drop its role
    /// *and* remove it from the roster, so every member that ratifies
    /// this transition stops authorising it. Where [`Self::RoleRevoke`]
    /// only demotes (the peer stays a `Member`), an evict is the
    /// propagating removal — the lost/stolen-device kick. Authority
    /// mirrors revoke: over a member or controller needs a
    /// controller/owner, over an owner needs an owner.
    Evict { target: String },
    /// Spawn a new closed network derived from this one. Carried in
    /// the log of the *parent* network so members can discover the
    /// new network's existence via gossip.
    Split {
        new_network_id: String,
        members: Vec<String>,
    },
    /// Set the network's connection topology — the whole shape in one
    /// signed entry (mode, hub set, spoke redundancy), so "make this
    /// node an infra hub" is an owner action that every member's
    /// daemon converges on via the ordinary log adoption path, exactly
    /// like `kind`. `None` on [`NetworkState::topology`] (no such
    /// transition ratified yet) means the network's shape is whatever
    /// each device's local config says — the pre-governance behaviour.
    TopologyChange { to: self::TopologyMode },
    /// A transition kind a newer build introduced. Parsing it as
    /// `Unknown` (instead of failing the enclosing message) keeps
    /// roster anti-entropy alive across mixed-version fleets: an older
    /// daemon can still ingest entries and membership, while
    /// [`verify_log`] refuses to adopt a governance log containing a
    /// variant it can't verify — it stays behind on governance until
    /// it updates, rather than breaking the whole sync channel.
    #[serde(other)]
    Unknown,
}

/// Canonical signed-payload bytes for a transition. The signer
/// computes these locally, signs them with their secret key, and
/// embeds the signature in [`Transition::signatures`]. Verifiers
/// reconstruct the same byte string and check every signature in
/// the set against its corresponding signer's pubkey.
///
/// The `network_id` binds the signature to a specific mesh —
/// otherwise a transition signed for network *A* could be replayed
/// against network *B* if both happened to use the same variant
/// shape.
pub fn transition_payload(network_id: &str, variant: &TransitionVariant) -> Vec<u8> {
    // Use a serde-deterministic representation. `serde_json` with
    // sorted keys would technically work but allocates intermediate
    // objects; for v1 we hand-format each variant into a compact
    // string. Each variant gets a distinct prefix so a future variant
    // can never alias an older one.
    let variant_str = match variant {
        TransitionVariant::KindChange { to } => format!(
            "kind_change|to={}",
            match to {
                NetworkKind::Open => "open",
                NetworkKind::Closed => "closed",
                // `Silent` is a creation-time config kind, never a KindChange
                // target (the quorum table rejects transitioning *to* it), but
                // the payload encoder must stay exhaustive over NetworkKind.
                NetworkKind::Silent => "silent",
            }
        ),
        TransitionVariant::RoleGrant { target, role } => format!(
            "role_grant|target={}|role={}",
            target,
            match role {
                Role::Member => "member",
                Role::Controller => "controller",
                Role::Owner => "owner",
            }
        ),
        TransitionVariant::RoleRevoke { target } => {
            format!("role_revoke|target={target}")
        }
        TransitionVariant::Evict { target } => {
            format!("evict|target={target}")
        }
        TransitionVariant::Split {
            new_network_id,
            members,
        } => {
            // Members included in the signed payload so the signer
            // can't post-facto extend the new network's membership
            // without re-signing. Order-normalise so payload is
            // deterministic regardless of the input order.
            let mut sorted = members.clone();
            sorted.sort();
            let members_csv = sorted.join(",");
            format!("split|new_id={new_network_id}|members={members_csv}")
        }
        TransitionVariant::TopologyChange { to } => {
            match to {
                TopologyMode::FullMesh => "topology|full_mesh".to_string(),
                TopologyMode::Ring { n_preferred } => format!(
                    "topology|ring|n={}",
                    n_preferred.map_or("none".to_string(), |n| n.to_string())
                ),
                TopologyMode::Star { hub } => format!("topology|star|hub={hub}"),
                TopologyMode::Hubs {
                    hubs,
                    spoke_redundancy,
                } => {
                    // Hub order is meaningless to the selector
                    // (rendezvous hashing), so order-normalise like
                    // `Split` does — the same designation signed by two
                    // UIs that listed hubs differently must verify as
                    // the same payload.
                    let mut sorted = hubs.clone();
                    sorted.sort();
                    format!(
                        "topology|hubs|hubs={}|r={}",
                        sorted.join(","),
                        spoke_redundancy.map_or("none".to_string(), |r| r.to_string())
                    )
                }
            }
        }
        // Never signed by this build — and a foreign signature over a
        // variant we can't render byte-identically can never verify,
        // which is exactly the "stay behind until updated" contract.
        TransitionVariant::Unknown => "unknown".to_string(),
    };
    format!("{SIGN_DOMAIN_TAG_STATE}{network_id}|{variant_str}").into_bytes()
}

// ---- proposals ------------------------------------------------------

/// In-flight transition awaiting signatures. Members surface these in
/// their Approvals tab; the engine collects acks until the quorum
/// table for the variant is satisfied (or a single deny invalidates
/// it).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Proposal {
    /// Random per-proposal id. Used to dedupe acks; the engine drops
    /// any ack referencing an unknown id.
    pub id: String,
    pub created_at: u64,
    /// Pubkey of the member who floated the proposal.
    pub proposer: String,
    pub variant: TransitionVariant,
    /// Pubkeys + signatures from members who've ack'd `sign`. Always
    /// includes the proposer (the proposer signs at issue time).
    pub signers: Vec<String>,
    pub signatures: Vec<String>,
    /// Pubkeys of members who've ack'd `deny`. Any non-empty entry
    /// invalidates the proposal.
    pub deniers: Vec<String>,
    /// True once the proposer has fired the split fallback for this
    /// proposal. Prevents firing twice.
    pub split_spawned: bool,
}

/// Per-network split derivation record. Surfaced in the parent
/// network's state log so members can discover (and optionally join)
/// the derived network.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SplitRecord {
    pub new_network_id: String,
    pub spawned_at: u64,
    pub spawned_by: String,
    pub members: Vec<String>,
}

// ---- top-level state ------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkState {
    /// Schema version. Mismatched versions are refused on load — a
    /// future revision bumps this rather than silently parsing the
    /// new shape into the old.
    pub version: u32,
    /// Wire-level network id this state log belongs to. Mismatch
    /// with the on-disk filename triggers a fresh state on load.
    pub network_id: String,
    pub kind: NetworkKind,
    /// Roles assigned to peers in this network. Empty for `open`
    /// networks — every peer is implicitly `Member`. For `closed`
    /// networks, presence in this map is what gives a peer their
    /// authority; absence defaults to `Member`.
    pub roles: std::collections::BTreeMap<String, Role>,
    /// Append-only signed **governance** log: kind changes, owner and manager
    /// (controller) grants/revokes/evicts, and splits. Strict-prefix-extend on
    /// adoption — the slow-changing root + intermediate tiers of the cert
    /// chain. Most recent last.
    pub transitions: Vec<Transition>,
    /// Signed **member** log: per-entry admits (`RoleGrant{Member}`) and
    /// removals (`RoleRevoke`/`Evict`) of plain members, each authored by a
    /// single owner/manager. Multi-writer: union-merged on adoption so
    /// distributed managers can admit concurrently (offline) without forking —
    /// the leaf tier of the cert chain. Projected via [`verify_member_log`];
    /// merged via [`merge_member_logs`]. `#[serde(default)]` so a pre-split
    /// (legacy single-log) state still loads, then [`split_member_tier`]
    /// migrates it.
    #[serde(default)]
    pub member_log: Vec<Transition>,
    /// Pending proposals awaiting ratification.
    pub pending: Vec<Proposal>,
    /// Splits this network has spawned. Each entry was derived from
    /// a stuck close proposal here.
    pub splits: Vec<SplitRecord>,
    /// Governed connection topology, set by a ratified
    /// [`TransitionVariant::TopologyChange`]. `Some` is authoritative
    /// over the device-local config topology (the same precedence
    /// `kind` has); `None` means no topology transition has ever been
    /// ratified and the local config rules. `#[serde(default)]` so
    /// pre-topology state files keep loading.
    #[serde(default)]
    pub topology: Option<self::TopologyMode>,
}

impl Default for NetworkState {
    fn default() -> Self {
        Self::empty_for("")
    }
}

impl NetworkState {
    pub fn empty_for(network_id: &str) -> Self {
        Self {
            version: NETWORK_STATE_VERSION,
            network_id: network_id.to_string(),
            kind: NetworkKind::Open,
            roles: Default::default(),
            transitions: Vec::new(),
            member_log: Vec::new(),
            pending: Vec::new(),
            splits: Vec::new(),
            topology: None,
        }
    }

    /// Role for a peer in this network. Returns [`Role::Member`]
    /// when the peer is not in the `roles` map (the default for
    /// open networks and for un-promoted members on closed ones).
    pub fn role_of(&self, pubkey: &str) -> Role {
        self.roles.get(pubkey).copied().unwrap_or(Role::Member)
    }
}

// ---- split-id derivation -------------------------------------------

/// Deterministic derivation of a split's `network_id` from the
/// parent's id + the signer set. The hash binds the new network
/// to its founding cohort so the same close-with-the-same-signers
/// always produces the same network id (idempotent retries; no
/// silent shadow networks).
///
/// Format: `base32_lowercase(SHA-256("myownmesh-split-v1:" || parent_id || "|" || sorted_pubkeys.join("|")))`
/// — encoded with the RFC-4648 alphabet, no padding, lowercased.
pub fn derive_split_network_id(parent_id: &str, signers: &[String]) -> String {
    use sha2::{Digest, Sha256};
    let mut sorted: Vec<&str> = signers.iter().map(|s| s.as_str()).collect();
    sorted.sort_unstable();
    let mut hasher = Sha256::new();
    hasher.update(b"myownmesh-split-v1:");
    hasher.update(parent_id.as_bytes());
    hasher.update(b"|");
    hasher.update(sorted.join("|").as_bytes());
    let digest = hasher.finalize();
    data_encoding::BASE32_NOPAD.encode(&digest).to_lowercase()
}

// ---- signing primitives --------------------------------------------

/// Verify every signature in `transition.signatures` against the
/// corresponding signer in `transition.signers`. Returns Ok only
/// when every signature is valid for the canonical transition
/// payload under its signer's pubkey.
///
/// Does NOT check whether the signer set satisfies the quorum table
/// — that's the job of [`verify_quorum`], which needs the network's
/// state at the moment of the transition. Splitting the two keeps
/// the signature check pure: a transition can be cryptographically
/// valid (every signature verifies) but politically invalid (the
/// signer set is insufficient for the operation). The wire-layer
/// drops both.
pub fn verify_transition_signatures(network_id: &str, transition: &Transition) -> Result<()> {
    if transition.signers.len() != transition.signatures.len() {
        return Err(Error::Protocol(format!(
            "transition has {} signers but {} signatures",
            transition.signers.len(),
            transition.signatures.len()
        )));
    }
    if transition.signers.is_empty() {
        return Err(Error::Protocol("transition has no signers".to_string()));
    }
    let payload = transition_payload(network_id, &transition.variant);
    for (signer, sig) in transition.signers.iter().zip(&transition.signatures) {
        let ok = verify(signer, &payload, sig)?;
        if !ok {
            return Err(Error::SignatureInvalid);
        }
    }
    Ok(())
}

/// Check whether the signer set on `transition` satisfies the quorum
/// table for its variant *against the supplied `state_before`*
/// (the network state in effect just prior to this transition).
///
/// Quorum table — **flat peer authority**: a holder of a tier may grant or
/// demote at that tier or below, on a single signature, with no consensus
/// round:
///   - `KindChange { to: Closed }` — the founder self-elects
///     (`signers.first()` becomes owner); ≥ 1 signer. Multi-signer capable:
///     a close may be co-signed (a peer mesh can't assume one always-online
///     founder), and only the empty signer set is rejected.
///   - `KindChange { to: Open }` — ≥ 1 owner.
///   - `RoleGrant { role: Owner }` — ≥ 1 owner (owners make owners).
///   - `RoleGrant { role: Controller }` — ≥ 1 controller or owner
///     (managers make managers).
///   - `RoleGrant { role: Member }` — ≥ 1 controller or owner.
///   - `RoleRevoke` / `Evict` — authority at the target's *current* tier:
///     an owner over an owner; a controller or owner over a controller or
///     member.
///   - `Split` — single signer (the proposer), who becomes
///     founder-owner of the derived network.
///
/// This is deliberately permissive: a lone rogue owner can mint or demote
/// owners; a lone manager can mint or demote managers. That danger is the
/// *application* layer's to guard (approval UX, out-of-band confirmation) —
/// the network layer stays flat, single-signer, and self-similar.
///
/// Every check reads authority off `state_before.roles`, which a
/// converging peer reconstructs from the signed log itself
/// ([`verify_log`]). Genesis is deliberately **single-signer**: the
/// founder self-elects, and no other check depends on an external
/// member roster. That matters for convergence — a peer replaying the
/// log has no way to reconstruct who *else* was in the open network at
/// close time, so a multi-signer "unanimous member consent" genesis
/// could never be re-verified downstream. Existing peers become plain
/// members of the closed network and may leave if they object.
pub fn verify_quorum(state_before: &NetworkState, transition: &Transition) -> Result<()> {
    use std::collections::BTreeSet;

    let signers: BTreeSet<&str> = transition.signers.iter().map(|s| s.as_str()).collect();

    let owners: BTreeSet<&str> = state_before
        .roles
        .iter()
        .filter(|(_, r)| matches!(r, Role::Owner))
        .map(|(k, _)| k.as_str())
        .collect();
    let controllers_and_owners: BTreeSet<&str> = state_before
        .roles
        .iter()
        .filter(|(_, r)| matches!(r, Role::Controller | Role::Owner))
        .map(|(k, _)| k.as_str())
        .collect();

    match (&transition.variant, state_before.kind) {
        // Founder self-election: `open → closed`. `apply_transition` elects
        // `signers.first()` — the founder — as the sole owner; any peers already
        // present become plain members (ownership is then distributed via
        // peer-authority owner grants, so the mesh never depends on the founder
        // staying online).
        //
        // Genesis is **multi-signer capable** — a peer mesh can't assume one
        // always-online founder, so a close may be co-signed. We accept **≥ 1**
        // signer and elect the first; the rest gain nothing at genesis. Requiring
        // exactly one would fail `verify_log` for the whole log on every adopting
        // peer — silently dropping every member admit on the adopting side while
        // the authoring owner still holds it locally (its ratify-time roster
        // mirror runs unconditionally). That is exactly the "one owner sees the
        // device, the other never does" split.
        (
            TransitionVariant::KindChange {
                to: NetworkKind::Closed,
            },
            NetworkKind::Open,
        ) => {
            if signers.is_empty() {
                return Err(Error::Protocol(
                    "founder self-election needs a signer".into(),
                ));
            }
        }
        (
            TransitionVariant::KindChange {
                to: NetworkKind::Open,
            },
            NetworkKind::Closed,
        ) => {
            if !signers.iter().any(|s| owners.contains(s)) {
                return Err(Error::Protocol(
                    "reopen (closed → open) needs ≥ 1 owner signature".into(),
                ));
            }
        }
        // Same-kind transitions don't make sense.
        (TransitionVariant::KindChange { .. }, _) => {
            return Err(Error::Protocol(
                "KindChange to the current kind is a no-op".into(),
            ));
        }

        (
            TransitionVariant::RoleGrant {
                role: Role::Owner, ..
            },
            NetworkKind::Closed,
        ) => {
            // Owners make owners: any single existing owner suffices. The first
            // owner lands via the founder self-election (genesis) above, so a
            // closed network always has ≥ 1 owner to author this.
            if !signers.iter().any(|s| owners.contains(s)) {
                return Err(Error::Protocol(
                    "grant owner needs ≥ 1 owner signature".into(),
                ));
            }
        }
        (
            TransitionVariant::RoleGrant {
                role: Role::Controller,
                ..
            },
            NetworkKind::Closed,
        ) => {
            // Managers make managers: a controller can mint a controller, and so
            // can an owner (the higher tier).
            if !signers.iter().any(|s| controllers_and_owners.contains(s)) {
                return Err(Error::Protocol(
                    "grant controller needs ≥ 1 controller or owner signature".into(),
                ));
            }
        }
        (
            TransitionVariant::RoleGrant {
                role: Role::Member, ..
            },
            NetworkKind::Closed,
        ) => {
            if !signers.iter().any(|s| controllers_and_owners.contains(s)) {
                return Err(Error::Protocol(
                    "grant member needs ≥ 1 controller or owner signature".into(),
                ));
            }
        }
        (TransitionVariant::RoleGrant { .. }, NetworkKind::Open | NetworkKind::Silent) => {
            // Roles are cosmetic on open networks. Any member signs.
            // Engine accepts but doesn't enforce on open kind. Silent is
            // governance-identical to Open here.
        }

        (TransitionVariant::RoleRevoke { target }, NetworkKind::Closed) => {
            let target_role = state_before.role_of(target);
            // Demotion requires authority at the *target's* current tier: an
            // owner demotes an owner; a controller (or owner) demotes a
            // controller or a member. Flat peer authority — no consensus round.
            match target_role {
                Role::Owner => {
                    if !signers.iter().any(|s| owners.contains(s)) {
                        return Err(Error::Protocol(
                            "revoke owner needs ≥ 1 owner signature".into(),
                        ));
                    }
                }
                Role::Controller | Role::Member => {
                    if !signers.iter().any(|s| controllers_and_owners.contains(s)) {
                        return Err(Error::Protocol(
                            "revoke controller/member needs ≥ 1 controller or owner signature"
                                .into(),
                        ));
                    }
                }
            }
        }
        (TransitionVariant::RoleRevoke { .. }, NetworkKind::Open | NetworkKind::Silent) => {
            // Cosmetic on open kind; any signer accepted. Silent == Open.
        }

        (TransitionVariant::Evict { target }, NetworkKind::Closed) => {
            // Eviction authority is authority over the *target's* current tier —
            // identical to revoke, since an evict subsumes a revoke (it also
            // strips roster membership).
            let target_role = state_before.role_of(target);
            match target_role {
                Role::Owner => {
                    if !signers.iter().any(|s| owners.contains(s)) {
                        return Err(Error::Protocol(
                            "evict owner needs ≥ 1 owner signature".into(),
                        ));
                    }
                }
                Role::Controller | Role::Member => {
                    if !signers.iter().any(|s| controllers_and_owners.contains(s)) {
                        return Err(Error::Protocol(
                            "evict controller/member needs ≥ 1 controller or owner signature"
                                .into(),
                        ));
                    }
                }
            }
        }
        (TransitionVariant::Evict { .. }, NetworkKind::Open | NetworkKind::Silent) => {
            // An open network's roster is permissionless (gossip re-adds
            // anyone), so an evict can't stick — accept the signer set but
            // it has no lasting effect. Closed is the meaningful case. Silent
            // is governance-identical to Open (and gossips nothing anyway).
        }

        (TransitionVariant::Split { .. }, _) => {
            if signers.len() != 1 {
                return Err(Error::Protocol(
                    "split must be signed by exactly one party (the would-be owner)".into(),
                ));
            }
        }

        (TransitionVariant::TopologyChange { to }, NetworkKind::Closed) => {
            // Same-shape transitions don't make sense (mirrors the
            // KindChange no-op rule) — without this, a re-assert would
            // append an identical entry to the log forever.
            if state_before.topology.as_ref() == Some(to) {
                return Err(Error::Protocol(
                    "TopologyChange to the current topology is a no-op".into(),
                ));
            }
            // Shaping the fabric is an owner act — the same tier as
            // reopening the network. Controllers govern members; the
            // owner governs the infrastructure.
            if !signers.iter().any(|s| owners.contains(s)) {
                return Err(Error::Protocol(
                    "topology change needs ≥ 1 owner signature".into(),
                ));
            }
        }
        (TransitionVariant::TopologyChange { .. }, NetworkKind::Open | NetworkKind::Silent) => {
            // Open/Silent networks have no enforced owner, so a signed
            // network-wide topology would be anyone's to hijack. Their
            // shape stays a per-device config choice (`TopologySet`).
            return Err(Error::Protocol(
                "topology is governed on closed networks only — open/silent \
                 networks set it per-device in local config"
                    .into(),
            ));
        }

        (TransitionVariant::Unknown, _) => {
            // A variant from a newer build. We can't reconstruct its
            // canonical payload, so we can't verify authority over it —
            // refuse, which makes `verify_log` hold this node at its
            // current governance state until it updates.
            return Err(Error::Protocol(
                "transition kind from a newer build — update to verify it".into(),
            ));
        }
    }
    Ok(())
}

/// Apply a verified transition to a [`NetworkState`], producing the
/// state-after. Pure; never touches the filesystem.
///
/// Caller is responsible for invariants the apply step doesn't
/// re-check (signature verification, quorum). The state-machine
/// view is "given that the transition is ratified, here is the
/// new state."
pub fn apply_transition(mut state: NetworkState, t: &Transition) -> NetworkState {
    match &t.variant {
        TransitionVariant::KindChange { to } => {
            state.kind = *to;
            // Founder election on `open → closed`: the *proposer*
            // becomes founder-owner, regardless of how many
            // co-signers there are. The signer set's first entry
            // is the proposer by convention (the engine always
            // self-signs at issue time and appends co-signers
            // afterward). Co-signers consent to the close + to the
            // proposer's ownership; they don't acquire ownership
            // themselves.
            if matches!(to, NetworkKind::Closed) {
                if let Some(founder) = t.signers.first() {
                    state.roles.insert(founder.clone(), Role::Owner);
                }
            }
        }
        TransitionVariant::RoleGrant { target, role } => {
            state.roles.insert(target.clone(), *role);
        }
        TransitionVariant::RoleRevoke { target } => {
            state.roles.remove(target);
        }
        TransitionVariant::Evict { target } => {
            // Strip any role here; the roster projection (where the
            // device's authorisation actually lives) is removed by the
            // engine when it mirrors this ratified transition.
            state.roles.remove(target);
        }
        TransitionVariant::Split {
            new_network_id,
            members,
        } => {
            state.splits.push(SplitRecord {
                new_network_id: new_network_id.clone(),
                spawned_at: t.at,
                spawned_by: t.signers.first().cloned().unwrap_or_default(),
                members: members.clone(),
            });
        }
        TransitionVariant::TopologyChange { to } => {
            state.topology = Some(to.clone());
        }
        // Unreachable through verified paths (the quorum table refuses
        // Unknown), but apply stays total: record the entry, mutate
        // nothing.
        TransitionVariant::Unknown => {}
    }
    state.transitions.push(t.clone());
    state
}

/// Verify a whole signed transition log from genesis and return the state it
/// produces. Every transition must (a) carry valid signatures
/// ([`verify_transition_signatures`]) and (b) satisfy the quorum table
/// ([`verify_quorum`]) against the state it applies to — both *reconstructed
/// from the log itself*, so the authority chain is checked end-to-end with no
/// external trust. The member set each step is quorum-checked against is the
/// union of every pubkey seen so far as a signer or role target; for the
/// genesis founder election that set is empty (the single-signer self-election
/// the quorum table accepts), and it grows as the log does — exactly the set
/// the owners had in hand when they authored each later step.
///
/// This is what lets a node converge governance — most importantly *who the
/// owner is* — by pulling a peer's log and re-deriving the roles itself, rather
/// than trusting a gossiped role tag. A log that fails any check is rejected
/// whole (returns `Err`); the caller keeps its current state untouched.
///
/// Every step is quorum-checked against the state reconstructed *from the log
/// so far* — genesis against the empty open network (single-signer founder
/// election), each later grant/revoke against the roles the prior transitions
/// established. No external member roster is consulted, which is exactly why
/// genesis must be single-signer: there is nothing here to reconstruct a
/// pre-close member set from.
///
/// Adoption policy (whether a verified log *replaces* the local one) is the
/// caller's: the engine only adopts a log that **extends** its own (shared
/// prefix), so a peer can never rewrite a genesis — and the owner it elected —
/// out from under a node that already holds one.
pub fn verify_log(network_id: &str, transitions: &[Transition]) -> Result<NetworkState> {
    let mut state = NetworkState::empty_for(network_id);
    for t in transitions {
        verify_transition_signatures(network_id, t)?;
        verify_quorum(&state, t)?;
        state = apply_transition(state, t);
    }
    Ok(state)
}

// ---- member tier (multi-writer leaf of the cert chain) --------------

/// Stable, collision-resistant identity for a ratified member-tier entry: its
/// timestamp, canonical signed variant, and exact signer/signature set. Two
/// byte-identical entries share a key (so a union-merge dedupes them); any
/// difference yields a distinct key. Used for both dedup and a deterministic
/// sort tiebreak, so every peer derives the same membership from the same set.
fn member_entry_key(t: &Transition) -> String {
    serde_json::to_string(t).unwrap_or_default()
}

/// True if `variant`, applied when the target held `target_role`, is a
/// member-tier change (admit/remove of a plain member) rather than a
/// governance-tier one (kind change, owner/manager grant, owner/manager
/// removal, or split). Drives [`split_member_tier`].
fn is_member_tier(variant: &TransitionVariant, target_role: Role) -> bool {
    match variant {
        TransitionVariant::RoleGrant {
            role: Role::Member, ..
        } => true,
        TransitionVariant::RoleRevoke { .. } | TransitionVariant::Evict { .. } => {
            target_role == Role::Member
        }
        _ => false,
    }
}

/// Project the member-tier log against the governance state, returning the set
/// of devices that currently hold membership.
///
/// The member tier is **multi-writer**: any current owner or manager
/// (controller) may author an admit (`RoleGrant{Member}`) or a removal
/// (`RoleRevoke`/`Evict`) of a member, each entry individually signed by its
/// author. Entries from every author merge by union; for a given device the
/// latest entry (by `at`, then [`member_entry_key`]) wins, so an admit and a
/// later removal converge to "removed" regardless of the order two peers
/// received them — the property a strict-prefix log can't give concurrent
/// writers.
///
/// Authority is evaluated against the *current* governance roles: an entry
/// counts only if at least one of its signers is presently an owner or manager,
/// and only `Member` may be granted here (owner/manager grants live in the
/// owner-signed governance log). Any entry that fails its signature, authority,
/// or shape check is silently skipped — never counted, but also never able to
/// poison the rest of the set, so one malformed entry can't deny-of-service the
/// whole membership. Skipped entries stay in the log and are re-evaluated as
/// governance converges (e.g. once the manager who authored them is known).
pub fn verify_member_log(
    gov: &NetworkState,
    member_log: &[Transition],
    network_id: &str,
) -> std::collections::BTreeSet<String> {
    member_log_verdict(gov, member_log, network_id)
        .into_iter()
        .filter(|(_, p)| *p)
        .map(|(k, _)| k)
        .collect()
}

/// Devices the signed member log has **explicitly removed** — the latest
/// authorised entry for the device is an `Evict`/`RoleRevoke`. These are the
/// only devices the roster mirror deletes on adoption; a device merely *absent*
/// from the signed log (e.g. one added by `roster_approve` but not yet signed
/// in) is left alone, never pruned.
pub fn member_log_removed(
    gov: &NetworkState,
    member_log: &[Transition],
    network_id: &str,
) -> std::collections::BTreeSet<String> {
    member_log_verdict(gov, member_log, network_id)
        .into_iter()
        .filter(|(_, p)| !*p)
        .map(|(k, _)| k)
        .collect()
}

/// The member-tier verdict: device → currently a member (`true`) or explicitly
/// removed (`false`). Only entries that verify and are authored by a current
/// owner/manager count; for each device the latest such entry (by `at`, then a
/// stable key) wins. A device with no authorised member-tier entry does not
/// appear at all.
pub(crate) fn member_log_verdict(
    gov: &NetworkState,
    member_log: &[Transition],
    network_id: &str,
) -> std::collections::BTreeMap<String, bool> {
    use std::collections::{BTreeMap, BTreeSet};
    let authorities: BTreeSet<&str> = gov
        .roles
        .iter()
        .filter(|(_, r)| matches!(r, Role::Controller | Role::Owner))
        .map(|(k, _)| k.as_str())
        .collect();

    // Deterministic order: by timestamp, then tombstones *before* grants,
    // then a stable per-entry key. The middle term is the tie-break that
    // matters: the fold below is last-writer-wins, so at an equal `at` the
    // grant is applied after the tombstone and membership survives. Live
    // authoring stamps member-tier entries strictly past the newest existing
    // entry, so an evict that *means* to remove a member always lands later
    // than the grant it removes — an equal-stamp pair only arises from legacy
    // logs where a re-admit raced its evict inside one wall-clock second (or
    // the authors' clocks were skewed), and there the re-admit was the later
    // intent. Letting the tombstone win that tie is what silently stranded
    // devices out of every fleet roster on upgrade (remote control refused
    // fleet-wide while video kept streaming).
    let is_member_grant = |t: &&Transition| {
        matches!(
            t.variant,
            TransitionVariant::RoleGrant {
                role: Role::Member,
                ..
            }
        )
    };
    let mut ordered: Vec<&Transition> = member_log.iter().collect();
    ordered.sort_by(|a, b| {
        a.at.cmp(&b.at)
            .then_with(|| is_member_grant(a).cmp(&is_member_grant(b)))
            .then_with(|| member_entry_key(a).cmp(&member_entry_key(b)))
    });

    let mut present: BTreeMap<String, bool> = BTreeMap::new();
    for t in ordered {
        // Skip anything that doesn't cleanly verify — fail-safe, never fatal.
        if verify_transition_signatures(network_id, t).is_err() {
            continue;
        }
        if !t.signers.iter().any(|s| authorities.contains(s.as_str())) {
            continue;
        }
        match &t.variant {
            TransitionVariant::RoleGrant {
                target,
                role: Role::Member,
            } => {
                present.insert(target.clone(), true);
            }
            TransitionVariant::RoleRevoke { target } | TransitionVariant::Evict { target } => {
                present.insert(target.clone(), false);
            }
            // A controller/owner grant, kind change, or split is not a
            // member-tier change — ignored here (those ride the governance log).
            _ => {}
        }
    }
    present
}

/// Union-merge two member-tier logs: keep every distinct entry from either
/// side, deduped by [`member_entry_key`]. Commutative and idempotent, so two
/// managers' concurrent admissions converge without the fork a strict-prefix
/// log would hit. Ordering is irrelevant — [`verify_member_log`] re-sorts.
pub fn merge_member_logs(local: &[Transition], incoming: &[Transition]) -> Vec<Transition> {
    use std::collections::BTreeMap;
    let mut by_key: BTreeMap<String, Transition> = BTreeMap::new();
    for t in local.iter().chain(incoming.iter()) {
        by_key
            .entry(member_entry_key(t))
            .or_insert_with(|| t.clone());
    }
    by_key.into_values().collect()
}

/// Migrate a legacy single-log state into the two-tier shape: member-tier
/// admits/removes move out of `transitions` into `member_log`; the governance
/// log keeps kind changes, owner/manager grants and removals, and splits. The
/// projected roster is unchanged — a migrated member is still re-derived into
/// the roles map by [`verify_member_log`]. Idempotent: re-running on an
/// already-split state is a no-op, because the governance log then holds no
/// member-tier entry.
pub fn split_member_tier(state: &mut NetworkState) {
    // Replay to learn each target's role at the instant a revoke/evict applied,
    // so removals are classified by the tier they actually touched.
    let mut roles: std::collections::BTreeMap<String, Role> = std::collections::BTreeMap::new();
    let mut governance: Vec<Transition> = Vec::new();
    let mut members: Vec<Transition> = Vec::new();
    for t in std::mem::take(&mut state.transitions) {
        let target_role = match &t.variant {
            TransitionVariant::RoleRevoke { target } | TransitionVariant::Evict { target } => {
                roles.get(target).copied().unwrap_or(Role::Member)
            }
            _ => Role::Member,
        };
        let member_tier = is_member_tier(&t.variant, target_role);
        // Advance the replay roles so later transitions classify correctly.
        match &t.variant {
            TransitionVariant::RoleGrant { target, role } => {
                roles.insert(target.clone(), *role);
            }
            TransitionVariant::RoleRevoke { target } | TransitionVariant::Evict { target } => {
                roles.remove(target);
            }
            TransitionVariant::KindChange { to } => {
                if matches!(to, NetworkKind::Closed) {
                    if let Some(founder) = t.signers.first() {
                        roles.insert(founder.clone(), Role::Owner);
                    }
                }
            }
            // Neither touches roles, and both are governance-tier —
            // they fall through to the governance vec below.
            TransitionVariant::Split { .. }
            | TransitionVariant::TopologyChange { .. }
            | TransitionVariant::Unknown => {}
        }
        if member_tier {
            members.push(t);
        } else {
            governance.push(t);
        }
    }
    // Preserve anything already in the member log (defensive; empty pre-split).
    members.append(&mut state.member_log);
    state.transitions = governance;
    state.member_log = members;
}

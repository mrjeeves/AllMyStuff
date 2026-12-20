//! # allmystuff-protocol
//!
//! Everything AllMyStuff puts on a wire, in one dependency-light crate:
//!
//!  * [`control`] — a faithful mirror of the MyOwnMesh daemon's
//!    control-socket protocol. AllMyStuff is a *client* of `myownmesh
//!    serve` (the sidecar pattern the whole product family uses); this is
//!    how it asks the daemon for status, joins networks, approves peers,
//!    and pumps the event stream — without compiling the engine.
//!
//!  * [`app`] — AllMyStuff's own peer-to-peer messages (presence, route
//!    setup, share negotiation) that ride *inside* the daemon's typed
//!    channels once two nodes are connected.
//!
//! Keeping both here means the Tauri backend, and any future headless
//! agent, share one source of truth for the bytes — and it all builds and
//! tests with nothing but `serde`.

pub mod app;
pub mod control;

// Re-export the most-used items at the crate root.
pub use app::{
    claim_code_from_bytes, claim_code_network_id, format_claim_code, AppControl, ControlMessage,
    DeviceSupportPending, DeviceSupportStatus, DriveRouteOffer, InventorySummary, KvmAdvert,
    KvmControl, KvmVirtualMediaAdvert, NodeProfile, OwnedMember, OwnedRoster, OwnershipControl,
    RoomEvent, RoomMessage, RouteControl, ShareControl, SharedEntry, SharedFileMeta, SiteAdvert,
    SiteControl, SiteService, StorageSummary, TerminalSessionInfo, APP_ID, CAP_TAG_ALLMYSTUFF,
    CHANNEL_CHAT, CHANNEL_CONTROL, CHANNEL_FILES_CANVAS, CHANNEL_FLEETFILES, CHANNEL_FLEET_STORAGE,
    CHANNEL_MEDIA, CHANNEL_OWNED, CHANNEL_PRESENCE, CHANNEL_ROOMS, CLAIM_CODE_BYTES,
    FEATURE_CAMERA, FEATURE_CHAT, FEATURE_CLIPBOARD_RECEIPTS, FEATURE_DEVICE_SUPPORT,
    FEATURE_FILES, FEATURE_KVM, FEATURE_KVM_HOST_POWER, FEATURE_MEDIA_LANES, FEATURE_PACED_VIDEO,
    FEATURE_ROOMS, FEATURE_ROOM_OPUS, FEATURE_SITES, FEATURE_TERMINAL, FEATURE_VIEWER_FEEDBACK,
    LOCAL_CLAIM_NETWORK_ID, PROTOCOL_VERSION,
};
pub use control::{
    myownmesh_state_dir, myownmesh_state_dir_from, ClientId, Request, Response, ServerOut,
};

mod fleet;
pub use fleet::derive_fleet_network_id;

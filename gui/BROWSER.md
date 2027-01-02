# Building the AllMyStuff web app

The web app boots the same Svelte App, store and task views as desktop. It creates its own browser identity, joins meshes over WebRTC and stores state in IndexedDB. The site can serve it as static files. No desktop process, extension, prebuilt bundle or website checkout is required.

## Build and run

Use Node 22.18+ or 24, pnpm (the version in `gui/package.json`), Rust stable, Clang and llvm-ar. The C compiler must support WebAssembly for ring. On Ubuntu, install both tools with `sudo apt-get install clang llvm`. Run these commands from the repository root.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version '=0.2.122' --locked
export CC_wasm32_unknown_unknown=clang
export AR_wasm32_unknown_unknown=llvm-ar
pnpm --dir gui install --frozen-lockfile
pnpm --dir gui run build:browser
pnpm --dir gui run test:browser
python3 -m http.server 8769 --bind 127.0.0.1 --directory gui/dist-browser
```

Open [the local app](http://127.0.0.1:8769/app/). On Windows set the same compiler variables in PowerShell with `$env:CC_wasm32_unknown_unknown` and `$env:AR_wasm32_unknown_unknown` pointing to the LLVM executables. Set `WASM_BINDGEN` for a CLI outside PATH. The builder checks the exact CLI version against the Rust dependency before compiling.

For a released build, check out its tag first. Build from a clean checkout with both Cargo lockfiles and the frozen pnpm lockfile. Run `pnpm --dir gui test`, `pnpm --dir gui check` and `cargo test --locked -p allmystuff-browser-core` for the source tests.

## What gets published

CI builds and tests the browser app on pull requests and uploads **allmystuff-browser**. No deployment happens in this repository. Serve the contents of `gui/dist-browser/` at the origin root under HTTPS with the WASM MIME type `application/wasm`. The entry point is `/app/`. The host provides the marketing homepage and download page.

Publish the entire output together. The launch page carries the package version
and a fingerprint of the compiled app, including both WASM modules. Refresh,
Settings → Updates, launch and foreground checks read that page directly. A new
build offers **Reload & update** even if the desktop release number is unchanged.
Reload ends live sessions and keeps the browser identity, saved meshes, files
and notification preferences. Never clear site data to install an update.

For allmystuff.works, replace the generated `app/runtime/` directory as a unit and copy the other emitted files to the matching site paths. Keep the site's unrelated pages and assets. The source in `gui/browser/` supplies the installable shell, icons, styles, pull-to-refresh behavior and notification worker. Its desktop preview images mirror the website’s screenshots so standalone builds can display them offline. Keep newer site screenshots when promoting an older build. It has no compiled runtime inputs. Avoid editing bundled code or applying a separate version override.

## Code shared with the desktop

- `gui/src/browser-app.svelte.ts` wires the browser transports and storage to the shared UI. The normal `pnpm dev` demo is separate.
- `crates/allmystuff-browser-core` builds the profile, messages, routes and media frames using the workspace version and the graph, protocol, session, mobile core and Support crates. Fleet network IDs come from the same function as the native node.
- `crates/browser-chat-v2` shares the node’s Chat wire implementation. It has its own Cargo resolution because the TLS adapter and Chat require incompatible versions of the kem crate. Both builds target WebAssembly and use the same binding generator.
- `crates/allmystuff-peer` supplies the same fleet display IDs, grant grouping and Chat visibility rules to the native node and browser.
- Both the native MyOwnMesh engine and the WASM module use [myownmesh-protocol](https://github.com/mrjeeves/MyOwnMesh/tree/main/crates/myownmesh-protocol) for signaling envelopes, channel-bound authentication, hybrid TLS records, signed membership state and heartbeat decisions. The browser, mobile app and desktop daemon follow `.myownmesh-rev`. After changing that tag, run `just pin-locks`. CI checks that the browser, native node, desktop and mobile Cargo workspaces resolve the same MyOwnMesh commit.
- For closed fleets, WASM reconciles signed histories with MyOwnMesh’s `merge_governance` and `project_members`. Web Crypto signs the action and its role witness from a single snapshot. A concurrent removal takes precedence over an admission that did not observe it. An owner or manager can explicitly add the device again after seeing its removal. Update every device that manages membership before relying on this behavior. Older clients can omit witnesses.
- The browser owns IndexedDB, WebSocket subscriptions, WebRTC data channels and media, timers and session orchestration. It can reconnect a venue without replacing healthy peer connections. Discovery and new WebRTC negotiations still require a working signaling path. Browser startup verifies stored membership as incoming data and saves canonical repairs under a revision check.
- After building, run `node --test gui/test-browser-mesh.mjs` with Chrome installed. Two disposable profiles communicate through a loopback venue. The test severs signaling, exchanges messages in both directions and checks that resubscription needs no new WebRTC offer.
- The runtime tests exercise the generated JS and both WASM modules with disposable keys. They cover version parity, fleet repair, Chat authentication, group revisions, notification delivery and H.264 and Opus negotiation. Media negotiation tests do not exercise physical cameras or external relays.

## Browser boundaries

Clearing site data can erase this device’s keys, roster, downloads and history. Closing the tab ends live sessions. A browser can found, administer or join a fleet. Use **Add device** to send a Connect Number request or review an offer on a shared mesh.

Direct remote control, terminal and files use the target's existing permissions. Incoming Support uses chat and a user-selected screen. Browser storage and drive shortcuts stay within this origin. A tab cannot provide OS mounts, unattended access or system-wide input injection. Chat uses the same call routes as desktop, subject to media permissions and codec availability. Closed-app alerts require supported Web Push, permission and a trusted Always On sender.

### Find a device and pair a phone

Use the same nine-digit **Connect Number** in Home, Support, Chat and Sharing. Scan a public number QR to fill the field or type the digits. Review the device and the requested action before approving. A fleet connection may also ask you to compare a temporary verification code.

**Add device** shows a private, five-minute QR beside the PC’s Connect Number. Scan it from the phone’s installed app. Compare the phone’s name and Connect Number on the PC and choose **Approve phone**. The private invitation opens the temporary network and the owner approves the authenticated phone. Typing a public number cannot admit a device. An older PC may request a pairing PIN. Without a camera, type the PC’s Connect Number below **Scan PC QR code** and tap **Ask to join**. Keep **Add device** open on the PC, compare the requesting device’s number, then choose **Send fleet invitation**. Alternatively, choose **Show my number** on the phone and enter it on the PC. The receiving device must select **Join fleet** before opening a short-lived offer for that authenticated sender. An ordinary Sharing request cannot authorize enrollment.

A browser can issue one [headless contact file](../docs/USING-ALLMYSTUFF.md#contact-a-headless-device) at a time. The token lives in memory for up to ten minutes and is consumed by one introduction. The device must approve any subsequent fleet invitation separately.

**Devices** includes likely neighbors in **Local** across the grid, list and Venn views. A browser can appear before joining a fleet or custom mesh. Devices already visible through another mesh keep one card. For an unfamiliar device, the card shows its Connect Number and **Possibly nearby**. Compare the number on the other screen before connecting. Shared gateways and VPNs can make distant devices appear nearby.

The public MyOwnMesh venue compares the network origins of live connections. AMS checks the signed announcement and drops a hint after 90 seconds without a refresh. Hints stay in the Devices view and grant no access. The mesh filter changes the view only. Switching **Local** off in Networking removes this discovery source while leaving other meshes and manual pairing available.

Browser pairing uses the configured signaling path and does not automatically contact `ams.local`, even after a previous LAN permission grant. Native computers still elect a LAN bridge. The [one-scan local experiment](prototypes/one-qr/README.md) tests a separate transport with temporary identities and requires a helper on the PC.

### Offline use

Open the web app online once in the browser or installed Home Screen app you'll use offline. AMS checks the build's public interface, icons, lazy imports and both WebAssembly modules. Look for **Ready offline on this device** in the installation guide. The standalone app offers a retry from Home if setup fails. Each launch checks for missing files and repairs the cache when online. Install any games and their assets on both devices before disconnecting. Browsers can evict site storage. A hosted site still needs its server.

In **Game room**, choose **Go Online** to see other players. Pick one and wait for their approval. **Possibly nearby** is an estimate from MyOwnMesh. The browser does not contact the LAN bridge. Use **Private room** for an invitation or room number.

During a live game, **Play together** checks each connected player for a shared active custom mesh. Both players see **Stay connected?** when AMS can't confirm one. Local discovery, a fleet and the temporary game room don't count. Choose **Join mesh** on one device and **Join together** on the other to save the same new mesh through the public venue. You can find each other in Devices after the game. **Not now** dismisses the suggestion for this connection. The game keeps running either way.

The check runs between updated AMS clients over the established game channel. It uses temporary comparison tags for memberships visible in Devices. The game page receives no device identifiers, mesh names or connection decisions. A mesh gives players visibility in Devices without granting fleet or resource access. Manage the saved mesh in **Settings → Networking**.

For a two-player game without an AMS computer or internet, open the same game on both devices. Under **Game room → Play offline**, choose **Create offline QR** on one device and **Join offline** on the other. Scan the invitation and then the reply. Keep both codes private. The network must allow direct connections.

## Chat mesh cards

Choose **Mesh** in Chat’s share menu and pick a discovery mesh. **Include venue settings** starts off. The card uses locally saved venues, or Public for a new mesh. When enabled, the built-in Public venue travels as a reference. Custom venues show a warning and send a snapshot of the server addresses. They omit authenticated TURN servers unless you explicitly include the logins. Everyone in the conversation can read the included settings.

**Join Mesh** or **Activate Mesh** affects the device opening the card. It reuses matching venues and retains other mesh selections. Fleet membership, claiming and resource permissions are separate. Fleet and system meshes cannot be shared this way.

Choose **Export Mesh** on any card to save a `.network-settings.json` file without joining or activating the mesh. The export contains only the shared settings. A name-only card stays name-only even on a device with private venues. Public uses the built-in login on the importing device. A file with explicitly shared private TURN logins contains those credentials, so keep it private. Use **Settings → Networking → Import from file** to add the mesh on another device.

## Online fallback

When the standard venue is unavailable, the browser can use ordinary public Nostr relays. Foreground lookups and games start fallback after four seconds. Saved meshes allow twenty seconds. Custom servers stay private by default. The browser honors the fallback opt-out and relay exclusions. Relays can observe connection addresses and signaling metadata. An established WebRTC channel stays open while signaling reconnects. Offline game QR pairing never changes to public matchmaking.

In Support or **Connect a fleet**, show your Connect Number as a QR or scan theirs to fill the number. Sending and accepting the request are separate actions.

## Testing local and offline connections

After building the browser bundle, run `node --test gui/test-local.mjs` from the repository root. Two disposable profiles with a prior LAN grant pair by private ID and QR over a simulated secure venue. The test checks both approval and decline, and verifies that the browser never calls the LAN bridge during setup. A separate loopback fixture tests explicit bridge clients. Set `AMS_TEST_BROWSER=msedge` to use Edge.

Run `node --test gui/test-independent.mjs` for the separate browser-only check. It launches two fresh browsers, blocks the primary service and local bridge, and uses an ordinary relay fixture for online tests. The offline case reloads from Cache Storage after clearing the HTTP cache, permits LAN traffic while blocking the site and relays, and passes rendered invitation codes to the camera decoder. The address test substitutes a fixed STUN result.

For a physical check, run two native computers on the same LAN. Disconnect the elected host and check that the standby takes over. Separately, use the installed phone app to scan the PC invitation, compare the Connect Number and try both declining and approving.

## Command inventory

`Connected` has an implementation of the operation. `Adapted` covers a
subset or uses a different mechanism, sometimes shared UI state instead of
an invoke handler. `Gap` needs implementation. `Native` denotes a local OS,
service or IPC operation. These are classifications by intent, not a count
of passing end-to-end tests. The contract test checks inventory drift
against both Tauri and the node dispatcher.

| Status | Area | Browser behavior | Desktop and node names |
| --- | --- | --- | --- |
| Connected | Identity and meshes | Browser identity, fleet-wide mesh additions and deletions, per-device switches, venues, relay connections and remembered peers. Export downloads a JSON file. | `mesh_identity`, `mesh_identity_set_label`, `mesh_config_show`, `mesh_networks`, `device_meshes`, `mesh_network_add`, `mesh_network_remove`, `mesh_network_update`, `mesh_network_export_file`, `mesh_peers`, `mesh_roster_list`, `mesh_roster_remove`, `network_set_enabled`, `disabled_networks`, `forget_node` |
| Adapted | Nearby devices | The browser verifies public Connect Number presence with the same MyOwnMesh venue codec in WebAssembly. Only the primary relay can supply the proximity hint. | `nearby_directory` |
| Adapted | App launch and public rooms | The browser reads a constrained launch recommendation over an approved service route and uses the WebAssembly MyOwnMesh venue codec for temporary app rooms. | `app_launch_hint`, `app_room_codec` |
| Adapted | Active connections | This Device reads payload totals from open browser routes and available WebRTC track statistics. | `route_traffic` |
| Adapted | PIN recovery files | Verify the saved file with the browser’s file picker where available. Otherwise ask the user to select the downloaded file before activating the PIN. | `save_pin_backup` |
| Adapted | App exports | Use Fleetfiles with an online computer for approved automatic files and reviewed batches. Save As also offers the browser’s file picker or a local download. Open selected originals through the ledger and verify the bytes against their saved fingerprints. Keep native paths and file handles outside the app frame. | `choose_app_export`, `begin_fleet_export`, `append_app_export`, `finish_app_export`, `open_app_source`, `read_app_source` |
| Adapted | Refresh and status | The browser owns its live catalog. Reconnect can renew the indicated peer or network. | `network_reconnect`, `mesh_status`, `session_snapshot` |
| Connected | Fleet membership | The owner enters the browser claim code. WASM verifies the signed roster and the browser can leave. | `set_claimable`, `owned_roster`, `fleet_leave` |
| Connected | Peer controls | Shared Rust command builders. Changes go to authorized peers, which decide whether to act. | `refresh_node`, `device_support`, `site_remote_list`, `site_remote_set_exposed`, `kvm_attach`, `kvm_detach`, `kvm_mesh_add`, `kvm_mesh_remove`, `upgrade_node`, `restart_node`, `restart_device` |
| Connected | Remote sessions | Shared route offers, responses, teardown, display, camera, H.264 and Opus reception, MJPEG and PCM fallback, feedback and keyboard/mouse output. These use callbacks in place of IPC polling. | `connect_route`, `disconnect_route`, `send_input`, `video_watch`, `video_unwatch`, `video_refresh`, `video_feedback`, `tune_route`, `term_send`, `term_watch`, `term_unwatch`, `terminal_sessions` |
| Adapted | Support | Dial, accept, deny, chat and share a user-selected screen. Receiving is view-only. Chat and call state are scoped to the browser. | `cec_dial`, `cec_dial_node`, `cec_cancel_dial`, `cec_approve`, `cec_deny`, `cec_chat_send`, `cec_online`, `cec_status`, `cec_pending`, `cec_revoke`, `cec_dialed`, `cec_set_label`, `cec_forget_node` |
| Connected | Files | Read and write through authorized peer routes. The host enforces the effective scope of a folder grant. | `file_send`, `file_watch`, `file_unwatch` |
| Adapted | Browser storage | IndexedDB files, previews, downloads, clipboard for file operations, a single undo/redo step and local canvas. No replication to other fleet members. | `local_file_locations`, `local_file_list`, `local_file_mkdir`, `local_file_rename`, `local_file_trash`, `local_file_preview`, `local_file_open`, `local_file_operation_apply`, `local_file_operation_state`, `local_file_operation_undo`, `local_file_operation_redo`, `local_file_clipboard_get`, `local_file_clipboard_set`, `files_canvas_snapshot`, `files_canvas_apply`, `fleetfiles_local_desktop` |
| Adapted | Transfers and drives | Browser uploads and downloads, folder bookmarks and browsing. These do not mount OS drives or use the desktop transfer queue. | `drive_map`, `drive_mappings`, `drive_unmap`, `file_download`, `file_download_cancel`, `file_transfer_start`, `file_transfer_cancel`, `folder_open`, `folder_open_on` |
| Adapted | Performance | Browser transport counters and capture. The graph uses in-memory samples. No system CPU, GPU or temperatures. | `traffic_capture`, `performance_sample`, `performance_history` |
| Adapted | Windows and logging | Shared views open in the page. Diagnostic messages go to the developer console. | `open_cec_window`, `open_console_window`, `open_files_window`, `open_files_workspace_window`, `open_terminal_window`, `client_log` |
| Adapted | Phone pairing | The browser reviews the authenticated peer on the private QR invitation, displays its normal Connect Number, and waits for approval before sending a claim. | `phone_pairing` |
| Connected | Fleet ownership | Start, rename, claim an authenticated peer on an active mesh or by remote claim ID, and remove members. The browser signs with its own stored identity. WASM verifies the signed changes. | `fleet_start`, `fleet_set_name`, `claim_node`, `claim_via_code`, `fleet_kick` |
| Adapted | Public claims | Local offers stay on the LAN. Remote offers use a code unless explicitly shared on joined meshes. Offers expire after five minutes. | `set_public_claims`, `offer_claim_id` |
| Connected | Fleet roles | The owner can sign a manager promotion or demotion. Every edit is verified against the preceding roster. | `fleet_grant_role`, `fleet_revoke_role` |
| Connected | Mesh actions | Use the shared phrase generator. Reconnect a link or a saved mesh without resetting unrelated meshes. | `mesh_network_id_generate`, `mesh_network_reconnect` |
| Adapted | Fleetfiles browsing | On-demand ledger reads, search, version history, SHA-256 verified bodies, automatic host selection and downloads. No permanent replica. | `fleetfiles_logical_list`, `fleetfiles_logical_search`, `fleetfiles_version_history`, `fleetfiles_materialize`, `files_namespace_list`, `fleetfiles_recover_body` |
| Adapted | Fleetfiles changes | Create a folder, upload a new file or restore a recoverable version via an authorized host. No destructive edits or namespace migration. | `files_namespace_mutate`, `fleetfiles_restore_version` |
| Adapted | Share from this browser | Offer a read-only selection of files to a connected peer, browse incoming grants, stop offers and close active routes. No background folder service. | `share_grant`, `share_revoke`, `folder_share`, `folder_unshare`, `folders` |
| Adapted | Browse a drive | Open a granted folder, save a shortcut and reopen or refresh the view without an OS mount. | `drive_map_from`, `drive_refresh` |
| Connected | Call messages | Use the shared Rust wire codec for temporary call rosters, in-call chat and presence. | `room_send` |
| Adapted | Fleet Authenticator | WASM prepares and verifies the mesh policy and roster change. Web Crypto signs the precise action. Owners can approve registrations. A registered manager signs only delegated changes. | `owner_answer`, `owner_policy` |
| Adapted | Protected storage | Desktop uses the OS credential store. Browser profiles use a non-exportable wrapping key and can enable passkey unlock for Fleet Authenticator where supported. | `credential_wrap` |
| Connected | User apps and Home | Fleet-scoped records over the authenticated fleet link, cached in IndexedDB. Owners and managers can purge Apps tombstones. | `app_bundle_send`, `app_library_snapshot`, `app_library_apply`, `app_library_purge_tombstones` |
| Adapted | Apps | Open the shared app view in the current tab with a Back button. | `launch_app_view` |
| Native | Window PIN status | Native windows ask the local node at startup. Browser tabs read the PIN policy from their own fleet records. | `app_pin_status` |
| Adapted | Chat picture menu | Download saves the original. Save as and Copy image appear when the browser provides a file picker or image clipboard. | `save_chat_image` |
| Native | Reveal a downloaded picture | Browsers cannot check a download path or select the file in Finder or File Explorer. | `chat_download_exists` |
| Native | Local bridge status | Computers report host and standby roles. Browsers show their own discovery state and peer count. | `lan_bridge_status` |
| Native | App window icon | The browser owns its taskbar identity. | `set_app_window_icon` |
| Native | Reopen windows | The desktop remembers app windows on this computer. The browser manages its own tabs and startup. | `remember_app_installation`, `restore_app_windows` |
| Adapted | Call views | Open the shared call panel and chat in the tab. | `open_room_window`, `open_chat_window` |
| Connected | Remote Toolbox | Authorized peer requests with matching request, identity and active session checks. The remote peer executes tools. | `toolbox` |
| Adapted | Toolbox workspace | Open the shared Toolbox in the tab, including approved Support sessions with control access. | `open_toolbox_window` |
| Adapted | Service checks | Read-only HTTP preview over a Sites route for an advertised service. Includes KVM version and host power where the API allows it. No TLS, credentials or local listener. | `kvm_api` |
| Adapted | Clipboard | Explicit clipboard actions for text, PNG and files on authorized routes. Browser permissions and transfer limits apply. | `clipboard_drop`, `clipboard_paste`, `clipboard_pull` |
| Adapted | Remote windows | Browser pop-outs or embedded viewers for monitors and applications. Remember bounds when the browser permits it. No automatic reopening of multiple windows. | `record_console_window`, `saved_console_popouts`, `open_video_window`, `set_application_window_size` |
| Adapted | Support history | Bounded local technician chat history with clearing. Incoming user chats remain session scoped. | `cec_chat_history` |
| Adapted | Browser preferences and diagnostics | Local Auto-Hide Mouse preference, in-memory connection events, on-demand peer latency and a site storage estimate. No daemon logs or process counters. | `auto_hide_mouse_preference`, `debug_logging_get`, `debug_logging_set`, `link_status` |
| Gap | Fleet administration | External manager links, legacy MoM MFA, service profiles and topology changes require a native node. | `fleet_management`, `fleet_mfa_disable`, `fleet_mfa_status`, `fleet_service_profiles`, `fleet_set_hubs`, `fleet_set_ring` |
| Gap | Governance | General mesh governance is distinct from the closed fleet roster. | `mesh_governance_deny`, `mesh_governance_grant_role`, `mesh_governance_mfa_disable`, `mesh_governance_mfa_enroll`, `mesh_governance_mfa_status`, `mesh_governance_propose_kind`, `mesh_governance_revoke_role`, `mesh_governance_sign`, `mesh_governance_spawn_split`, `mesh_governance_state`, `mesh_governance_withdraw`, `mesh_roster_approve` |
| Gap | FleetFiles | No storage assignments, canvas reconciliation or permanent replica management. | `files_canvas_purge_tombstones`, `files_canvas_status`, `files_namespace_adopt`, `fleet_storage_local_volumes`, `fleet_storage_set_allocation`, `fleet_storage_set_device_role`, `fleet_storage_set_policy`, `fleet_storage_status` |
| Adapted | Forget shares | Removes received grants on this browser. The owner can offer them again. | `share_stop` |
| Gap | Sharing | Requesting a new share from a different source device still requires the desktop workflow. | `folder_share_from` |
| Connected | Call scope | Limit media to confirmed members. | `room_scope_leave`, `room_scope_set` |
| Gap | Call files | Native in-call file offers. | `room_set_share_peers`, `room_share_files`, `room_unshare` |
| Gap | Toolbox and hardware | USB reassignment and remote removable media require a dedicated adapter. | `kvm_media_stage`, `kvm_media_unmount`, `kvm_usb_reassign_here`, `kvm_usb_reassignments` |
| Native | Services, hardware and updates | The browser cannot manage its own native installation or inspect local machine state. | `agent_skill_install`, `agent_skill_integrations`, `autostart_get`, `autostart_set`, `component_repair`, `component_status`, `host_wifi_scan`, `machine_disks`, `machine_specs`, `machine_temps`, `node_version`, `request_update`, `restart_app`, `restart_self`, `scan_full`, `scan_self`, `service_install`, `service_restart`, `service_start`, `service_status`, `service_stop`, `service_uninstall`, `update_apply`, `update_check`, `update_latest_version`, `update_relaunch`, `update_set_prefs`, `update_status`, `performance_pawnio`, `performance_temperatures` |
| Adapted | Domain Libraries | A website link or file opens the same preview. Browser entry uses the URL fragment and file picker. Desktop registers the launch handler. | `take_library_intent` |
| Adapted | Web app widgets | Sandboxed pages and participating sites send a bitmap on request. Windows can also capture the embedded view. Retrieve the layout’s verified JPEG from Fleetfiles through the browser ledger. | `widget_snapshot`, `read_widget_file` |
| Native | Installed app clients | The browser can review the definition and open a website. Choosing and running a local program requires a desktop. | `local_client` |
| Native | App CLI | The desktop accepts local commands from its OS user. A browser has no local command channel. | `connect_app_commands`, `finish_app_command`, `app_package_read`, `app_package_stage` |
| Native | AMS window commands | The unlocked desktop routes window actions, refresh and live game requests to the owning AMS window. Browser tabs retain their own controls. | `desktop_windows`, `connect_window_commands`, `route_window_command`, `finish_window_command` |
| Native | Host mounts and listeners | Peer Sites can be managed. Binding a local TCP port, exposing a process or mounting a system drive requires a host. | `native_drives`, `local_file_mapped_drives`, `site_exposed`, `site_map`, `site_mappings`, `site_scan`, `site_set_exposed`, `site_unmap` |
| Native | Filesystem shell and transfers | OS watchers, shell actions and native transfer queue. | `file_open_cache`, `file_operation_dismiss`, `file_transfer_operations`, `file_transfer_scan`, `local_directory_unwatch`, `local_directory_watch`, `local_file_context_menu`, `local_file_icon`, `local_file_operation_dismiss`, `local_file_transfer_cancel`, `local_file_transfer_operations`, `local_file_transfer_scan`, `local_file_transfer_start` |
| Gap | Support extensions | Standing assistance and the full grant and viewing directory require additional support protocol work. | `cec_ask_help`, `cec_grants`, `cec_help_list`, `cec_help_watch`, `cec_viewing` |
| Gap | Preferences and diagnostics | Destructive reset and desktop-only Labs remain unavailable. | `factory_reset`, `labs_set`, `reset_networking` |
| Native | Performance window and service | Browser sampling runs on the page. No separate OS window or service sampler. | `open_performance_destination`, `open_performance_window`, `performance_heartbeat`, `performance_sampling`, `performance_settings`, `resize_performance_window`, `set_performance_foreground`, `set_performance_sampling`, `set_performance_settings` |
| Native | Process boundaries | Desktop IPC polling, native window coordination and process lifecycle have no direct counterpart in the page. | `file_poll`, `report_upgrade_status`, `retain_route`, `route_dials`, `runtime_owner`, `term_poll`, `video_poll`, `window_behavior_get`, `window_behavior_set`, `yield_runtime` |
| Adapted | Chat | Encrypted messages, groups, attachment transfers, calls and invitations. The browser caches verified photos and videos within the preview limits. Tap a photo twice to enter the gallery. Browse photos and videos with the arrows or a horizontal swipe, then tap the fitted photo to collapse it. Changing size shares the same photo transfer. Inline playback uses a temporary blob URL that closes with the player. The optional compatible preview loads [Mediabunny 1.66.8](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) ([MPL 2.0](https://mozilla.org/MPL/2.0/)) on demand. It uses local codecs and limits preview output to 96 MiB. The original is unchanged. Download locations follow browser settings. | `chat_action`, `chat_image`, `chat_preview`, `open_chat_video`, `read_chat_video`, `close_chat_video` |
| Adapted | Notifications | Web notifications and browser history. | `show_os_notification`, `dismiss_chat_notifications` |
| Adapted | Shared connections | Browser grants and file transfers. | `sharing_connection` |
| Native | Local storage and chrome | Native sync activity, filesystem storage actions and window decorations. | `fleetfiles_activity`, `fleetfiles_storage_action`, `titlebar_event` |
| Gap | Public offer | Desktop one-time offers. | `offer_public_once` |

# AllMyStuff Apps

Open **Apps** in the sidebar. The top section launches built-in tools. **User apps**
below it is the current fleet’s library. A service can run on one computer
and appear on every member’s launcher. Adding its tile does not start a
server or copy its data.

## Try it

1. Choose **Install app → My own app**. Name a **Fleet checklist** and review it.
   Choose **Use the main window when open** if you want it beside the sidebar
   on desktop. Select **Add to User apps**.
2. Add an item. Open Overview to see the app under **Recent** and its open
   count under **Needs attention**. Use **Edit** in Quick access to pin it.
3. Open the same checklist on another updated device in the same fleet.
   Checking off one row leaves concurrent edits to other rows intact.
4. Choose **Share app → Install a copy**. Send the copied invitation to another
   fleet using a channel you trust. The recipient pastes it under **Install app**
   and reviews it. They get an empty list.

Outside a fleet the library is local. Joining a fleet selects a different
library. To transfer an app definition, export a copy before changing fleets.
Removing a tile keeps its saved items. Reinstalling the same ID can reveal
them again. Removal never revokes existing service grants.

## Share a service

Expose the intended service in **Apps → Services** first. In **Install app**
choose **Service client** and select the service on one of your devices.
Open **Share app** and choose what the recipient should receive.

| Choice | Recipient gets | What stays with the sender |
| --- | --- | --- |
| Use mine | A hosted shortcut and service access controls | The server and its data |
| Install the client, use my server | An AMS-rendered client with a private draft on each device and a separate option to use the server | The server and its data |
| Install a copy | An independent definition. Choose a replacement service under Manage apps | Any original binding, grants and saved content |

A server invitation identifies the host and TCP service. It contains no
credential. Use **Review Sharing** on desktop to open the existing grant
builder with the source and site selected. Review the recipient, previous
grants and the **whole service** before saving. Sharing a site can expose
every operation that site offers. Use a dedicated service with its own
authorization for narrower access. The recipient must also have a working
AMS connection and current permission. The host must remain available.

Recipients review the definition before installation. **Use this server**
shows the current service controls. Mapping a port and opening a site are
separate user actions. Draft text only leaves the editor when the user
copies it elsewhere. The browser supports its existing HTTP preview. Port
mapping requires a capable native client. Remove a mapping in Services and
revoke access in Sharing. The local draft remains available. A hosted
reference or client invitation cannot be reissued from the recipient’s tile.

## Write a definition

Paste JSON or choose a UTF-8 JSON or .amsapp file up to 6 KiB. This first
format accepts only built-in views. It rejects extra fields. Publishers and
versions are informational, unsigned and unverified. Check them independently.
There is no executable plugin loader, automatic update or download on open.

```json
{
  "format": "ams.app/v1",
  "id": "studio.checklist",
  "name": "Studio checklist",
  "publisher": "Studio",
  "version": "1.0.0",
  "description": "Before recording",
  "view": "checklist",
  "desktop": "main-if-open",
  "overview": {
    "recent": true,
    "attention": true,
    "small": "Open list",
    "large": "Review the recording checklist"
  }
}
```

Keep an ID stable across devices. A duplicate ID requires explicit removal
before installation. The ID, name, format and view are required. The default
desktop placement is `window`. Native desktop refocuses an existing window.
The `main-if-open` preference uses the visible main window or opens a separate
one when hidden. Services also follows this rule from the tray. Performance
uses its own native window. Browsers and phones keep a single main view.

Overview defaults to Recent and Needs attention enabled. A checklist reports
incomplete items, a service reports missing or unavailable hosts, and a room
has no background alerts. AMS supplies live counts and status. Quick access
uses the large label for the Spotlight lead slot and Grid, and the small
label for the other slots. Pins and Recent stay local.

## Connections

Fleet checklists inherit the fleet’s existing transport. A service needs its
specific host. Both use the existing fleet authorization model. A **Public
room** has a separate participant list and no access to the fleet. Its
definition can still be installed throughout a fleet.

```json
{
  "format": "ams.app/v1",
  "id": "studio.lounge",
  "name": "Studio lounge",
  "view": "room",
  "signal": "ws://127.0.0.1:8787",
  "network": {
    "supported": ["hubs", "ring", "full_mesh"],
    "preferred": "hubs"
  }
}
```

A single supported mode is required. With multiple choices, **Manage apps**
changes the default for the fleet’s next sessions. Preferences must be in the
supported set. Settings never change the fleet topology. Room participants
must use the same app ID, signaling endpoint and mode.

- **Hub** connects each guest to the room creator.
- **Ring** connects each participant to up to two neighbors in either direction.
- **Full Mesh** connects each pair.

Run `node examples/app-rooms/server.mjs` from the GUI directory after installing
the project dependencies. The example listens on loopback. Open two browser
profiles on that computer and install the room definition in each. Choose
**Create room** and **Join** with the displayed nine-digit connection number,
or choose **Find a match** on both. Both people must accept. For a numbered
room, the host approves subsequent participants. The number is specific to
this coordinator and cannot connect to Support. Closing the host ends the room.

Only a deliberate join, host or match action contacts the coordinator.
The reference coordinator keeps an in-memory queue and limits rooms to eight.
It brokers WebRTC signaling. Text travels over data channels and is forwarded
by peers in sparse topologies. Every participant can read the conversation.
Trust the operator for admission and signaling. Participants are unverified.
Peers and operators can learn network addresses. Never use this example for
sensitive traffic. There is no message history service, delivery guarantee,
media access, terminal access or fleet enrollment.

For a remote test use a trusted WSS endpoint, a TLS proxy with origin and
rate controls and optionally a reviewed `stun` value such as
`stun:stun.example.org:3478`. Unencrypted signaling is restricted to localhost
and 127.0.0.1. No public coordinator or TURN relay is bundled. Restrictive
networks may prevent a connection. This is independent of CEC Silent meshes.

## Implementation and verification

The desktop and embedded mobile nodes keep a separate bounded record store
per fleet. Browsers use IndexedDB scoped by identity and fleet. The
`allmystuff/apps/v1` channel is accepted only on authenticated fleet links.
Definitions are fleet-editable metadata. They convey no site permissions.
Devices exchange changed records and reconcile on reconnect. Edits to the
same record use the highest counter with device identity as the tie-breaker.
Tombstones prevent stale records from resurrecting removed apps. The store
has a 20,000-record ceiling including tombstones, and each value is capped
at 8 KiB. Older builds do not participate. Update the node and UI together.

From `gui`, run `pnpm test`, `pnpm check` and `pnpm build`. For the interactive
smoke test run `pnpm dev --host 127.0.0.1 --port 5198` and in another shell
run `node test-apps.mjs`. Set `CHROME_BIN` to a Chromium executable if Edge
is unavailable. It uses disposable browser contexts, a local signaling server
and an in-memory transport between two IndexedDB stores. No real grants or
fleet devices are required.

Before release, exercise native window refocus and hidden-main fallback,
chat notifications, mobile Back, offline reconciliation, one real cross-fleet
site grant and its revocation. Verify a disconnected client still has its draft.

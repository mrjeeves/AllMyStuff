# AllMyStuff Apps

This guide covers the current launcher and its three example views. See
[Apps as interfaces](APP-MODEL.md) for the proposed browser and binary
clients, server connections and file shares.

Open **Apps** in the sidebar. Built-in apps, installed apps and groups share
the same pages. Swipe sideways, click a page dot or use the arrows to see
more. With a tile focused, the left and right arrow keys change pages.
The order follows your fleet. Each screen fits as many icons per page as
its layout allows.

New launchers put **Files & drives**, **Services**, **Terminal** and
**Performance** together in **Tools**. Open it to launch a tool or choose
**Edit** to change the group. An existing custom layout keeps its groups.
A service can run on one computer and appear on every member’s launcher.
Adding its tile does not start a server or copy its data.

## Create your own app

Choose **Create app** to start from a template. Choose
**Install app** when you already have an app file or invitation. On narrow
screens the buttons read **Install**, **Create** and **Share**.
Hover over an option, focus its **?** button or tap **?** to see what it
does. Press Escape to dismiss an explanation.

1. In **Create app**, pick **Shared checklist**, **Service client** or **Public chat room**.
   Try a **Shared checklist**. Name it and choose **Use the main window when open**
   if you want it beside the sidebar on desktop. **Optional name requests**
   defines which names the app can ask for. Each device decides what to allow.
   Choose **Review app**. In a fleet, allow **One private fleet mesh** to sync items.
   Check **Open after creating** and choose **Create & open**. To save it for
   later, leave the box unchecked and choose **Create app**.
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

## Install an existing app

Choose **Install app → Open app file** and select [Sound check](../gui/examples/Sound-check.amsapp).
You can also paste a definition or invitation and choose **Review invitation**.
Check the publisher and open **App details & privacy**
to see what the app can do. Choose access in this same install window.

In a fleet, try **Allow** for the private mesh and fleet name for six months
and **Block** for the device name for one month. Check **Open after installing**
and choose **Install & open**. The checklist opens with the fleet name visible
and the device name hidden. Use the gear or **Settings → Apps → Sound check**
to change a duration, choose **Forget** or hide completed items.

Leave **Open after installing** unchecked to save remembered choices with
**Install app**. A **This session only** answer opens the first session
here so the answer stays in memory. **Later** grants nothing. If you open
the app now with a required request unanswered, choose **Review permissions**
in the app when you’re ready. Other devices decide for themselves.

## App order, groups and backgrounds

Choose **Arrange** to move any app or group. Drag it onto the new spot,
or select it, change pages if needed and select the destination.
To drag between pages, hold the icon at the edge of the grid.
Use the same controls inside a group to order its contents. Moves save
immediately. Choose **Done** to resume launching and grouping.

**Auto A–Z** keeps the whole launcher and the contents of groups alphabetical,
including new installations. This setting applies across the launcher.
Choose **Manual** to restore your custom order. New apps without saved
positions follow the ones you placed.

Drag an app onto another app to start a group. On a phone, touch and
hold the icon before dragging. You can also choose **New group**, name
it, select at least two apps and choose **Create group**. A group appears
in the first member’s spot. You can mix built-in and installed apps.

Open a group to launch an app. Drop another app on the group to add it.
Use **Edit** to rename it, add apps or uncheck an app to move it out.
**Ungroup** puts all its icons back and keeps the apps and their data.
A group with fewer than two installed members automatically disappears.
Each app has one place in the launcher. Groups cannot contain other groups.

Choose **Background**, preview a preset or choose a JPEG, PNG or WebP
photo, then select **Use for fleet**. **Default** restores the original
background. This changes only the Apps page. Cancelling keeps the
previous background. AMS resizes photos locally and shares a compressed
JPEG without the original filename or photo metadata. Choose something
everyone in the fleet can see. Replacing a photo cannot recall a copy a
device has already received.

App order, groups and backgrounds sync in the current fleet’s app library. Outside
a fleet they stay local. Each group name and each app’s position sync
independently. If two devices move the same app while offline, one
placement wins on reconnect. An incomplete photo falls back to the
default. Invitations never include layout or consent choices.

## App permissions

User apps are declarative. Only AMS code runs. The renderer has a separate
interface for each view. It receives no shell, command dispatcher, file API,
device list, credentials or general network client. No app definition can
supply its own permission decision. This design does not provide a sandbox
for arbitrary executable packages.

Open **Settings → Apps** to see built-in and installed apps together.
Choose a name to adjust its launch behavior, Overview visibility and
app-specific options. User apps also list their requested access, current
decisions and expiry dates. These settings belong to this device. The
network mode shown for a Public room belongs to the fleet installation.

Use **Settings → Apps → App permissions** to choose how this device responds.

- **Ask before allowing** lets you allow or deny a request for the current
  session, or remember the choice on this device.
- **Ask every session** disables remembered decisions.
- **Block requests** denies names and connections. Local client drafts remain
  available. AMS still synchronizes its own library and Overview summaries.

After installation, AMS groups outstanding requests in one review. On a later launch it opens when
a checklist or room needs permission to start. Service clients let you
work on a draft first. Choose **Review permissions** to review server
access or revisit unanswered requests. Saved decisions stay in Settings.

Each row starts at **Later** with the **Default duration**,
initially **6 months**. Choose **Allow** or **Block** for each request you want to answer,
then confirm creation or installation, or choose **Save choices** in a later review. **Later** leaves access off and the request
unanswered. Leaving the review before confirming discards your edits. Select **This session only**
on any row to answer once.
Choose 1, 3 or 6 months, 1, 3, 5 or 10 years, or **Never expires**. This
applies to both remembered approvals and blocks for names, a fleet mesh,
a server and Public connections. Changing the default affects new choices.
Change a duration in an app’s form to start a new term from today. Terms
use calendar months, ending on the last day of the target month if needed.
Once a choice expires, the next request needs a decision. One-time answers
last only while that app is open.

An app must declare a reason for each optional name. The review lists
these reasons alongside the app name and version. Denying a name leaves
the rest usable.
Approved labels are rendered locally and never added to invitations,
checklist rows or signaling by AMS. Every device makes its own decisions.

Network capabilities follow the built-in view. A fleet checklist requests
one private mesh. AMS binds all its edits to this app on the current fleet’s
authenticated channel. It cannot enumerate meshes, obtain keys, change
topology or fall back to public networking. A service client requests the
single bound service. A Public room requests its displayed signaling and
peer connections. Public sessions never receive a fleet mesh handle.
A decision to allow enables controls. Opening a port, contacting a coordinator
or joining peers requires further deliberate action.

A remembered decision is tied to the device, fleet, installation, exact
definition, source and server binding. A new release, different server,
new purpose or reinstall requires fresh review. Use **Forget** to withdraw
a choice or **Reset all app permissions** to clear all choices and end
one-time access. Changing the policy resets those choices. Existing service
mappings and server grants remain separately managed.

## Share a service

Expose the intended service in **Apps → Tools → Services** first, or open
**Services** wherever you’ve placed it. In **Create app**,
choose **Service client**, give it a name and select the service on one of
your devices. Choose **Review app** and then **Create app**.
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
requests access and shows the current service controls. Mapping a port and opening a site are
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
  "requests": {
    "device.name": "Show which device is displaying the list.",
    "fleet.name": "Label the checklist with the current fleet."
  },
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
`stun:stun.example.org:3478`. WSS uses a DNS hostname on port 443. The optional STUN host uses port
3478. The coordinator must negotiate the `ams-room-v1` WebSocket protocol.
Loopback signaling is for local development previews only. No public coordinator or TURN relay is bundled. Restrictive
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

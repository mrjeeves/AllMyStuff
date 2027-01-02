# App definitions and the CLI

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

Start with the [app creation guide](APPS.md#create-your-own-app) or run the
[DaVinci and High Tide examples](../gui/examples/ecosystem/README.md).
The [app model](APP-MODEL.md) explains what belongs to the app, the host and the recipient.

[CLI](#manage-apps-from-a-terminal) · [Definition format](#write-a-definition) · [Storage](#private-app-files-and-databases) · [Connected clients](#connected-applications) · [Game APIs](GAMES.md)

## Manage apps from a terminal

Run `allmystuff apps --help` as the OS user running the unlocked desktop.
The main window can be minimized. Commands use the same library, service
directory and encrypted Chat as Home. The desktop receives requests through
a local named pipe on Windows or Unix socket on macOS and Linux. The browser,
a service-only session and older desktops cannot answer them.

Use `--json` for one compact response. Success returns exit code 0 and
`{"ok":true,"command":"list","dryRun":false,"result":[]}` for an empty list.
Failures return a nonzero status and `{"ok":false,"error":"…"}`. Package
commands read UTF-8 files or standard input with `-`. Use `--dry-run` to
validate the proposed action without saving, opening a program or sending.

```sh
allmystuff apps list --json
allmystuff apps resources --json
allmystuff apps fleets --json
allmystuff apps validate ./editor.amsapp --json
allmystuff apps create ./editor.amsapp --service "Studio database" --drive "Media" --dry-run --json
```

New originals default to **Requestable**. Use `--visibility private` for
share cards only or `--visibility public` for free downloads. **template**,
**pack**, **create** and **make-mine** accept this option. An explicit flag
overrides the manifest. Keep the original visibility when preparing updates.
Use `allmystuff apps catalog --action preview --json` to see your own
listings locally without contacting other fleets.

Use **create** for your own definition. Use **install** for a received
file or public invitation. For a private invitation use **inbox** to locate
the original Chat card and **receive CARD --dry-run** to review it. Confirm
with **receive CARD --yes**. The returned destination can be opened with
**launch ID --link**. A private file installed as a copy has no forwarding rights.
Neither operation silently grants access, mounts folders or runs software.
Required companions are validated along with the app. Use exact keys when
labels are ambiguous. A defined app can also be installed before binding.

For an original with ID `studio.editor`, a primary service and one drive,
remove `--dry-run` from the creation command above to install it. Inspect
the result before applying any further changes.

```sh
allmystuff apps inspect studio.editor --json
allmystuff apps update studio.editor --file ./editor.amsapp --dry-run --json
allmystuff apps bind studio.editor --service "Studio database" --drive "Media" --dry-run --json
allmystuff apps program studio.editor --file "/absolute/path/to/editor" --dry-run --json
allmystuff apps setup studio.editor --dry-run --json
allmystuff apps setup studio.editor --dry-run --json
allmystuff apps launch studio.editor --connect --dry-run --json
allmystuff apps share studio.editor --fleet "Studio B" --mode use-mine --dry-run --json
allmystuff apps share studio.editor --fleet "Studio B" --mode run-their-own --dry-run --json
allmystuff apps remove studio.editor --dry-run --json
```

Use `allmystuff apps help COMMAND` for a single command or `allmystuff apps --help --json` for the command index. The `offline` field identifies commands that run without the desktop.

For a title or description change, save `result.record.app` from `allmystuff apps inspect ID --json` as a JSON file. Preserve the ID, app type and complete `page.bundle` descriptor. Increase the version and preview `allmystuff apps edit ID --file revised.json --dry-run`. Only the installed app can reuse those exact assets. Pack a new file when the software changes, and use `allmystuff apps export ID --out FILE` for a portable copy.

- **update** keeps the original ID and compatible connections. **edit** also
  supports independent copies at a newer version. Both take the same connection
  options as **bind**. To turn a Files shortcut into a required drive, preview
  `allmystuff apps edit ID --file revised.amsapp --clear-folder --drive KEY --dry-run --json`.
  Check the original and proposed bindings, then save the change in one operation.
- **bind** also accepts repeated `--extra-service` and `--drive` keys in setup
  order and a single `--folder` shortcut. Supply the complete list for each
  changed collection. Hosted and connected invitations retain their host.
- **program** needs `--yes` to save a trusted native executable on this
  computer. Its fingerprint is checked again on launch. The program path
  never comes from a definition or Chat. **setup** previews local actions with
  `--dry-run` and remembers them with `--yes`. **launch** accepts `--link` for
  a destination and `--connect` for one-time mapping. Sharing controls access.
  **inspect** shows the program, saved setup, resource steps and current issues.
  Check whether launch opened an AMS view, browser or program.
- **share** sends only an invitation by default. **use-mine** keeps existing
  service and folder references. **run-their-own** sends a separate setup.
  **join-me** includes a live page room destination and a copy of the app.
  For a verified recipient, preview `--grant --dry-run` to review additions
  for the entire fleet. Apply with `--grant --yes` only when intended.
  Check Sharing and Chat before retrying a failed or interrupted send.
  A grant can succeed before delivery.
- **remove** requires `--yes` and removes the installation across the fleet.
  Saved app data and separate grants remain.

## What a developer can specify

In `ams.app/v1`, optional `setup` adds preparation to a connection or
Service connection. It holds up to four extra `services`, four `drives` and
four `apps`. Each resource has a display name and an `optional` boolean.
Each companion carries its own standalone definition and an `optional`
boolean. Nested setups and server-dependent companions are rejected. A
different installed app with the same ID must be resolved explicitly.
A copy carries the requirements. A connected invitation also carries
ordered host and resource references in `attachments`. Matching names
alone never select a share. Metadata excluding icons and standalone page source must fit in 6 KiB.

| `setup.launch` | What happens after required items are ready |
| --- | --- |
| `client` | Use the reviewed browser or offer the local program picker and Launch button. |
| `manual` | Display instructions so the user can start other software independently. |
| `link` | Offer a declared `ams://app/…` destination in a required companion. |
| `service` | Let the user request a launch recommendation from the approved primary HTTP service, with manual fallback. |

For the last option, respond to `GET /.well-known/ams-launch.json` with
HTTP 200 and at most 1 KiB of JSON, for example
`{"app":"studio.resolve","launch":"client"}`. The app ID must match.
The only choices are `client`, `manual` and a previously declared `link`.
The service cannot supply an executable, arguments, new URL or access grant.
A recommendation never starts a native program on its own.

A cooperating native client can read `AMS_SERVICE_URL` for the primary
endpoint and `AMS_SERVICE_URLS` for the ordered extra service slots as a
JSON array of loopback URLs. Unavailable slots are `null`.
The optional Chat destination is passed in `AMS_APP_LINK`. Mapped drives
are normal operating system resources. The program runs as the current
user and keeps the access that account already has.

## Write a definition

Choose **Create app → Self-contained app**. Pick an HTML file or a folder with
`index.html` at the top. Include only the finished files you intend to share.
Keep credentials, development files and personal data outside that folder.
Use relative paths for scripts, CSS, images and media. For dynamic content
use `fetch("data/cards.json")` or `window.amsAsset("images/card.png")`.
Use a static build with bundled scripts for projects with module imports.
The isolated page has no direct network access.
An AMS host with [built-in feeds](#built-in-data-feeds) can supply specific public data.

The page fills its window. In the main workspace, the floating Back arrow in
the top left returns to the previous screen. For app settings, use the Home
icon menu or open **App Library → Manage → App settings**. Multiplayer pages
also have a **Play together** button in the top right for hosting, joining and
inviting players. If a tab overlaps an app control, slide it along the edge.

```sh
allmystuff apps template page --out game.json
# Set the ID, name, version and visibility in game.json.
allmystuff apps pack game.json --dir ./game --out game.amsapp
allmystuff apps validate game.amsapp --json
allmystuff apps create game.amsapp --dry-run
```

For a single file use `--html game.html` in place of `--dir ./game`.
Keep the output outside the source folder. Install the original with
`apps create game.amsapp` or open a received file in **Install app**.
Use **Make Widget** on the Home icon to choose a size and placement.
The CLI equivalent is `apps widget ID --size small`. For a web app, add
`--snapshot off` to keep the icon or `--snapshot on` to resume automatic
updates. `apps library --json` shows the preference on each eligible widget.

### Edge controls

In a self-contained page, leave room for your toolbar by suggesting where
AMS should put its controls. The same call works in an inline page or a
packaged folder on desktop and web.

```js
window.ams?.controls?.suggestOffsets({ left: 96, right: 136 });
```

Each value is the distance in CSS pixels from the top of the app’s usable
area to the top of the group. AMS accounts for the device’s safe area.
The left group holds Back and Refresh when present. The right group holds
multiplayer or Co-Editing, chat and voice. Use finite, non-negative numbers.
Zero aligns with the top. AMS keeps the controls on screen as the window changes.

Call on startup and again when the layout changes. Each call replaces both
suggestions. Omit a side to use the AMS default, or call `suggestOffsets()`
to clear both. Older hosts ignore the optional call.

Dragging a group overrides just that side for this installation on this
device, including after updates. In **App Settings → On this device**,
choose **Reset** beside the group to follow the current suggestion again.
Positions stay outside app storage, fleet saves and shared navigation.

Without an explicit suggestion, AMS checks for a visible top bar marked
`header`, `role="banner"` or `data-ams-header`. Each side the bar reaches gets
eight pixels of clearance below it. A responsive header can also call
`suggestOffsets` from a ResizeObserver. Built-in screens keep Back and
Refresh in the title bar itself.

### Ask AMS to unlock a view

Start on a locked screen. Ask before opening the app or a particular view.
For example, a ledger can ask for an owner before displaying payroll.

```js
async function showPayroll() {
  const ok = await window.ams?.unlock?.({require: "owner", reason: "View payroll"});
  if (ok === true) renderPayroll();
}
```

The default `any` offers the configured Fleet PIN and any eligible Owner or
registered Manager PIN on this device. Choose `fleet`, `owner` or `manager`
to require exactly one kind. A missing PIN, cancellation or expired prompt
leaves the screen closed. The app gets only a boolean. AMS handles entry,
verification and lockout. No code, key or proof of identity passes to the app.

Treat this as a local UI check. Keep protected actions behind the same check,
including actions invoked by agents. Lock again when the view closes or the
device becomes inactive. Never sync an unlocked flag. The check cannot
encrypt a saved document or authorize a server operation.

### Let an agent drive a running app

On desktop, register a small set of named actions. Use the same operations
as your buttons, verify the current item and reject stale edits.

```js
window.ams?.agent?.register({
  view: () => readBoard(),
  score({game, side, expected, by}) {
    if (currentGame() !== game || !["Home", "Away"].includes(side) ||
        points(side) !== expected || ![1, 2, 3].includes(by)) throw Error();
    addPoints(side, by);
    return readBoard();
  }
}, {
  view: {description:"Read teams and scores", mutates:false,
    inputSchema:{type:"object", properties:{}, required:[], additionalProperties:false}},
  score: {description:"Add points to one team", mutates:true,
    inputSchema:{type:"object", properties:{
      game:{type:"string", description:"Game ID from view"},
      side:{type:"string", enum:["Home","Away"]},
      expected:{type:"integer", minimum:0, description:"Score from view"},
      by:{type:"integer", enum:[1,2,3]}
    }, required:["game","side","expected","by"], additionalProperties:false}}
});
```

`allmystuff apps live --json` lists the actions offered by open desktop page
apps. Use `allmystuff apps live ID --json` for the selected app’s permission
and `tools` array. Discovery runs no handlers. A page without a response,
including one still loading, can appear as `unavailable`.

The optional second argument maps registered names to static descriptions
and flat JSON input schemas. Use strings, integers, numbers and booleans,
up to 16 fields per action. Include the required field list even when empty.
Use short descriptions (up to 200 characters), enums (up to 32 choices),
length bounds and numeric bounds. Keep the catalog under 16 KiB. AMS omits
unsupported schemas and ignores entries without a handler. Older apps that
only register functions still advertise action names.

Treat the catalog as public, untrusted app data. Keep live values, document
names and secrets inside authorized handlers. Always check the input, current
workspace, role and revision in app code. Descriptions and `mutates` are hints.
Re-register when changing from personal data to a shared room.
Use `ams.agent.register({})` to withdraw commands.

**Settings → Apps → [app] → Agent access** controls local CLI access on
this computer. Each app starts on **Allow**. A local agent can connect
immediately while the app is open and AMS is unlocked. This covers all
registered live commands, including actions added in later updates.

Choose **Ask every time** to review each connection or **Deny** to block
connections. Changing the setting ends the current session. The choice
stays with this installation and source on this device in this fleet.
App PIN checks and permissions for files, camera and microphone still apply.

Each connection gets a fresh session value. Keep it private. If the result
is `pending`, check status again. Wait for `active` before using that value with
`--action view --session SESSION`. Send a change with `--action score`,
`--session SESSION` and `--data` containing JSON. After a timeout check the
actual board before trying again. Keep requests and replies below 16 KiB.
Register up to 32 actions. The names `status`, `connect` and `stop` are reserved.

**Stop**, another unlock prompt, locking AMS, re-registering actions or
closing the app ends that connection. A saved permission stays in place.
Work already applied stays saved. The agent
receives only the app's responses. A call or an image shared with the agent
can inform a command without giving it access to AMS calls, chats or sensors.

### Custom Home widgets

Self-contained apps can publish a small view of their current state. Home
draws it to fit the tile. Use **Make Widget**, choose **Large** for more
controls, then open the app. On older hosts the optional call is a no-op.

```js
window.ams?.widget?.publish({
  kind: "clock", zones: ["America/New_York", "Europe/London", "Asia/Tokyo"]
})
```

| Kind | Supply | Home behavior |
| --- | --- | --- |
| `clock` | `zones` with up to 12 valid time zone names | Local time, up to three cities and an hour offset for comparing times |
| `calendar` | `dates` with up to 100 ISO dates (YYYY-MM-DD) | Month navigation and dots on the supplied dates |
| `weather` | `place`, `at` in Unix milliseconds, `now` in Celsius, `summary`, WMO `code`, `fahrenheit` boolean and 1–7 `days` with `date`, `summary`, `code`, `low`, `high` in Celsius | Last reported conditions, unit switch and up to five selectable days |
| `score` | `period` from 1–99 and two `teams` with `name` and integer `score` from 0–999 | Side-by-side totals and optional live +1 controls |

For a score widget, pass a second argument to `publish`, a function receiving
`{team}` with index 0 or 1. Verify the current game, score and editing rights,
apply the point through the app's normal editing path and publish the result.
The action goes only to the visible, unlocked app on this device. It never
starts an app in the background or queues a point. Omit the callback for
display-only or guest views. Replacing the view retires the old callback.

Publish on state changes. Send `null` to return to the ordinary preview.
Only supply values appropriate for Home. The structured data stays in
this device's preview cache for this installation, version and layout.
The separate screenshot feature below can still share visible app pixels.
Call `ams.privacy.hideFromWidgets()` before showing sensitive content.

### Web app snapshots

Web app widgets show a recent image when one is available. The camera
symbol marks a still image. Open the widget to use the app. The preview
can include private information visible in the app.

AMS saves new previews in **Fleetfiles → Desktop → Widget snapshots**.
Each app has one JPEG per Home layout. Other devices using that layout
can show the latest preview without opening the app. They keep a local
copy for offline use. Chat invitations and app packages omit the image.

**Anyone with access to the folder can see the screenshots.** In **Add
widget** or **Edit widget**, turn off **Automatically update snapshot and widget**
and save to hide previews, stop capture and clear the local cache for
that app on this device. Other devices keep their own settings. Existing
Fleetfiles images remain until you remove them in Files & Drives.

Snapshots are on by default. AMS takes one after the app opens and updates
it periodically while the app is visible. Home never opens a hidden page
to update the picture. Self-contained pages can render a preview inside
their sandbox. Windows can also capture the embedded page directly.
External browsers and unsupported sites keep the usual icon.

A hosted web app can provide its own preview where direct capture is
unavailable. For example, a game can return its board without player
names. Only send content suitable for display on Home. Verify the
embedding origin against your deployment’s trusted AMS origin first.

```js
window.addEventListener("message", async event => {
  if (event.source !== parent || event.origin !== trustedAmsOrigin ||
      event.data?.kind !== "ams.widget-snapshot/v1" || !event.ports[0]) return;
  const board = await createImageBitmap(document.querySelector("#board"));
  event.ports[0].postMessage(board, [board]);
});
```

AMS accepts an ImageBitmap through this one-time channel and stores
a small JPEG. Sites cannot supply a URL for the widget to fetch.

Home syncs a small description with a SHA-256 digest. An icon can appear
before this device has its files. Open it once with a fleet device online,
or run `apps cache ID` to prepare it ahead of time. A followed Domain Library
can also supply the exact version. Use `apps cache ID --dry-run` to check
`cached` (archive), `ready` (installed files) and `partialBytes` (fleet transfer).

On this device, AMS commits the verified package and its unpacked files
together. A cold launch uses the installed files offline. Existing compressed
packages expand locally once on first use. Missing derived files can be
rebuilt from the archive. Keep your source or .amsapp in case a browser
clears site data. Use a regular browser profile for large apps. Private
sessions can run out of temporary Blob storage while building a package.
The package, your app's documents and your saves have
separate lifetimes.

**App Library → App storage** and `apps storage --json` show compressed
packages (`used`), installed files (`expanded`), unfinished downloads
(`partial`) and the amount cleaning would remove for this fleet (`freeable`).
The default limit is 8192 MiB for packages and downloads combined and for
each expanded app. An explicit limit stays in effect. The browser or disk
may offer less. Allow space for both releases during an update. Review
`apps storage --limit-mib 12288 --dry-run` or `apps storage --clean --dry-run`
and use `--yes` to apply. Cleaning discards old versions and partial downloads
in the current fleet. Installed files in use and saves stay in place.

For transfers of at least 1 MiB, retry the same version to resume completed
ranges for up to seven days. The original publisher still controls access.
New fleet replicas and library publishers advertise compressed block hashes.
AMS can reuse matching ranges and large expanded assets, even when a file
moves. Keep large assets in separate files. A change inside a single gzipped
HTML file may change most of its bytes. Older sources support full downloads.
The pinned digest of the complete package remains authoritative.

The web and CLI publishers include a `.blocks.json` file for large binary
packages. Upload it alongside the package. Its digest appears in the signed
package filename. Serve public CORS reads and HTTP byte ranges to support
resume and incremental updates. If the host returns the entire file, AMS uses
that response once. The original download still works without a block map.

The binary AMSAPP2 format stores a UTF-8 definition or Chat invitation
on one line after `AMSAPP2\n`. Its archive starts with a big-endian 32-bit
byte count and a JSON index of relative names, expanded and compressed
sizes, followed by each file gzipped in order. AMS checks the digest,
paths and expanded sizes before accepting a package. There is no disk
extraction. Legacy JSON still supports 1 MiB of inline HTML and 2.25 MiB
serialized. Metadata is limited to 6 KiB plus 32 KiB per custom icon.
Small apps can travel inside Chat cards. Larger packages go as encrypted
attachments. Choose **Download & review** to check the package first.
Desktop downloads can appear in Downloads. The sender or a replica must
be available for that first download. Use an updated build on both ends.
Once installed, the game opens from Home offline. Its localStorage methods
save up to 256 KiB per installation on this device. Updating an original in
place keeps that progress. A new copy starts fresh. Publishers and
versions are informational, unsigned and unverified. Check them independently.
New versions require review. Accepting a newer copy keeps its installation and progress.

**Continue on another device.** Self-contained apps sync saved progress
with your own fleet by default. Under **Settings → Apps**, select the app
to change **Sync progress with my fleet** on this device. A saved off
setting stays off across updates.
Open the same Home installation on another fleet device. If the original
game is still open and reachable, choose **Take control** to save there,
close that copy and resume here. See [Moving a game](GAMES.md#moving-a-game)
for multiplayer support and the optional save hook. On the receiving
launch, [`ams.launchReason === "handoff"`](GAMES.md#resume-after-taking-control)
lets a game resume play without asking the player to choose Continue again.

If the other device is unavailable, AMS loads the latest uncontested save it has
received. An already running game keeps its own state until you reopen it.
If devices played independently, choose which save to continue. The time
shown helps identify the save but never decides the winner.

The whole page's `localStorage` travels over the existing fleet app channel.
All devices in that fleet can receive this data. Keep private keys and
device-only settings out of it. Neither sharing an app nor joining a room
includes saved progress. A game must still write and restore its own state.
Only the built-in drop-in room can move a live multiplayer seat. External
web apps and native programs manage their own saves. Offline play works locally until a fleet connection is available.
Turning sync off stops further updates on that device and leaves existing copies.

Run `allmystuff apps sync ID --json` for status and `allmystuff apps help sync`
for enable, disable and conflict resolution options. Close the app before
selecting a save. The CLI reports metadata only.

### When the device that saved goes offline

An online computer contributing Fleetfiles storage can keep verified copies
of app packages and published file and database blocks. It can serve another
device even while the app is closed. The storage host needs AMS running,
either on the desktop or through Always On. A phone or browser can publish
or retrieve these copies without contributing storage.

Keep the source online until the content reaches a second device. To check
synced files, open the app’s data settings, or run
`allmystuff apps data ID --json`. A pending save has local changes to publish.
`fleetCopies.confirmed` counts distinct blocks reported by other online
storage hosts at inspection time. Compare with `total` and `checked`.
One check covers up to 768 distinct blocks and never downloads their contents.
An offline host cannot confirm a copy. A count of zero does not prove data
loss. Reopen the writer to retry. Verification of a file copy says nothing
about the app package, the number of independent hosts, or unsaved changes
in memory.

For automatic storage, AMS uses the existing Fleetfiles contributors, reserve
and replica target. Always On contributors take priority. Each package must
fit on one allocation. A computer can store a package without installing it.
Removing an app or replacing its installation stops access to obsolete data
on hosts once they receive the change. Turning off sync on one device stops
that device publishing new edits. It leaves existing copies in the fleet.
Sharing an app or inviting someone to co-edit does not expose the private store.

### Co-Editing on the same fleet

The [Yjs adapter and example](../gui/examples/co-editing/README.md)
provide a shared model, replica storage, guest workspaces and a Follow
switch. You can also use the frame protocol directly.

Use this for concurrent editing of a shared workspace. Games that need a
single active player should keep their existing takeover flow. Add the
`Co-Editing` tag to the app's `tags` array so AMS opens concurrent copies
without searching for a game to take over. The tag grants no access.
The app opens a live channel by calling `ams.coedit.start()`. The page must be packaged,
have `multiplayer` and `dropIn` enabled, and run outside a Chat turn.
Feature-detect the API on older AMS builds.

```js
if (window.ams?.coedit) {
  ams.on("coedit", event => {
    if (event.writer) openReplica(event.writer, event.view, event.enabled)
    else if (event.enabled === false) pauseLiveUpdates()
    else if (event.data === "") sendStateVector()
    else if (event.data) receiveUpdate(event.data)
  })
  ams.coedit.start()
}
```

The functions in the callback belong to your app. Keep a separate replica
file per writer in `ams.storage`. The opaque writer ID persists across
in-place app updates. Live updates require file sync on both devices and
an established own-fleet Chat connection. Only open copies of the same
installation, version and package exchange updates. Limited devices are
excluded from automatic live editing. A separate room can include explicitly
invited participants. Closing a window,
locking AMS or leaving the fleet stops delivery. Reopen after enabling
file sync. Other fleets and guest rooms have separate connections.

Send a base64 string of up to 3,800 characters per packet with
`ams.coedit.send(data)`. Batch changes, split large updates and allow for
loss, duplicates and reordering. Stay below 48 packets per second. Use a
state vector on join and after reconnect to request missing changes.
Save durable edits locally even when the channel has no peers. For rich
text, use a collaborative editor binding so simultaneous edits merge.

Give every app a **Follow** switch at the top right. With Follow on, use the
workspace's shared position. With Follow off, keep the last independent
position on this device while content still syncs. Use
`ams.coedit.saveView({follow, local})` to remember both the mode and that
independent bookmark. This local JSON value is limited to 4,096 characters.
Keep personal bookmarks and private history out of guest rooms. Create a
fresh document for a room and copy only items the user chooses to share.
The adapter can link validated fields of the selected item for live editing
while the host stays in the room. Room changes to those fields save to the
host's fleet. A guest receives no ongoing access after the session ends.

Entries returned by `ams.storage.list()` include `cached` on updated hosts.
Open cached replicas first. Read missing ones in the background and merge
edits when they arrive. Retrying a storage read should stay in the running
frame. Browser-native form submission and page reloads are unsuitable for
the isolated frame. See the adapter's local form helper.

### Camera and microphone

Call `window.ams.media` from a button in an installed page app. Check for
`window.ams?.media` first and offer file import on older hosts. Keep the
sandbox intact. AMS opens the device and handles the system prompt.

For a single item, call `await ams.media.capture("camera")` for a JPEG or
`await ams.media.capture("microphone")` for a WAV up to ten minutes long.
The user previews the result in AMS. Only **Use photo** or **Use recording**
delivers a Blob. Cancellation rejects the request.

For a meter, live camera preview or an app with its own recording controls,
request live input. For example, in a Record click handler:

```js
try {
  const mic = await window.ams.media.open("microphone", {
    onFrame({ samples, rate }) { drawMeter(samples, rate); },
    onStop() { clearMeter(); }
  });
  stopButton.onclick = () => mic.stop();
} catch (error) { showStatus(error.message); }
```

Audio arrives in mono Int16Array PCM frames with the sample rate in Hz.
Camera frames have `jpeg` (Uint8Array), `width` and `height`. Process frames
promptly. Slow apps may miss frames. AMS keeps Stop visible and ends input on
lock, loss of focus, refresh, departure or revocation. The app must ask again
from a new user action to restart. Chat and game voice use separate paths.

**Settings → Apps → the app → App permissions** has four independent
choices for live microphone, recordings, live camera and photos. Ask is the
default. Allow once lasts for one request. Always allow and Block are stored
locally per device, profile, fleet, installation and source. A browser clearing
site data resets these choices. No app definition, CLI install, fleet sync or
guest invite grants access. Browser and OS restrictions still apply.

Requesting media also stops automatic Home widget snapshots for this open
page. To protect other sensitive views, call
`await window.ams.privacy.hideFromWidgets()` before rendering them. Check
that this API exists before relying on it. The exclusion lasts until the
page is reloaded or closed. It leaves previously saved previews alone and
does not affect system screenshots or screen sharing.

### Answering permissions across the fleet

AMS can show a pending camera, microphone, data feed, Fleetfiles or live
agent request in the bell and App Library on other unlocked devices in the
same fleet. This also works for approving a copy of a Requestable app.
Owners, managers and members can answer. Limited devices are excluded.

The host checks that the request still applies, accepts one answer and
withdraws the other cards. A saved choice affects only the original device.
Apps use the same APIs and receive the same result whichever device answers.
The permission message contains no input stream, file contents, file paths,
feed arguments or agent session token. System dialogs, AMS Unlock, file
pickers and capture reviews still require local interaction.

### Built-in data feeds

Use `window.ams?.feeds` to detect support in both the desktop and browser
host. Ask after the user adds a place or chooses Refresh. Later reads
without `prompt` never open a dialog.

```js
async function forecast(latitude, longitude, userAction = false) {
  if (!window.ams?.feeds) throw Error("Update AMS for forecasts.");
  return window.ams.feeds.read("weather", { latitude, longitude }, { prompt: userAction });
}
```

AMS asks once for this feed on this installation and device. The user
can switch it off or on in App settings under app data. Approval covers
future locations requested by that app. Only use it with a trusted app.
The provider sees the requesting device's IP and the coordinates rounded
to two decimals. The page has no access to GPS through this API.

The Weather feed returns selected [Open-Meteo](https://open-meteo.com/en/docs)
current, hourly and seven-day daily fields in Celsius and km/h. Times are
local to the place. Show attribution and the forecast time. The public API
has [noncommercial terms](https://open-meteo.com/en/terms). No URL, request
headers, cookies, custom body or response headers cross the API.

Keep the last successful result in your app data with its timestamp.
Handle rejection when the device is offline, locked or the feed is off.
Refresh only while visible. AMS reuses forecasts for an hour in the open
host and limits simultaneous work. A second device can use your saved
forecast offline without asking for its own connection. Receiving a saved
forecast never grants permission to fetch.

For currency conversion use `window.ams.feeds.read("exchange-rates", {}, {prompt: true})`
on the user's first refresh. This separate permission fetches the same
[Frankfurter ECB reference table](https://frankfurter.dev/#filtering-by-provider)
for everyone. AMS caches it for six hours. The result contains a single
ISO date and a map of units per euro in `rates`, including EUR at 1.
Calculate locally, show the date and source, and keep the last table
available offline. Omit the prompt option for subsequent automatic checks.

### Private app files and databases

Self-contained pages on desktop and web have three storage options.

| Use | Interface | Unit of change |
| --- | --- | --- |
| Preferences, small checkpoints | `localStorage` | 256 KiB total per installation |
| Structured objects, keys and indexes | `indexedDB` | One database image per committed write transaction |
| Maps, binary assets and large saves | `ams.storage` | Files with 1 MiB blocks and byte ranges |

Each installation has its own storage on this device. Updating in place
preserves the namespace. Files are private to the app and its user. A person
installing a shared copy gets an empty namespace. Neither invitations nor app
package exports include these files. A turn in Chat uses a separate, temporary
context without access to the player's private files.

### Open original files in Fleetfiles

Use this for media, imported PDFs, ZIPs and similar originals. AMS locates
the same content in Fleetfiles or saves one copy in the app folder under
the original name. A different file with the same name gets a numbered
suffix. Save the returned reference in the personal item alongside notes,
playback position or annotations.

```js
const file = await ams.storage.chooseFile() // null if cancelled
if (file) {
  const ref = await ams.storage.importFile(file.name, file)
  const blob = await ams.storage.readFile(ref)
  // Use the Blob for playback or editing. Keep ref in the fleet workspace.
  // On an explicit Show in Files action
  await ams.storage.showInFiles(ref)
}
```

An ordinary file input works too. Pass the chosen File or a generated Blob
to `importFile`. Use common media, image, document or ZIP extensions. The
limit is 256 MiB on desktop and 64 MiB in a browser with a fleet computer
online. Check for `ams.storage.importFile` before offering these actions.

AMS stores the reference with the installed app and checks the content
fingerprint on read. A move or rename can be resolved after indexing.
Replacement bytes need a new import. Retry if another device is still
syncing the reference or the file. Keep references out of guest projections,
invitations and packages. Respect the device's Fleetfiles permission.

`await ams.storage.forgetFile(ref)` retires that link across the installation.
Use this only after the last item using it has been removed. The file stays
in Fleetfiles. To delete the file itself, use Files & Drives. Render a
separate version with Save As when the user requests an export.

### Save user files in Fleetfiles

Keep a normal file in **Files & Drives → Fleetfiles → app name** as the
user edits. The host creates the folder when needed. On first use AMS asks
whether to allow automatic files from this app on this device. Change this
under **App Settings → Save work to Fleetfiles**. A browser needs an online
fleet computer. A refused or interrupted save leaves the editable draft intact.

```js
const saved = await ams.storage.saveDocument(id, "Report.docx", bytes, previous)
// Store saved with the document for the next edit, including across devices.
```

Use a stable document ID (1–128 letters, digits, underscores, dots, dashes
or colons). Omit `previous` on creation. The receipt contains the portable
filename and SHA-256. AMS adds a short identifier to separate namesakes.
Pass the latest receipt back unchanged to update that file. Use
`ams.storage.showInFiles(undefined, {key: id, ...saved})` to select it or
`ams.storage.showInFiles()` for the app folder. If someone edited
it outside the app, keep the draft and offer Save As. Deleting an app item
leaves its Fleetfiles copy alone. The bridge cannot read unrelated files.
Save only changed items in the personal workspace, debounce edits and retry
pending work after reconnecting. Avoid writing guest rooms or private settings.
Use a normal document, image, archive or media format up to 256 MiB on
desktop or 64 MiB per file through the browser Fleetfiles client.
Scripts need Save As.

For a folder export use
`await ams.storage.saveFiles("Holiday", [{path:"Day 1/Beach.jpg", data:blob}])`.
AMS shows the relative paths for review, then writes them under the app
folder. Use up to 128 files and 128 MiB per batch. A partial error reports
how many finished. Cancellation returns false.

### Save As

Use `await ams.storage.saveAs("Report.docx", bytes)` from an Export action.
The browser or desktop host asks where to save a copy. The filename is a
suggestion. Pass a string, Blob, ArrayBuffer or typed array. The result is
`true` after saving or starting a browser download and `false` on cancellation.
Handle a rejected request separately. The app never learns the chosen path.

Desktop suggests the app’s folder in Fleetfiles when available. Web users
can choose Fleetfiles with an online storage host or save on this device.
In Files & Drives, look under **Fleetfiles → app name**. Cancelling leaves
the original intact. If a save API is missing, explain that AMS needs an
update. Updated AMS can recover previous copies under **App Settings → App
data → exports → Save As**. Ordinary `write` calls stay private.

### Private file storage

For a persistent world, divide the map into regions. A game can update a
record at a fixed offset without reading the rest of the world into memory.

```js
const path = "world/region-12.bin";
if (!await ams.storage.stat(path)) {
  await ams.storage.write(path, new Uint8Array(4 * 1024 * 1024));
}
const offset = 1024 * 1024;
await ams.storage.write(path, new Uint8Array([4, 12]), offset);
const tile = await ams.storage.read(path, offset, 2);
```

Use relative paths. `write(path, data)` replaces the file with a string,
ArrayBuffer, typed array or Blob. An offset overwrites bytes and may extend
the file from its end. A gap beyond the current end is invalid. `read`
returns a Uint8Array. `blob(path, offset?, length?)` returns a Blob and
`readText(path)` decodes UTF-8. `stat` returns metadata or null. `list()`,
`remove(path)` and `estimate()` provide inventory, deletion and space estimates.
Wait for writes to finish and handle rejected promises. A failed replacement
retains the previous file. Reopen after a stale-window error.

The isolated frame uses the bundled fake-indexeddb engine for the browser
IndexedDB API. AMS persists each database through the same file store before
reporting transaction completion. Reserve `__ams_db__/` for database images.
An open database must fit in memory. Large maps belong in region files. Use
ordinary structured data, binary buffers, typed arrays, dates, maps, sets and
blobs. Platform objects such as native file handles are unsupported. Close
one window before editing the same database in another.

Under **Settings → Apps → the app**, **Sync files and databases** starts on
for eligible fleet installations. AMS keeps existing switch settings on each
device. This is independent of small checkpoint sync. With it enabled
the whole fleet can see file names and retrieve content. A file index is
published after local saves. Other devices apply it on opening the app or
requesting a sync. Only missing blocks are fetched on read. **App data → Download for offline
use** fetches all current files. Browser eviction, clearing site data and
running out of device space can affect offline availability. Back up
important saves separately.

The optional budget in MiB covers the logical size of this installation's
files and databases, including uncached data. The default uses available
device and browser storage. Repeated blocks are stored once per installation.
Fleet sync uses the existing library budget of 20,000 records. Each file
revision uses a header and one preference per 96 block hashes per writer.
A synchronized file can have at most 510 index pages (47.8 GiB). Keep file
counts and the number of writers in mind. Split larger files into regions.

Different files merge independently. If the same file changed on disconnected
devices, choose a version by device and time when reopening or in Settings.
Deletion is a synchronized change too. Turning sync off leaves existing copies.
Fetch any uncached files you need first.

The CLI uses the running unlocked desktop. Check `allmystuff apps data ID
--json` for usage, cache coverage, limits and conflicts. Preview these
operations, then replace `--dry-run` with `--yes` after review.

```sh
allmystuff apps data ID --action quota --limit-mib 4096 --dry-run
allmystuff apps data ID --action sync --mode on --dry-run
allmystuff apps data ID --action sync --mode on --use VERSION --dry-run
allmystuff apps data ID --action cache --dry-run
allmystuff apps data ID --action export --path world/region-12.bin --out backup.bin --dry-run
allmystuff apps data ID --action import --path world/region-12.bin --file backup.bin --dry-run
allmystuff apps data ID --action remove --path world/region-12.bin --dry-run
```

Use `--limit-mib auto` to remove the user budget. Cache one file with
`--path PATH`. Export writes a new file. Import stages a temporary copy
locally, so allow extra free space. File transfer requires a matching desktop
and CLI. A native game outside the sandbox continues to manage its own saves.

### Connected applications

Use `"view": "connection"` with a `client` object. Set `kind` to `browser`
or `binary` and `server` to a boolean. Use `url` for a standalone website.
Use `program` for the native program’s display name. With a server, optional
`alternative: true` offers the other client too. Optional `routes` lists Chat
link names. Set `external: true` on a web-capable client to request the
external browser by default. Server and folder references live on the installation or
invitation, separate from the definition.

Set `liveService: true` on a server-backed web client that needs ongoing
requests. Omitting it keeps the existing single-response option for an
eligible service. Set `desktopOnly: true` on a web client that requires
a computer. Optional `hardware` is a display label of up to 96 characters.
AMS does not detect or authorize hardware. Omit unused fields. Older
strict readers may reject definitions containing these new fields.

The browser receives the selected route as a fragment such as `#cue/break`.
The desktop picker stores the selected executable and its SHA-256 digest
locally. Changed files require a new choice. The launcher uses no shell
or app-supplied arguments. It sets `AMS_SERVICE_URL` for a mapped or hosted
service (`http`, `https` or `tcp` on 127.0.0.1) and `AMS_APP_LINK` for the
route, such as `cue/break`. A client that ignores these variables can use
the endpoint shown in AMS for manual configuration. Native programs run
with the user’s OS access. Revoking an AMS choice does not stop a process
already running. Only select installed software you trust.

The following checklist uses the original AMS-rendered view.

```json
{
  "format": "ams.app/v1",
  "id": "studio.checklist",
  "name": "Studio checklist",
  "publisher": "Studio",
  "version": "1.0.0",
  "description": "Before recording",
  "view": "checklist",
  "desktop": "window",
  "overview": {
    "recent": true,
    "attention": true,
    "small": "Open list",
    "large": "Review the recording checklist"
  }
}
```

Keep an ID stable across releases. Open a newer invitation from the original
sender to update an installation in place. Review any edits it would replace.
The ID, name, format and view are required. The default
desktop placement is `window`. Native desktop refocuses an existing window.
Use `--desktop main-if-open` on `template`, `pack`, `create` or `make-mine`
to open inside AMS when the main window is visible. When hidden, AMS opens a
separate window. `pack` and `create` honor an explicit manifest value unless
overridden by the flag. `--desktop window` selects a separate window. Services also follows this rule from the tray. Performance
uses its own native window. Browsers and phones keep a single main view.

Apps appear in the optional Recent widget and can report Needs attention in Notifications by default. A checklist reports
incomplete items, a service reports missing or unavailable hosts, and a room
has no background alerts. AMS supplies live counts and status. A widget uses
the app's `overview.small` or `overview.large` text according to its own
size. Recent history stays local even when its widget syncs.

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
smoke test run `pnpm test:apps`. Set `CHROME_BIN` to a Chromium executable if Edge
is unavailable. It uses disposable browser contexts, a local signaling server
and an in-memory transport between three device stores. No real grants or
fleet devices are required.

Before release, exercise native window refocus and hidden-main fallback,
chat notifications, mobile Back, offline reconciliation, one real cross-fleet
site grant and its revocation. Verify a disconnected client still has its draft.

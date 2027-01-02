# AllMyStuff apps

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

An app gives something you use a name and an icon. It can carry its own
page and assets, open a website, or connect a program to a service and
shared files. Sharing the icon leaves the host in control of access.

| I want to | Start here |
| --- | --- |
| Find or update an app | [Browse fleet libraries](#fleet-libraries) · [Updates](#update-a-copy-from-a-fleet-library) |
| Install a file or accept an invitation | [Install an existing app](#install-an-existing-app) · [Review a Chat card](#share-in-chat) |
| Change someone’s public app independently | [Make my own](#make-my-own) |
| Give friends an app | [Create](#create-your-own-app) · [Choose visibility](#fleet-libraries) · [Share a service](#share-a-service) |
| Connect a studio | [DaVinci Resolve](#prepare-davinci-resolve-for-a-studio) · [Studio clock](#try-a-real-service) |
| Play with friends | [Start in Chat or invite from a game](GAMES.md#play-together) |
| Build with an agent | [CLI and packages](APP-REFERENCE.md) · [Worked examples](../gui/examples/ecosystem/README.md) |

## Manage installed apps

Open **App Library** from its Home icon or the Home menu. Search by name,
publisher or app ID. Filter by **Yours**, **Received**, **Built-in** or
**Hidden**. Select the app to open it or use **•••** for management.

- **Remove from Home** hides the icon in this layout and clears its Quick
  launch slot if pinned. **Hidden → Add to Home** restores it.
- **Remove from fleet** uninstalls a user app for everyone in your fleet
  after confirmation. Built-ins can be hidden. Existing grants remain in Sharing.
- **Edit app** opens the current definition of an original or independent
  copy. The editor suggests the next version. Choose **Save changes** or
  **Save & share**. You can also right-click the Home icon to edit.

To send an update, keep the same ID, raise the version and share it again
from the same device. The recipient selects **Review update**, checks
the version, source, access and connections, then chooses **Update**.
When the button changes to **Open**, they can launch the app or choose
**Done** to stay where they are. The existing icon, position and installation stay in
place. A new version may read existing saves and can replace edits made
to a received copy. Review older installations without a recorded sender
carefully. A different known sender, a downgrade or a collision with your
own original cannot overwrite the installation. Opening Chat alone never
installs an update.

Open **Settings → Apps** and select an installed app to review device setup,
launch behavior and connections. **Edit connections** is available for your
own apps and independent copies. Pick services and folders, then choose
**Save connections** to update the fleet. Hosted apps and connected clients
keep the sender’s connections. **Remove from fleet** asks for confirmation
and leaves saved data and service grants in place. Revoke access in **Sharing**.

## Fleet libraries

Open **App Library** to see fleets with apps available over your current
connections. Pick a fleet to browse its shelves. Search by app, fleet or tag.
Each card represents one fleet, even when several of its devices respond.
AMS uses the same direct encrypted connections as Chat, including visible
mesh peers. Both sides need compatible versions open and unlocked. Offline,
blocked and disconnected fleets drop out of the browser.

Open **App Library → Fleet libraries** and choose the card marked **Yours**.
It previews the listings on this device, including the tags and shelves a
visitor sees. **Request** and **Get** are examples in the preview. You can
check it even when no other fleet is connected.

Choose **App Library visibility** when creating or editing an original.

| Visibility | What other fleets see | How to get a copy |
| --- | --- | --- |
| **Private** | No listing | The creator sends a share card directly. |
| **Requestable** (default) | A listing with **Request** | The publisher chooses **Approve** or **Decline** in App Library. Approval sends one copy. |
| **Public** | A listing with **Get** | Download immediately. Recipients may share the app again. |

This applies to existing public originals too. Only originals appear in
your fleet’s catalog. Installing a copy does not publish it. A recipient
can review a completed download before installing or updating it. The
request goes to the publishing device that answered the listing. Keep
both apps connected. Pending approvals expire after ten minutes.

### Update a copy from a fleet library

Publish an update by editing your original. Keep the same app ID and type,
increase the version and leave it Public or Requestable. Friends can pick up
the latest version without another Chat card.

Open **App Library** to check for updates, or refresh it while the original
sender is online. **Updates** shows the publisher and version change for
independent copies from that device, including copies received in Chat.
Choose **Update** for a public app or **Request update** for a fresh approval.
Choose **Review** to check the changes before applying them. Updating keeps
the installation, Home placement, saved data and compatible connections.
An update can read existing saves and replaces local edits to the app itself.

AMS matches the original sending device and app ID. Another fleet or a
different replica with the same ID cannot take over an installation.
Files without a verified sender, hosted connections and your own originals
stay out of Updates. Private revisions still need a direct invitation.

### Switch to another library’s copy

Open the other fleet or website in **App Library**. Choose **Switch** for
a public copy. If approval is required, choose **Request**, then **Review**
when the download is ready. Check the source and version. You can switch
to an older version, which may read saves differently.

- **Switch & keep** lets the new copy read and change the app’s existing
  saves and documents. Only do this with a source you trust.
- **Clear & switch** starts fresh across your fleet. Old saves from offline
  devices cannot sync back into this copy.

The selected library becomes the update source. The app keeps its spot
on Home. Set up connections again if the app needs them. Switching replaces
your original or local edits. Use **Make my own** first if you want both.

### Make my own

In App Library open **••• → Make my own** on one of your original apps
or an installed public copy. Choose a name, icon, tags, optional public
byline and visibility. **Create my app** adds a separate original at
v1.0.0. The new original starts as Requestable. You can keep both icons side by side.
To keep the same saves and installation instead, use **Edit app**.

The new app includes the software and credits its source by name, app ID,
version and publisher when provided. Credit is descriptive and grants no
access. Check embedded addresses before publishing. Your new app gets its
own updates, storage and settings. Set up any service and drive connections
separately. A newer original may appear as a note in App Library. You
decide which changes to bring over. Friends who install your version get
their updates from you.

Private and Requestable copies and sender-connected apps cannot be made
into new originals this way. The same workflow is available from
`allmystuff apps make-mine ID --dry-run --json`.

### Organize and publish apps

Use **Tags** to describe an app with up to twelve comma-separated labels,
each up to 32 characters. Put the category first. For example, *Games, Flying,
Co-Editing* appears under **Games**. App Library skips the Co-Editing feature
tag when choosing a category. Search by any tag or select one in a fleet
library to find matching apps across categories. Tags leave Home folders and
layouts alone.

The catalog supplies independent copies. A download excludes installation
bindings, private saves and service or drive access. Check the definition
for embedded secrets before publishing it. Use **Share app** for a hosted
connection or a game invitation. Room discovery remains separate.

### App Library notifications

While AMS is open, the bell shows new requests with **Approve** and
**Decline**. Select a notification to review the item in App Library.
Approval sends one copy. The recipient can review the verified download
before installing. Declines stay in the bell without a system banner.
**Retry** starts a new download and asks again if approval is required.

AMS checks reachable publishers of installed copies for updates. The App
Library badge counts available updates and the bell groups them together.
You can turn these alerts off in **Settings → Notifications → App Library**.
You can still browse and respond in App Library. Opening a notification
marks it read. Resolving the request clears it.

For CLI access, start with `allmystuff apps catalog --json`. The
[sharing guide](../skills/allmystuff/references/sharing-and-maintaining-apps.md#browse-connected-fleets)
covers notifications, requests, decisions and installing a download.

**Public** never publishes a port or grants access. The host still controls
each service and folder. Plan authentication, capacity and request limits
before distributing a server-backed app widely. AMS does not provision a
load balancer. Listed apps may only bundle public companions.

### Icons and invitation files

Click the icon beside **App name**. Choose a symbol and color or **Upload icon**,
then **Done**. **Reset** restores the built-in icon. Use a still PNG or JPEG
up to 2 MiB and 2048 × 2048 pixels. AMS fits it into a square without cropping.
Desktop app windows use the same artwork where the OS supports per-window icons.
Inline apps keep the main window icon. External programs control their own icons.

An app file can specify a catalog key such as `"icon":"film:indigo"` or
a `data:image/png;base64,` string. The PNG must be square, at most 192 × 192
and 32 KiB decoded, 8-bit RGB or RGBA, non-interlaced, with only IHDR, IDAT
and IEND chunks. The picker removes metadata. AMS rejects remote URLs,
animation and SVG. The fleet stores identical image content once. Chat
automatically makes a compact copy when necessary. Definitions use
`"visibility":"private"`, `"visibility":"requestable"` or `"visibility":"public"`
and optional `"tags":["Games","Flying"]`. Creating a new original without a
visibility sets it to Requestable. Older unmarked installations and imported
copies keep their private sharing rules.

**Create app** and **Make my own** start with a separate desktop window.
Choose **Use the main window when open** to open inside AMS instead.
To change only this computer, go to **Settings → Apps**, select the app
and change **Open in the main window when visible** under **When opening**.

On an unlocked desktop, `allmystuff apps window --json` lists the windows an
agent can control. Use `apps library` for app IDs, including built-ins.

```sh
allmystuff apps window builtin:settings --action open --tab storage
allmystuff apps window ID --action open
allmystuff apps window ID --action settings
allmystuff apps window ID --action refresh
allmystuff apps window home --action refresh
```

Refresh uses the toolbar action. Home refreshes all open AMS windows.
Use `focus`, `minimize`, `maximize`, `fullscreen` or `restore` for the containing
window. An exact `window:LABEL` also works for a terminal or remote console.
Preview `close` with `--dry-run`, then confirm with `--yes`. Close by app ID
to leave an inline app without closing Home. Native close requests still
honor save prompts and tray preferences. External browsers and programs
manage their own windows.

Open a new private invitation from its original Chat. AMS checks the sender
and intended recipient before offering review. The audience stays out of the
installed app. Importing a definition from a file gives the recipient a copy
without creator privileges. Only Create establishes a new original. Removing
an installed app or deleting a card does not revoke grants.

These are sharing controls in updated AMS clients. Definitions remain
unsigned, and recipients can inspect data they receive. A modified client
could reproduce it. Keep secrets out of app definitions and enforce resource
access on the host.

## Install an existing app

Choose **Install app → Open app file** and select [Sound check](../gui/examples/Sound-check.amsapp).
You can also paste a definition or invitation and choose **Review invitation**
to see what the app can do. Choose **Install** and watch the button for
progress. Choose **Open** to use it here or **Done** to save it for later. Checklists sync
automatically. To play together, host a room or join one from the app.

## Create your own app

If someone sent you an app in Chat, choose **Review app** in their message.
For a file or copied invitation, choose **Home menu → Apps → Install app**.
To make an app, choose **Create app** from the same menu.

Already talking to someone? Choose **Share app in Chat → Create an app**.
Paste a website address, choose a program or select **Use a fleet service**.
AMS suggests a name. Choose **Review now → Create & share** to preview
the invitation in the same conversation. You can still cancel before sending.

Use **Next** and **Back** or choose any numbered step. Your draft stays
in place. If Review needs a missing field, it takes you to that page.

1. **Basics** asks what the icon opens. Pick a name and icon or use the
   suggested ones. Choose **Private** for direct invitations, **Requestable**
   for approval or **Public** for free downloads. Checklists and
   chat rooms have a shorter **Setup** page.
2. **Source** asks where it runs. Use **Web address** for a reachable
   HTTPS site or **Fleet service** for an existing service. For a desktop
   program, enter its display name and choose whether it uses a server.
   Expand **Device requirements** for a computer restriction or hardware
   the recipient should check. For a simple app, choose **Review now**.
3. **Connect** adds extra services, drives and companion apps. Skip it
   when the source works on its own.
4. **Launch** sets what happens after setup, where the app opens and which
   links it accepts from Chat.
5. **Review** lets you jump back to each section and check local access.
   Review the connections after editing. Choose **Create app** to save
   it or **Create & share** to choose a recipient. Sending is separate.

Watch the device summary beside **Next** and **Review app**. Expand it
for the choices that affect phone access. **Review** shows the explanation
again. For example, a desktop program or a required drive needs a computer.
Making a drive optional lets a phone skip that drive. Only do this when the
app can actually run without it. A browser alternative needs a web service
on the selected port. A database alone cannot serve a web client.

**Check phone support** means the service still needs testing. For a private
HTTP page, use the exact response header shown in Source. After editing a
Chat link ID, check the header again. A private HTTPS service, an external
browser for a private service or a required extra port needs a native
connection. See [phone options](PHONE-APPS.md). The builder checks the
choices without contacting the service or granting access.

Hover over an option, focus its **?** button or tap **?** to see what it
does. Press Escape to dismiss an explanation.

| What to choose | What to supply | What happens when opened |
| --- | --- | --- |
| Browser app → Web address | Public HTTPS address without credentials, port overrides, query or fragment | Review the address and open it in AMS or your browser |
| Desktop program → Standalone | Display name of the local program | On each computer, choose the program and launch it explicitly |
| Browser app → Fleet service | Existing web service in Services | Use the host or an active local mapping to open its web interface |
| Desktop program → Fleet service | Program name and existing service | Launch the chosen program with the resolved local endpoint |

For a server app, enable the second client if both understand the same
service. Set a preference under **Settings → Apps** or switch in the app.
You can also start from **Create app from service** in Services or the
Apps button beside a shared folder in Files & drives. Use **Shared folder (optional)** for a Files shortcut.
For automatic mapping use **Connect → Folders to map**.

Under **Folders to map**, choose **+ Add drive**. In the new row choose an
existing share or, in desktop AMS, **Browse** this computer or an online
computer you manage with Files enabled. Pick the folder that actually holds
the files. An empty folder for output works too. No drive letter, previous
mount or recipient is needed. Choose a dedicated folder since a grant covers
the folder and its contents. The host registers it with Files. This desktop
remembers its ID and label for this fleet. The host path stays out of app
records, invitations and grants. Only a later sharing decision gives access.
A recipient can let AMS map it when the app opens or connect manually.

Use **+ Add service** or **+ Add app** to add available services or installed
standalone companion apps. Each section takes up to four rows. **Remove**
takes that row out of the draft and leaves existing shares, folders, apps
and mounts alone. In **Settings → Apps → Edit connections**, the owner can change which resources
fill the saved slots. Add or remove slots and companions while creating
the app. A template can also provide the complete interface.

1. Pick **Shared checklist**, **Service connection** or **Chat room**.
   Try a **Shared checklist**. Name it, choose **Next**, then select **Use the main window when open**
   if you want it in the main content area on desktop. Choose **Review app**.
   Items sync automatically inside the current fleet.
   Check **Open after creating** and choose **Create & open**. To save it for
   later, leave the box unchecked and choose **Create app**.
2. Add an item. See its open count under **Notifications → Needs attention**.
   Choose **Add widget** in the Home menu to pin the checklist itself or
   add **Recent** for a list of the items you last opened.
3. Open the same checklist on another updated device in the same fleet.
   Checking off one row leaves concurrent edits to other rows intact.
4. Hold the checklist icon on Home. Choose **Run their own**, select a fleet and send
   the invitation. The recipient reviews it and gets an empty list.

Outside a fleet the library is local. Joining a fleet selects a different
library. To transfer an app definition, export a copy before changing fleets.
Removing a tile keeps its saved items. Reinstalling the same ID can reveal
them again. Removal never revokes existing service grants.

## Device setup and access

Sharing and existing fleet authority determine which services and folders
are available. An invitation can point to them. Only an explicit sender
action in Sharing or **Grant & send** adds access. Existing external
management covers eligible owners and managers in that direction. Managing
someone else gives them no reciprocal rights.

**Settings → Apps** lets you decide what opening an icon does on this device.
Choose a trusted installed program on the computer that runs it. When you
launch it, choose whether Home should launch it directly next time. Service
ports and drive mappings are opt-in and other programs can use them. To close
an existing mapping, disconnect it in Services or Files & drives.

A new icon, title or version preserves compatible setup. A new destination
or changed launch actions require setting up automation again. Changing the
program, sender or installation requires a fresh selection. AMS checks the
executable fingerprint on launch. Native programs run under your OS account.

A page runs in an isolated frame with its own local saves. An app room carries
only app messages after participants join and confirm. A shared checklist
syncs through the fleet channel. None receives fleet keys or a general device
API. Old name requests are ignored. Review the sender and source of an update
because the new version can read that installation’s saved data.

### Share a built-in shortcut

In Chat, select the sharing button and choose **App**. On a phone, you can
also choose **Share app** from the paperclip. Choose a built-in app or
**Settings** and a destination, then **Send to Chat**. The recipient opens
that screen on their own device. A Remote control shortcut opens their
computer list. Starting a connection or granting access is a separate step.
Older clients show the shortcut as text. An installed user app uses its
usual invitation and setup review.

## Share in Chat

Right-click an app on Home, or touch and hold it and release without moving.
Choose **Share app** from the menu.
You can also choose **Share** on an app widget or in App Library, or start in
a conversation with **Share app in Chat**. Select a fleet and check the preview.
Choose **Use mine** to connect them to your service or **Run their own** to
send the setup without your service or drive bindings. For a standalone website,
the copy still points to the same web address. For a desktop program, the
recipient needs their own installation. AMS sends no executable.

The arrow on a Home icon shows which of its connections are shared.
Blue points in, purple points out and green means both directions. Tapping
the arrow opens the app. Choose **Shared connections** from its menu to
see the fleets, devices and resources and open the matching entry in Sharing.
A shared resource can power several apps. A badge tells you about those
permissions, even if only one part of the setup is shared.
It doesn't tell you who installed an app. Sending an independent copy leaves
the badges unchanged. Add the **App sharing** widget to filter apps by direction.

**Open at** defaults to the app home. For apps that
declare routes, choose one and supply an optional item ID to send the
app and destination together. The invitation includes the definition,
declared endpoints and resource IDs. Everyone in the chat can read it.
Only public apps can be forwarded or sent to a group.

**Grant & send** is available for a verified fleet chat on a native client.
Review the fleet, source device, service and folder. Turn on **Give [fleet]
access** to add just the listed resources. The grant
covers the entire service or folder for the receiving fleet, even when
the invitation points to one item. Existing permissions stay in place.
Use **Send invitation only** to skip changes. Group messages, copies,
forwarded messages and clipboard invitations never change sharing by
themselves. Use Sharing for individual changes or to revoke access.

AMS saves the requested changes once per host before sending. A failed
host confirmation stops the send. Hosts and Chat commit independently.
If a later step fails, check Sharing for access already granted. Retrying
uses the current shares. Deleting the message or uninstalling the app
does not revoke them.

On receipt, **Review app** opens one install window with the destination,
readiness and local setup options. Installing leaves the app closed.
Automatic mappings start off. Every launch rechecks the
resource. Turn off automatic mapping under **Settings → Apps** to stop future
remapping. Disconnect existing mappings separately.

Choosing **Open** on the completed install carries the destination into that session. Normal
launcher opens still go home. A matching installation offers **Open
destination** immediately. If the definition or bindings differ, AMS
keeps the current installation and offers **Open app settings**.
A plain link to a missing app offers **Get app**. Supply a matching
file or invitation to resume that link. Older clients that cannot read
the optional `link` field need a plain invitation and a separate link.

Declare up to eight lowercase link names. Enter a stable app ID if the
program creates its own links. A public app can copy or send a link using
one of those names and an optional item ID. For example,
`ams://app/studio.clock/cue/break` resolves the installed `studio.clock`
definition and its `cue` route. The route starts with a letter and accepts
lowercase letters, digits, hyphens and underscores up to 32 characters.
Item IDs accept ASCII letters, digits, hyphens and underscores up to 80
characters. No query, external destination, file path or command arguments
are accepted. Treat the item as untrusted input even after user review.

Chat uses ordinary message delivery. An app cannot read history, enumerate
recipients or send on its own. A link never installs a missing app. The
recipient chooses whether to install. Native programs always require an
explicit launch.

## Share a service

Expose the intended service in **Home → Tools → Services** first, or open
**Services** wherever you’ve placed it. In **Create app**,
choose **Browser app**, **Desktop program** or **Service connection**.
Name it, choose **Next**, then select your fleet service. Choose
**Review now** and then **Create & share**.

| Choice | Recipient gets | What stays with the sender |
| --- | --- | --- |
| Use mine | A hosted app or a client configured for your service | The server and its data |
| Run their own | An independent definition. Choose a replacement service in App settings | Any original binding, grants and saved content |
| Join me | A self-contained app and a destination for the current room | Fleet identity, files, services and device access |

A server invitation identifies the host and TCP service. It contains no
credential. You can grant the service from the Chat review above or use
**Manage service access** on desktop to edit the source and site separately.
Review the recipient, previous grants and the **whole service** before saving. Sharing a site can expose
every operation that site offers. Use a dedicated service with its own
authorization for narrower access. The recipient must also have a working
AMS connection and current permission. The host must remain available.

Recipients review the definition before installation. AMS checks current access when opening the service. In the Service connection template, draft text only leaves the editor when the user
copies it elsewhere. The browser supports its existing HTTP preview. Port
mapping requires a capable native client. Remove a mapping in Services and
revoke access in Sharing. The local draft remains available. A public hosted
reference or client invitation can be forwarded from its tile without granting
the next recipient any access.

An optional folder uses its own host and ID. **Review folder share** opens
the folder grant separately. For standalone clients, **Use mine**
can include just that reference. A copy strips both references. Incoming
shares require current host access. Check the exact target before connecting.
Opening or mapping a share is a separate action. The app never receives the
folder path from AMS. Revoke provider grants in Sharing and remove any OS
mappings separately.

## Where a web app opens

See [Opening AMS apps on a phone](PHONE-APPS.md) for the current browser
and native paths, fallback choices and planned compatibility tests.

A ready web client fills the content area. **Back** leaves the app even
after following links inside it. **App controls** holds the service,
Files, settings and Chat actions. A desktop app can still request a
separate AMS window.

**Refresh** in the window header refreshes AMS and reloads the embedded
app at the address AMS opened, including any Chat link. Links followed
inside the sandbox and unsaved page changes may be lost. For a page
delivered through a fleet service, AMS requests a fresh copy from the host.

Self-contained apps reload from their installed HTML or package with
their saved local progress. AMS keeps the multiplayer connection open.
State held only in the page’s memory can be lost. **Refresh** from Home
applies to all open AMS windows, including other AMS tabs in the same
browser profile. Refresh inside an app affects only its own window.

AMS embeds the page in a sandboxed frame with scripts enabled and no
AMS bridge, same-origin access, form submission, popups or top navigation.
A website can still make its own network requests. Sites that refuse
framing or require browser sign-in may show a blank page. Use **Browser ↗**
to open the original destination, or set **Open in external browser** in
Create or this device’s app settings. With that preference, opening a ready
app goes straight to the browser. Native Linux and Android use the system
browser because their webviews cannot reliably distinguish iframe IPC.

A reachable website uses its own APIs and WebSockets. For a **Live web
app** on a fleet service, serve assets, API calls and WebSocket upgrades
from that same service where possible. It must accept the mapped address
and the browser's request origin. For a separate backend, consider
routing requests through the app's own server with its own authorization.
**+ Add service** prepares an independent local port. AMS does not inject
addresses into a website or forward arbitrary browser requests.

Browser-only AMS cannot map private ports. For an approved HTTP service,
it can read a self-contained page over its existing service connection.
Return HTTP 200 at `GET /`, UTF-8 `text/html`, and `X-AMS-App` matching
the definition ID. The entire response must fit in 256 KiB. AMS rejects
redirects, attachment and frame restrictions, and any CSP other than the
[example’s inline-only policy](../gui/examples/studio-clock/server.mjs).
It applies that policy to the isolated page even if the header is absent.
The header opts the page in, without authenticating its author. A service
that needs more requests, a local address or external browsing needs a
native mapping.

## Prepare DaVinci Resolve for a studio

For local use, install the [Resolve Studio example](../gui/examples/Resolve-Studio.amsapp)
and choose **Settings → Apps → Resolve Studio → Edit connections** to select the real hosts, services and shares.
The file installs a private copy. To invite another fleet, create the
original in the builder using the steps below. The example includes no
device IDs, project data, credentials, executable or paths.

1. Choose **Create**. Keep **Private**, name it *Resolve Studio* and select
   **Desktop program**. Choose **Next → Fleet service**, select the
   project database and enter *DaVinci Resolve* as the program name.
   In **Connect**, add the render queue as a second service. Under
   **Folders to map** add Source footage and Shared assets. To include
   a destination for renders, add another drive, browse the studio host
   and choose an empty Renders folder.
2. Add a required Project notes checklist and an optional Studio Chat room.
   To offer them in Create, first add these standalone apps to your library.
   In **Launch**, choose **Open the program or website** under **After setup**. Include instructions about which
   shared library to select and where to find media.
3. Choose **Review app** and **Create & share**. Leave **Use mine** selected
   and choose the recipient’s fleet. Check the list of services and folders.
   Turn on **Give [fleet] access** and choose
   **Grant & send** to grant the listed access and send one invitation.
   This can give the recipient's fleet access outside this app. Check the
   existing permissions on your shares before sending.
4. The recipient chooses **Review app** in Chat. Check the service and drive
   names, hosts and companion apps. Choose whether to install Studio Chat.
   Select automatic service and drive mapping to connect on launch, or use
   **Connect services and drives** from the app. Mapped resources are available
   to other programs on this computer.
5. Install the app, then choose **Open**. After **Ready to launch** appears, expand
   **Connections and apps** to check drive letters or install an optional app. Choose the trusted local program on first use, then
   press **Launch DaVinci Resolve**. AMS rechecks the selected file before
   starting it. In Resolve, select the shared project library and check the
   media paths. Standard Resolve installations may need those connections
   configured by hand. AMS does not install Resolve, log in, change project
   settings, relink media or submit a render.

The status reflects AMS mappings, share availability and companion installs.
It cannot verify a database login, media compatibility or application health.
An existing local shared folder needs no second mount. Remote drives need
desktop AMS. To disconnect, remove existing mappings from Services or Files
and manage provider access in Sharing. Withdrawing an app decision stops
further use by AMS and leaves other users of the mapping undisturbed.

## Try a real service

1. Run `node gui/examples/studio-clock/server.mjs` on a development computer.
   It serves a countdown at `http://127.0.0.1:5489/`. It has no login or
   sensitive data. In **Services**, expose only this listener if you want
   other devices to use it. Stop the example with Ctrl+C.
2. Choose **Create app → Browser app**. Name it Studio clock, choose
   **Next → Fleet service** and select that service. Choose **Self-contained
   page**. Jump to **Launch** and expand **Open specific items
   from Chat**, enter `cue` under **Chat links** and
   `studio.clock` under **App ID for links**. Alternatively, install
   [Studio-clock.amsapp](../gui/examples/studio-clock/Studio-clock.amsapp)
   and select the service under **Settings → Apps → Studio clock → Edit connections**. The sample describes both
   clients to exercise the picker. Only the web client is supplied.
3. Open Studio clock and map the service
   if needed. Choose **Break**, then **Start**. Timers run independently.
4. In the clock’s **App controls** menu, choose **cue**, enter `break` and choose
   **Share app at this link**. Select the recipient’s fleet chat and
   review the service. You can also start in Chat and use **Open at**.
5. On the receiving device choose **Review app**. Check the access choices
   and install the app. Choose **Open** to start Studio clock at the five-minute
   Break timer. **Back** goes to the conversation. **Open destination**
   on the same card opens Break again.

## Related guides

**[Home, widgets and settings](HOME.md)**<br>
<a name="saved-layouts"></a>[Saved layouts](HOME.md#saved-layouts) ·
<a name="sync-a-page-across-layouts"></a>[Sync a page across layouts](HOME.md#sync-a-page-across-layouts) ·
<a name="security"></a>[Security](HOME.md#security) ·
<a name="quick-access-widgets"></a>[Quick access widgets](HOME.md#quick-access-widgets) ·
<a name="app-order-groups-and-backgrounds"></a>[App order, groups and backgrounds](HOME.md#app-order-groups-and-backgrounds) ·
<a name="when-devices-reconnect-or-change-fleets"></a>[When devices reconnect or change fleets](HOME.md#when-devices-reconnect-or-change-fleets)

**[App definitions and the CLI](APP-REFERENCE.md)**<br>
<a name="manage-apps-from-a-terminal"></a>[Manage apps from a terminal](APP-REFERENCE.md#manage-apps-from-a-terminal) ·
<a name="what-a-developer-can-specify"></a>[What a developer can specify](APP-REFERENCE.md#what-a-developer-can-specify) ·
<a name="write-a-definition"></a>[Write a definition](APP-REFERENCE.md#write-a-definition) ·
<a name="web-app-snapshots"></a>[Web app snapshots](APP-REFERENCE.md#web-app-snapshots) ·
<a name="private-app-files-and-databases"></a>[Private app files and databases](APP-REFERENCE.md#private-app-files-and-databases) ·
<a name="connected-applications"></a>[Connected applications](APP-REFERENCE.md#connected-applications) ·
<a name="implementation-and-verification"></a>[Implementation and verification](APP-REFERENCE.md#implementation-and-verification)

**[Multiplayer games, Chat and voice](GAMES.md)**<br>
<a name="connections"></a>[Connections](GAMES.md#connections) ·
<a name="chat-and-voice-in-live-games"></a>[Chat and voice in live games](GAMES.md#chat-and-voice-in-live-games) ·
<a name="custom-chat-and-character-bubbles"></a>[Custom chat and character bubbles](GAMES.md#custom-chat-and-character-bubbles) ·
<a name="proximity-voice-and-teams"></a>[Proximity voice and teams](GAMES.md#proximity-voice-and-teams) ·
<a name="drive-a-live-room-from-the-cli"></a>[Drive a live room from the CLI](GAMES.md#drive-a-live-room-from-the-cli) ·
<a name="drop-in-play"></a>[Drop-in play](GAMES.md#drop-in-play) ·
<a name="page-integration"></a>[Page integration](GAMES.md#page-integration) ·
<a name="finding-other-players"></a>[Finding other players](GAMES.md#finding-other-players)

# Opening AMS apps on a phone

The first question is **where the client runs**. For a studio review page,
the phone can show the interface while the studio computer talks to the
database and reads media. An editor running Resolve on a workstation needs
a different set of connections. Both should be able to start from the same
Chat destination.

## A phone icon for a single app

Someone can play **High Tide** without owning or joining an AMS fleet.
The browser build includes a separate installation at `play/high-tide/`.
Serve that directory intact over HTTPS alongside `app/`. Keep its address
stable. Its own manifest, artwork and start URL open the game directly.
It never starts the AMS workspace or asks for a device name.

1. Open the published game link in the phone browser. For an existing AMS
   player, **Share app → Copy phone link** provides the public address.
2. Choose **Add to Home Screen**. On iPhone, use Safari's Share menu, select
   **Add to Home Screen**, keep **Open as Web App** on and tap **Add**.
   On Android use the install prompt or the browser's install menu.
3. Open **High Tide** from its own icon. After the first online load and
   cache installation, try a solo round offline. No fleet setup is required.
4. To play with someone, choose **Host** and send a room link, enter the
   current number or choose **Find a match**. Each person confirms the
   request. A room link fills in the number. The icon always starts at the
   game, so it continues to work after that room ends.

The player uses a temporary peer identity for multiplayer. It has no sign-in,
fleet key, device registration or background requirement for the main AMS app.
The page runs in the same sandbox as it does inside AMS. Its service worker
only handles the static files for this installation. Browser storage can be
cleared and phones can suspend a background match. Keep both players in the
foreground. Test installation on actual phones when releasing a build.

Only **public** page definitions support a phone link. Anyone with that URL
can load the page. Never put private data in the package. A service launcher
such as Davinci Client still needs its real connections and access checks.

See [Package a phone app](../gui/examples/ecosystem/README.md#package-a-phone-app)
to host another original game or utility on its own HTTPS origin.

## Available paths in this branch

The [phone web app](MOBILE.md) is the current distribution path. The native
iOS and Android builds are in development. A narrow desktop preview does
not establish that a feature works on either phone OS.

| Client | Connection | Boundary |
| --- | --- | --- |
| Public page installed directly | Open the page from its own Home Screen icon and optionally connect to a temporary room. | No AMS device enrollment, service bindings or access to the fleet. |
| Phone browser or Home Screen web app | Open a website, a built-in app, or a [self-contained page](APPS.md#where-a-web-app-opens) from one approved HTTP service over the mesh. | The service page is a single response up to 256 KiB. Its script can work locally. It cannot fetch a second resource. There is no TCP listener or OS drive mount. |
| Native AMS on iOS or Android | The embedded node can request the same loopback-only TCP mapping as desktop. Each permitted service gets its actual allocated port. | Treat this as a foreground capability until tested on devices. Native Android currently opens web content in the system browser for isolation, which backgrounds AMS. |
| Separate mobile app | An existing HTTPS destination can be opened through the browser. A client that accepts a host and port may be able to use a native mapping while AMS runs. | A link alone does not keep a tunnel alive. AMS cannot start a desktop executable or supply desktop drive letters here. |
| Desktop app viewed from a phone | Use an already authorized Remote Control session to operate the workstation. | This is separate access to the computer. An app invitation never gives remote control. |

The shared [launch path](../gui/src/app-preparation.ts) asks for a mapping
with automatic restore off. Both native shells [forward that choice](../gui/src-tauri/src/site_mapping.rs)
to the node. The node [listens on 127.0.0.1](../node/src/mesh.rs) and can
choose a different port if the preferred one is busy. Other local programs
may reach that listener. A temporary mapping can remain active until
disconnected. It is a separate decision from the duration of app access.

## Make the choice while building

In **Source**, choose **Web address** when the phone can reach the site and its
own API and WebSocket endpoints. For a **Fleet service**, **Live web app**
assumes ongoing requests. Private live services require local connectivity.
Choose **Self-contained page** only for one approved HTTP response. The
builder shows the matching header. Recheck it after changing the Chat app ID.

In **Connect**, each required extra service needs a separate port. To support
browsers, the app server can handle its own additional connections. AMS does
not give arbitrary web pages access to those ports. Required drive mappings
need a computer. A Files shortcut lets people find a folder without mapping it.
Under **Device requirements** in Source, mark a computer requirement or state
necessary hardware. The hardware note is for the user to check.

## Proposed work, in order

1. **Extend the builder’s device summary to handoff.** Create already
   updates the requirements as the author makes choices. Extend that
   explanation to recipient actions. Use a declared web alternative when it
   really works here. Keep mandatory dependencies mandatory. If the only
   client needs desktop software, offer to save the app for the fleet and
   show which computer can open it. A future **Continue on computer**
   action should carry the original app ID and validated destination.
   Require confirmation and fresh access checks there. Never silently
   launch software or authorize remote control.
2. **Give a private web app a second request.** Start with a working
   Review page at `cut/42` and a server operation to refresh its status.
   Reuse the [browser service route](../gui/src/browser/browser-sites.ts)
   and the isolated frame. Let the author name operations on approved
   services. AMS selects the host, port, method and allowed resource.
   Begin with bounded read-only responses. Keep redirects, cookies,
   credentials, arbitrary network requests and native IPC out. Bind the
   channel to the exact frame, installation, service and current grant.
   Close it on navigation, replacement, expiry, revocation or loss of the
   original host. Keep the database and media folder with the service.
   Add writes, file selection and streaming only with explicit scopes.
3. **Prove native foreground use.** Test real iPhone and Android builds
   against two services, an occupied port and a revoked share. Exercise
   Back, screen lock, app switching and a Wi-Fi to cellular change.
   Revalidate on resume. Display a reconnect action when necessary.
   Check the actual HTTP response, origin and TLS certificate. Keep TLS
   validation intact. Evaluate a separate, unprivileged Android webview
   for inline content before relying on an external browser.
4. **Support clients outside AMS only where needed.** For software we
   control, embed a scoped connection in the client or provide an
   authenticated HTTPS interface on the host. A general web app may need
   a dedicated origin for its assets, cookies and WebSockets. Publishing a
   new Internet endpoint requires a separate owner decision. For existing
   TCP clients that must outlive AMS, evaluate an opt-in routed VPN to a
   fleet gateway. Scope routes and enforce service grants on the host.
   Test existing VPN conflicts, battery, reconnect and immediate revocation
   before choosing this as a product feature.

### Platform constraints

- Normal web apps do not have the direct socket API Chrome documents for
  [Isolated Web Apps](https://developer.chrome.com/docs/iwa/direct-sockets).
- iOS can [suspend an app after it leaves the foreground](https://developer.apple.com/documentation/uikit/extending-your-app-s-background-execution-time).
  Apple [rules out hosting a local listener in a packet tunnel provider](https://developer.apple.com/documentation/technotes/tn3120-expected-use-cases-for-network-extension-packet-tunnel-providers).
  A real routed tunnel is a different architecture. Its
  [per-app mode requires managed devices on iOS](https://developer.apple.com/documentation/technotes/tn3134-network-extension-provider-deployment).
- Android supports [VPN services and app allowlists](https://developer.android.com/develop/connectivity/vpn).
  A user or profile can have one active VPN service. A proposed VPN must
  explain the impact on another VPN before requesting permission.

## First acceptance test

Share an invitation for cut 42. On the phone, review access once, land on
that cut, see a status change from the studio and return to Chat. Verify
that no port opened on the phone, no media folder or database grant was
needed and revocation stops further reads. On the editor’s desktop,
verify the same destination using the approved desktop resources.
The first milestone is status and metadata. Video playback, editing and
automatic Resolve project selection each need separate integration tests.

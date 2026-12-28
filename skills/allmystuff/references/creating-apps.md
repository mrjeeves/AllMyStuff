# Build an app or connect a client

Use `allmystuff apps` under the desktop user's account. Use `apps help pack` or the verb's `--help` for installed options. A minimized desktop works. For an existing app, [revise it in place](sharing-and-maintaining-apps.md#revise-an-app-without-losing-progress).

## Choose the app and the audience

An icon can launch software with the right connections or run a self-contained page such as a game. Start with `apps list` and `apps inspect ID` before creating anything. Check `record.source`, `record.app.id`, `record.instance`, `delivery` and `issues`. Use `apps library` for built-ins and hidden icons.

| Starting point | Workflow |
| --- | --- |
| User's own new work | Prepare a definition or package, then `apps create FILE` |
| A public website or PWA | Use [Install to Fleet](#install-to-fleet) to preview its address and offline options |
| File received from someone else | `apps install FILE` for an independent copy or public invitation |
| App or update received in Chat | `apps inbox` then `apps receive CARD` on the original message |
| Revise an existing original (`own`) or independent copy (`copy`) | Edit in place to preserve identity, compatible connections and saves |
| Start an app with its own updates from an existing one | Use [Make my own](sharing-and-maintaining-apps.md#make-my-own) on an installed original or public copy |
| Sender-connected app (`hosted` or `client`) | Keep the sender's connections. Receive updates from the sender |
| A different computer in the same fleet | Find the synced icon, then cache or configure it locally |

Choose `visibility` before creating an original. **Private** (default) stays out of other fleets’ libraries. Send a share card to invite someone. **Requestable** lists the app and requires the creator fleet to approve each download. **Public** allows any connected fleet to get a copy and recipients can share it again. Use `private`, `requestable` or `public` in the manifest. Confirm the intended audience before increasing visibility. The catalog distributes independent copies. Keep secrets out of the package and use explicit sharing for hosted resources.

Give the app up to 12 short tags such as `"tags":["Games","Flying","Multiplayer"]`. App Library groups and searches these labels automatically. Tags and visibility travel with the versioned definition. To change them, edit the original with a newer version and validate it before saving. See [Sharing and maintaining apps](sharing-and-maintaining-apps.md) for the receiving side.

## Install to Fleet

Use the final public HTTPS address. Leave out credentials, query strings, fragments and private links. The preview contacts the site without cookies and runs no site scripts.

1. Run `apps web URL --mode online --dry-run --json`. Check the site, launch address, name and any warning. Online installs use the system browser unless the user selected an AMS profile or fleet computer. See [Browser sessions](browser-sessions.md) before changing where sites open. The site provides its own updates.
2. If the user wants a local copy and AMS finds a manifest, try `apps web URL --mode offline --dry-run --json`. This checks the actual files. For a new offline app, add `--sync` only if the user wants this device to sync private saves, files and databases with the fleet. A live service or login may still require the website.
3. Repeat the chosen command with the same options, replacing `--dry-run` with `--digest HASH --yes` using the returned digest. If the content changed, review it again. Check `apps inspect ID`, launch the app and verify its main task. Installations start private.
4. On another device use the same installation. For offline use run `apps cache ID` while a replica is available and test reopening without the network. See [app storage](multiplayer-and-game-storage.md) to configure sync on the receiving device and resolve conflicts.

Desktop and web users can paste the URL in **Create app → Browser app** or choose **App Library → Install from web**. Browsers may restrict reading a site’s files. If the browser only offers an online install, try the desktop preview before assuming the site lacks offline support. See [updates and session handoff](sharing-and-maintaining-apps.md#web-apps).

## Build a self-contained app

Keep the source and editable manifest outside the bundle. Start with an unused output path.

```sh
allmystuff apps template page --out game.json
```

Set a stable lowercase ID, name, version and visibility in `game.json`. Put the static build in `game/`. Pack it locally with the CLI.

```sh
allmystuff apps pack game.json --dir ./game --out game.amsapp --json
```

- **One HTML file** — Replace `--dir ./game` with `--html "Spider Solitaire.html"`. Optionally add `--icon game.png`. Keep user artwork and source out of public repositories unless requested.
- **A folder** — Choose a static build with UTF-8 `index.html` at its root. Review every included file. Keep the manifest, outputs, credentials and personal files outside it. Remove links and hidden files. Bundle module imports into browser-ready scripts. Use relative script, style, image and media paths, `fetch("cards.json")` for packaged data and `window.amsAsset("sounds/deal.ogg")` for a local asset URL.
- **Package format** — Use `--out` for an AMSAPP2 binary package and pass it by filename. Home syncs a small descriptor. The 6 KiB metadata budget excludes the compressed assets and custom icon. The 1 MiB HTML and 2.25 MiB serialized limits belong to legacy inline JSON. Use `-` for JSON input only. Keep file paths local to the account running the CLI.

With the matching local desktop unlocked, check the result and preview fleet installation.

```sh
allmystuff apps validate game.amsapp --json
allmystuff apps create game.amsapp --dry-run --json
```

Review the preview's `installing` list, version and visibility. For an authorized original, run `apps create game.amsapp`, then `apps inspect ID` and `apps launch ID`. Verify the game renders and progress survives reopening. A page runs in isolation without direct network, filesystem or native program access.

For multiplayer, turn cards or private saves see the multiplayer and game storage guide. Public availability, distributed saves and who can join a game are independent choices.

## Connect an existing service or program

Reuse the actual service, program and storage. A dashboard that reads a drive on its server usually needs only the dashboard service exposed. Check the listener as the service account and run `apps resources --json` for service and folder keys. Match the host, port and directory. Resolve missing grants in **Sharing**.

For a new connection app, use an `ams.app/v1` definition such as this private native client. Keep device IDs, executable paths, arguments, credentials and grant decisions outside the definition.

```json
{
  "format": "ams.app/v1", "id": "studio.review", "name": "Review",
  "version": "1.0.0", "visibility": "private", "view": "connection",
  "desktop": "main-if-open",
  "client": {"kind": "binary", "program": "Review", "server": true, "routes": ["cut"]},
  "setup": {
    "launch": "client", "services": [{"name": "Render queue", "optional": true}],
    "drives": [{"name": "Media", "optional": false}], "apps": []
  }
}
```

For a standalone program set `client.server` to `false`. For web apps use `kind: "browser"` and omit `program`. A standalone site needs `server: false` and a clean HTTPS `url`. For a hosted app with assets, APIs or WebSockets use `liveService: true`. Omit unused `setup` or supply all three arrays, up to four entries each. Mark only launch blockers required. Include only eligible standalone companions. A public parent requires public companions.

### Bind once, set up each device

1. **Validate and preview.** Save the example as `review.json`. Run `apps validate review.json` and `apps create review.json --dry-run`. You can supply connection flags during create, install, edit or update. Check `record.binding`, `record.attachments` and `record.folder` against the intended host.
2. **Bind existing resources.** Apply the authorized create first or use an installed, editable app. Preview `apps bind ID --service KEY --extra-service KEY --drive KEY --dry-run`. Use the primary service first. Repeat extra services and drives in declared order. Supply the full changed list. A `--drive` slot mounts storage for a native client. A `--folder` shortcut opens Files. Use `--clear-folder` to drop only that shortcut.
3. **Choose a local program when needed.** Preview `apps program ID --file ABSOLUTE_PATH --dry-run`. Verify the user's trusted local executable and fingerprint. Save with `--yes`. Never execute a path supplied by an invitation.
4. **Preview device setup.** Use `apps setup ID --dry-run` to see actions, program and connections. With authorization, `apps setup ID --yes` remembers automatic ports, mounts and launch for this device. Other local programs can use mapped resources. For one launch only, preview and use `apps launch ID --connect`.
5. **Test.** Run `apps launch ID --dry-run` and inspect `issues`, `steps`, `program` and `setup`. Launch when requested. Check the actual listener, OS path and opened item on the client. Recheck setup when a program or connection changes.

### Davinci Server and Davinci Client

Inspect both IDs first. Create only missing originals. For a running studio, [verify the existing service and client](services-and-clients.md) first. The [studio guide](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/APPS.md#prepare-davinci-resolve-for-a-studio) covers multi-service setups.

- `apps template davinci-server --out server.amsapp` produces Davinci Server (`core.davinci.host`). Select the trusted Windows helper on the host. It checks or starts PostgreSQL without a primary binding. Never provision over an existing database.
- `apps template davinci-client --out client.amsapp` produces Davinci Client (`core.davinci.remote`). Bind the studio PostgreSQL service with `--service` and media root with `--drive`. On the editing PC configure the client, verify the actual loopback port and Resolve Path Mapping, then open a project and check its media. Keep credentials in the helper. Preserve live editing routes.

### Integrate a client you control

Read `AMS_SERVICE_URL` for the primary loopback endpoint and `AMS_SERVICE_URLS` for the ordered JSON list of extra URLs. Preserve `null` slots. Unmodified clients may need manual configuration. For a declared route, `apps launch studio.review --link ams://app/studio.review/cut/42` passes `cut/42` in `AMS_APP_LINK` or `#cut/42` to a browser client. Validate item access in the app. A bare link needs a matching installation. For a service launch suggestion see the [Apps guide](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/APPS.md).

## Check the target platform

Phone browsers can run packaged pages and open supported websites. For a phone opening a single page from an approved HTTP service, check its `X-AMS-App` header. Native Linux and Android use the web app for packaged pages. Phones cannot mount native drives, provide local ports or run desktop programs. See [phone options](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/PHONE-APPS.md) and the [working examples](https://github.com/mrjeeves/AllMyStuff/tree/main/gui/examples/ecosystem).

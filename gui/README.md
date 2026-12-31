# AllMyStuff GUI

The desktop, native mobile shells, and [web app](BROWSER.md) share Svelte 5
components. Start in the UI for a change to layout or interaction. For a change
to device behavior, follow the command to the host that handles it.

## Layout

| Area | Where to start |
| --- | --- |
| Navigation, tasks, and settings | [App shell](src/ui/App.svelte), [task pages](src/ui/tasks/), [settings panel](src/ui/SettingsPanel.svelte) |
| Device graph and permissions | [Graph](src/ui/Graph.svelte), [node drawer](src/ui/NodeDrawer.svelte), [routing rules](src/catalog.ts) |
| Remote control and terminal | [Console](src/ui/Console.svelte), [touch input](src/console-touch.ts), [terminal](src/ui/Terminal.svelte) |
| Files and drives | [Workspace](src/ui/FilesWorkspace.svelte), [remote file browser](src/ui/Files.svelte) |
| Chat and media | [Conversations](src/ui/tasks/ChatTask.svelte), [gallery](src/ui/tasks/ChatGallery.svelte), [shared media state](src/chat-media.svelte.ts) |
| Support | [Support workspace](src/ui/SupportWorkspace.svelte), [Toolbox](src/ui/ToolboxWindow.svelte) |
| Shared state and commands | [App store](src/store.svelte.ts), [backend interface](src/tauri.ts) |
| Platform hosts | [Desktop shell](src-tauri/src/main.rs), [node](../node/), [browser runtime](src/browser-app.svelte.ts), [mobile engine](mobile/src/engine.rs) |

## Develop

From the repository root, use the same entry points as CI:

```sh
just dev          # full desktop app with hot reload
just gui-check    # front-end tests, types, and production build
just gui-build    # installable desktop bundle
```

From this directory, run `pnpm test` for the tests in `src/*.test.mjs`,
`pnpm check` for Svelte and TypeScript diagnostics, and `pnpm build` for
the production frontend. New test files matching this pattern run in CI
automatically.

Desktop installers include both command tools and the node. For a direct
`pnpm tauri build`, run `just desktop-tools` from the repository root first.
For a cross-build, build all three binaries with the same `--target` as Tauri.

On Windows, `just gui-build` also stages Microsoft's signed runtime installer
and builds the supported NSIS bundle. When invoking Tauri directly, first run
`scripts/download-windows-runtime.ps1 -Destination gui/src-tauri/windows/vc_redist.x64.exe`
from the repository root, then use `pnpm tauri build --bundles nsis` in `gui`.

The front-end is the part that builds anywhere. The Tauri backend links the
system webview, so building the desktop app on Linux needs `libgtk-3-dev` and
`libwebkit2gtk-4.1-dev`; macOS and Windows use their built-in webviews. The
mobile shell's builds are documented in [docs/MOBILE.md](../docs/MOBILE.md).

## Browser app, demo and native shells

- **Local UI demo.** Open the plain `pnpm dev` URL in a browser to use the
  sample graph without connecting real devices. Use this for layout work.
- **Web app.** Follow the [browser build guide](BROWSER.md), then run
  `pnpm --dir gui run build:browser` from the repository root. The build
  includes the installable shell and both WebAssembly modules. Use it to
  test real browser identities, connections, files, and Chat.
- **Desktop.** The Tauri shell connects to the local node over its control
  socket. Remote sessions can open in separate OS windows.
- **Native mobile.** The [mobile shell](../docs/MOBILE.md) embeds the node
  and mesh runtime. It presents remote sessions inside the app and uses touch
  controls.

## Backend events

The backend pumps the engine's event stream out as `allmystuff://…` Tauri
events (and `cec://…` for Support) and tracks connection state under
`allmystuff://subscription` (query `mesh_subscription_state` after
registering the listener to avoid the fire-and-forget race, following the MyOwnMesh
GUI pattern). On desktop that pump crosses the node socket; on mobile the
engine's `UiSink` emits straight onto the webview bus. Same events, same
names, either way.

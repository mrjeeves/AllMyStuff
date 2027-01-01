# Co-Editing with Yjs

Use this adapter to make a packaged page editable on several open fleet devices.
It has no server component. Yjs is a development dependency of the AMS test
suite. Apps bundle it themselves. The desktop and web shells use the same
[frame protocol](../../../docs/APP-REFERENCE.md#co-editing-on-the-same-fleet).

## Try it

Start in the GUI directory after installing the pinned dependencies with pnpm.

```sh
node --experimental-strip-types --test src/co-edit*.test.mjs
```

Copy `live.js`, `model.js`, `ui.js`, `ui.css` and the license into your app's
source. Use `yjs@13.6.33` and bundle the JavaScript and CSS into your page.
Keep all applicable dependency notices. The page needs a `<main></main>`
element before its script. Use the normal [packaging workflow](../../../docs/APP-REFERENCE.md)
with a bundled multiplayer page and `dropIn` enabled. Older hosts can use
replica files and explicit rooms. The live fleet bridge and device bookmarks
require an updated AMS host on both devices.

```js
import {start, $} from "./ui.js"
import "./ui.css"

start({
  name: "Scratchpad",
  mark: "M3 3h18v18H3z",
  initial: {page: 1},
  mount({state, nav}) {
    $("#content").innerHTML =
      '<button>Next page</button><textarea aria-label="Text"></textarea>'
    const field = $("textarea")
    const page = () => nav.current()?.page === 2 ? 2 : 1
    const text = () => state.text("page-" + page())
    function render() {
      const value = text().read()
      if (field.value !== value) field.value = value
    }
    field.oninput = () => text().write(field.value)
    $("#content button").onclick = () => nav.go({page: 3 - page()})
    state.watch(render)
    return {render}
  }
})
```

Open the same installed package on two devices and type. Switch pages.
Turn **Follow** off on the second device, pick another page there, then
toggle it on and off again. The second device should alternate between
the shared page and its own bookmark. Both devices keep editing the same
content in either mode.

## Model and boundaries

- Use `state.text(key)` for simple inputs, `state.map(key)` for keyed fields,
  `state.list(key)` for ordered records and `state.change(fn)` for a synchronous
  transaction. `state.watch(fn)` returns an unsubscribe function. For rich
  text, bind the editor to a shared fragment on the supplied `doc`.
- Use `nav.go(position)` and `nav.current()` for navigation. The header owns
  the Follow control and stores independent navigation on this device.
  Handle missing or deleted destinations in your renderer.
- Mounts may return a `close()` hook to remove listeners and timers. The
  shell removes model subscriptions when it changes workspaces.
- Joining a guest session requires a choice. A mount can return `share(newDoc)`
  to prepare a local snapshot as the prompt opens. Copy only the selected
  item's visible data synchronously and return its title for confirmation.
  Leave the document empty when nothing is selected. If Follow moves to
  another item during confirmation, the choice still refers to the snapshot.
  Only **Share current item** sends it. **Join workspace** starts empty.
  Never send the private document
  or its operation history into a room. A room mount also receives
  `saveCopy(fn)` for an explicit user action that imports a result.
- Replicas use one file per writer. A legacy host lacks the stable writer
  ID and uses one file per launch. Updates are batched and sent in chunks
  with periodic state-vector repair. This adapter is for modest documents.
  One update larger than 1.5 MiB exceeds the live transport limit. Store large
  assets separately. Validate application values and permissions independently
  of CRDT conflict resolution.

The user can turn file sync off while the page is open. Live updates then
stop. Reopen after turning it back on. Joining a guest room remains a
separate user choice.

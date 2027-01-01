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
with a bundled multiplayer page, `dropIn` enabled and the **Co-Editing**
manifest tag. The tag selects simultaneous launch before the app runs.
The adapter starts the live channel after launch. Older hosts can use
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

## Buttons and Enter in AMS

The sandbox blocks native form submission. A simple form's `submit`
listener can work in a standalone browser test and never run inside AMS.
Use `localForm` for a single-action form. It validates fields and handles
clicks and Enter locally. It leaves multiline inputs and input method
composition alone. Keep Escape shortcuts on the input.

```js
import {localForm} from "./ui.js"

// <form><input required aria-label="Task"><button>Add</button></form>
const form = document.querySelector("form")
localForm(form, () => {
  addTask(form.querySelector("input").value)
  form.reset()
})
```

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
  Only **Share current item** sends a copy. **Join workspace** starts empty.
  Never send the private document
  or its operation history into a room. A room mount also receives
  `saveCopy(fn)` for an explicit user action that imports a result.
- For edits that should flow back to the original, return `linkItem` from
  `share` after preparing the selected item. **Edit together** connects
  the two documents only after confirmation. Keep the source and destination
  IDs fixed. Select fields explicitly, validate every value, and stop if
  either item disappears. The link lasts while the hosting app is in the room.
  Content changes persist to the host fleet. Use a separate map for private
  fields, and never link navigation, access settings or document history.

```js
import {linkItem, mapValue, plainText} from "./model.js"

function share(room) {
  const id = selectedId
  if (!titles.has(id)) return
  const item = room.getMap("item")
  item.set("title", titles.get(id))
  return linkItem(titles.get(id), doc, room, {
    exists: () => titles.has(id) && item.has("title"),
    fields: [[mapValue(titles, id), mapValue(item, "title"), plainText(120)]]
  })
}
```

## Persistence

- Replicas use one file per writer. A legacy host lacks the stable writer
  ID and uses one file per launch. Updates are batched and sent in chunks
  with periodic state-vector repair. This adapter is for modest documents.
  One update larger than 1.5 MiB exceeds the live transport limit. Store large
  assets separately. Validate application values and permissions independently
  of CRDT conflict resolution.

The user can turn file sync off while the page is open. Live updates then
stop. Reopen after turning it back on. Joining a guest room remains a
separate user choice.

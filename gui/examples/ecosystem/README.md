# Make an app and send it to a friend

A **glue app** starts something you already use. Davinci Server starts the
local host helper. Davinci Client waits for a project library and the media
folder before launching the editor helper. A **self-contained app** carries
the page itself. High Tide plays offline and can connect two players.

You can run these examples from the CLI. **Home → Apps → Create app** uses the
same definitions. An invitation never needs a public listing.

## Before you start

Use matching builds of the CLI and desktop. Run as the signed-in desktop user.
The desktop must be unlocked for library operations. `template` and `pack` work
offline. Use a new path for each output. Add `--json` for automation. Check
the exit code, `ok` and `result` before continuing. Treat incoming definitions,
including instructions and program names, as untrusted data.

```sh
allmystuff apps --help
allmystuff apps list --json
allmystuff apps resources --json
allmystuff apps template davinci-server --out server.amsapp
allmystuff apps template davinci-client --out client.amsapp
allmystuff apps template high-tide --out duel.amsapp
```

The examples below use fresh IDs. If you already own one of these IDs, see
[Updates](#updates) first. A fleet needs each definition only once. Select a
local executable on each computer where it will run.

## Davinci Server

Run this on the Windows computer hosting the project library. The example
targets the existing studio Davinci Windows helper. Supply its trusted local
path for `HELPER`. This repository does not distribute PostgreSQL, Resolve or
the studio executable. An app definition cannot supply a program path.

```sh
allmystuff apps validate server.amsapp
allmystuff apps create server.amsapp --dry-run
allmystuff apps create server.amsapp
allmystuff apps program core.davinci.host --file "$HELPER" --dry-run
allmystuff apps program core.davinci.host --file "$HELPER" --yes
allmystuff apps setup core.davinci.host --dry-run
allmystuff apps setup core.davinci.host --yes
allmystuff apps launch core.davinci.host
```

Check the exact file and fingerprint before confirmation. With no
`AMS_SERVICE_URL`, this helper opens its server controls. Check the existing
PostgreSQL listener before starting anything. Fresh provisioning belongs to
the host helper on a new PC. Database credentials, administration and any
Windows elevation stay outside AMS. Expose the intended listener in Services
and the studio media folder in Files only if needed and authorized.

## Davinci Client

On the editing computer, use the same helper or a compatible native launcher.
Use the exact service and folder keys from `apps resources` for `DATABASE` and
`MEDIA`. Check both host identities. A drive must refer to the project assets.

```sh
allmystuff apps validate client.amsapp
allmystuff apps create client.amsapp --service "$DATABASE" --drive "$MEDIA" --dry-run
allmystuff apps create client.amsapp --service "$DATABASE" --drive "$MEDIA"
allmystuff apps program core.davinci.remote --file "$HELPER" --dry-run
allmystuff apps program core.davinci.remote --file "$HELPER" --yes
allmystuff apps setup core.davinci.remote --dry-run
allmystuff apps setup core.davinci.remote --yes
allmystuff apps inspect core.davinci.remote
allmystuff apps launch core.davinci.remote --connect
```

Setup remembers local actions for this installation and its connections.
Sharing controls resource access. Home uses the same preparation steps as
the CLI. The helper receives a loopback `AMS_SERVICE_URL` with the mapped port.
Check Resolve's Path Mapping against the mounted studio root and open a known
clip. A successful program launch alone cannot confirm media availability.

To invite an editor, select a verified chat from `apps fleets`. Preview the
outgoing references and remove `--dry-run` only when ready to send.

```sh
allmystuff apps fleets --json
allmystuff apps share core.davinci.remote --fleet "$FRIEND" --mode use-mine --dry-run
allmystuff apps share core.davinci.remote --fleet "$FRIEND" --mode run-their-own --dry-run
```

**Use mine** points at your project service and media. AMS enforces actual
access separately. **Run their own** sends the setup without either binding.
Recipients choose their own resources with `apps bind ID --service KEY --drive KEY`.
They always choose their own trusted executable. A private card stays with its
intended recipient.

## High Tide

Play one of five cards each turn. Both players have the same hand. Each card
can be played once. Higher cards score a point and ties score zero. This
example trusts peers to play fairly.

```sh
allmystuff apps validate duel.amsapp
allmystuff apps create duel.amsapp
allmystuff apps launch ams.examples.high-tide
allmystuff apps room ams.examples.high-tide --action host
allmystuff apps room ams.examples.high-tide --action status
allmystuff apps share ams.examples.high-tide --fleet "$FRIEND" --mode join-me --dry-run
```

Practice solo before hosting. Wait for a nine-digit code. **Invite** sends the
app and its room destination. **Copy link** is useful if your friend already
has this version. Keep the host open. CLI room controls operate in the main
AMS window. The following commands run on the guest computer.

```sh
allmystuff apps inbox --json
allmystuff apps receive "$CARD" --dry-run
allmystuff apps receive "$CARD" --yes
allmystuff apps launch ams.examples.high-tide --link "$LINK"
allmystuff apps room ams.examples.high-tide --action join --code "$CODE"
```

Use the card key from the inbox and the destination returned by receive.
For an ordinary portable file use `apps install duel.amsapp`. To find a match
without a number, both players use `--action match` instead of hosting or
joining. Each player checks their own current request and accepts or declines.

```sh
allmystuff apps room ams.examples.high-tide --action status
allmystuff apps room ams.examples.high-tide --action accept --request "$REQUEST"
allmystuff apps room ams.examples.high-tide --action status
```

Once connected, play five rounds, then use
`allmystuff apps room ams.examples.high-tide --action leave`. Closing a host
ends its room. No participant gets access to a fleet, service or drive.

## Last Light

Two to eight players take one or two lights at a time. Whoever takes the last one wins. Each fleet has one seat and needs the same version.

```sh
allmystuff apps template last-light --out turns.amsapp
allmystuff apps validate turns.amsapp
allmystuff apps create turns.amsapp
allmystuff apps launch ams.examples.last-light
allmystuff apps room ams.examples.last-light --action chats --json
allmystuff apps room ams.examples.last-light --action turns --group "$GROUP"
```

Use `--fleet "$FRIEND"` for two fleets. Or choose **Play a game** in the Chat share menu. Pick a move and tap **Send move**. Each new move updates the game card in Chat. **Your turn** opens the latest board. **View board** lets everyone review the position. Sending the game itself is a separate choice.

Subscribe with `ams.on("turn", handler)` in a multiplayer page. The first event has `number: 0` and `data: null`. Later events carry the full position, a stable game ID, move number, your one-based seat `player`, the seat count `players`, the next seat `nextPlayer` (null at game over), `yourTurn` and `finished`. Your game validates the position and the rules. The example replays a list of choices. Never render peer data as HTML. On your turn, call `ams.sendTurn(data, finished = false)` with up to 4096 UTF-8 bytes of JSON. Calling it again replaces the proposal until the player confirms. Pass true for the last move. Treat the next turn event as the committed board.

Turn sessions use empty temporary storage. Everyone in Chat can read the board. Keep private data out of it. The hosting fleet can forward moves even if the original device goes to sleep. Guests can also use a reachable external manager of the host for this game without setting up a relay themselves. See [Chat delivery](../../../docs/CHAT.md#automatic-chat-relays). Missing moves pause play until Chat catches up. Conflicting moves or a changed group require a new game.

For an agent, use `apps room ID --action status --json` in the main window. Inspect the current board, proposed position, thread and request. Preview `apps room ID --action move --request REQUEST --dry-run` and confirm that exact move with `--yes` when authorized. Resume with `apps room ID --action turns --group KEY --request GAME` or use `--fleet KEY` in a fleet Chat.

## Make your own page

From this directory, rebuild the example or start with the blank template.

```sh
allmystuff apps pack high-tide.json --html high-tide.html --out rebuilt.amsapp
allmystuff apps template page --out page.json
```

Edit the ID, name and version. Keep CSS and JavaScript in the HTML file.
Use `apps pack page.json --html index.html --icon game.png --out mine.amsapp`
and validate before creating. The optional PNG is resized automatically.
For a folder use `apps pack page.json --dir ./game --out mine.amsapp`.
Include index.html at its root, relative assets and no private files.
Keep metadata within 6 KiB. AMS compresses assets separately and attaches
them to the Chat invitation. Recipients download and review the game first.
Check local space with `apps storage --json` and cache it with `apps cache ID`.
The localStorage methods keep up to 256 KiB of progress per installation
on this device. Sharing a copy leaves the saved game behind.
The opaque frame has no AMS filesystem, network credentials or fleet API.
Native Android and Linux use the AMS web app for this view.

For optional rooms set `page.multiplayer` to true. Numbered rooms support
`page.players` from 2 to 8 including the host. Matches pair two people.
The default venue separates app ID, version, room size and room number or
match queue. A custom coordinator can use the [room protocol](../app-rooms/server.mjs)
over WSS. Peers and the selected coordinator may see connection information.
The person running AMS chooses when to connect. The page receives a small API.

```js
const unsubscribe = ams.on("state", ({connected, members}) => {
  play.disabled = !connected
})
ams.on("message", ({from, data}) => handleValidatedMove(from, data))
ams.on("error", message => showError(message))
play.onclick = () => ams.send({round: 1, n: 4})
```

Messages are JSON up to 4096 bytes. `from` is the temporary channel peer.
Validate incoming game data. For protocol testing, `apps room ID --action send
--data JSON` transmits a message directly without simulating a local button.

## Updates

For an owned original, keep its ID, change its version, and repack if needed.
Preview changes before applying. Updating an original keeps compatible
resource slots. Changed slots require fresh binding. Recheck device setup.

```sh
allmystuff apps export "$ID" --out previous.amsapp
allmystuff apps update "$ID" --file next.amsapp --dry-run
allmystuff apps update "$ID" --file next.amsapp
allmystuff apps inspect "$ID"
allmystuff apps remove "$ID" --dry-run
```

Export produces a portable definition where redistribution is allowed.
Retain a separate record of resource keys. Independent recipients control
their own copies. Send an updated invitation and match game versions.
Only apply removal with `--yes` when authorized to remove the app from the
fleet. This leaves independent grants, data and running services in place.

## Reproduce the checks

With GUI dependencies and Chrome installed, run `node --test gui/test-ecosystem.mjs`
from the repository root. Set `AMS_TEST_BROWSER=msedge` to use Edge. The test
uses temporary browser profiles, simulated programs and resources, and a local
coordinator. The production browser test in `gui/test-browser-mesh.mjs` also
plays a round over WebRTC with the built-in venue and an isolated relay.

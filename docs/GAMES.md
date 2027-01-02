# Multiplayer games, Chat and voice

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

[Play together](#play-together) · [Moving a game](#moving-a-game) · [Reconnect or join mid-game](#drop-in-play) · [Find players](#finding-other-players) · [Voice and Chat APIs](#chat-and-voice-in-live-games) · [Room commands](#drive-a-live-room-from-the-cli)

## Play together

If the AMS buttons cover your game’s toolbar, drag either group up or down.
AMS remembers each side on this device. Game authors can [suggest starting
positions](APP-REFERENCE.md#edge-controls).

In a friend’s fleet Chat, open the share menu, choose **Play a game** and
pick an installed multiplayer game. Or open **Play together** in the game
and choose a friend. Online friends appear first. Use **More friends** to
search longer lists. Games with both live messages and turns offer **Play
now** and **Play by turns**. Turn games send their first card when you
confirm a move.

For a group, choose **Play a game** in Chat and pick a game that supports
turns. One fleet has one seat across all its devices. The host goes first.
The card shows **Your turn** for the next fleet and **View board** for
everyone else. Use [Last Light](../gui/examples/ecosystem/README.md#last-light)
for a complete example with two to eight players.

Use `apps room ID --action chats --json` to choose a group, then
`apps room ID --action turns --group KEY`. For a single friend, use
`--fleet KEY`. Add `--request GAME` to resume. Check `--action status`
for the position, seat and proposed move. Preview with `--action move
--request REQUEST --dry-run` and confirm that request with `--yes`.

The host fleet can [relay moves](CHAT.md#fleet-hosted-turns) for every
player. A guest needs no relay of their own. When nobody can reach a
relay or the next player, the move waits in Chat.

A live invite opens a private room and sends the game to that Chat. Choose
**Join game** or **Decline**. Review a missing game or an update first.
Two-player games start once connected. For larger built-in rooms with a lobby, the host
can invite more people and select **Start game** once everyone is ready.
The game cannot send or receive live moves while waiting in the lobby.

For a direct invite, AMS checks the exact game, room and temporary session
identities through an existing encrypted Chat connection. Only the invited
fleet and the original inviting device can complete that check. An invitation
can admit one player this way within ten minutes. The friends see each
other’s Chat names. The page and public discovery service never receive
the address book or fleet IDs. If the check fails, a manual request still
needs approval. Treat it as an unknown player. Declining dismisses the
card for this session and tells the host when reachable.

```sh
allmystuff apps list --json
allmystuff apps fleets --json
allmystuff apps room ID --action invite --fleet KEY --dry-run --json
allmystuff apps room ID --action invite --fleet KEY --yes
allmystuff apps room ID --action status --json
```

The CLI uses the running game or opens it with its normal window preference.
Repeat the invite for
another friend and use `--action start` for a waiting lobby. On receipt,
find the card with `apps inbox`. Check `apps receive CARD --dry-run` and
install or update if needed. Preview `apps room ID --action join --request
CARD --dry-run`, then confirm with `--yes`. Use `decline` in place of
`join` to dismiss an invitation without installing the game.

## Moving a game

Keep AMS open and unlocked on the device you’re playing on. Open the
same installation and version on a second fleet device. At **Take control
from …?**, choose **Take control**. Cancel leaves the first game alone.
During startup AMS rechecks the fleet as devices connect. **Open here
without waiting** ends that search and opens normally. It leaves the
other device running.

AMS asks the original game to save, checks that the other device has the
same progress and closes the old copy before starting the new one.
For self-contained games, progress and [app files](APP-REFERENCE.md#private-app-files-and-databases)
sync with your own fleet by default. Check the two switches under
**Settings → Apps → your game** if you previously turned either off.
Games with no app files can move with file sync off. If a game needs
files and sync is off here, turn it on from the transfer prompt and
choose **Take control** again.
Allow time to download large worlds first. Progress includes settings the
game saves with your character. Live inputs and unsaved memory stay on
the original device.

In a built-in drop-in room, hosts and guests keep their player ID, room
and role. Other players briefly see a reconnect. Everyone must have
updated AMS and a working room connection. Voice starts muted. If a
player can’t confirm the move, stay on the first device and retry. Leave
a legacy room, offline two-code game or custom signaling session before
switching devices. For a turn-based game, reopen its card in Chat.

If a device is asleep or unreachable, only previously synced progress
is available. A save conflict needs your choice. If the connection
fails during the final switch, check both devices before starting again.

### Returning after closing a game

A built-in numbered drop-in game can call `window.ams?.rememberRoom?.()`
at startup to offer **Rejoin room** when you open a recent save on
another device. Use **Back** in AMS to finish a checkpoint before closing.
Use **Leave** in the room to leave deliberately and clear the reminder.
Choose **Play solo** on the next launch to dismiss it without reconnecting.

This requires progress sync on both devices, the same fleet installation,
game version and mode, and a room that someone else kept open. The offer
lasts for one hour from the saved checkpoint. Rejoining uses normal
approval and a fresh player ID. The new host stays in charge. Use
**Take control** while both devices are awake to keep the original seat.

AMS stores the room number and session ID with the private save revision
outside the game's storage. No participant credentials travel with the
save. Use the session ID to match a personal in-game position when the
new session event arrives. Continue autosaving regularly in case the OS
suspends the game before the final checkpoint reaches another device.

### Save before moving

Save normally during play. To include the last few seconds of a flight,
for example, register a checkpoint handler in the game.

```js
ams.on("checkpoint", async () => {
  localStorage.setItem("flight", JSON.stringify(currentFlight()));
  await savePendingWorldFiles();
});
```

Replace the example functions with your game’s snapshot and file writes.
Restore those saves on launch. AMS waits up to 6.5 seconds for handlers.
Reject the promise if saving fails. If there’s no handler, AMS dispatches
a `pagehide` event with `persisted` set to true for synchronous saves.
It sends `pageshow` if that move is cancelled. Use the handler for
asynchronous writes. Use the [session events](#drop-in-play) to resend
the current world when a link returns.

### Resume after taking control

On desktop and web, `window.ams.launchReason` is available before the
game's first script runs. It is `"handoff"` on the receiving launch after
AMS verifies the save and the previous device releases the game. A regular
open or refresh gets `"open"`. Older versions of AMS omit this property.

```js
const takingControl = window.ams?.launchReason === "handoff";
await loadWorld();
if (takingControl && hasPlayableSave()) {
  continueGame();
} else {
  showTitle();
}
```

Use your existing Continue logic once, after loading the save. Keep
normal title and recovery behavior for missing or incompatible saves.
Leave this flag out of saved progress. For multiplayer, use the existing
session events to restore the player in the same room. Avoid starting a
second flight if a room update already started one.

## Drop-in play

For a game that can accept new players at any time, choose **Let friends
join during play** under **Enable multiplayer rooms** or set
`page.multiplayer: true` and `page.dropIn: true`. Set `page.players` to the
total capacity including the host (2–8). Use the built-in coordinator.
Ship a new game version and update AMS on every player’s device first.

An invitation from **Play together** opens the room in the running game.
Keep playing while friends join. There is no **Start game** step. Chat
invitations, room links, room QR codes and typed room numbers use this
mode. **Play nearby** and **Find a match** also get session events and
link repair, with two seats and no reusable number. Two-code offline QR
pairing stays on the original two-player API and requires a new scan
after disconnecting. CLI `apps list` shows `dropIn`, and room status
includes the same `session` as the page for an open drop-in game.

The host can leave. The first remaining player in admission order takes
over the room number and the group keeps playing. AMS retries broken
links independently. After roughly a minute without a link or signaling
from the host, other players can take over. A long network split can leave
separate groups. Rejoin the desired host if that happens. **Reconnect**
remembers the last number for an hour on this device, scoped to this
installation and game version. It requests a new
seat with a fresh identity and requires approval. When everyone leaves,
the room ends.

### Page integration

`ams.on("session", handler)` delivers the current roster and updates.
Expect repeated events. The fields are

- `id`, an opaque session ID that survives handoff.
- `me` and `host`, anonymous player IDs. `epoch` starts at zero and increases
  on host changes. A repaired link keeps its player ID.
- `players`, an array of `{id, connected}` including you. Match peer IDs to
  `ams.on("message", ({from,data}) => …)`. AMS supplies `from`.
- `phase`, one of `solo`, `waiting`, `live`, `reconnecting`. Without a
  drop-in room the IDs are null and the list is empty. During repair,
  other players can stay connected. Use individual flags to tell who.

Use `ams.send(data)` to broadcast and `ams.sendTo(id, data)` for a single
connected peer. Each message is JSON up to 4096 UTF-8 bytes. A busy or
disconnected link can miss a send. Handle `error` and retry missing
snapshots. Register your receive handler before asking for the world.

On first connection, reconnection, or host change, request the latest
shared world from the host. The host should also offer the current state
to newly connected peers. Include the session ID, epoch and an increasing
revision in updates. Accept world snapshots only from the current host,
validate every field and ignore stale messages. A newly promoted host
continues from the latest accepted state. Keep personal quests, character
data and private storage local. AMS carries the messages. Each game defines
its own shared state, spawn rules and recovery behavior.

## Finding other players

For public discovery, choose **Play nearby** or **Find a match**. Text
rooms use **Go Online**. Choose **Play** beside a player using the same
app and mode. Packaged games also match the version and player limit.
Temporary names keep players private. **Go offline** stops searching.

- **Local network** means the desktop app saw a player through the LAN
  bridge. **Possibly nearby** is a hint from MyOwnMesh. People using the
  same public address can be far apart. Other players appear as **Online**.
  A player reachable in multiple ways appears once.
- **More ways to connect** in games or **Private room** in text rooms
  lets you host, join by number or scan an invitation without appearing
  in public matchmaking. Closing the host ends the room.

Built-in rooms use a separate temporary MyOwnMesh identity. Signaling
and WebRTC use the standard MyOwnMesh services. No separate address
lookup, server setup or fleet membership is needed. Apps with a custom
coordinator use its matching queue when you go online.

For offline play, choose **Play offline**. On native devices you can use
**Local network only** with an AMS computer running on the LAN. This
keeps matchmaking and the connection local. For pairing without a bridge,
use QR on the web or in the native app.
Choose **Create offline QR** on one device and **Join offline** on the
other. The guest scans the invitation, then the host scans the reply.
The codes carry the information needed for a direct WebRTC connection.
Keep them private. Both devices need camera access and a network that
allows direct traffic. This works with the internet disconnected if both
devices have already installed the app.

For an online numbered room, show the QR beside the room number and
choose **Scan room QR code** on the other device. A guest can also choose
**Reconnect** in the same tab for up to an hour after connecting.
Host approval still applies. Built-in online rooms can switch to public
relays if the primary venue goes away. An open data channel can continue
to carry game traffic during an outage.

WebRTC data channels carry text.
In sparse topologies, peers forward messages. Participants can read
everything and may learn network addresses. A number helps people meet without verifying their identities. No history, media, terminal or Support access is
provided. Only join a room when you trust the participants.

For a custom coordinator, add `"signal": "ws://127.0.0.1:8787"` to the
example and run `node examples/app-rooms/server.mjs` in the GUI directory
for a local test with two profiles. The reference coordinator keeps an
in-memory queue and limits rooms to eight. For remote use supply a trusted
WSS host on port 443 that speaks `ams-room-v1`. Custom rooms can use
`"stun": "stun:stun.example.org:3478"`. Review the operator and network
policy separately. Restrictive networks can prevent a connection.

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
  "network": {
    "supported": ["hubs", "ring", "full_mesh"],
    "preferred": "hubs"
  }
}
```

A single supported mode is required. With multiple choices, **Settings → Apps**
changes the default for the fleet’s next sessions. Preferences must be in the
supported set. Settings never change the fleet topology. Room participants
must use the same app ID, signaling endpoint and mode.

- **Hub** connects each guest to the room creator.
- **Ring** connects each participant to up to two neighbors in either direction.
- **Full Mesh** connects each pair.

## Chat and voice in live games

Open **Game chat** beside **Play together**. Every multiplayer page gets
the same controls in the desktop and web apps. Chat works in a lobby
and during play. Pick **Everyone**, a player for a private message, or
**Team** when the game supplies teams. Private messages travel only on
that player's link. AMS keeps the last 100 messages in memory, clears
them on leaving and never posts them into fleet Chat. Players running
older versions of AMS can keep playing without the extra channels.

Choose **Join voice** to listen, then **Hold to talk** or **Unmute** to
speak. The edge microphone button stays visible while joined. **Players**
shows who is speaking. Mute silences one player locally. Block stops
room chat and audio with that player in both directions. Game moves
continue. A rejoining player with a new room ID needs a new decision.

A new player joining, switching audience, hiding the page, refreshing
the game or losing all peer links mutes the microphone. Leaving the room
or locking AMS ends voice. A browser or OS can ask for permission when
you first speak. Keep the game in the foreground. Turn cards use their
existing Chat thread and do not open a live microphone.

### Custom chat and character bubbles

The built-in overlay works without an integration. Use the following
API for messages authored by the game. The game can read those messages.
AMS labels them **Game** in the overlay. Text entered in the AMS overlay
stays outside the game. Keep the microphone, audio samples, real device
names and fleet contacts outside the page too.

```js
let roster
ams.on("social", state => {
  roster = state
  for (const player of state?.players ?? []) {
    showSpeaker(player.id, player.speaking)
  }
})
ams.on("chat", ({from, text, to}) => {
  const bubble = characterBubble(from)
  if (bubble) bubble.textContent = text
})
ams.on("error", showError)

// Call from your own send controls after connecting.
function say(text, target) {
  if (roster?.me) ams.social.send(text, target)
}
```

Omit the target for a room message. Pass one player ID or the string
`"team"` for a narrower audience. Messages allow 500 UTF-16 code units
and up to eight sends per second per local room. The sender receives
a local echo. Each chat event includes a local sequence number `seq`,
`game: true`, `from`, `text` and optional `to`. Always render untrusted
text with a text node. Regular `ams.send` data stays on the gameplay
channel and cannot generate an AMS chat event.

The social event reports `null` outside a live room. While connected,
it contains `me`, `joined` (voice), `speaking` and remote `players`
with `id`, `ready` (chat), `voice` and `speaking`. Match these IDs to
the senders of game messages. A repaired link keeps its player ID.
On older clients check for `ams.social` before subscribing.

### Proximity voice and teams

Every client supplies its own view of the world. Update as players move,
and refresh at least once a second while stationary. Use the same units
for radius and positions. Set the third coordinate to zero in a 2D game.

```js
function updateVoices(world) {
  if (!roster?.me) return
  const local = world.get(roster.me)
  if (!local) return ams.social.setScene(null)
  ams.social.setScene({
    team: local.team,
    position: [local.x, local.y, local.z],
    radius: 25,
    players: roster.players.flatMap(({id}) => {
      const peer = world.get(id)
      return peer ? [{id, team: peer.team, position: [peer.x, peer.y, peer.z]}] : []
    })
  })
}
```

The player selects **Whole room**, **Nearby** or **Team** in AMS.
The game cannot unmute, select an audience or capture audio. Team names
and positions stay local to the integration. Supply teams alone for
team play or positions and a positive radius for proximity. Positions
fade linearly to silence at the radius. Each side applies its own limit.
A listener's broader setting cannot override the speaker's narrower
one. Missing players, clearing the scene with `null` or five seconds
without a fresh scene stop routed audio. No automatic switch to room
voice occurs. The game supplies these groups, so use an explicit private
recipient for sensitive text.

AMS uses separate reliable chat and unordered, non-retransmitted voice
data channels on each existing game connection. Voice uses the AMS call
worklet with 20 ms mono PCM packets at 24 kHz, about 384 kbit/s per
listening peer before overhead. A congested voice channel drops late
packets. There is no extra signaling server, call invitation or fleet grant.

### Drive a live room from the CLI

An agent can drive a game in Home or its own desktop window. Use
`allmystuff apps room ID --action show` to display **Play together**.
Inspect `allmystuff apps room ID --action
status --json` for named players, their temporary IDs and the `social`
snapshot. If `decision` is `recent-room`, choose `--action rejoin` to ask
to return or `--action solo` to play alone. Other decisions may require
choosing a save or moving a session. Refreshing the window keeps its live
room and refreshes the embedded game. Game code handles restoring its own
board. For each change below, review the preview and replace
`--dry-run` with `--yes` only for the intended action and audience.

```sh
allmystuff apps room ID --action messages --json
allmystuff apps room ID --action chat --data "Ready?" --request PLAYER --dry-run
allmystuff apps room ID --action game-chat --data "Hello" --dry-run
allmystuff apps room ID --action voice --mode join --dry-run
allmystuff apps room ID --action voice --mode nearby --dry-run
allmystuff apps room ID --action voice --mode unmute --dry-run
allmystuff apps room ID --action player --request PLAYER --mode mute --dry-run
allmystuff apps room ID --action scene --data '{"team":"red","players":[]}' --dry-run
```

For a bounded transmission from a muted mic use `--action voice --mode talk --data 5` with the same preview and confirmation. Choose 1–30 seconds. The timer includes any wait for microphone permission.

Use `voice` with `mute` or `leave` to stop sending, and `room` or
`team` to change audience. Use `player` with `unmute`, `block` or
`unblock` for one player. To test game integration, `scene` takes the
same local object as `setScene`. For game-visible text use `game-chat`.
For ordinary overlay text use `chat`. Both accept `--request team`.

For local checkpoints, shared saves and larger worlds, see [App storage](APP-REFERENCE.md#private-app-files-and-databases).
For turn delivery through another computer, see [Fleet-hosted turns](CHAT.md#fleet-hosted-turns).

# Chat security and compatibility

For messages, attachments, notifications, and calls, see the [Chat user guide](MESSAGES.md#chat).

## Before testing

Use two updated nodes with disposable profiles first. The desktop window and the
Always On service need to run compatible builds. Update every participating
device before relying on delivery. A v1 client, including a browser that only
speaks the older protocol, cannot exchange persistent messages with v2. Calls,
in-call chat and Support sessions use separate protocols.

On first use the node upgrades its local Chat database. **Back up the closed
profile first** if you need to revert to an older binary. Older builds cannot
open the encrypted archive. Restore the pre-upgrade backup to roll back.
Keep the database and its key together when backing up an upgraded profile.
Losing the key can make local history and the device’s pinned Chat identity
unrecoverable.

## Who can read a message?

A fleet message goes to both fleets. An eligible device in the sending fleet can store
and forward a message. Group members can relay each other’s messages.
Those helpers are participants and can read the content. Intermediate network
relays outside the conversation get encrypted Chat payloads. Timing, volume
and routing information may still be visible.

### Replying through your fleet

**Via your fleet** means this device has a synced mesh conversation and
another device in your fleet can carry a text reply. The reply stays queued
until a device has a verified route to the same fleet. **Queued on fleet**
means a sibling saved a copy. **Delivered** requires a receipt from the other
fleet. The two endpoints do not need to join another mesh or exchange numbers.

Only a signed message handed off by its author gets a forwarding request.
The helper checks its home roster and the destination route, then signs a
one-message attestation with the sending fleet’s existing Chat identity.
The receiver checks the helper’s authenticated route, that fleet signature,
the original device signature and any previously pinned key. This trusts the
sending fleet to identify its own previously unseen devices. It does not
enroll the author, replace a pin or authorize access to resources. The proof
is stripped before storage. Groups, attachments, calls and later edits
do not acquire new relay capabilities. Update the sender, helper and
receiving node before testing this path.

A resource card identifies something on the sending device. It cannot grant
access. **Review sharing** opens the usual permission flow. A recipient
uses the current catalog and existing authorization checks to open a resource.
A Support card includes a Connect Number and still needs normal session approval.

Open **Admin** for Remote Control, Drive, Site and Terminal. Choose **Wallpaper**
to [share a collection or a live wallpaper feed](WALLPAPERS.md#share-in-chat).
You can preview these choices before selecting **Send card**.

## Checking a device

1. Open **Chat → Details → People** and choose **Compare keys** beside the
   device. Have the other person choose your device on their end.
2. Compare every group of digits in person or on a phone call. The comparison
   code covers both device IDs and both devices’ encryption and signing keys.
3. If the codes differ, stop sending sensitive information and investigate
   the device identities. A missing key can mean the device is still connecting
   or running old software. A changed pinned key fails closed. There is no
   automatic trust reset on reinstall.

## Automatic Chat relays

[Direct external managers](external-managers.md#use-a-manager-for-chat-delivery)
join the same automatic pool as fleet computers. With Chat notifications
enabled, each eligible sender gets its own restricted Web Push subscription.
Picking a specific sender affects alerts only. Turning alerts off leaves
Chat and game delivery working.

A signed home computer reports its direct grants. The management gateway
checks the current link and role at handoff and pickup. Normal pending Chat
can travel as copies sealed for the browser. An authenticated Chat connection
to the gateway lets the browser collect them later. The browser verifies
the original computer and applies normal Chat policy to each line.

For new one-to-one messages and moves while that computer sleeps, the gateway
also issues a temporary write-only address tied to the phone and link.
The browser can give a pinned correspondent in an existing conversation
the relay device ID and a sender-specific address over encrypted Chat.
Forwarding that address to a different device does not let it post. Both people need
a route to that relay and prior Chat key introductions. The sender seals
the line for the phone. The gateway sees the sending and receiving devices,
timing and size. The address allows no retrieval, enrollment, pairing or
receipt. The recipient checks the pinned sender and conversation again.
An offline sender or a missing route can delay delivery. The regular outbox
remains authoritative.

### Fleet-hosted turns

In a signed group, each participating fleet takes one seat. Its devices
can forward signed moves to the other members while the starter sleeps.
A guest with no relay can also leave a move for another player on a
reachable external manager of the host fleet. The host can be offline.
Players still need established Chat keys and a path to the same manager.

The host includes a write-only address for the game in its signed move.
The address covers the game ID and exact set of participating device IDs.
A manager sees those IDs, the game ID, timing and sizes. It checks both
endpoints, expiry and the direct management grant. Each copy is sealed
for one recipient. Pickup rechecks the grant and the player verifies the
original author, game and Chat policy. The game cannot address the relay,
read the roster or send a move without confirmation. If a member leaves,
update the group before starting a new game.

A pending guest move can wake the host phone through a subscription it
already paired with that manager. Other players keep their own alert
settings. Playing in the group creates no push subscriptions.

Copies and sender addresses expire after 72 hours. The hosting seat can
issue a fresh game address on its next turn after expiry. Ordinary Chat
remains available if the game address expires or the relay is unavailable.
AMS refreshes routes when the browser reconnects to the management link.
The queue holds at most 64 entries per
mailbox and 1,024 per archive. Copies over 64 KiB stay on the regular
path. A pickup token removes only a cached copy. Ordinary Chat keeps its
own outbox and delivery receipts. See [delivery](../node/src/chat_delivery.rs)
and [bridge checks](../node/src/mesh/management/delivery.rs).

## Protocol for review

- MyOwnMesh first authenticates the route. The existing device identity and
  ordinary mesh fleet discovery proof still use classical signatures. First
  contact relies on that authentication. Chat keys are pinned by device in the
  local fleet context. The ML-DSA-65 introduction signs the device ID and both
  public keys. See [key handling](../node/src/chat_secure.rs).
- Each delivery on `allmystuff/chat/v2` uses HPKE with X-Wing
  (ML-KEM-768 and X25519), HKDF-SHA256 and AES-256-GCM. A separate ML-DSA-65
  signature covers the encrypted packet, sender, destination and network.
  Both the signature and the encryption use the shared MyOwnMesh
  `network_id` of the actual channel. Each device uses its own `config_id`
  only for local routing. When upgrading from 0.5.3, update both ends if
  they saved the same mesh with different local IDs. Keep the existing keys.
  A signed original travels through eligible helpers. A signed change records
  edits, reactions and other updates. Receipts use the same encrypted channel.
  An absent key triggers a key introduction. There is no v1 plaintext retry.
- This design uses long-lived recipient keys. It has no per-message ratchet or
  forward secrecy against later compromise of a device’s Chat secret. Existing
  history imported from older builds has no retroactive proof of authorship.
  Signed home devices are trusted for older archive imports.
- [Group policy](../node/src/chat_groups.rs) binds a group ID, revision,
  owner, member devices and available key fingerprints. The owner signs roster
  changes. Handover proofs carry authority across revisions. Groups allow 128
  devices and up to eight ownership transfers to bound packet size and
  verification cost. A participant needs a route to another member and the
  keys needed to validate the roster. The owner can be offline after setup.
  Leaving and removal propagate when devices sync. Offline members can have
  an older roster. Removal cannot recall previously delivered copies.
- [Attachment fetches](../node/src/chat_stream.rs) use fresh random keys
  inside signed, encrypted requests. AES-GCM authenticates each chunk, its
  order, length metadata and end marker. The receiver checks the file digest.
  Original files, Fleetfiles replicas, downloaded copies, OS previews and
  notification history have their own storage and privacy policies.
- [Local archive](../node/src/chat_vault.rs) uses SQLCipher, including the
  search index, queued messages and drafts saved by the node. The upgrade
  copies rows into a staged database, rebuilds the index, checks integrity,
  then replaces the old file. This cannot erase old backups or disk remnants.
  Windows protects the random key with machine-scoped DPAPI so Always On can
  reopen it. File ACLs remain important. Unix uses a private key file
  (`.secrets/ams-chat.key`, mode 0600 on creation). Access to both files
  on Unix or a compromised endpoint defeats this storage protection.

These changes need independent protocol review and mixed-platform testing.
They do not establish post-quantum authentication across all of AMS, formal
certification, or compliance with a government security profile.

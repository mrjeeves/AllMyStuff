# Share, receive and maintain apps

For requests about a document, score or another item inside an app, use
[live commands](controlling-apps.md). Use this guide for the installation,
its distribution and how it appears on Home.

Run `allmystuff apps` against the target user's open, unlocked AMS desktop. For a Windows Always On terminal, [check the account and command type](devices-and-remote-control.md) first. A successful `--version` only verifies the tool. Never copy an App Library session ticket between accounts.

Check `apps list --json` and `apps inspect ID --json` for origin, instance, version, delivery and issues. An original (`own`) and independent copy (`copy`) are editable. A sender-connected installation (`hosted` or `client`) keeps the sender's connections and receives their updates. On another device in the same fleet find the synced icon and complete local setup instead of installing again.

## Choose a source

For a public website, a signed .amslib or a copied library URL, follow [Domain Libraries](domain-libraries.md). Check `apps inspect ID --json` for `domain` before updating. A website copy remains independent of any Chat sender.

## Browse connected fleets

Use `apps catalog --action preview --json` to check the **Yours** card in Fleet libraries. This reads your local Public and Requestable originals without contacting anyone. Private apps and installed copies stay out. Use `apps library` for all local icons.

Use `apps catalog --json` to browse live fleet libraries. Only reachable fleets with listed originals appear. This uses a direct encrypted AMS connection. Both sides need compatible versions with AMS open and unlocked. Private apps travel only by invitation.

1. Choose the fleet key and exact app ID from the browse result. Preview `apps catalog ID --fleet KEY --action get --dry-run` for public apps or `apps catalog ID --fleet KEY --action request --dry-run` for requestable apps. Replace `--dry-run` with `--yes` for an authorized download or request.
2. Check `apps catalog --action status --json`. Incoming requests and downloads have separate tokens. On the publishing device, preview `apps catalog --action approve --request TOKEN --dry-run` or use `decline`. Verify the fleet, app and version. Confirm only an authorized decision with `--yes`. Approval releases one independent copy. It grants no resource access.
3. On the receiving device, wait for **Ready**. Review `apps catalog --action install --request TOKEN --dry-run`. Verify the source, version and any replacement before using `--yes`. A download alone leaves Home unchanged. Requests expire after ten minutes. If the connection goes away, browse again.

### Handle a notification

A catalog `conflict` means the installed ID belongs to another source. Leave the installation intact. For an intentional switch, open the listing in App Library and choose **Switch** or **Request**. Check both versions and the source. **Switch & keep** exposes saves and documents to the new copy. **Clear & switch** starts fresh across the fleet. The CLI’s normal update command cannot authorize a source switch.

Start with `apps catalog --action alerts --json` for this device's App Library notifications. Use `apps catalog --action status --json` for the live work, including items already visible in App Library and requests with alerts turned off. Check the current fleet, app ID and version before acting. The bell and CLI resolve the same request.

- **Request or ready download** — use the item's `request` token with the decision or install step above. Approval sends a copy. Installation is a separate decision.
- **Failed download** — preview `apps catalog --action retry --request TOKEN --dry-run`. Retrying starts a new transfer and may ask the publisher again. After confirmation use the new token. If the listing changed, browse again.
- **Cancel or discard** — preview `apps catalog --action dismiss --request TOKEN --dry-run` for a download, including a decline. This cancels any transfer still in progress.
- **Updates** — one alert covers the available versions. Use `apps catalog --action updates --json` to review each one. A newer original for **Make my own** appears only in the library and `inspect`.
- **Mark read** — use `apps catalog --action read --request ALERT_ID --dry-run` with the item's `alert` value. This leaves the request pending.

To change only App Library alerts on this device, preview `apps catalog --action alerts --mode off --dry-run` or use `--mode on`. Replace `--dry-run` with `--yes` for an authorized change. This leaves system banners, Chat and other notification choices alone.

## Make my own

Use **Edit app** to keep an installation and its saves. Use **Make my own** when the user wants a second app with independent updates. Start with `apps inspect ID --json`. Check `canMakeMine`. This works on the fleet’s originals and installed public copies. Install an eligible public app through the catalog first if needed. A private or requestable copy or a hosted connection stays under the sender’s sharing rules.

1. Preview `apps make-mine ID --name "My Table" --tags "Cards,Games" --icon game:lagoon --dry-run --json`. Omit tags and icon to inherit them. Use `--publisher` for the new app’s optional public byline. Review the source credit in `record.app.basedOn`, embedded addresses and the intended audience. The new original defaults to Requestable and opens in its own desktop window. Use `--desktop main-if-open` only if requested. Add `--visibility private` or `--visibility public` if requested.
2. Replace `--dry-run` with `--yes` for an authorized creation. Capture **the returned ID**, since the preview ID is temporary. Confirm both entries with `apps list --json`. The new one starts at 1.0.0 as `own`, with separate saves and no inherited bindings or grants. Set up its local resources if needed.
3. Edit, publish or share using the new ID. Use a higher version and keep the credit. Run `apps catalog --json` then `apps inspect NEW_ID --json` to see `newerOriginal` when a newer source version is visible. That version is informational. Updates to the original never replace the new app.

## Send the right invitation

Use `apps fleets --json` for the exact recipient key. Private apps require a verified fleet conversation. Check the installed app's `delivery` options. Preview `apps share ID --fleet KEY --mode MODE --dry-run --json` with one of these modes.

| Recipient should | Mode | What travels |
| --- | --- | --- |
| Use my live service | `use-mine` | The app and the sender's connection references. A native client may still need local setup |
| Install a separate copy | `run-their-own` | The app without my resources or saved progress. The recipient supplies any required connections |
| Join my current game | `join-me` | A **Game invite** card. **Join game** opens the invited room after any required install review. For verified friends use `apps room ID --action invite` in the multiplayer guide |

Check `recipient`, `delivery`, `resources`, `grants`, `link` and any `packageBytes`. Copies and games should have no resource grants. A public forward can include the sender's connection references. **Removing `--dry-run` sends the message immediately.** Send only to the audience the user authorized. Confirm `sent` and check the original conversation before retrying an uncertain send.

Only an explicit request for the **entire recipient fleet** to use the listed resources warrants `--grant` with `use-mine`. Preview with `--grant --dry-run`, verify every addition, then use `--grant --yes`. A link to one item can grant access to the whole service or folder. Desktop Sharing can narrow the resource, but the audience still includes all current and future devices in that fleet. If `managed` indicates that their eligible owners or managers already manage this fleet, send the invitation alone. Managing their fleet grants them no reciprocal access. A failed send can leave grants in place.

## Receive a file or Chat card

- **Chat.** Run `apps inbox --json`. Pass the returned `before` cursor to `apps inbox --before SEQ` for older cards. Match the sender and exact card key, then run `apps receive CARD --dry-run --json`. Review may download a file to Downloads. AMS checks the original message, audience and package. Never reconstruct a private invitation. Once approved use `apps receive CARD --yes --json`.
- **File.** Use `apps validate FILE` and `apps install FILE --dry-run`. Install a new copy without the preview flag. For a replacement add `--yes`. Keep the original source and visibility. Never reclassify another person's work as your own.
- **Verify.** Inspect the installed ID. Receiving an app does not open it. Launch with `--link AMS_LINK` for a returned destination and join a room explicitly. Report delivery, installation and verified use separately.

## Revise an app without losing progress

Inspect the exact ID first. Keep the installation, app type and ID. Increase the version. Back up a portable copy with `apps export ID --out previous.amsapp` when export is allowed. This omits bindings, device settings and saves.

- **Change a name, icon or description.** Save only `result.record.app` from `apps inspect ID --json` as a UTF-8 JSON file. Edit that definition, preserving a packaged page's complete `page.bundle` unchanged. Preview `apps edit ID --file revised.json --dry-run --json`. That descriptor works only for the same installation. For a portable file, use `export`.
- **Change the software.** Rebuild from the source with `apps pack`. Use `apps update ID --file next.amsapp --dry-run` for an original or `apps edit ID --file next.amsapp --dry-run` for an independent copy. Keep a received copy's visibility. For a changed service or drive slot, supply the new bindings in the same save. To replace a Files shortcut with a required drive, add the drive to the definition and use `--clear-folder --drive KEY`. Compare `previous` and `record` before applying.
- **Publish a revision.** A Public or Requestable original appears in the fleet library at its new version. Keep the original sending device online. Send a new card for private apps and hosted connections.
- **Find updates.** Run `apps catalog --action updates --json` on the receiver. Optionally limit the scan with `--fleet KEY`. This matches independent copies by app ID and verified sender, including copies from Chat. Review `availability.from`, `version` and `availability.replacesEdits`. Follow the catalog steps above using `get` or a fresh `request` for this version, then preview `install` with the ready token.
- **Apply a revision.** Check `update.from`, `update.to`, `update.replacesEdits` and `update.senderVerified` on the install preview. Existing Chat senders must match. Older installations may lack a sender record. Flag replaced edits and the new version's ability to read local saves. Never uninstall to bypass a conflict.

Verify one installed row, the same instance, the intended version, compatible bindings and actual saved content. Check launch setup again after changes.

## Home, widgets and offline use

- `apps library --json` returns Home IDs, including `builtin:…`, with `hidden`, `quickLaunch` and `widgets`. Preview `apps widget ID --size small --dry-run` or choose `large`. Apply to add or resize, then check `widgets` in the library. Right-click the icon and choose **Make Widget** for interactive placement.
- For a custom widget, pin the app, open it once on this device and check the large controls. Its live data stays local. Use [live commands](controlling-apps.md) to operate the app directly. To add a widget to an app you build, see [optional host features](creating-apps.md#optional-host-features).
- Web app widgets save new previews in **Fleetfiles → Desktop → Widget snapshots**. Devices using the same Home layout can show them without opening the app. Warn about private content during preview because anyone with folder access can see the JPEG. Use `apps widget ID --snapshot off` to hide the preview, stop capture and clear that device’s cache. Existing Fleetfiles images remain. `--snapshot on` restores the default. Check `widgets[].snapshot` on each device.
- `apps hide ID` hides an icon in the current layout and clears its Quick launch slot. `apps show ID` restores visibility. Layout edits sync. Check linked layouts before changing a shared frame. For an explicitly authorized fleet uninstall, preview `apps remove ID --dry-run` then confirm with `--yes`. Built-ins can be hidden. Removing an installation leaves saved content and separate grants.
- For packaged apps, keep an updated AMS window open on a fleet device holding that version. First launch can fetch it. `apps cache ID --dry-run` reports `cached` for the archive, `ready` for installed files and `partialBytes` for a pending fleet download. `apps cache ID` prepares a cold offline launch. Retry the same version to resume completed ranges. A legacy archive expands once locally. A headless host alone cannot serve the window's cache. For an initial Chat download the sender or a replica must be reachable. Keep a separate source or package backup.
- If an app is already installed but missing on this device, you can reopen the matching package in Chat. With the CLI, preview the original card with `apps receive CARD --dry-run`. If it reports the same app as installed, `apps receive CARD --yes` caches the verified attachment locally and preserves the installation and saves. Confirm with `apps cache ID --dry-run`. A different version still requires update review.
- Run `apps storage --json` before a large install. Add `used` (archives), `partial` (downloads) and `expanded` (installed files) for the footprint. The default 8192 MiB covers archives and transfers together and each expanded app. Respect existing limits. Leave room for both releases and check actual free space. Preview `apps storage --limit-mib 12288 --dry-run` or `apps storage --clean --dry-run`. Compare `freeable` to the space needed. Cleaning removes old versions and partial downloads for this fleet, keeping installed apps and saves. Only apply the requested change with `--yes` and recheck.

## When the user wants the interface

Home's **App Library** manages existing icons, edits and local storage. Use **Create app** or start from a hosted service. Choose **Self-contained app**, **Browser app** or **Desktop program** and review compatibility. Use **Share app** on an icon or **Share app in Chat**. A built-in shortcut opens the recipient's own screen. Use **Open at** for an item. Use **Review app** on the original invitation or **Install app** for a file.

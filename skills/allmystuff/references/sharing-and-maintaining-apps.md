# Share, receive and maintain apps

Run `allmystuff apps` on the unlocked desktop. Check `apps list --json` and `apps inspect ID --json` for origin, instance, version, delivery and issues. An original (`own`) and independent copy (`copy`) are editable. A sender-connected installation (`hosted` or `client`) keeps the sender's connections and receives their updates. On another device in the same fleet find the synced icon and complete local setup instead of installing again.

## Browse connected fleets

Use `apps library` for local icons and `apps catalog --json` to browse live fleet libraries. Only reachable fleets with listed originals appear. This uses a direct encrypted AMS connection. Both sides need compatible versions with AMS open and unlocked. Private apps travel only by invitation.

1. Choose the fleet key and exact app ID from the browse result. Preview `apps catalog ID --fleet KEY --action get --dry-run` for public apps or `apps catalog ID --fleet KEY --action request --dry-run` for requestable apps. Replace `--dry-run` with `--yes` for an authorized download or request.
2. Check `apps catalog --action status --json`. Incoming requests and downloads have separate tokens. On the publishing device, preview `apps catalog --action approve --request TOKEN --dry-run` or use `decline`. Verify the fleet, app and version. Confirm only an authorized decision with `--yes`. Approval releases one independent copy. It grants no resource access.
3. On the receiving device, wait for **Ready**. Review `apps catalog --action install --request TOKEN --dry-run`. Verify the source, version and any replacement before using `--yes`. A download alone leaves Home unchanged. Requests expire after ten minutes. If the connection goes away, browse again.

### Handle a notification

Start with `apps catalog --action alerts --json` for this device's App Library notifications. Use `apps catalog --action status --json` for the live work, including items already visible in App Library and requests with alerts turned off. Check the current fleet, app ID and version before acting. The bell and CLI resolve the same request.

- **Request or ready download** — use the item's `request` token with the decision or install step above. Approval sends a copy. Installation is a separate decision.
- **Failed download** — preview `apps catalog --action retry --request TOKEN --dry-run`. Retrying starts a new transfer and may ask the publisher again. After confirmation use the new token. If the listing changed, browse again.
- **Cancel or discard** — preview `apps catalog --action dismiss --request TOKEN --dry-run` for a download, including a decline. This cancels any transfer still in progress.
- **Updates** — one alert covers the available versions. Use `apps catalog --action updates --json` to review each one. A newer original for **Make my own** appears only in the library and `inspect`.
- **Mark read** — use `apps catalog --action read --request ALERT_ID --dry-run` with the item's `alert` value. This leaves the request pending.

To change only App Library alerts on this device, preview `apps catalog --action alerts --mode off --dry-run` or use `--mode on`. Replace `--dry-run` with `--yes` for an authorized change. This leaves system banners, Chat and other notification choices alone.

## Make my own

Use **Edit app** to keep an installation and its saves. Use **Make my own** when the user wants a second app with independent updates. Start with `apps inspect ID --json`. Check `canMakeMine`. This works on the fleet’s originals and installed public copies. Install an eligible public app through the catalog first if needed. A private or requestable copy or a hosted connection stays under the sender’s sharing rules.

1. Preview `apps make-mine ID --name "My Table" --tags "Cards,Games" --icon game:lagoon --visibility private --dry-run --json`. Omit tags and icon to inherit them. Use `--publisher` for the new app’s optional public byline. Review the source credit in `record.app.basedOn`, embedded addresses and the intended audience. The default is private.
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

## Browser sessions

**Resume a signed-in Chrome window with sound.** Run `apps browser --action status --json`.
Match a device in `desktops` to its name in `devices`. The value `host` means this computer.
Preview `apps browser --action desktop --device HOST --dry-run` and use `--yes` to open the viewer.
The user signs in directly. Never request credentials or copy a browser profile. Any member
of this fleet can take over that same signed-in window. Leave Chrome running when you disconnect.
Closing the last Chrome tab or stopping the session clears this temporary profile.

If no desktop appears, check the host's fleet membership and unlock AMS. Chrome desktop requires
a provisioned Windows x64 computer with WSL 2. The [setup guide](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/APPS.md#sign-in-once-and-resume-chrome-on-your-phone) covers installation and updates.
Check the installation drive with the user before provisioning several GB. On a phone use
**Browser → Chrome desktop**, pick that computer and tap **Sound**. Regular hosted tabs below
use a different profile and cannot resume Chrome desktop.

Use a fleet computer to keep a live page open across devices. For a Home icon see [Install to Fleet](creating-apps.md#install-to-fleet).

1. Run `apps browser --json` on the device where the user wants to browse. Match the computer's name in `devices` to an ID in `hosts`. Use that ID for `HOST` below. To host on this computer use `--device host`. To keep work on this computer alone use `--device local` or choose Private in Browser.
2. Check `apps browser --action tabs --device HOST --json`. To continue, preview `apps browser TAB --action resume --device HOST --dry-run`. To start, preview `apps browser --action new --device HOST --url URL --dry-run`. Use HTTP or HTTPS without credentials, queries or fragments. For changes, replace `--dry-run` with `--yes` after confirming the user's intended action. No setup on the host is required beyond running an unlocked AMS desktop with Edge, Chrome or Chromium.
3. Verify the tab ID on that host. Any device in the same fleet can use the hosted tabs, signed-in accounts and downloads. On a phone open Browser and select the same computer. Let the user sign in directly. Never collect credentials, session cookies or profiles.
4. Use TAB with `--action navigate --url URL`, `--action reload`, `--action back`, `--action forward` or `--action close` and the same host. Navigation may discard work. Leave the tab open to continue elsewhere. **Closing the last hosted tab, quitting AMS on the host or running `apps browser --action stop --yes` there clears the session and unsaved downloads for everyone.** Preview with `apps browser --action stop --dry-run` first.
5. Use `apps browser --action default --device HOST --dry-run` to send future installed website launches to that session. Choose `--device system` to restore the regular browser.

Use `apps browser --action open --dry-run` to open Browser. Local Private tabs are excluded from the CLI. The CLI manages navigation and sessions. It has no page scripting, typing or screen-reading commands.

| Goal | Commands |
| --- | --- |
| Save or find a page | `apps browser --action bookmark --url URL --dry-run`, `apps browser --action bookmarks`, `apps browser ID --action forget --dry-run` |
| Sync addresses | `apps browser --action sync --mode on --dry-run` shares visited addresses across the fleet. Paths can still contain private information. Use `--mode off` to stop new entries, `apps browser --action history` to review and `apps browser --action clear-history --dry-run` to clear fleet history. |
| Open a service | `apps browser --action services`, then `apps browser ID --action service --dry-run` on the computer with the mapping |
| Keep a download | `apps browser --action downloads --device HOST`, then `apps browser ID --action save --device HOST --dry-run` for the host's Fleetfiles Desktop. Check the filename and receiving fleet. |

## Web apps

- **Take a page with you.** For an online installation, use `apps web ID --action save-page --url URL --dry-run` to review a public page on the same site. With permission to replace the fleet’s saved link for that app, apply with `--yes` instead. Use `apps web ID --action open-page --dry-run` or `clear-page` to see the current address. Confirm with `--url URL --yes` only for the exact reviewed page. This transfers a link. The receiving browser must have its own access.

- **Check the original site.** Run `apps web ID --action check --json` for an app installed from the web. Review the launch address, version and changes. For an approved replacement, run `apps web ID --action update --digest HASH --yes` with the reviewed digest. The existing installation keeps its saves. The new code can read them. An offline update starts with website access off.
- **Read live files.** Preview `apps web ID --action network --mode on --dry-run` for the current offline package on this device. The app can disclose data in request paths to its original site. Confirm the origin and the user’s intent before replacing `--dry-run` with `--yes`. Use `off` to revoke access. No browser sign-in accompanies these reads.
- **Continue an online session.** Run `apps web ID --action resume --dry-run`. If available, identify the last computer and explain that this opens its **whole desktop**. With authorization run `apps web ID --action resume --device DEVICE --yes`. Check that the tab is still open. Opening the site locally uses that device’s own profile. Never copy cookies or browser profiles.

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
- Web app widgets can show the last visible page on Home. If the app contains private information, mention that during preview. Add `--snapshot off` to `apps widget ID` to keep the icon and clear any saved image. `--snapshot on` restores the default. Check `widgets[].snapshot` on that device. Only the layout syncs. Open the app in AMS to refresh a supported preview.
- `apps hide ID` hides an icon in the current layout and clears its Quick launch slot. `apps show ID` restores visibility. Layout edits sync. Check linked layouts before changing a shared frame. For an explicitly authorized fleet uninstall, preview `apps remove ID --dry-run` then confirm with `--yes`. Built-ins can be hidden. Removing an installation leaves saved content and separate grants.
- For packaged apps, keep an updated AMS window open on a fleet device holding that version. First launch can fetch it. `apps cache ID --dry-run` checks local availability. `apps cache ID` fetches and verifies it for offline use. A headless host alone cannot serve the window's cache. For an initial Chat download the sender or a replica must be reachable. Keep a separate source or package backup.
- `apps storage --json` reports bytes used by the profile and bytes reclaimable for this fleet. The default 1024 MiB per profile covers total compressed storage and each app's expanded size. Allow room for both versions and check actual free space. Preview `apps storage --limit-mib 2048 --dry-run` or `apps storage --clean --dry-run`. Confirm the requested change with `--yes` and recheck. Cleaning removes unused versions for the current fleet and preserves installed apps and saves.

## When the user wants the interface

Home's **App Library** manages existing icons, edits and local storage. Use **Create app** or start from a hosted service. Choose **Self-contained app**, **Browser app** or **Desktop program** and review compatibility. Use **Share app** on an icon or **Share app in Chat**. A built-in shortcut opens the recipient's own screen. Use **Open at** for an item. Use **Review app** on the original invitation or **Install app** for a file.

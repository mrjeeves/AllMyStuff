# Publish or follow a Domain Library

A library is a signed index of Public packages on one HTTPS site. Saving the index, installing a game, sharing a link and granting resource access are different decisions. The site can see file requests. Never send it fleet identifiers or credentials.

## Choose the workflow

Run `allmystuff apps --help --json` first. The offline publisher uses Node.js 22.18+. Only the receiving commands need an unlocked AMS desktop. Check exit status and JSON `ok`. Substitute the actual scope, reviewed ID, URL and tokens. Keep tokens and private keys out of messages.

## Publish from a static website

In App Library → Fleet libraries → Yours, choose Publish a library to export selected Public originals. On the command line, first create or export a portable Public .amsapp. Never widen an app’s audience without permission. Hosted invitations, bindings and embedded companion installs are ineligible.

1. Run `apps domain init --url https://example.org/libraries/featured.amslib --out recipe.json --json`. Choose a stable library ID, title and URL. Keep the revision and expiration current. Select only files intended for public distribution. The simplest recipe sets `"apps":["Cards.amsapp"]`.
   - Saved cards lead with the domain. Give the collection a short, distinctive title. For a custom icon, use the library icon picker or set the root recipe field `"icon":"game:lagoon"` or `"icon":"studio.png"`. Use a square RGB or RGBA PNG up to 192 px and 32 KiB. The publisher signs the icon with the catalog. Older readers that do not recognize the new field need an update.
   - Omit `icon` to use the app icon automatically. With multiple apps, AMS shows the first four distinct apps in catalog order, including nested categories.
2. For linked shelves use `"categories":[{"id":"games","title":"Games","apps":["Cards.amsapp"],"accent":"lagoon","cover":"moon.jpg"}]`. Paths resolve beside the recipe. Categories can contain categories. Omit art and accent for defaults. Use small PNG, JPEG or WebP files. Choose lagoon, violet or rose. Keep category IDs stable.
3. Preview with `apps domain build recipe.json --key-ref studio --dry-run --json`. For a release descriptor like Sunwake, select `"$release"` in place of a package path and supply `--release latest.json --file Sunwake.amsapp` on both builds. Verify the exact release against a known publisher before signing. Review the files, origin and revision. The initial preview uses a throwaway key.
4. When authorized, use `apps domain build recipe.json --key-ref studio --out stage --yes --json`. A new revision 1 key is saved under the user’s private `~/.allmystuff-publish/` directory. Back it up securely. For a protected release job supply the same Ed25519 private JWK through the secret environment variable `AMS_PUBLISHER_JWK`. Never print it or include it in site output. Keep the key separate from the AMS release key.
5. Run `apps domain check stage/featured.amslib --json` and `apps domain preview stage/featured.amslib --json`. Check the public key, listing paths, app versions and sizes. Use the returned web and desktop links. Preview produces structured listings. Inspect the visual result in App Library.
6. With publication authorization, upload only the staged public files to the specified HTTPS directory, preserving bytes and existing releases. Include the generated `.blocks.json` files for large packages. Enable public CORS reads and byte ranges. A `206` response lets AMS resume transfers and skip unchanged blocks. A server returning `200` sends the whole file. Package media as separate files so a small edit can reuse it. Upload the signed root last. Run `apps domain check https://example.org/libraries/featured.amslib --json` and compare the key to the local build.
7. For an update keep the same source, key and app ID. Increase the app version, increase the root revision, renew expiry and build into an empty folder. Renew before expiry even if the software is unchanged. A lost or changed key pauses updates.

### Optional screenshots

Host `screens/index.json` beside the root library. Map each package’s lowercase SHA-256 hex digest to an ordered array of `{"href":"screens/docs.png","bytes":12345,"sha256":"…"}` objects. Use the actual byte length and SHA-256 of each image. Publish only screenshots intended for everyone, with example data. Use PNG, JPEG or WebP on the library’s own HTTPS origin, up to six images, 2 MiB each, 8 MiB total per app. Keep the index within 256 KiB. Enable public CORS reads. AMS looks up pictures only on an app’s detail page. These are website illustrations outside the signed package.

## Browse, install and update

**Open in AMS** on Library Online opens App Library details. An installed
ID shows the local copy first. Choose **View online listing** there to
compare the signed release or review an update. A new ID goes directly
to its signed listing. Opening a link alone does not run or install the app.

Use `apps catalog --action domains --json` to list saved libraries and installed sources. For an unsaved site use `apps catalog --url URL --json`. Substitute `--file featured.amslib` for local intake. File intake still checks the live site. Confirm the origin before contacting it.

- **Show one app.** Open its app link, or use `apps catalog --url APP_LINK --json` for the specific listing. An AllMyStuff page such as `https://allmystuff.works/library/games.sunwake/` also works. Viewing an app leaves both the library and package uninstalled.
- **Save a library.** When asked to add it, run `apps catalog --action add --url URL --json`. This verifies and saves the library for the fleet and returns its key. No app is installed. For a read-only check, omit `--action add`.
- **Find a specific game.** Run `apps catalog --library KEY --path games --json`. Use the returned category IDs separated by slashes. Cached listings are read-only until reconnected. Omit the path for root apps. The direct app web link works as a URL without saving the library.
- **Review a download.** Run `apps catalog games.sunwake --action get --library KEY --path games --dry-run --json`. Check the site, version, hash and update status. For a one-off install use `--url URL` instead of a library key. Confirm with `apps catalog --action get --review REVIEW --yes --json` to receive a ready request token.
- **Install after review.** Run `apps catalog --action install --request TOKEN --dry-run --json`. Check the app, existing version and possible local edits. Only with authorization repeat with `--yes` instead of `--dry-run`. A successful install leaves the app closed. Verify `apps inspect games.sunwake --json` and use `apps cache games.sunwake` to prepare this device for offline use.
- **Update.** Run `apps catalog --action updates --library KEY --json`. Repeat get and install for the exact newer release. Keep original and Chat-connected copies on their original source. For a matching manual copy only, preview `apps catalog ID --action link --url URL --dry-run --json` and confirm with a fresh review token. Never infer provenance from ID alone.
- **Share.** Use Copy app link for one listing and Copy library link to offer the collection. In Chat the recipient chooses View app or Add library. Confirm the audience before sending any message. Links transfer no access.
- **Stop checks or disconnect.** Preview `apps catalog ID --action unfollow --dry-run --json`, `apps catalog ID --action follow --dry-run --json` or `apps catalog --action remove-library --library KEY --dry-run --json`. Confirm the same action with `--review REVIEW --yes`. Removing a library keeps installed apps and their update checks. To stop them at the same time add `--stop-checks` to the removal preview, then confirm its review token. Fleet uninstall is a separate action.

Review and download tokens expire after ten minutes or a desktop restart. On a timeout inspect the installation before retrying. A signature identifies continuity with a site’s pinned key. It cannot establish the author’s identity or the safety of the code. Stop on a key, hash or source mismatch.

# Choose where data lives

| Outcome | Use | Verify from the recipient |
| --- | --- | --- |
| Transfer one file to or from a specific PC | **Devices → device card → Files** | Match name, size and contents at the destination |
| Keep a project across the fleet | **Files & drives → Browse → Fleetfiles** | Open the right version, check availability and storage copies separately |
| Give a desktop program a live OS path | **Files & drives → Drives** | Read a file under the account that runs the program |
| Reach a running server | **Services** | Make a real request to the mapped endpoint |

The CLI can inspect and bind existing app resources with `apps resources --json` and `apps bind`. Use the relevant AMS interface for direct transfers, storage policy and provisioning shares or mappings. A file transfer, a persistent grant and an app binding are three different changes.

## Transfer once

Check the source and available space. Keep both computers awake until acknowledged. Existing names are preserved on direct upload. Choose a fresh destination, inspect any partial transfer after interruption and verify before retrying. Desktop downloads go to Downloads. An individual shared folder appears through **Drives** and doesn't grant browsing the whole PC. Deleting from another device can be permanent.

## Keep a Fleetfiles project available

1. Search **Fleetfiles** for the logical path. **Local copies only** narrows the view. A listing or search hit can precede the file bytes. **On this device** means a working copy, **In local storage** means the local store can supply it, and **Online only** requires a peer. **Location unknown** means confirmation is stale or missing.
2. For a trip, open the item menu on the destination desktop. **Download now** gets this version. **Keep available offline** follows updates and includes future files in a folder. Keep a device holding the data online. Wait for **Kept offline** on the required files and test a real read. Don't disconnect an active editing session to test this.
3. Check **Activity**, **Fleet sync** and **Notifications → Needs attention**. Offline availability and protected storage copies answer different questions. For queued work identify the sleeping device, available space and contributions under **Settings → Files → Fleetfiles storage** before **Retry sync**. Recheck the affected version.
4. **Stop keeping offline** leaves the working file. **Free up space** releases replaceable local data. Deleting the logical item can affect the fleet. For recovery inspect **Version history**, preserve conflicting local edits and confirm the desired version. **Restore as current** creates a new current version. Verify the restored contents on another device.

In the web app, **This browser → Browser files** lives in site data. **Upload to Fleetfiles** sends a copy to the fleet. **Refresh Fleetfiles** requests an updated listing from an authorized online computer. Download anything needed before clearing site data. Use **Drives → Available to browse** for a shared folder. A saved shortcut opens it again. Mounting an OS path and keeping synchronized folders require desktop AMS.

## Connect an editing workstation

Identify the database or other service and the media folder separately. Check existing mappings first. If the laptop needs the media as a native path, choose **Available to map**, use a free drive letter or mount point and verify it in the editing user's session. If a server reads its own media and only serves a dashboard, the laptop may need just the service.

On Windows, reading an online-only file through a mapped drive can trigger its host Cloud Files provider. A directory listing cannot verify this. Check sign-in, sync status and disk space. Test a small read of a disposable file with known bytes. The provider may download the full file.

For a TCP service, check **Services → Hosted** and test the listener on its host. Confirm the audience before exposing a new port. Keep application authentication enabled. On the client check existing mappings first, then **Available → Map service**. Use **Copy address** and make a real request. Use `127.0.0.1:5432` for Resolve only if that is the actual mapped endpoint. Check reachability, grants and port conflicts for waiting routes. **Unmap** removes the client endpoint. **Stop hosting** withdraws the service.

For a stale drive try **Refresh mapping** on the affected client. Keep a working route live during edits. Verify service and storage together by opening the intended project and checking linked media.

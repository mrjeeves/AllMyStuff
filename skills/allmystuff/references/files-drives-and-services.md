# Choose where data lives

| Outcome | Use | Verify from the recipient |
| --- | --- | --- |
| Transfer one file to or from a specific PC | **Devices → device card → Files** | Match name, size and contents at the destination |
| Keep a project across the fleet | **Files & drives → Browse → Fleetfiles** | Open the right version, check availability and storage copies separately |
| Give a desktop program a live OS path | **Files & drives → Drives** | Read a file under the account that runs the program |
| Reach a running server | [Services and clients](services-and-clients.md) | Make a real request to the mapped endpoint |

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

Map the media only where the program reads it. A dashboard may need a folder on the host alone. A laptop running Resolve needs its own readable path. Check existing mappings first, then choose **Available to map** and a free drive letter or mount point.

On Windows, reading an online-only file through a mapped drive can trigger its host Cloud Files provider. A directory listing cannot verify this. Check sign-in, sync status and disk space. Test a small read of a disposable file with known bytes. The provider may download the full file.

For the database, follow [Services and clients](services-and-clients.md). Use `127.0.0.1:5432` only when it matches the actual mapped address.

For a stale drive try **Refresh mapping** on the affected client. Keep a working route live during edits. Verify service and storage together by opening the intended project and checking linked media.

[File history and storage](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#file-history-and-storage) · [Map a drive](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#map-a-drive-or-folder) · [Fleetfiles recovery](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/FLEETFILES-IMPLEMENTATION.md#failure-and-integrity-behavior)

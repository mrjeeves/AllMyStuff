# Files, storage and mapped drives

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

Use [Fleetfiles](#files-and-drives) for your own files across devices.
To leave the original on one computer, [browse it directly](#browse-a-device-directly).
If a desktop program needs a drive letter or folder path, [map a drive](#map-a-drive-or-folder).

[Browser files](#files-in-the-web-app) · [Keep offline](#keep-a-file-on-this-device) · [History and recovery](#file-history-and-storage) · [Sharing a folder](SHARING.md#choose-what-to-share)

## Files and drives

Open **Files & drives**. Choose where you want to work.

- **Browse → Fleetfiles** gives you one set of folders across the fleet. A file
  can appear here before its contents are stored on this device. Opening it
  fetches a verified copy from a device that has one.
- [Browse a device directly](#browse-a-device-directly) to work with
  the files on a particular computer, including folders outside Fleetfiles.
- [Drives](#map-a-drive-or-folder) lets you open a shared folder again
  or make it available to other desktop programs.

On desktop, **Browse** opens the Fleetfiles Navigator. Choose **Local
copies** to inspect just the files held on one device. The **Local copies
only** banner tells you when you're seeing that subset.

Use the search chevron to switch between **Search this Folder** and
**Search Fleetfiles**. Searching the fleet checks names across folders
without downloading their contents. The **Mapped drives** section groups
AllMyStuff mappings separately from **Native mappings** added through the
operating system.

### Files in the web app

- **Fleetfiles** opens the fleet’s folders on demand. Keep a computer
  with the files online. You can search, download, create folders, upload
  new files and restore available versions through an authorized computer.
- **This browser → Browser files** stores files in site data. Check the
  upload button before choosing files. **Add files to this browser** keeps
  them here. **Upload to Fleetfiles** sends them to the fleet. Download a
  copy before clearing site data.
- Under **Drives → Available to browse**, choose **Open** for a shared
  folder. Choose **Save shortcut** to find it under **Saved shortcuts**
  next time. **Remove shortcut** leaves the shared folder intact.

Use the desktop app to keep synchronized copies on disk, allocate storage
or mount a drive in the operating system. The following storage and sync
controls apply to desktop installations.

### Keep a file on this device

In **Fleetfiles**, right-click the file or folder, press **Shift+F10**, or
choose **…**. The menu names the device where the change applies.

- **Download now** gets the current version. **Keep available offline** also
  asks this device to keep getting new versions. Folders include future files.
  Wait for **Kept offline** on the files before disconnecting.
- **Stop keeping offline** leaves the working file in place. **Free up space**
  releases replaceable local data. It leaves your fleet's allocated storage
  and history alone. If the option is disabled, read the reason underneath.
- **On this device** means a working copy is present. **In local storage**
  means local storage can supply a copy when you open the file. **Online
  only** needs another device. **Location unknown** means this device lacks
  recent confirmation. Try **Download now** to request the exact version.
- **Fleet sync** shows the storage confirmations known here. A file can be
  available offline and still need another storage copy. Remote confirmations
  age out after a day. An unconfirmed copy can still exist.

Open **Activity** to see manual transfers and automatic sync. **In progress**
shows active work. **Queued** can include changes waiting for a sleeping
device, even when no files are transferring. Open **Notifications → Needs attention** to
identify a problem. Check the affected device's connection and storage,
then choose **Retry sync**. **Scanning…** shows how many entries have been
checked. Review **Recent** and any remaining issues after the scan.

In the web app, use **Refresh Fleetfiles** to request an updated listing
from an online computer. If you see a file marked **(local edit …)**,
compare it with the current version before deciding which one to keep.

### Work with files

Select multiple items before choosing an action. Check the selection
before you cut, copy, download, free up space, or delete. Available
actions depend on where the files are stored. To work in the native
file manager, use the toolbar's **Open in File Explorer**, **Open in
Finder**, or **Open in Files** for a local folder.

On Windows, right-click one Fleetfiles item and choose **Windows context
menu…** for Explorer commands such as Properties. **Shift + right-click**
goes straight to that menu for a local item. For an online-only file, choose
**Download for Windows menu…** to get a local copy without launching the file.
On macOS and Linux, use **Show in Finder** or **Show in Files** and right-click
there. Downloading a file for these commands doesn't pin it.

- Use **Ctrl+C**, **Ctrl+X**, and **Ctrl+V** to copy, cut, and paste. On macOS,
  use **Command** in place of **Ctrl**. Use **Delete** (or **Command+Delete**
  on macOS) to remove selected files. Local copies go to the system Trash or
  Recycle Bin after confirmation. Deleting directly from another device can
  be permanent, as the confirmation explains.
- If a paste or move encounters an item with the same name, choose **Replace**
  or **Keep both**. Keep both adds a number to the incoming name. **Do this
  for the remaining files** applies that choice to the rest of that batch.
  Use **Undo** from the file menu to undo a completed local operation.
- To open a file with a different installed app on macOS, right-click and
  choose **Open With…**.

### File history and storage

Right-click a logical file and choose **Version history** to see retained
versions. **Restore as current** fetches the exact verified body from an online
fleet member when necessary, then creates a new current version rather than
destroying later history. History defaults to 30 days, keeps current files
first, and uses available allocated space beyond the retention target when it
can.

If protected space runs low, look under **Notifications → Needs attention** or
open **Files & drives → Browse**. Choose **Manage storage** to review
contributions and copy settings. **Dismiss** hides the current warning
on this device. A changed warning or a recurrence after recovery can
notify you again.

Use **Settings → Apps → Files & drives** for the default view, icon size,
preview sidebar and hidden files on this device.

**Settings → Storage** shows Fleetfiles capacity after the copy target and
reserve. The bar counts each file once, with Chat attachments broken out.
Open **Devices** for drive budgets or **Distribution** for copy settings.
The bins let you review offline files, manage attachments, check app data
and clear unused packages. The size of verified app copies on this device
is separate from the fleet total. On the web, the bar uses the browser's
estimate for this site. Manage fleet contributions on a desktop.

Fleet devices with enough space contribute **1 GB** (1 GiB) automatically on
one local disk, without opening Settings. Setup leaves at least **5 GiB or 10%
of that disk free**, whichever is larger, after the contribution. Removable,
read-only, network, and virtual adapter volumes are not enrolled automatically.
The contribution is a storage budget, not a preallocated file. Use
**Settings → Storage → Devices** to change the budget or turn it off;
saved contributions and opt-outs take precedence, including choices that arrive
later from an offline device. Devices without room can become eligible after
space is freed. Automatic contributions are shared with upgraded fleet members;
older app versions continue to use explicit storage allocations.

Storage, retries, and traffic budgets are documented in
[Fleetfiles current implementation](FLEETFILES-IMPLEMENTATION.md).

### Browse a device directly

To browse a computer you own or manage in your fleet, open **Devices**,
then choose **Files** on its card. If someone shared a
specific folder or drive with you, use [Drives](#map-a-drive-or-folder) to
mount that resource. That share does not provide a whole-computer browser.

On desktop, the **Files Browser** window transfers directly to and from
the computer.
Uploads read the selected file in small pieces,
including files larger than 4 GB, and publish it after the host acknowledges
the complete body and its length is checked. An existing file with the same
name is preserved; rename it or choose a different destination first. Cancel
an upload from its transfer row to discard the temporary body. Keep both
machines awake and the session open until the transfer finishes. If a lost
connection prevents temporary-file cleanup, the failed transfer shows its
path so it can be removed after reconnecting.

Desktop downloads stream straight to the receiving machine's Downloads folder.
They require enough free space there; previews in the window have a separate
10 MB limit. Fleetfiles transfers also require sufficient allocated Fleetfiles
storage on the receiving fleet device.

### Map a drive or folder

A mapped drive lets native applications work directly with a folder or drive
on another computer. On Windows, it appears as a drive letter under **This PC**
in File Explorer. On macOS and Linux, use the volume or mount path shown in AMS.

1. On the receiving computer, open **Files & drives → Drives**.
2. Under **Available to map**, choose an online device with an authorized
   folder or drive. Browse to the folder or drive you want.
3. On Windows, type an available drive letter such as `D`, `d`, or `D:`.
   Leave the field blank for **Auto**. On macOS and Linux, keep the suggested
   mount point or choose another one.
4. Confirm with **Map drive** or **Mount drive**, depending on the source.
   The result appears under **Mapped here**. Select the row to browse it in
   Fleetfiles.

Disconnected drives stay listed in **Drives**. To see an alert for a specific
mapping, open **Manage** (the gear on a mounted drive) and turn on **Notify
when offline**. This is off by default and applies only to this computer.
The alert appears under **Notifications → Needs attention** and clears when the
drive reconnects.

Use **Refresh mapping** on a mapped drive to retry the connection without
removing the mapping. On the source computer, choose **Share a folder**,
select the **Receiving fleet**, and use **Folders and drives** to pick the
resources it can access.

Mapped folders use native SMB. Reads and writes go to the source over the mesh,
so keep the source online. On Windows, mounts appear as network drives,
support files larger than 4 GB, and report the source volume's capacity. Both
devices need an AMS version with SMB drive support.

| Receiving computer | Requirements |
| --- | --- |
| Windows | Windows 11 24H2 or Windows Server 2025 or later, a signed-in user, and the installed AMS service or an elevated node. |
| macOS | A desktop user session and OS authorization to mount the folder. |
| Linux | A desktop user session, kernel CIFS support, and mount authorization. The desktop packages provide the polkit dependency. Portable installs need the host's polkit/pkexec facility. |

Auto searches for a free letter from Z: through A:. Windows considers
disconnected and remembered network drives occupied too. A letter you
explicitly choose is used again on reconnect.

A drive mapping is one-way. Both affected devices show the same relationship,
name, native destination, and availability, but a reverse mapping is a
separate choice.

If the source sleeps or changes networks, the mapping becomes unavailable and
reconnects when the source returns. Removing a mapping removes the relationship
from both devices and clears the native mount. See
[Native drive mapping](DRIVE-MAPPING.md) for implementation and compatibility
details.

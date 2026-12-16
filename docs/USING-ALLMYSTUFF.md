# Using AllMyStuff

Start with the relationship that fits what you want to do.

- **Fleet** for devices you own together.
- **Share** for giving another person specific access.
- **Mesh** for private reachability without granting access.
- **Room** for a shared session with several participants.
- **Support** for a temporary remote help session.

The relationship determines which actions you can take on a device you see.
This guide follows the current app on the main branch. Older releases may
show different controls. See the [download page](https://allmystuff.works/download/)
for installers.

## The main view

AllMyStuff opens on **Overview** the first time and remembers the last page
you used. Press **/** on Overview to search. The Tasks sidebar stays with
you on **Devices** too. At the bottom, open **Meshes** for quick switches
or **This Device** to rename this computer and check its connections.

- **Quick access** starts with your Connect Number, a Performance preview,
  and a shortcut to **Settings → Agents**. An [Always On](#always-on)
  reminder can take the third spot until startup and the service are both on.
  A shortcut you pin there takes priority.
- **Recent** reopens a remote computer in its display chooser. Check the
  monitor and session mode before connecting. If the remembered monitor is
  gone, AllMyStuff selects the first available display.
- **Needs attention** lists computers ready to claim first. It also flags
  public claiming on this device, Toolbox alerts, and drive mappings you
  asked to be notified about.

Choose **Edit** to set up Spotlight (three shortcuts), Grid (four), or
Compact (six). Choose a slot and search for a device, folder, drive,
service, share, or action. You can pin the same computer twice with
different displays. Choose **Done** to save on this computer or **Cancel**
to discard edits. Switching to a smaller layout keeps the hidden slots.

### Devices and fleet grouping

Open **Devices** in the sidebar to inspect computers, KVMs, rooms, and
connections. Select a card for details. On eligible computers, the card's
gear menu includes **Files**. Look there for **Support** on computers and
KVMs you manage.

Devices can belong to different fleets with the same display name. Current
versions of AllMyStuff and compatible KVM firmware advertise a fleet ID that
stays the same if the fleet is renamed or the original claiming computer is
replaced. A KVM's physical connection alone does not establish fleet membership.

If a fleet appears twice, check which devices are in each group. Older
devices may still be grouped by their original claimant. Update the
computers and KVM firmware, then refresh as they come online. You don't
need to release or reclaim devices to refresh the grouping.

### Find or forget a device

Open **Settings → Devices** to search by device name, fleet, mesh or device
ID. Your fleet comes first. Expand an offline device to check its last known
system details and when this computer last saw it. These details are local
to this computer and can be a few minutes behind.

- **Known** explains why a device is listed, such as fleet membership,
  shared access or a saved device. Use **Manage fleet** for fleet members.
- **Discovered** shows devices seen on a mesh that have no other known
  relationship with you. **Save** remembers a device without granting access.
- **Forget offline** applies only to the filtered discoveries in the
  confirmation. Devices that come online or become known are kept.
  A device can reappear the next time you share a mesh.

## First time setup

Choose **Join my fleet** if another computer will claim this one.
Choose **Start a fleet** if this computer will be the first one.

- **Phone** – [Add your phone](../README.md#connect-your-browser).
  Install the Home Screen app first, then name the devices and link them.
- **Second computer** – Choose **Link another computer**. On that second
  computer, choose **Join my fleet**, name it and click **Make claimable**.
  On the first computer, verify the second computer’s name, then click
  **Review → Claim**. The first successful claim creates your fleet.
- **Just this computer** – Choose **Link another computer → Start with just
  this computer**. Enter a computer name and your own name as the owner.
  Click **Start my fleet**.

You can **Skip for now**. Use **Overview → Add phone** to link a phone
later, or start a solo fleet under **Settings → Fleet**.

## Add a computer to your fleet

Install and open AllMyStuff on both computers on the same trusted network.

1. On the new computer, choose **Join my fleet → Make claimable**.
   If you skipped setup, open **Devices** and choose **Make claimable** on its own card.
2. On the computer already in your fleet, choose the new computer under
   **Overview → Needs attention**. You can also choose **Add device** from
   Overview or Remote control. If nothing is offering, this opens Fleet settings.
3. Verify the device name and choose **Claim**. Check **Devices** to see
   it in your fleet. You can now use **Remote control** or **Terminal**.

The computer stops offering after a successful claim. Claim mode also
ends on restart. Once claimed, the computer can leave the local network
and stay in your fleet.

The Windows installer includes Microsoft's signed Visual C++ runtime package
for the mesh daemon and installs it automatically. The PowerShell installer
downloads and verifies the same prerequisite. The app and node binaries also
include their C/C++ runtime, including in portable downloads and self-updates.

### Claim a remote computer

**If both computers have joined a mesh**, use a one-time offer.

1. On the new computer, open **Settings → Fleet → Offer on joined meshes…**.
   Review the listed meshes. AllMyStuff warns when it sees multiple fleets.
   This check is a snapshot. Anyone on those meshes, including someone who
   joins during the offer, could claim the computer. Continue only if you
   trust everyone who can join.
2. Choose **Offer for 5 minutes**. The offer ends after one claim or five
   minutes. Choose **Stop offering** in Fleet settings to end it early.
3. On the other computer, select the device under **Overview → Needs
   attention** and choose **Claim**. If prompted, verify the name and
   choose **Allow once and claim**. Both computers can leave their saved
   public-claiming settings off.

**If you need a remote claim ID**, use this separate path.

1. On the new computer, open **Settings → Fleet** and enable **Allow claiming
   over the public mesh**. This setting persists and applies to meshes you
   join later. Review the warning before enabling it.
2. Choose **Make claimable** on this computer's card in **Devices**. Return
   to Fleet settings and copy **This device's remote claim ID**. Share it
   privately with the person claiming this computer.
3. On the claiming computer, enter the ID under **Settings → Fleet → Claim
   a remote device**, choose **Claim device**, then **Allow once and claim**
   if prompted. A successful claim consumes the ID.
4. Turn off **Allow claiming over the public mesh** on the new computer
   when finished. **Overview → Needs attention** links to this setting.

A remote claim ID adds a computer to your fleet. To work with someone
else's computer while they keep ownership, use [Sharing](#share-with-another-person)
or [Support](#support) with their nine-digit Connect Number.

## Remote control

Open **Remote control** in the sidebar. Select a computer and display,
choose **Control** or **View only** where available, then select **Connect**.
You can also open **Remote control** from a device card.

The **Remote Control** option in Sharing covers all current and future
monitors on that computer, plus sound, keyboard, mouse, and clipboard.
Choosing **View only** for one session leaves the saved grant in place.

Use a room in **Chat** when sharing an individual monitor or app for a session. A room's
selected source does not create a durable grant.

On desktop, Remote Control opens a window once its interface is ready. Selecting
the same machine again restores its existing window or replaces an unresponsive
one. If startup fails, the main window shows the error; choose Remote Control
again to retry.

- Use the screen list to move between monitors. The default fit scales the
  whole monitor to the available space and preserves its aspect ratio.
- Click the active monitor again to reconnect its video. Your audio, control,
  and clipboard choices stay in place.
- Hover over a monitor for one second and click the **Popout** icon below it.
  You can also focus the monitor button and press **Down Arrow**. The main
  console can stay on one screen while you move another to a second display.
- The desktop app remembers each monitor’s window position, size, and
  maximized or fullscreen state, even if you close that popout. In a browser,
  allow popups and screen placement if prompted. Choose **Restore fullscreen**
  if the browser needs another click.
- Clipboard synchronization carries text, images, and files.
- Drop a local file onto the remote desktop to transfer it.
- Use **Relative Mouse** for games and other programs that capture relative
  movement. Hover over the mouse option beside the target icon and turn on
  **Auto-Hide Mouse** if you want a click in fullscreen to capture the pointer.
  The setting is off by default and applies across remote consoles. Press
  **Esc** to release the pointer.
- Hide the toolbar when you need the full remote surface.

Camera access is separate from screen sharing. Sharing remote control does not
silently share a camera.

On Linux, keyboard and mouse control supports GNOME Wayland and X11. GNOME
desktop access requires an existing, unlocked graphical session; Always On
does not provide a login screen. See [Linux remote desktop access](linux-remote-desktop.md)
for session requirements and unattended-access limits.

If the computer has an attached KVM, the console can also expose its screen,
power menu, and install-media controls when your relationship permits them.

## Always On

Open **Settings → Always On** or select the **Always On** reminder on
**Tasks → Overview**. If both the service and app startup are off, the
default Agents tile turns into a red Always On reminder. Yellow means part
of the setup needs attention. Agents returns when both options are on.

Pin **Always On** in Quick access to keep the tile visible even when
everything is green. Any shortcut you choose for that slot stays there.

- **Run as a service** keeps this computer reachable through AllMyStuff
  after you quit, while it’s awake and online. Choose **Install service**
  or **Start service** and look for **Running**.
- **Start with computer** opens the desktop app when you sign in.
  Turning it off leaves a running service available.
- **Keep running when I close the window** hides the app in the tray or
  menu bar. Choose **Quit** there to exit the app.

You can also stop, restart or uninstall the service here. Manage app updates
under **Settings → Updates**.

| Host | When the service starts |
| --- | --- |
| Windows | The system service can start at boot. Installing it requires administrator approval. |
| macOS | The desktop installation starts a per-user LaunchAgent at sign-in. |
| Linux | The desktop installation uses a per-user systemd service. With user lingering enabled, it can start at boot and keep running after sign-out. |

**Remote screen access still requires signing in to the OS.** On Windows,
an authorized console can interact with the lock screen of an existing
session and return to the desktop after you sign in. GNOME Wayland requires
an unlocked graphical session. See [Linux remote desktop access](linux-remote-desktop.md)
for Linux capture and input requirements or [KVMs](#kvms) for access through
firmware or a machine's sign-in screen.

## Sites

Use **Tasks → Services** to reach a service on another computer. Sites maps
TCP services such as web dashboards and PostgreSQL.

1. On the host, start the service and find it under **Local ports**.
2. Give it a name and choose **Expose to fleet**. Check **Hosted** to
   confirm the service is available.
3. On an authorized computer, find the service under **Available**
   and choose **Map service**.
4. Under **Mapped**, choose **Open** for a website or **Copy address** to
   paste the address into an application. The local port can differ from
   the service's port on the host.

For example, if a PostgreSQL mapping shows `localhost:5432`, point Resolve
or another PostgreSQL client at `127.0.0.1` on port `5432` and use the server's
credentials. If the host service depends on a mapped drive, the drive needs
to be mounted on the host and accessible to the account running the service.

AllMyStuff saves exposures and local mappings across node restarts. A saved
mapping reuses its local port and reconnects when the authorized host and
service are available. **Waiting** can also mean another local
program is using the saved port. Choose **Unmap** to remove the local mapping
or **Stop hosting** on the host to withdraw the exposure.

## Files and drives

**Tasks → Files & drives → Browse** opens **Fleetfiles**, your
fleet-wide logical filesystem. Fleetfiles paths do not name a computer. The app
keeps namespace and version knowledge on the fleet, places verified file bodies
on allocated storage, and retrieves only the bodies you open when they are not
already available locally.

The Navigator starts at **Fleetfiles**. Use its folder tree without thinking
about physical placement. Choose **Local copies** only when you deliberately
want to inspect one device's native working tree; that view expands Devices and
shows a **Local copies only** banner so it cannot be mistaken for the whole
fleet.

The search chevron switches between **Search this Folder** and **Search
Fleetfiles**. Fleetfiles search queries the indexed logical namespace across
folders without reading file bodies. Results and large folders load as you
scroll. The sidebar's **Mapped drives** section opens connected folders and
groups **AllMyStuff** mappings separately from **Native mappings** added
through the operating system. See [Map a drive or folder](#map-a-drive-or-folder).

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

Open **Activity** to see transfers you start and automatic Fleetfiles sync
in one list. You can cancel an active transfer when available, retry sync,
and review queued copies, problems and recent changes. Sleeping devices
can have file list updates waiting even when no
file transfers remain. **Retry sync** requests another scan and delivery
attempt. If you see a file marked **(local edit …)**, compare it with the
current version before deciding which one to keep.

### Work with files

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

If protected space runs low, look under **Overview → Needs attention** or
open **Files & drives → Browse**. Choose **Manage storage** to review
contributions and copy settings. **Dismiss** hides the current warning
on this device. A changed warning or a recurrence after recovery can
notify you again.

Fleet devices with enough space contribute **1 GB** (1 GiB) automatically on
one local disk, without opening Settings. Setup leaves at least **5 GiB or 10%
of that disk free**, whichever is larger, after the contribution. Removable,
read-only, network, and virtual adapter volumes are not enrolled automatically.
The contribution is a storage budget, not a preallocated file. Use
**Settings → Files → Fleetfiles storage** to change the budget or turn it off;
saved contributions and opt-outs take precedence, including choices that arrive
later from an offline device. Devices without room can become eligible after
space is freed. Automatic contributions are shared with upgraded fleet members;
older app versions continue to use explicit storage allocations.

Storage, retries, and traffic budgets are documented in
[Fleetfiles current implementation](FLEETFILES-IMPLEMENTATION.md).

### Browse a device directly

To browse a computer you own or manage in your fleet, open **Devices**,
select the gear on its card, and choose **Files**. If someone shared a
specific folder or drive with you, use [Drives](#map-a-drive-or-folder) to
mount that resource. That share does not provide a whole-computer browser.

The **Files Browser** window transfers directly to and from the computer.
Uploads read the selected file in small pieces,
including files larger than 4 GB, and publish it after the host acknowledges
the complete body and its length is checked. An existing file with the same
name is preserved; rename it or choose a different destination first. Cancel
an upload from its transfer row to discard the temporary body. Keep both
machines awake and the session open until the transfer finishes. If a lost
connection prevents temporary-file cleanup, the failed transfer shows its
path so it can be removed after reconnecting.

Downloads stream straight to the receiving machine's Downloads folder.
They require enough free space there; previews in the window have a separate
10 MB limit. Fleetfiles transfers also require sufficient allocated Fleetfiles
storage on the receiving fleet device.

### Map a drive or folder

A mapped drive lets native applications work directly with a folder or drive
on another computer. On Windows, it appears as a drive letter under **This PC**
in File Explorer. On macOS and Linux, use the volume or mount path shown in AMS.

1. On the receiving computer, open **Tasks → Files & drives → Drives**.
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
The alert appears under **Overview → Needs attention** and clears when the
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

## Share with another person

Use **Sharing** to give another fleet ongoing access. Every row is one
of your computers. Each checked item is available to all current and future
devices in the selected fleet. A shared mesh is enough to get started.
You can also connect directly using a nine-digit Connect Number.

### Connect two fleets

1. In **Chat**, choose **Can’t see a fleet? → Connect by number**. In
   **Sharing**, choose **Connect a fleet**. One person copies
   **Your Connect Number** and sends it to the other.
2. Enter the other person’s Connect Number and select **Send request**.
3. Compare the codes on both computers. If they match and you recognize
   the other person, the recipient chooses **Connect fleets**. An owner or
   manager approves for the fleet. A standalone computer acts as a fleet of one.

Both fleets can now chat and find each other in **Devices**. Connecting
grants no new resources. The same number works in [Support](#support)
when you want to request a help session.

### Choose what to share

Find the fleet by name, device or item. If two fleets use the same name,
look for the device name or short ID underneath. Select the device count
to see who belongs to the fleet.

- Check **Remote Control** or **Terminal** on a device row. Remote Control
  includes all screens, sound, keyboard, mouse and clipboard. For a
  temporary screen or window presentation, start a call in [Chat](#chat).
- Expand **Folders** to choose a folder or drive on that computer.
  Expand **Sites** to select individual services it exposes.
- Review additions and removals, then select **Apply changes**. You can
  change several rows at once. To edit another computer in your own fleet,
  it must be online and you must be its fleet owner or manager.
- **Shared with you** lists what you can open on each of their devices.
  Use **×** beside an item or **Dismiss all** for the selected fleet.
  Dismissals sync across your devices, including when they reconnect.
  Open **Dismissed** to restore an item or all items still shared with you.
  New, different items still appear. Dismissing an item leaves the sender’s
  grant, your outgoing shares and the connection intact.

Uncheck an item and apply to revoke it. To remove the direct route,
expand the connection details next to the fleet name and select
**Disconnect** on the computer that manages it. Your permissions stay
saved. If you share a mesh you can still use them. Otherwise they become
usable again when the fleets can reach each other.

### Bring older shares into a fleet

AMS upgrades existing device shares automatically. A saved direct roster
can be used immediately. For a shared mesh, the device you shared with
confirms its fleet when it reconnects. The same items become available
to the rest of that fleet, including future members. A view-only screen
stays view-only. Names alone never identify who gets access.

## Meshes

Open **Meshes** to switch a mesh on or off without leaving your current
page. Choose **Manage Meshes** to open **Networking**. The join form is
always visible at the top. Enter a mesh name and choose a venue, paste an
invite that includes the venue, or choose **Import from file**. To create
a mesh with a generated name, leave the name blank and select **Join mesh**.

- **Venue** is a virtual place for devices to gather and signal to each other.
- **Mesh** is a signal name that devices gather under at a venue. Mesh peers
  can find one another. Access comes from fleet membership, a share, a room,
  or support consent.
- **Fleet** is the private mesh for your personal devices to find each other
  across venues. Use **Overview → Add device** to claim another computer.

Choose **Edit venues** or **Edit meshes** to reveal settings for each
entry. Open **Settings → Fleet** to manage your own fleet.

## Chat

Open **Tasks → Chat** and choose **My devices** or a fleet on a shared
mesh. Both sides need a build with encrypted Chat. If you can’t see
the fleet, choose **Can’t see a fleet?**. Use **Connect by number** to
request a direct connection, or **Turn on or join a mesh** to find fleets on
a shared mesh. Choose a saved mesh or enter a mesh name or invite. Other
people on that mesh can see your device. Open a chat from the results.
Chat alone grants no device access.

Expand a fleet to see its devices and who is online. Everyone in both
fleets can read the conversation. Use **My devices** to send notes and files
within your own fleet.

By default, people see one fleet name across all your devices. A fleet owner
can open **Settings → Chat** and check **Show my device name alongside my
messages**. New messages then include the sending device’s name as each device
receives the setting. This only changes the displayed name. The same people
receive the messages and device identities still authenticate the connection.

Choose the pencil for **New group**, name it, select one or more visible or connected
fleets, and send the first message. Groups include the devices in those
fleets and yours at creation time. In **Details → People**, owners can
rename the group, invite another fleet, remove a fleet or device, or
transfer ownership. Members can leave. The owner must transfer ownership
before leaving. Members who can reach each other can keep chatting
when the owner is offline.

**Details** also collects media, files, links, resource cards and saved
messages from the local archive. Choose a date to jump to the original.
Use **Compare keys** with someone on a second channel to check their device.

Use the sharing icon beside the paperclip to send a resource card. Cards
can point to your device, shared folders, drives, Sites, Remote Control,
Terminal or Support. Everyone in the conversation sees the card. Choose
**Review sharing** to review permissions separately. Support still requires
approval.

The node encrypts the local Chat archive and search index. **Back up your
profile before upgrading** if you need to run an older version again.
Read [Chat security and compatibility](CHAT.md) for the migration, key
storage and limits. Leave Always On running to receive messages when the
desktop app is closed.

Choose **Start call** to open a room and send an invitation in Chat.
Choose **Join** on the invitation. If you missed the live room invite,
the host may need to approve you. The browser can join the text chat.
Use the desktop app for voice and video. Live room chat and file offers
belong to that session. The invitation stays in the saved conversation.

Choose the smiley beside the message box to search for emoji, browse
categories or change the skin tone. You can also paste emoji or use your
device’s emoji keyboard. A line containing only one to five emoji appears
larger. Use **Shift+Enter** in Chat to start a separate line. Six or more
emoji and lines that include text stay at the usual size.

### Messages and conversation controls

Hover over a message and choose **•••**, right-click it, or press and hold
on a touchscreen. React, quote a reply, copy text or pin a message to
**Saved**. Choose the same reaction again to remove it. Select a quote
to jump to the original. You can forward text to another conversation.
Sending the attachment itself requires sharing it there separately.

On the device that wrote a text message, choose **Edit** or **Delete…**.
Updated participants receive the change when they sync. Deleting text
cannot erase screenshots, exported copies or previous notifications. Use
the attachment card's **Remove** action to stop sharing a file.

Search the local archive by words in messages or attachment names.
Select a match to see it in context and **Latest** to return. Scroll up
to load earlier messages. The menu in the conversation header lets you
search just that chat, pin it, set a private nickname, mark it unread,
mute alerts, archive it or block incoming messages. Find archived chats
in the **•••** menu next to **Chat**. Blocking a conversation leaves
existing shares and permissions in place.

Read state, text drafts, nicknames, pins, saved messages, and notification
preferences for a conversation sync within your own fleet. The other
fleet receives delivery acknowledgements only. Drafts are saved after
a short pause. If two devices change the same preference or draft while
offline, the newest revision wins when they reconnect. Unsent files,
pasted screenshots and live room messages stay in the current session.

### How delivery works

**Queued** means this device saved the message. **Queued on fleet** means
another device in your fleet has saved a copy. For a fleet conversation,
**Delivered** means a destination device has acknowledged saving it.
**Reached a member** confirms that a device in another participating
fleet acknowledged a group message. It does not indicate a read receipt.

If you send a message while the other fleet is offline, leave the sending
device online long enough for another fleet device to receive the message
and its pending destinations. That helper can deliver it later even if the
sender is asleep. It needs a valid route to the same destination, and the
recipient must recognize both devices in the sending fleet. Keep an
**Always On** computer connected for the best chance of delivery. If
no eligible device can reach the destination, the message waits.

For encrypted Chat, update all participating nodes. Messages stay queued
when a peer has no compatible key. Reconnect the original owner of a legacy
group and have them send a message to upgrade its membership.

### Chat attachments

In a desktop fleet or group conversation, drop files onto the conversation,
use the paperclip, or paste a screenshot into the message box. Review the
attachments and press **Send**. Choose **Details → Files** to browse the full archive or
**Details → Media** for images and videos.

Chat saves a copy in **Fleetfiles → Desktop → Attachments**. Your fleet can
open the copy from Fleetfiles. Other participants can download that file
when a device in the sending fleet can supply it. They do not get access to
the folder. Update both desktops to use attachment cards. Files offered in
a live room still belong to that session.

**Settings → Chat** and **Settings → Storage** edit the same **Attachment
storage** limit. By default, Chat can use all remaining protected Fleetfiles
space. A custom limit caps the total for that folder within your allocation.
If a batch runs out of space, make room in Files & Drives or adjust Storage.
The unsent items stay in the conversation draft while the app is open.

On the sending device, choose **Remove** on the file card and confirm.
The desktop moves the Fleetfiles copy to your operating system’s Recycle
Bin or Trash. The file stops counting against your Fleetfiles allowance.
Other devices learn about removal when they sync. Restoring the file does
not reactivate the old link. Send it again to share it. The original file
and copies already downloaded stay where they are.

### Notifications

Open **Settings → Notifications** on each device. On desktop, alerts are on
by default while AllMyStuff is running, including in the tray. On mobile
and in supported browsers, enable them there and allow the system prompt.
Use **Send test notification** to check delivery without contacting anyone.
Ordinary alerts need the app to be running and receiving messages.
For Chat in a closed browser, you can also [pair a trusted computer](#chat-alerts-for-a-closed-browser).

Choose Chat, Support messages, and Support requests and decisions separately.
Previews show the sender and message text wherever your system displays
notifications, including the lock screen. Turn off **Show message previews**
to keep the sender visible and remove the text from saved message previews.

Chat groups messages that arrive together. In an open app, the first
eligible message starts a short wait for read receipts. Additional messages
do not extend the wait. Each conversation can show one banner every 15
seconds. The bell keeps the individual alerts. You can mute a conversation.
Support approvals have their own notification path.

Chat marks messages read when the conversation is visible at the latest
message in a focused window and you have used that window within 30 seconds.
Switching away or leaving the window idle lets alerts resume. Move the
pointer, scroll, tap or type in the window to resume reading.

Reading on one device marks matching Chat alerts read on your other fleet
devices as they sync. Newer messages stay unread. AMS keeps the history
and asks the operating system to dismiss matching banners where supported.
Only your own fleet gets these read updates.

The bell shows the newest five notifications. Its dot means you have unread
alerts. Select **View all notifications** for the full history in **This Device**,
50 at a time. Open an alert to read it, or choose **Mark all read**. Dismiss a
single item with **×** or use **Clear…** to clear read alerts or the entire
history. These controls leave conversations and Support requests intact.

**History limit** defaults to 1,000 notifications per device. Enter a positive
whole number and choose **Apply**. When the list reaches the limit, each new
alert replaces the oldest one. Larger limits use more storage. You can keep
this local history with **Show system notifications** turned off.

Opening a notification never
grants access. Review the request and verify the code inside AllMyStuff.

### Chat alerts for a closed browser

For a new phone, follow [Connect your browser](../README.md#connect-your-browser).
The first square opens the web app. Scan the second square inside AllMyStuff
to link it to your PC. If the five minutes run out, choose **New code** on
the computer and scan again. To resume on your phone, go to **Settings → Fleet**.

Open AllMyStuff from the Home Screen before linking. A tab can be a
different device. If you linked the tab first, the Home Screen app may
ask you to link again. Allow notifications and wait for **Ready for Chat alerts**.
The phone needs internet even when its screen is off. A call invitation
triggers the same generic Chat alert as a message. Open Chat to join.
The PC named there has accepted the phone’s subscription and is online.
If it goes offline, wake it and open AllMyStuff. If you blocked alerts,
allow them in your phone’s notification settings and reopen the app.

**Always On**
lets that computer receive Chat when you close its desktop window. In the
web app, open **Settings → Notifications**, grant permission and enable
**Chat** and **Chat when the app is closed**. Leave **Send from** on
**Automatic** for available computers or choose a specific computer.

Your computer gives ordinary delivery a five-second head start. For a
recent message still waiting for your browser, it can send an empty request
through the browser’s push provider. The provider can see delivery timing
and the computer’s IP address. The generic alert contains no message,
sender name or link supplied by a peer. Multiple paired computers can send
the same wake-up. The browser groups these alerts where supported.

An open web app requests pending deliveries when it receives a wake-up,
regains connectivity or comes back into view. You can open the app to catch
up without sending a message. A closed app syncs through your fleet when
you reopen it. Old history, live Support sessions and room activity outside
this queue do not trigger a wake.

Turn off **Chat when the app is closed** to revoke subscriptions.
Pairing stores a signing key and the subscription endpoint in each
computer’s local Chat database. Protect that file like your Chat history.
If you remove the browser from the signed roster, the computer stops
sending to it. No AMS notification server or incoming port is required.

## Rooms

Open **Tasks → Chat → •••** and choose **Create room**, **Join with an ID**,
or **Manage rooms**.
Known rooms also appear on the device graph. Each shows whether you are in
it and connects to the devices currently present. Select the room to join or
reopen it.

Create or join a room, then explicitly offer the screens, control, cameras,
microphones, chat, or files needed for that session. Room access stays scoped
to the room.

For a private conversation with one other device, use **Room** on its graph
card. AllMyStuff reuses the existing private room for that pair when possible.

## KVMs

Open **Tasks → Remote control → KVMs** to see available KVMs grouped by fleet.
Select one to connect or use its hardware controls.
You can also use the controls on a KVM's graph card. A KVM remains useful
when the attached computer is off, rebooting, in firmware, or unable to run
AllMyStuff.

- **Connect** opens KVM video and input.
- **Power** offers wake, short press, long press, and reset actions.
- **Install media** presents ISO, IMG, or removable USB media to the attached computer.
- **Web console** opens the appliance's own interface when available.
- **Attach** associates the KVM with its computer. **Wi-Fi** and **Update**
  manage the appliance. Hover over **Power** for available power signals.

Install media comes from an authorized fleet, shared, or support machine. The
attached computer cannot also be the source because it is the destination that
will reboot into the media.

## Performance

Open **Performance** to investigate a slowdown. **System** is the default
and shows total device usage. Switch to **AllMyStuff** to isolate the
impact of AllMyStuff and MyOwnMesh. The dashboard and popout remember
your choice.

- Select **CPU**, **GPU**, **Memory**, or **Network** and move the pointer
  along the graph to inspect a sample. Available temperature readings depend
  on the hardware and operating system. The app labels private resident
  memory when the platform provides it.
- In the **AllMyStuff** view, the **Fleetfiles** bar shows capacity across
  local writable storage. The marker shows the allocation and the fill shows
  local file bodies and cache in use. An asterisk indicates a previous reading
  while the mount is unavailable.
- **Pop out** opens a compact four-graph window the first time. Choose
  **Expand** for the dashboard or **Compact** to return. The desktop remembers
  the window's position, size and open state.

Both windows and the previews share five minutes of history. By default,
AMS samples every 30 seconds in the background and every two seconds while
the dashboard is visible or the popout is open. Adjust these intervals,
temperature colors and popout appearance under **Settings → Performance**.
**Pause** holds the current dashboard. Fleetfiles usage, local capacity
and combined process I/O refresh about once per minute. On Windows, process
I/O also includes network and device operations.

### Investigate recurring network traffic

1. Expand **Traffic by mesh** in the **Network traffic** card to see which
   meshes are active.
2. Expand **Traffic over time** and choose **Capture**. Reproduce the
   activity or leave the computer idle to measure background traffic.
3. Review the live breakdown by mesh and frame type. Choose **Stop** or
   let the capture finish after two minutes. A partial result means some
   counters were interrupted or unavailable.

The dashboard counts encoded screen and audio payloads separately from
MyOwnMesh application and background frames. These rates exclude transport
overhead. Use **Manage meshes** to review this computer's joined networks.

## Support

Open **Tasks → Support**. Your Connect Number comes first. Select it to copy
the number. **Offer support** is on the right, or at the bottom on narrow
screens. To help someone, enter your name and their nine-digit
Connect Number. They review your request before a connection opens. Reconnect from
**Saved devices** or remove a saved device when you no longer need it.

To receive help, share the number on the **Get help** tile with someone
you trust. Select the tile to open **Support**. On desktop, displaying the
number makes this device reachable for requests. You still decide who connects.
Their name and verification code appear under **Support access**.
Approve the request there, or remove a saved approval with **Forget**.
**Device information** shows your system, processor, graphics, memory, and
storage in the same workspace.

On desktop, **Toolbox** checks local status once when the app starts and
daily at 3 a.m. local time while it runs. If the computer sleeps through
a check, the app catches up once when it resumes. The Toolbox card shows
the last successful check time and any alerts. The latest result stays on
this device. Use **Refresh status** in the Wizard to check again. Scheduled
checks never run repairs.

### Use Toolbox

Select **Open Toolbox** on Support to check this computer. Review the
Wizard's results before using **Fix All**. It runs supported actions that
need attention and may leave items requiring manual intervention. Closing
the Toolbox window does not cancel an active Fix All run. **Advanced**
shows the individual tools alongside the Wizard.

During a support session, the helper starts with Toolbox and chat. They
can open full remote control from chat if needed. On a compatible computer
you have permission to control, **Remote control → Open Toolbox** also
opens its tools directly. Supported remote applications run on that
computer and appear in their own windows on yours. Both people share the
same desktop input, so coordinate before using the mouse or keyboard.

<a id="support-number-approval"></a>

### Approve a support request

In **Devices**, open the gear menu on this computer or an eligible PC or
KVM in your fleet and select **Support**. The dialog
shows **that device’s Connect Number**. Share it with the person helping you, approve
or decline a pending request, or choose **Approve current or next request**.
With no request pending this opens a five-minute wait for one request.
Pressing again refreshes that wait. One request consumes it and receives
three hours of access. Older PCs need an AllMyStuff update to manage their
approvals remotely.

Support runs in the AllMyStuff node. The standalone support app is a thin
client of the same service. Discovery, requests, consent, and sessions work
with its window closed. Managing another PC's approvals requires owner or
fleet authority. The KVM web UI, support card, and physical KVM button use
the appliance's shared approval window.

## This device and settings

Select **This Device** at the bottom left of **Tasks** to manage the computer
you’re using.

- Select the name or pencil to rename the device. Save an empty name to use the hostname.
- Review its operating system, hardware, version, and identity.
- See active connections.
- Rescan the machine.
- Open a terminal.
- Restart AllMyStuff or the device.

The Settings gear opens **Fleet**. The fleet owner can edit **Fleet owner**
here. **Settings → Devices** manages remembered devices. Use **Font Size**
for text scaling, **Files** for storage, **Agents** for skill installation,
and **Performance** for sampling and popout settings. Open **Sharing** or
**Support** directly from the Tasks sidebar.

## Headless machines

To install only the command-line tools, node, and mesh runtime:

**macOS and Linux**

```sh
curl -fsSL https://allmystuff.works/install.sh | sh -s -- --no-gui
```

**Windows**

```powershell
& ([scriptblock]::Create((irm https://allmystuff.works/install.ps1))) -NoGui
```

Run the node in the foreground:

```sh
allmystuff serve
```

Install the service for background operation and check its status:

```sh
allmystuff service install
allmystuff service status
```

The default service scope depends on the OS. See [Always On](#always-on) for
desktop installs and startup behavior. For a boot-time system installation on
macOS or Linux, use `allmystuff service --system install` with administrator
privileges. Run the Windows service installer from an elevated terminal.

Use `amst <machine>` from another authorized device to open a terminal on it.
In the app, open **Tasks → Terminal** and choose the device. In the terminal
window, you can start a new shell or attach to an existing session.

## Agents

If you already have AllMyStuff, open **Settings → Agents** and choose **Install
skill** for a detected agent. **View skill** opens the source and **Copy setup
prompt** gives you a message you can paste into your agent.

To start from an agent before installing the app, paste this prompt:

```text
Install the AllMyStuff skill from https://github.com/mrjeeves/AllMyStuff/blob/main/skills/allmystuff/SKILL.md for this agent. If already installed, compare it with the source and preserve local edits. Once loaded, check which devices I can reach from here. Ask before installing software or changing access.
```

Reload skills or start a new agent session if needed. Run the agent on the
computer with AllMyStuff access. An agent running in a cloud workspace may
have no way to reach the app on your computer.

**Already installed?** The desktop installer leaves existing copies alone.
Use **Copy setup prompt** to compare the path shown under **Agents** with
the [published skill](https://github.com/mrjeeves/AllMyStuff/blob/main/skills/allmystuff/SKILL.md).
Review any personal changes before updating.

### Install from an agent

You can start with the skill on a computer that has never run AllMyStuff.
Choose **one** of the following ways to install it. The standalone skill
and the plugins use the [same instructions](../skills/allmystuff/SKILL.md).
They give the agent guidance. You still decide whether to install the app,
pair a computer or change access.

**Skills CLI**

With Node.js available, run the following command and select
your agent. Omit `-g` to limit installation to the current project.

```sh
npx skills add mrjeeves/AllMyStuff --skill allmystuff -g
```

**Codex plugin**

Register the AllMyStuff marketplace and install the plugin
from a local terminal with the Codex CLI.

```sh
codex plugin marketplace add mrjeeves/AllMyStuff
codex plugin add allmystuff@allmystuff-tools
```

**Claude Code plugin**

Enter these commands one at a time inside Claude Code.

```text
/plugin marketplace add mrjeeves/AllMyStuff
/plugin install allmystuff@allmystuff-tools
```

Start a new session. The plugin skill is namespaced as `allmystuff:allmystuff`.
In Claude Code, try `/allmystuff:allmystuff`. For a standalone install, use
the shorter name below.

**Manual install**

Copy the [allmystuff folder](../skills/allmystuff)
into the directory for your agent, keeping `allmystuff/SKILL.md` together.
These are the default personal paths used by **Settings → Agents**. If you
customized the agent's home, use the path shown in the app.

| Agent | Directory under your home folder | After installation |
| --- | --- | --- |
| Codex | `.agents/skills/` | Ask Codex to use `$allmystuff`. |
| Claude Code | `.claude/skills/` | Run `/allmystuff`. |
| Gemini CLI | `.gemini/skills/` | Run `/skills reload` and ask for AllMyStuff. |
| OpenCode | `.config/opencode/skills/` | Ask OpenCode to load `allmystuff`. |
| GitHub Copilot CLI | `.copilot/skills/` | Run `/skills reload` and ask for AllMyStuff. |
| Cursor | `.cursor/skills/` | Open an Agent chat and choose `/allmystuff`. |
| OpenClaw | `.openclaw/skills/` | Start a new session and ask for AllMyStuff. |

### First connection

> Help me set up AllMyStuff on this computer. Check what's installed and
> ask before installing anything. Tell me which devices are reachable
> without changing permissions.

Try a request with a clear destination and a way to check the result.

- “Check free space on the studio PC and tell me which computer answered.”
- “Keep my project folder available offline on this laptop. Check for pending transfers.”
- “Connect this laptop to my studio dashboard. It reads a mapped drive on the studio PC. Check that the dashboard can read it, then give me the local address.”

The skill explains how to use the app and its terminal. Your existing
permissions still apply. Seeing a device in the list only confirms discovery.

## When something looks stale

| What you see | Try first |
| --- | --- |
| Missing hardware or connections | Use **Refresh** in the main toolbar. It rescans this computer and refreshes connections. |
| One computer's details are stale | Use **Refresh** on its device card. Check that it is awake and online. |
| A fleet appears twice | Check [Devices and fleet grouping](#devices-and-fleet-grouping) before changing membership. |
| A drive is unavailable | Check the source, then choose **Refresh mapping** under **Files & drives → Drives**. |
| A hosted port is missing | Confirm the service is listening on the host, then choose **Rescan** in **Services**. |
| Components have different versions | Open **Settings → Updates** and compare installed and pinned versions. Repair only the component that is out of sync. |

If a device is visible but a control is missing, check what access you have
through fleet membership, a share, a room, or a support session. Joining
another mesh does not grant more permissions.

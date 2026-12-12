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

**Tasks** opens on first use. Press **/** on Overview to search. The sidebar
takes you to Remote control, Files & drives, Services, Sharing, Rooms,
Support, Terminal, and Performance. At the bottom of the sidebar, open
**Meshes** for quick switches or **This Device** to manage this computer.

**Quick access** starts with your support number, a four-graph Performance
preview, and a shortcut to **Settings → Agents**. Upgrading to 0.4.2 resets
all Quick access layouts and shortcuts once, including customized ones.
Your Recent list stays in place. For remote computers, Recent shows the
display the connection will use. If the last display is no longer available,
AllMyStuff selects the first available screen.

Choose Spotlight for three shortcuts, Grid for four, or Compact for six.
Select **Edit**, choose any slot, and search for a computer, KVM, folder,
drive, service, share, or action. You can put the same computer in two slots
and select a different display in each. Choose **Done** to keep your changes
or **Cancel** to discard them. Layout and shortcut preferences stay on this
computer. Switching to a smaller layout keeps the hidden slots.

**Devices** opens the graph. Select a device to inspect its hardware,
routes, and shares. Switch back to **Tasks** for Files & drives, Services,
and Support. On the first launch after upgrading to 0.4.2, everyone starts
on **Tasks → Overview**, even if they last used Devices or another Tasks page.
After that, AllMyStuff remembers your last view and Tasks page as usual.

## First time setup

On a device without a fleet, the app walks you through naming it and starting
or joining a fleet. If you start one, your name is the owner name shown for
that fleet. The tour teaches claiming with a demo device.

Choose **Skip tour** at any step or interact with another part of the app to
leave the tour. To set up later, open **Settings → Fleet**, enter your name
under **Fleet owner**, and choose **Start fleet**. You can edit the name
here later.

## Add a computer to your fleet

Install and open AllMyStuff on both computers while they are on the same local
network.

The Windows installer includes Microsoft's signed Visual C++ runtime package
for the mesh daemon and installs it automatically. The PowerShell installer
downloads and verifies the same prerequisite. The app and node binaries also
include their C/C++ runtime, including in portable downloads and self-updates.

1. On the computer being added, find its **This Device** card.
2. Choose **Make claimable**.
3. On a computer already in your fleet, open **Tasks → Add device** and
   choose **Claim** beside the new computer.
4. Check that it appears in your fleet on the **Devices** graph.
5. Give it a useful name by editing its label or opening **Settings → This
   Device**.

In the device graph, you can also use the claim badge in the top bar, a
device card marked **claim**, or **Ready to claim** in List view.

Claim mode is temporary. A device does not remain silently claimable after it
restarts.

Once claimed, the device can leave the LAN and remain part of the fleet. A mesh
supplies reachability; the signed fleet membership supplies authorization.

### Claim a remote computer

Remote claiming uses an intentional ID exchange instead of LAN discovery.

1. On the computer being added, open **Settings > Fleet** and turn on **Allow
   claiming over the public mesh**.
2. Choose **Make claimable** on that computer's **This Device** card.
3. Return to **Settings > Fleet** and copy **This device's remote claim ID**.
4. On the computer that will own it, turn on **Allow claiming over the public
   mesh** and enter that ID under **Claim a remote device**.
5. Choose **Claim device**.

The ID is shown only while the device is actively claimable. It is spent after
a successful claim. Public claiming is a setting on each device, so enabling it
on one computer does not silently enable it anywhere else.

## Remote control

Open **Tasks → Remote control**, or choose **Remote** on a device card.
A durable **Screens** share covers all
current and future monitors on that machine. Changing a monitor, restarting,
or moving between monitors does not require another share.

Use **Rooms** when sharing an individual monitor or app for a session. A room's
selected source does not create a durable grant.

On desktop, Remote Control opens a window once its interface is ready. Selecting
the same machine again restores its existing window or replaces an unresponsive
one. If startup fails, the main window shows the error; choose Remote Control
again to retry.

- Use the screen list to move between monitors. The default fit scales the
  whole monitor to the available space and preserves its aspect ratio.
- Pop a monitor into its own native window. You can pop out several monitors
  and arrange those windows across your local displays to match the remote
  desk, while the main console remains open.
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

### Work with files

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
can. A dot on the Files button warns when the fleet is low on protected
usable Files space. Open **Files** to read the matching notice below its toolbar.
Choose **Manage storage** to review contributions and copy settings, or
**Dismiss** to hide both the notice and the navigation dot for that issue.
Dismissal is remembered on this device; a changed warning or a recurrence after
recovery can notify you again.

Fleet devices with enough space contribute **1 GB** (1 GiB) automatically on
one local disk, without opening Settings. Setup leaves at least **5 GiB or 10%
of that disk free**, whichever is larger, after the contribution. Removable,
read-only, network, and virtual adapter volumes are not enrolled automatically.
The contribution is a storage budget, not a preallocated file. Use
**Settings > Files > Fleetfiles storage** to change the budget or turn it off;
saved contributions and opt-outs take precedence, including choices that arrive
later from an offline device. Devices without room can become eligible after
space is freed. Automatic contributions are shared with upgraded fleet members;
older app versions continue to use explicit storage allocations.

Storage, retries, and traffic budgets are documented in
[Fleetfiles current implementation](FLEETFILES-IMPLEMENTATION.md).

### Browse a device directly

Files also browses explicit remote-machine grants. Use those device/local-copy
surfaces to inspect, preview, upload, download, rename, or remove files on a
machine that has granted Files access.

The older **Files Browser** window also transfers directly to and from a
machine with Files access. Uploads read the selected file in small pieces,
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

From the source computer, use **Share a folder** to pick a folder or
drive and choose who gets access. You can also start a mapping from **This
Device → Drives → Map new Drive** on the receiving computer.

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

Sharing is directional. **Shared by you** and **Shared with you** are different
lists.

1. Open **Tasks → Sharing → New share**, or choose **Share** on an eligible
   device.
2. Select the person or fleet.
3. Choose only the capabilities they should receive.
4. Add the folders, drives, screens, cameras, microphones, or sites that belong
   in the grant.
5. Save the share.

Sharing your screen or files does not grant you access to theirs. If both sides
want access, each side creates its own share.

The recipient can use the capabilities you granted. Select a row in **Sharing**
to see and manage that relationship. Device-specific grants are grouped under
their fleet when the device belongs to one.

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
  across venues. Use **Tasks → Add device** to claim another computer.

Choose **Edit venues** or **Edit meshes** to reveal settings for each
entry. Open **Settings → Fleet** to manage your own fleet.

## Rooms

Open **Tasks → Rooms** and choose **Create room** or **Join with an ID**.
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
- **Settings** contains Wi-Fi, sites, attachment, update, and device controls.

Install media comes from an authorized fleet, shared, or support machine. The
attached computer cannot also be the source because it is the destination that
will reboot into the media.

## Performance

Open **Tasks → Performance** on a desktop to see the CPU, resident memory,
and traffic used by AllMyStuff and MyOwnMesh. The dashboard compares both apps
over the last minute. The tile, hover preview, and compact window show their
combined usage. Fleetfiles shows a capacity bar across local writable storage,
with a marker for the allocated amount and a fill for the local file bodies
and cache in use. An asterisk marks the last recorded usage when the Fleetfiles
mount is unavailable.

Use **System** in the dashboard or popout to see total device CPU, RAM,
network traffic, and storage usage. **AllMyStuff** is the default and shows
the impact of AllMyStuff and MyOwnMesh.

The first time you choose **Pop out**, it opens the compact four-metric widget.
Choose **Expand** for the full dashboard. Shrink the window or choose **Compact**
to return to the widget. The desktop remembers the popout's size and position
and restores it if it was open when AMS quit. If the previous display is
disconnected, the popout opens on the primary display.
Both windows and the previews share five minutes of history. The desktop app
samples every 30 seconds in the background and every two seconds while the
dashboard is visible or the popout is open. **Pause** holds the current
dashboard. Fleetfiles usage, local capacity, and combined process I/O refresh
about once per minute. On Windows, process I/O also includes network and
device operations.

The network panel shows encoded AllMyStuff screen and audio traffic separately
from MyOwnMesh application and background mesh frames. Expand **Traffic by
mesh** to see where channel traffic is concentrated. These readings exclude
transport overhead.

Use the Remote Control quality menu to change stream resolution and frame rate.
**Always On** manages the background service. **Fleetfiles storage** opens
storage contributions and the option to pause maintenance on metered networks.
Use **Manage meshes** to review the networks this device has joined.

## Support

Open **Tasks → Support**. Your support number comes first. Select it to copy
the number. **Offer support** is on the right, or at the bottom on narrow
screens. To help someone, enter your name and their nine-digit support
number. They review your request before a connection opens. Reconnect from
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

### Support-number approval

In **Devices**, choose **Support** on this computer or a PC or KVM in
your fleet (also available in the device details drawer). The dialog
shows **that device's number**. Share it with the person helping you, approve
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

The Settings gear opens **Fleet**. Other tabs cover remembered devices,
Always On, updates, and recovery. Manage sharing and support from their
pages in **Tasks**.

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
Install the AllMyStuff skill from https://github.com/mrjeeves/AllMyStuff/blob/main/skills/allmystuff/SKILL.md in this agent environment. Then use it to help me access my devices.
```

The [AllMyStuff skill](../skills/allmystuff/SKILL.md) explains initial setup and
how to use the app and its command-line tools for screen control, terminals,
files, mapped drives, and Sites. The agent uses the device permissions and
approvals available to you.

## When something looks stale

Start with the smallest relevant refresh:

1. Use the device card's **Refresh** action to refresh its network state.
2. The **Refresh** action on the **This Device** graph card also rescans the
   local machine.
3. Open **Settings > Updates** and compare the installed and pinned component
   versions.
4. Use the repair action only for the component that is out of sync.
5. If the device itself is asleep or offline, restore it before removing and
   recreating relationships.

Do not solve an authorization problem by adding more meshes. First identify
whether the device should be fleet-owned, shared, in a room, or in a support
session.

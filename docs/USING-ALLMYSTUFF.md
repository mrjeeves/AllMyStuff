# Using AllMyStuff

[Open AllMyStuff in your browser](https://allmystuff.works/app/) or
[install the desktop app](https://allmystuff.works/download/) on Windows,
macOS or Linux. You can get started without an account.

This guide follows the main branch. Check the [releases](https://github.com/mrjeeves/AllMyStuff/releases)
for your installed version, or see the [documentation index](README.md) for setup
guides and technical references.

| I want to… | Start here |
| --- | --- |
| Use my phone to reach my PC | [Connect a phone](#connect-a-phone) |
| Connect computers I own | [Start a fleet](#first-time-setup) or [add a computer](#add-a-computer-to-your-fleet) |
| Use another computer from here | [Control the screen](#remote-control) or [open a terminal](#terminal) |
| Get a file or work in a remote folder | [Browse files](#files-and-drives) or [map a drive](#map-a-drive-or-folder) |
| Reach a private dashboard or database | [Map a service](#sites) |
| Give someone ongoing access to specific resources | [Share with another person](#share-with-another-person) |
| Give or receive temporary help | [Start a support session](#support) |
| Send a message, share a file or start a call | [Open Chat](#chat) |
| Have an agent work across my devices | [Set up the AllMyStuff skill](#agents) |

A **fleet** groups devices you own. A **mesh** helps devices find each
other. Seeing a device on a mesh gives you no access to its files, screen
or terminal. Use **Sharing** or **Support** when someone else owns it.

## Which app should I use?

- **On the computer you want to reach**, install the desktop app. Enable
  [Always On](#always-on) if you want it to stay reachable after you quit.
- **On a phone or another computer**, use the [web app](#use-a-browser-as-a-device)
  to control a desktop, open a terminal, transfer files, or chat. The browser
  stores its own identity. On a phone, install the Home Screen app before
  pairing and use that same app when you return. For alerts while it's closed,
  [pair an Always On computer](#chat-alerts-for-a-closed-browser).
- **On a server without a display**, follow the [headless setup](#headless-machines).

## The main view

**Home** is the app launcher. Press **/** to search your apps, devices and files.
Use the AllMyStuff logo to return Home. On desktop, **Devices** opens the
graph in its own window by default. **Sharing** and **Settings** open in the
main window. Use **Back** to return to the previous screen.

In the header, hover over **Networking** for mesh switches or click to manage
your networks. On a phone, tap once for switches and again to open Networking.
The bell opens **Notifications**. At the right, **This Device** goes straight
to the first Settings tab for your device’s name, appearance, connections
and notification history.

Built-in and installed apps share the same Home pages. Swipe
sideways or use the page arrows to browse. **Quick launch** at the bottom
starts with **Settings**, **Support**, **Files & drives**, **Remote control** and **Chat**.
**Tools** contains **Services** and **Terminal**.
**Performance**, **Devices**, **Agents**, **Security** and **Sharing** start on the grid.
Right-click an empty part of Home to open the menu near your pointer.
On a phone or in a small window it opens beside **Add device**.

Right-click an icon or press **Shift+F10** while it has focus. Open the
app, share it, change its settings or pin it to Quick launch. If all five
slots are full, choose which shortcut to replace. Right-click a pinned
shortcut to move it, replace it or return it to Home or its group.
Right-click a widget to edit, resize, move or remove it. Removing a widget
or shortcut leaves the app installed. Press **Escape** to close the menu.

Choose **Arrange** from the top-right Home menu beside **Add device**. Tap an
icon and then its destination, or tap a shortcut to change it. The header
shows what you selected and the pager shows what to do next. Choose
**Done** when you finish.

On a computer, apps usually open in separate windows. AMS remembers each
app’s monitor, position and size on that computer. If the monitor is
disconnected, the window opens on an available display.
Services uses the main window when it is open. On a phone or in the web app,
use the title bar’s **Back** button to return.

On **Home**, **Refresh** runs the device and connection checks once and
refreshes all open AMS windows on this device. In the web app, this includes
other AMS tabs in the same browser profile.

Inside an app, **Refresh** runs the usual checks and reloads just that
window’s contents. In a popout, look just left of **Minimize**. In a
self-contained app on desktop or mobile, look below the floating **Back**
button. Drag either control to move both.
On systems with native window buttons, look in the app header. For example,
Files rereads the current folder, Terminal repaints the active shell, and
Remote Control requests a fresh video frame. Embedded and self-contained
apps reload their pages. Save your work first if the app has unsaved changes.

Drag two app icons together or choose **New group** to organize them.
Tap a group to open it or **Edit** to change its name and members.
Choose **Background** to set a preset or photo for the current layout.
Hover over **Layouts** in the Home menu to see saved layouts beside it. On a phone,
tap **Layouts** to expand the list in place. Select a thumbnail to change that layout’s background.
App order, groups, shortcuts, widgets and the background sync across
devices using the same layout. In Arrange,
use **Add** or **Remove from Quick launch** to keep up to five shortcuts.
See [changing fleets and reconnecting apps](APPS.md#when-devices-reconnect-or-change-fleets)
for the device-only group that appears when you leave.

In **Settings → Apps**, find the app in **Quick launch**, **Home**, or its
launcher group. Ungrouped installed apps appear under **User apps**.
Select the app to change its settings or review access.
For an app you created or installed as a separate copy, choose **Edit connections**
to change the services, drives and shared folder together. Choose **Save connections**
to apply the changes across the fleet. For an app someone hosts for you, the
host controls those connections. **Remove from fleet** keeps data and service
grants. Revoke access in **Sharing** when needed.
Under **App permissions**, set how long to remember new decisions. The
default is six months for names and connections alike.

In the Home menu, choose **Apps → Create app** to connect a website, installed program or service,
or start from a checklist, service client or public room template. Hover over an option or tap **?** to learn what it does. Choose **Install app** to open an app file
or paste an invitation. You can also send an app or an item link in Chat.
Both Create and Install let you choose access on this device before
you finish. See [creating, installing and sharing apps](APPS.md) for the differences between
hosted access, a client for someone else’s server and an independent copy.

Open **App Library** and choose a [fleet library](APPS.md#fleet-libraries)
to browse apps from people you can reach. Choose **Get** to download a
public app or **Request** to ask for a copy, then **Review** before installing.
Publishers can approve or decline a request from the bell or App Library.
An approval lets you review and install the copy. In **Create app** or
**Edit app**, choose **Private** to stay off other fleets’ shelves, or
**Requestable** or **Public** to appear there. Add tags to organize apps
automatically.

Check **App Library → Updates** for new versions from the original sender.
Choose **Update** or **Request update**, then review the new version before
applying it. Your Home icon and saves stay in place. Local edits to the
software are replaced.

Want a version of your own? Open **••• → Make my own** on an installed
public copy or one of your originals. Give it a name and choose **Create
my app**. Both apps stay installed with separate saves and updates.

In a game that supports [drop-in play](APPS.md#drop-in-play), open **Play
together** and invite a friend while you play. They choose **Join game** in
Chat. If a player loses their connection, AMS retries automatically. If
you leave and the others keep playing, reopen **Play together** and choose
**Reconnect** within an hour or ask for another invitation. A new connection
needs approval.

- **Quick access widgets** sit among the apps on Home. You start with two
  small cards. **Get help** shows your Connect Number. **App Status** lets
  you review devices ready to claim and available updates. It offers
  [Always On](#always-on) setup when needed or opens **Agents**.
  The small card shows up to two actions. Choose Large to see more.
  Add **Performance** for a resource preview. In the web app, add
  **Notifications** for [closed-app alert status](#chat-alerts-for-a-closed-browser).
- To revisit apps, devices and files, choose **Home menu → Add widget → Recent**.
  Small shows the last two items and Large shows up to six. **Clear** empties
  this device’s history. To hide an app, turn off **Show in Recent** in
  **Settings → Apps** for that app. A remote computer opens in its display
  chooser so you can check the monitor and session mode before connecting.
- **Notifications → Needs attention** lists computers ready to claim first. It also flags
  active claim offers, Toolbox alerts, and drive mappings you
  asked to be notified about.

Open the Home menu and choose **Add widget**. Find a
device, folder, drive, service, app, share or action. Choose **Small** or
**Large** and then **Choose position**. Swipe to any page, or advance past
the last page to start a new one. Tap where you want the widget to go.

Choose **Arrange** to drag a widget or tap **Move** and select a new spot.
The pencil lets you change the size, replace the widget or remove it.
Edits follow the selected [saved layout](APPS.md#saved-layouts). You can add the same computer twice and
choose a different display on each widget. See [Quick access widgets](APPS.md#quick-access-widgets).

In **Settings**, choose a panel from the desktop sidebar. On phones and in
narrow windows, open the menu at the top right or tap **Settings** in the
header. **Back** returns to where you opened Settings.

### Devices and fleet grouping

Open **Devices** to see the [device graph](design/allmystuff-app.svg).
Use **Grid** for connections and drag-to-share, or **List** to search by
device, fleet or mesh. Cards fill the available width in both views.
Searching opens matching fleets. Clear the search to restore your folds.
Expand **Device claiming** at the top to find a device or claim one by ID.
Within each fleet, look for **Online**, **Offline · KVM attached**, and
**Offline**. An offline computer can still be reachable through its attached
KVM. The two cards appear together. **Offline** starts collapsed, even for
one device. Select the count to show or hide those cards.

Hover over the update arrow for the installed version when available. A colored
arrow means an update is available. On this device it opens **Settings → Updates**.

Select a card to inspect a device. The gear holds available fleet actions,
**Refresh details** and **Forget this node**. Other actions appear directly
on the card. **Support** on your own card opens the Support page. On a
remote computer, it shows that computer's Connect Number and, when permitted,
**Pre-approve**. Check the name before approving a request.

To [share with another fleet](#share-with-another-person), drag a device
onto that fleet's heading. The graph folds the fleets during the drag.
Review the destination and permissions before granting access.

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
- **Pending** means the private mesh has seen a device whose ID still
  needs approval. Check its identity before approving it. **Offline** can
  show a previously known computer by its last saved name.
- **Discovered** shows devices seen on a mesh that have no other known
  relationship with you. **Save** remembers a device without granting access.
- **Forget offline** applies only to the filtered discoveries in the
  confirmation. Devices that come online or become known are kept.
  A device can reappear the next time you share a mesh.

## First time setup

Install AllMyStuff on a computer you want to reach while you're away.
On macOS and Linux you can [install from a terminal](../README.md#install).
Enable [Always On](#always-on) if you want the computer to stay available
after you quit the app.

On the first computer, choose **Start a fleet**. Then choose what to link.

- **Phone** – Follow [Connect a phone](#connect-a-phone) below.
- **Second computer** – Choose **Link another computer**. On the second
  computer, choose **Join my fleet**, name it and click **Make claimable**.
  On the first computer, verify its name and click **Review → Claim**.
  The first successful claim creates your fleet.
- **Just this computer** – Choose **Link another computer → Start with just
  this computer**. Enter a computer name and your own name as the owner.
  Click **Start my fleet**.

If you choose **Skip for now**, you can start a solo fleet later under
**Settings → Fleet**.

### Connect a phone

1. **On the PC**, open **Home → Add device**. Keep the private QR visible.
   Owners and managers can invite devices. The code lasts five minutes.
2. **On the phone**, open AMS and choose **Scan PC QR code**. Point the phone
   at the private QR. The PC needs no camera.
3. If AMS is missing, choose **Phone or tablet setup** on the PC instead.
   This separate QR opens [the web app](https://allmystuff.works/app/).
   Add it to the Home Screen, open the new icon and name the phone.
   Choose **I opened the app** on the PC to return to the private QR.
4. **On the PC**, review the request.
   Check that the phone’s name and nine-digit Connect Number on the PC
   match your phone. Choose **Approve phone** on the PC only if they match.
   Older PCs may ask you to type a temporary pairing PIN from the phone.
5. To receive Chat and call invitations when the app is closed, tap
   **Turn on notifications**, then **Allow**. Check which
   [Always On computer will send alerts](#chat-alerts-for-a-closed-browser).

**No camera?** Leave **Add device** open on the PC. Enter its nine-digit
Connect Number below **Scan PC QR code** on the phone and tap **Ask to join**.
Compare the phone’s name and number on the PC, then choose **Send fleet invitation**.
Check the PC and fleet on the phone before choosing **Join fleet** or **Decline**.

To type on the PC instead, look for **Your Connect Number** on the phone.
Enter it in **Add device** on the PC, or tap **Show QR** on the phone and
scan it with the PC. Choose **Send request** and approve on the phone.

In **Device claiming** and **Find a fleet**, **Your Connect Number** belongs
to the device you’re using. Tap it to copy all nine digits. Enter the other
device’s number in **Their Connect Number**. When connecting fleets, compare
the separate verification code before approving.

### Use a browser as a device

The [web app](https://allmystuff.works/app/) can start, join and manage a
fleet without a local installation. To join your fleet, choose **Link to PC**
on Home or in **Settings → Networking**. Scan the PC’s QR code or enter
its Connect Number and choose **Ask to join**. **Not now** dismisses the Home banner for this visit.
Both devices need to be online for fleet pairing.

On a browser that owns or manages a fleet, open **Add device**
to show a QR code. For a computer, choose **Other device** and
enter its Connect Number. Offers on shared meshes still appear for review.

On an unclaimed device, open **Devices** and find **This device**.
Choose **Start fleet** to own a new fleet, or **Make claimable** to let
another device add this one to an existing fleet.

In **Devices**, filter by **Local** to see nearby devices, including fresh
browsers. A device on multiple meshes appears once. **Possibly nearby**
means the devices may share an internet connection. Check the Connect
Number on the other screen before sending a request. Local discovery
grants no access. Native AMS computers also discover peers on the LAN.
A device in a connected fleet keeps its name and connection status even
if it also appears under Local. A nearby hint alone cannot mark it online.

Return using the same browser profile or Home Screen icon. The site stores
this device’s identity, saved meshes and roster locally. **Clearing site
data can erase them**, along with browser files and history. If this
browser owns your fleet, arrange another way to manage it before clearing
its data. Closing the app ends live sessions.

## Add a computer to your fleet

On an owner or manager device, open **Add device → Other device** from
Home or Remote control. Leave the discovery window open while you set
up the new computer. If you don't have a fleet, claiming the first device
creates one. **Start with just this computer** lets you create it now.

Open **Set up the other device** for the download link and illustrated steps.

1. On the new computer, [install AllMyStuff](https://allmystuff.works/download/) and open it.
2. Choose **Join my fleet** or open **Support** to see the new device’s Connect Number.
3. On the owner or manager device, enter that number and select **Send request**.
4. Check the requesting device and fleet on the new computer. Select **Join fleet** only if you recognize them. The invitation expires in three minutes.

For local discovery on a trusted LAN, choose **Join my fleet → Other ways
to join → Make claimable**. Review the device in **Add device** and choose
**Claim**. For a device without a screen, use a [contact file](#contact-a-headless-device).

The computer stops offering after a successful claim. Claim mode also
ends on restart. Once claimed, the computer can leave the local network
and stay in your fleet.

If a device is missing, choose **More options → Find on a mesh**
at the bottom of the window. Check Local on both computers or join the same
mesh at the same venue. In a browser, check **Settings → Networking**.

### Ask an owner or manager to add a nearby device

A fleet Member can use an installed copy of AllMyStuff to request approval
for a computer or KVM on its local network. The Owner or Manager can be
elsewhere. Both the requester and approver need an updated desktop app.

1. Make the new device claimable. On the Member computer, choose
   **Add device → Other device → Review**, pick an online Owner or Manager
   and select **Request approval**.
2. On the selected computer, open **Notifications → Needs attention** or
   **Settings → Fleet → Device claiming**. Verify the requester and compare
   the full device ID with the one on the Member computer.
3. Choose **Approve member** or **Decline**. If prompted, enter the approver’s
   authenticator code. Keep all three devices online until the new device appears.

An unanswered request expires after five minutes. Approval covers one device
in the current fleet. The requesting computer stays a Member. For phone
invitations and remote claim IDs, use an Owner or Manager device directly.

### Contact a headless device

1. On the coordinating device in desktop or web AMS, open **Add device →
   Other device → More options → Device without a screen? → Download contact file**. Keep
   AMS open. Transfer `AMS-contact.json` to the headless device.
2. On a running node, run `allmystuff connect request AMS-contact.json`.
   To start a new headless node with the file, run
   `allmystuff serve --contact-file AMS-contact.json`.
3. Review the introduction on the coordinating device. **Dismiss** ends
   it. **Send fleet invitation** asks the device to join.
4. On the headless device, run `allmystuff connect requests`. Verify the
   requesting device, number and fleet. Use the matching ticket with
   `allmystuff connect approve TICKET` or `allmystuff connect decline TICKET`.
   Confirm the new device appears in the fleet before closing AMS.

A file contains the coordinator’s public device identity, a random one-use
token, an expiry and a format identifier. It allows one introduction within
ten minutes while the coordinator is available. It cannot authorize a join,
grant access or enable public claiming. Replacing or invalidating the file
ends the previous invitation. Remove your local copy after use. If no one
can approve on the headless device, the introduction ends without a join.

### Claim a remote computer

Use **Add device → Other device** and enter its Connect Number. The device
must be online and unclaimed. Compare the requester’s name, fleet and
Connect Number before selecting **Join fleet**. Fleet owners and managers
can control the device and access its files. Decline unexpected requests.

**If both computers have joined a mesh**, use a one-time offer.

1. On the new computer, open **Settings → Fleet → Other ways to join → Offer on joined meshes…**.
   Review the listed meshes. AllMyStuff warns when it sees multiple fleets.
   This check is a snapshot. Anyone on those meshes, including someone who
   joins during the offer, could claim the computer. Continue only if you
   trust everyone who can join.
2. Choose **Offer for 5 minutes**. The offer ends after one claim or five
   minutes. Choose **Stop offering** in Fleet settings to end it early.
3. On the other computer, select the device under **Home → Needs
   attention** and choose **Claim**. If prompted, verify the name and
   choose **Allow once and claim**.

**For compatibility with earlier versions or delegated claiming**

1. On the new computer, choose **Settings → Fleet → Other ways to join → Create private ID**.
   In a browser, choose **Use a remote ID**.
2. Keep the ID private. Anyone who knows it can take control of the device.
   The offer expires after one claim or five minutes. Use **Stop offering**
   to cancel it early.
3. On the owner or manager device, go to **Add device → Other device**
   or **Settings → Fleet → Device claiming**. Choose **More options → Use a remote claim ID**
   if needed, enter the ID, check the destination fleet and confirm the claim.

A remote claim ID adds a computer to your fleet. To work with someone
else's computer while they keep ownership, use [Sharing](#share-with-another-person)
or [Support](#support) with their nine-digit Connect Number.

### Fleet settings by role

Open **Settings → Fleet** to see this device’s role. Hover over a lock,
focus the row with the keyboard or tap it to see who has access.

- **Members** can view the device list and leave the fleet.
- **Managers** can claim devices and manage members and other managers.
  On desktop they can also use Fleet security and manage other fleets
  that have explicitly included managers.
- **Owners** can also change ownership and grant external access.
  Only owners can change Fleet Venues and Connection type.

In the browser, make a manager a member before removing it.

### Fleet connections

Your devices can find each other across multiple venues in the same private
fleet. In **Networking**, an owner can switch the fleet on or off under each
venue. Review the change and choose **Continue** to apply it across the fleet.
To change several together, use **Settings → Fleet → Fleet Venues**.

**Turn on a replacement venue before removing the old one.** Devices that
depend on the old venue may disappear from view and lose remote access.
The fleet must keep at least one venue. Roles and permissions stay the same.

**Networking** shows your fleet’s current connection type and how many
devices are online. Owners and managers can also claim devices there.
Expand **Fleet bridges** to see both kinds of connection. **Direct** lets
you chat without granting management access. **Manages us** and **We manage**
show the direction of external management. A management bridge can be offline
while a device is reachable through another mesh. Pausing it keeps its grant in place.

**Connection type** controls which connections stay open. Select a diagram
to compare estimated direct links for the devices online now. Active sessions
and temporary fallback connections can change the actual count. Only an owner
can apply changes.

- **Full Mesh** keeps a direct connection between each pair of devices.
- **Ring** links neighbors and uses shortcuts. Devices pass messages along.
- **Hub** connects every hub to every other hub. Other members connect to
  two hubs by default. Change that number under **Advanced**.

Count each pair once. With four devices online, each has three direct
links. That makes six links across the fleet (4 × 3 ÷ 2). The default Ring
also reaches every device at this size. At six online devices, Ring plans
12 links and Full Mesh plans 15.

For a large fleet, choose computers that stay online. On each card, **Always**
pins a hub, **Never** excludes it, and **Auto** updates the preview as you
edit. Each Hub card shows availability and hours observed, including when
the device is offline. A device with no history shows **Not yet measured**. Each card shows **Will be: Hub** or **Will be: User** for the
proposed plan. For Full Mesh and Ring, open **Connections by device** to
see the same comparison. A hardware KVM stays next to its offline computer.

Choose **Apply** and review **Implications of this change**. **Cancel** keeps
your draft. **Continue** requests an authenticator code if required and
applies the change. Devices may briefly reconnect.

**Available** shows how often this computer could reach each device during
the hours it observed over the past week. For its own card, this computer
asks up to three regularly online fleet devices how often they could reach
it. Each sends only hourly totals for this computer. AMS averages each hour
by time observed and counts the longest observation in that hour once.
Opening Connection type reuses those summaries for 15 minutes.

If no other device can report yet, **Runtime** estimates how often AMS was
running here from local five-minute samples. Runtime alone cannot confirm
reachability. Auto uses Always On as a starting point until other devices
have observed this computer for six hours.

Auto favors a mix of devices that stayed available at different times.
You can still pick hubs manually. Preferences stay on this device. The
approved hub list is shared across the fleet until an owner changes it.

Connection preferences leave fleet roles and sharing permissions intact.

## Remote control

Open **Remote control** from Home or a device card. The default **Nodes**
view shows monitor layouts and shortcuts grouped by fleet. Switch to
**List** beside **Add device** to focus on one computer at a time.
The colors, role badges and online counts match the Devices graph for the
devices available here. Select a fleet heading to fold or reopen it.
Offline computers stay visible beside their attached KVMs. Expand **Offline**
to see other offline devices. Search shows matches inside collapsed groups.
Clear the search to restore your view. Hover over a shortcut or focus it with the
keyboard to see its name.

In **List** or **Nodes**, the gear beside your fleet opens **Fleet settings**.
On desktop, the gear beside a fleet you manage opens its roster once AMS
verifies the management link. A shared screen alone doesn't grant management.

When you manage another fleet, **Remote control** lists its verified computers
and KVMs even if nobody shared them separately. Devices that haven’t appeared
on the mesh yet have a **Connect via fleet** button. Choosing a device action
requests a management session for that device. If the request fails, check
the management link and the device’s status. AMS won't retry the action
under a different permission.

A KVM can also have its own screen share. A share of the attached computer’s
screen covers only that computer. Viewing a shared KVM screen doesn't give
you keyboard, mouse, power or appliance administration access.

Pick a monitor in the diagram or the display menu. Your selection follows
that computer when you switch views. Choose **Control** to use the mouse and
keyboard, or **View** to watch without sending input. Each button starts
the session directly. Available actions depend on the device and your access.

The **Remote Control** option in Sharing covers all current and future
monitors on that computer, plus sound, keyboard, mouse, and clipboard.
Choosing **View** for one session leaves the saved grant in place.

Use a [Chat call](#start-or-join-a-call) to share a monitor or app for one
session. Access ends when you leave.

On desktop, selecting the same computer again brings its console forward.
If the computer goes offline, leave the console open. It will try to
reconnect when the computer comes back. If startup fails before the window
opens, check the error in the main window and select **Remote control** again.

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
- On a phone, slide one finger on the picture to move the pointer. Tap
  **Left** or **Right** to click. You can press either button while moving,
  or hold a button first and slide another finger to drag. Lift the button
  finger to drop. You can hold both buttons and release them independently.
- Keep holding a button while you reposition your steering finger, pinch
  to zoom, or swipe two fingers on the picture to scroll the remote app.
- On desktop, sync clipboard text, images and files or drop a local file
  onto the remote desktop. In the web app, use
  [Files & drives](#files-in-the-web-app) for file transfers.
- Use **Relative Mouse** for games and other programs that capture relative
  movement. In **Settings → Apps → Remote control**, turn on
  **Auto-Hide Mouse** to capture the pointer with a click in fullscreen.
  The setting is off by default and applies across remote consoles. Press
  **Esc** to release the pointer.
- Hide the toolbar when you need the full remote surface.

**Viewing a browser device?** Keep the web app open on that device. In a
browser that supports screen sharing, the person there must select **Choose
what to share** and approve a screen, window or tab in the browser picker.
They keep keyboard and mouse control. To allow remote input, install and
connect the desktop app on the computer being controlled.

Camera access is separate from screen sharing. Sharing remote control does not
silently share a camera.

On Linux, keyboard and mouse control supports GNOME Wayland and X11. GNOME
desktop access requires an existing, unlocked graphical session; Always On
does not provide a login screen. See [Linux remote desktop access](linux-remote-desktop.md)
for session requirements and unattended-access limits.

If the computer has an attached KVM, the console can also expose its screen,
power menu, and install-media controls when your relationship permits them.

## Terminal

To run a command on another computer, open **Tasks → Terminal** on desktop
or in the web app. Search for the computer and open its terminal. The
computer must be online and you need fleet access or a **Terminal** grant.
A **Remote Control** grant alone doesn't give you a shell.

1. Before making changes, run `hostname` and `whoami`. Check the computer
   and account that answered, especially when Always On is running.
2. Choose **+** to start another shell. On desktop you can also press
   **Ctrl+Shift+T**.
3. To continue work already in progress, choose **Other Terminals** and
   select an open shell on that computer. Everyone attached to that shell
   sees the output and can type into it. Open a separate shell for
   independent work.

The browser can connect to a computer running AllMyStuff. To make a
computer available as a terminal host, install the desktop app or the
[headless node](#headless-machines) there.

### Run a command with amst

The desktop and headless installs include `amst`. Its `--list` command
shows the local computer and visible peers. A peer can advertise terminal
support even if you lack permission to open a shell. Use **Sharing** to
review or change persistent grants and **Fleet settings → External managers**
to review management. Neither `amst` nor `allmystuff` has a sharing editor.

List devices first.
Replace `Studio-PC` with the device name from the list. Use quotes around
a name containing spaces.

```sh
amst --list
amst Studio-PC --run "hostname"
amst Studio-PC --run "whoami"
```

For an interactive shell, run `amst Studio-PC`. Running `amst` without a
target opens a shell on **this computer**. To rejoin a running shell, list
the sessions and replace `term-3` below with the ID you want.

```sh
amst Studio-PC --sessions
amst Studio-PC --attach term-3
```

## Always On

On the computer you want to reach, open the desktop app and choose
**Settings → Always On** or use **Set up Always On** in the **App Status**
widget on Home. Once set up, that shortcut opens **Agents** instead.

Use **Add widget** on Home to keep **Always On** visible even when
everything is green.

- **Run as a service** keeps this computer reachable through AllMyStuff
  after you quit, while it’s awake and online. Choose **Install service**
  or **Start service** and look for **Running**.
- **Start with computer** opens the desktop app when you sign in.
  Turning it off leaves a running service available.
- **Keep running when I close the window** hides the app in the tray or
  menu bar. Choose **Quit** there to exit the app.

You can also stop, restart or uninstall the service here. Manage app updates
under **Settings → Updates**. After you upgrade, **What’s changed** opens
once in the main window. Reopen it from **Settings → Updates** or from
**Settings → About** in the native phone app. The highlights work offline.

Choose **Timeline** to browse previous releases. Search for a feature or
version, select **Milestones** for the major changes, or pick a series such
as **0.5.x**. Expand an entry to read its summary and open the corresponding
GitHub release. **This release** returns to highlights for your device.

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

Open **Tasks → Services** to reach a private dashboard, database or other
TCP service. On desktop, Sites gives an app on your computer a local
address for the service on the host.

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

In the web app, choose **Check HTTP service** on an available service to
preview its response. This checks plain HTTP only. To expose a local port,
map a service for another program or use a database client, use the
desktop app.

## Files and drives

Open **Tasks → Files & drives**. Choose where you want to work.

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

## Share with another person

Use **Sharing** on desktop to give another fleet ongoing access. All current
and future devices in the selected fleet can use each shared item.
A shared mesh is enough to get started.
You can also connect directly using a nine-digit Connect Number.

For a temporary share in the web app, open **Sharing → Shared by you**
and choose **+ New share**. Select a connected device, then **Choose files** or
**Choose folder** and **Share read-only**. Only that device can read the
selected files while the tab stays open. **Stop sharing** ends access.
Copies already downloaded stay with the recipient.

### Connect two fleets

1. In **Chat**, choose **Can’t see a fleet?**. In
   **Sharing**, choose **Connect a fleet**. One person copies
   **Your Connect Number** and sends it to the other.
2. Scan their QR code or enter their Connect Number. Select **Send request**.
3. Choose **Review** on the receiving device. If you dismissed the banner,
   open **Chat → Review connection request** or **Sharing → Connection requests**.
   **Waiting for approval** means the other device received the request.
   Older versions can accept from Chat or Sharing without confirming delivery.
4. Compare the codes on both devices. If they match and you recognize
   the other person, the recipient chooses **Connect fleets**. An owner or
   manager approves for the fleet. A standalone computer acts as a fleet of one.

The two approving devices appear in **Devices**. Your other fleet devices
get a private Chat contact. Sending a message from one of them introduces
just that device under the existing approval. Sharing from another computer
also introduces that source. The approving computer can be offline once it
has synced the contact to your device and the approval to the other end.
The device you contacted must be reachable for delivery.

Update both fleets for this behavior. Older versions can send the whole
device list. Updating cannot take back information already received.
Independent discovery, shared meshes, and existing grants still apply.
Connecting grants no new resources. Use [Support](#support) for help sessions.

If someone needs to manage a fleet, see [External managers](external-managers.md)
for how to grant, move, and revoke that authority. For access to a file,
service, or device, choose the resource below.

### Review your shares

**Sharing** opens in **List**. Each row shows what you share with a fleet
and what that fleet shares with you. The warning strip calls out ongoing
device access and broad permissions, even if a device is offline.
Check the contents of shared folders separately. The saved folder name
alone doesn’t tell you how much of a drive it covers.

Expand a row to see that fleet’s map without leaving the list. You can open
several rows to compare them. Your fleet stays on the left and the other
fleet on the right. Pink arrows point right for access you give. Teal
arrows point left for access you receive. The arrows show who grants
access even when the devices are idle. If your device uses reduced motion,
the arrows stay still. Hover over a device heading to highlight all the
connections from that device, including its shares with other fleets in **Map**.

Use **Manage access** on a device to see the relevant fleet. Choosing a
saved permission opens its source and highlights the matching item.
**View sharing** on an incoming resource shows the corresponding share.
When you review a service or folder in an app invitation, the same view
shows whether you’ve shared it with that recipient.

The share dialog also shows the selected fleet’s map. Use **Open in Sharing**
for the full view. Reviewing a link doesn’t start a session, send an
invitation or change a permission.

[See the share dialog and its fleet map](design/sharing-review.png)

On a phone, the arrows run directly between the two fleet cards. You
see one arrow for each direction in use, with the shared items grouped
below. Select the fleet on the right to see its devices. On wider
screens, choose **Map** to see your fleet alongside all matching fleets.

![Sharing with one fleet expanded in the demo](design/sharing-inline.png)

[See the same fleet on a phone](design/sharing-inline-phone.png)

### When fleets manage each other

A violet shield and an arrow toward you mean **We manage them**. An
amber shield and an arrow toward them mean **They manage us**. Each
arrow points to the fleet receiving access. A fleet can have both.
Select a shield in the map to open External managers.

If you manage Alex’s fleet, your shares to Alex still get individual
warnings. If Alex’s fleet also manages yours, you’ll see one warning
about that broader access. Management permanently replaces existing
shares in its direction as devices sync. Removing management leaves
those shares off. Check [External managers](external-managers.md#what-happens-to-shares)
for devices that still need to confirm the change.

![One-way and mutual management in the demo fleet](design/sharing-management-map.png)

### Choose what to share

On desktop, find the fleet by name, device or item. If two fleets use the
same name, look for the device name or short ID underneath. Select the
device count to see who belongs to the fleet.

1. Expand the fleet. Select an item under **Shared by you** to find its
   permission, or select **+ Share** and pick a computer under
   **Share from**. Scroll past the first six cards or type a name in
   **Find device**. Online devices appear first, followed by offline ones.
   Within each group, devices with more active connections come first,
   then those with more shared items. Select a card to change the source.
   To edit another computer in your own fleet, it must be online and
   you must be an owner or manager.
2. Use **Choose folder or drive** to share only what they need.
   Under **Services**, pick the individual services they can reach.
3. Check the additions and removals, then select **Apply changes**.
   You can edit multiple computers before applying. In **Devices**, open
   **Manage Sharing** to use the same controls for a single computer.

![Share from showing six device cards in a fleet of 17](design/sharing-source-picker.png)

For a one-time presentation, start a call in [Chat](#chat). For help with
a problem, use [Support](#support). If someone administers your fleet,
review the broader powers of [External managers](external-managers.md).

Expand **Device access** only if you want to grant ongoing access.
**Remote Control** includes all screens, sound, keyboard, mouse and clipboard.
**Terminal** lets someone run commands, including ones that change or
delete files. Select **Review access**, consider the alternatives, then
verify the fleet, devices and permissions before granting access.

### Manage incoming and outgoing shares
**Shared with you** lists what you can open on each of their devices.
Use **×** beside an item or **Dismiss all** for the selected fleet.
Dismissals sync across your devices, including when they reconnect.
Open **Dismissed** to restore an item or all items still shared with you.
New, different items still appear. Dismissing an item leaves the sender’s
grant, your outgoing shares and the connection intact.

To revoke an item you shared, deselect it and apply the change. To remove the
direct route, open **Networking → Fleet bridges** on the device that connected
your fleet. Find the other fleet and choose **Disconnect → Confirm disconnect**.
Other devices show **Manage on** with the device name. You can also disconnect
from **Sharing → •••** beside the fleet. In List and Map, **Visibility** opens
these controls when the direct connection is your only route to that fleet.
It disappears when another shared mesh can reach them. Shared meshes, saved permissions and
external management remain in place. The other device may still appear under Local.

### Bring older shares into a fleet

AMS upgrades existing device shares automatically. A saved direct roster
can be used immediately. For a shared mesh, the device you shared with
confirms its fleet when it reconnects. The same items become available
to the rest of that fleet, including future members. A view-only screen
stays view-only. Names alone never identify who gets access.

## Meshes

The fleet shares the list of saved meshes. Each device keeps its own switches.
In **Devices**, open **Meshes** on a card to change just that device’s participation.
**Add mesh** saves a public mesh switched off across that fleet. **Delete from fleet**
removes it everywhere, including on devices that reconnect later. Owners and
managers with device access can also do this for a managed fleet. The private
fleet mesh stays protected.

A device that misses an edit can catch up from another fleet member.
The devices compare saved revisions when they reconnect and periodically
while online. A deletion stays recorded so an old copy cannot bring the mesh back.

Hover over **Networking** to switch meshes on or off without leaving your
current page. With the button focused, press ↑ or ↓ to open the switches
and Escape to close them. Click **Networking** to open the full page.
On a phone or tablet, tap **Networking** to open the mesh picker. Tap it
again or choose **Manage Networking** to open the full page.
At the top, enter a mesh name and select one or more venues. All are
preselected. Deselect any where you don't want this device to appear.
You can also paste an invite with its own venues or choose **Import from file**. To create
a mesh with a generated name, leave the name blank and select **Join mesh**.

- **Venue** is a virtual place for devices to gather and signal to each other.
- **Mesh** is a signal name that devices gather under at a venue. Mesh peers
  can find one another. Access comes from fleet membership, a share, a call,
  or support consent.
- **Fleet** is the private mesh for your personal devices to find each other
  across venues. Use **Home → Add device** to claim another computer.

**Venues & meshes** lists each mesh under every venue. Local discovery
stays separate. A venue switch pauses discovery there on this device
without changing the saved switches or the fleet's shared settings.

**Sync Lock** starts on for the venues you joined. Hover over a lock to
see the linked switches. Changing one changes the others for that mesh.
To switch independently, click the lock and confirm **Unlock**.
Re-locking follows the linked group. A venue you skipped stays off until
you opt in. Choose **Edit venues** or **Edit meshes** for advanced settings.

To run your own connection servers, follow the
[MyOwnMesh hosting guide](https://github.com/mrjeeves/MyOwnMesh/blob/main/docs/SERVICES.md).
Use **Networking → Add venue** to enter the server addresses. Join the same
mesh at that venue on both devices and test from separate networks.
Check other enabled meshes and default servers too. Leaving signaling
blank can let devices fall back to public servers.

## Chat

Open **Tasks → Chat** and choose **My devices** or a fleet on a shared
mesh. Both sides need a build with encrypted Chat. If you can’t see
the fleet, choose **Can’t see a fleet?**. Scan a QR code or enter their Connect Number
to request a direct connection. Choose **Turn on or join a mesh** to find fleets on
a shared mesh. Choose a saved mesh or enter a mesh name or invite. Other
people on that mesh can see your device. Open a chat from the results.
Chat alone grants no device access.

Open **Chat settings** from the Chat menu or go to **Settings → Apps → Chat**.
Choose a theme under **Chat colors**. You can also pick separate colors for
sent messages, received messages and the background. The changes apply to
all conversations on this device. **Reset colors** restores Classic.

Chat messages use [hybrid post-quantum encryption](CHAT.md#protocol-for-review).
[Check the mesh link](../README.md#hybrid-post-quantum-key-exchange)
separately if you need to verify its protection. Native audio and video
streams still use classical encryption.

Expand a fleet to see its devices and who is online. Everyone in both
fleets can read the conversation. Use **My devices** to send notes and files
within your own fleet.

By default, people see one fleet name across all your devices. A fleet owner
can open **Settings → Apps → Chat** and check **Show my device name alongside my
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

To guide someone to a screen, choose **Share app** from the phone’s paperclip
or **App** from the sharing menu. Pick a [built-in shortcut](APPS.md#share-a-built-in-shortcut)
such as **Remote control** or **Settings → Fleet**. They open it on their
own device without installing anything or changing access.

Use the sharing icon beside the paperclip to send a resource card. Cards
can point to your device, shared folders, drives, Sites, Remote Control,
Terminal or Support. Everyone in the conversation sees the card. Choose
**Review sharing** to review permissions separately. Support still requires
approval.

On desktop, the node encrypts the local Chat archive and search index.
**Back up your profile before upgrading** if you need to run an older
version again. Read [Chat security and compatibility](CHAT.md) for the
migration, key storage and limits. Leave Always On running to receive
messages when the desktop app is closed.

<a id="rooms"></a>

### Start or join a call

1. Open a fleet or group conversation and choose **Start Call**. AllMyStuff
   posts an invitation in that conversation. Your mic and camera start off.
2. Choose **Join** on the invitation while the host is still in the call.
   Use **Open Call** to return to a call you already joined.
3. Turn on the microphone or camera you want to use. **Voice and video
   work in the web app** as well as on desktop. Allow access when the
   browser asks. If **Share screen** is available, select what to share
   in the browser picker.
4. Choose **Leave** to disconnect or **End call** as host to end it for everyone.
   To call again, start a new call in the same conversation.

With the call in focus, **M** toggles your microphone and **V** your camera.
Desktop also offers system audio and a separate control option for eligible
fleet members. In-call chat is temporary. **Shared Files** on desktop lets
others download files while you’re present. Send messages and
[attachments](#chat-attachments) in the original conversation to keep them.

Groups and calls replace the old Rooms list. Updating removes saved rooms
on that device. It leaves Chat history, groups and downloaded files intact.

### Messages and conversation controls

Choose the smiley beside the message box to search for emoji, browse
categories or change the skin tone. You can also paste emoji or use your
device’s emoji keyboard. A line containing only one to five emoji appears
larger. Use **Shift+Enter** in Chat to start a separate line. Six or more
emoji and lines that include text stay at the usual size.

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
pasted screenshots and in-call messages stay in the current session.

### How delivery works

**Via your fleet** means another device in your fleet can carry your text
reply even if your phone doesn't share a mesh with the recipient.
**Queued on fleet** means a helper has a copy. **Delivered** means the
other fleet acknowledged it. See [how replies travel](CHAT.md#replying-through-your-fleet).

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

On a phone, tap the paperclip for **Take photo**, **Photos and videos** or
**Choose files**. Previews can travel with a queued message. In a fleet
conversation, tap **Download** to get the original even if your phone
doesn't share a mesh with the sender. Chat tries the sender first, then
looks for the device that delivered the message. That device can stream
the file without saving another copy. Keep the routing devices and a
device with the original in the sender's fleet online during the download.

In a fleet or group conversation, choose the paperclip, select the files,
review the attachments and press **Send**. You can also drop files onto the
conversation or paste a screenshot. Find earlier attachments in **Details
→ Files** and photos and videos in **Details → Media**.

#### View photos and videos

Tap a photo to enlarge it, then tap again to open the gallery. You can
also double-tap to open the gallery directly. While the original downloads,
the available preview and progress follow you between views.

Use the arrows, the left and right arrow keys, or a horizontal swipe to
move between photos and videos. If you've zoomed in, fit the photo again
before swiping. Tap a fitted photo to return to the conversation.

Choose **Watch here** to play a downloaded video. If your player can't
open it, **Try compatible preview** makes a temporary copy on this device
when supported. **Use original video** switches back. You can still download
the original and open it in another player.

#### Where attachments are stored

- **Sending from the web app** uses browser storage. Keep the app open and
  connected while the recipient downloads the file. Clearing site data can
  remove the browser copy.
- **Sending from the desktop or native phone app** saves a copy in **Fleetfiles → Desktop →
  Attachments**. Your fleet can open it from Fleetfiles. Other participants
  can download that file when a device in the sending fleet can supply it.
  They get access to the file alone.

On desktop, **Settings → Apps → Chat** and **Settings → Files** edit the same
**Attachment storage** limit. By default, Chat can use all remaining
protected Fleetfiles space. A custom limit caps the total for that folder
within your allocation.
If a batch runs out of space, make room in Files & Drives or adjust Storage.
The unsent items stay in the conversation draft while the app is open.

On the sending device, choose **Remove** on the file card and confirm.
The desktop moves the Fleetfiles copy to your operating system’s Recycle
Bin or Trash. The file stops counting against your Fleetfiles allowance.
Other devices learn about removal when they sync. Restoring the file does
not reactivate the old link. Send it again to share it. The original file
and copies already downloaded stay where they are.

### Notifications

Open the bell or **This Device → Notification history**. **All Read** marks
the history as read. **Clear…** lets you clear read entries or all entries
on this device. Chats and Support requests stay in place.

Open **Settings → Notifications** on each device. On desktop, alerts are on
by default while AllMyStuff is running, including in the tray. On mobile
and in supported browsers, enable them there and allow the system prompt.
Use **Send test notification** to check delivery without contacting anyone.
Ordinary alerts need the app to be running and receiving messages.
For Chat in a closed browser,
[pair a trusted computer](#chat-alerts-for-a-closed-browser).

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

The bell shows the newest five notifications. A red dot means unread
alerts. A yellow dot means at least one status under **Needs attention**
is unseen. Unread chats count toward the Chat badge and use the usual
notification history. They never light the yellow dot. When both dots
apply, yellow peeks out behind red.

Choose **Mark seen** beside a status to keep it in the list and stop it
from lighting the yellow dot. Select **✓ Seen** to undo. **Mark all seen**
includes collapsed statuses. Opening the list alone leaves the dot alone.
Seen marks and their undo sync across your fleet. New or changed conditions
can light the dot again. Select an AllMyStuff update here to review it in
**Updates**. Statuses reported by other online devices open the corresponding
device in **Devices**. Marking a status seen leaves unread alerts and Chat messages alone.

Select **View all notifications** for the full history in **This Device**,
50 at a time. Open an alert to read it, or choose **Mark all read**. Dismiss a
single item with **×** or use **Clear…** to clear read alerts or the entire
history. Reading and clearing sync for matching notifications across your fleet.
These controls leave conversations and Support requests intact. AMS exchanges
event fingerprints and status categories. Each device keeps its own previews.
The most recent 4,096 status changes and notification receipts are retained for
devices that reconnect.

**History limit** defaults to 1,000 notifications per device. Enter a positive
whole number and choose **Apply**. When the list reaches the limit, each new
alert replaces the oldest one. Larger limits use more storage. You can keep
this local history with **Show system notifications** turned off.

Opening a notification never
grants access. Review the request and verify the code inside AllMyStuff.

### Chat alerts for a closed browser

On a phone, [link the Home Screen app](#connect-a-phone) first. If you
paired a tab instead, you may need to link the Home Screen app separately.

1. Keep a trusted fleet computer online with [Always On](#always-on)
   running so it can receive Chat when its desktop window is closed.
2. In the web app, open **Home → Notifications** or **Settings →
   Notifications**. Enable notifications and allow the browser or system
   prompt. If you previously blocked alerts, allow them in system or
   browser settings first.
3. Check **Chat** and **Chat when the app is closed**. The latter and
   **Only alert in the background** are on by default. You still need
   permission and a paired computer for closed-app delivery.
4. Under **Send from**, leave **Automatic** selected or choose a
   specific computer. Choose **Pair sender** if offered. Look for **Ready
   for Chat alerts** during setup or **Paired with** and an online computer
   in Settings.

**Automatic** includes your computers and any eligible
[external managers](external-managers.md#use-a-manager-for-chat-delivery).
Chat messages and game turns can travel through either, even with alerts
off. In a [turn game](CHAT.md#fleet-hosted-turns), everyone who can
reach the host’s relay can leave moves there, even while the host’s
phone sleeps. Reopen Chat to continue on the same card.

To test, close the phone app, leave the phone connected to the internet
and have someone send you a new Chat message. A call invitation triggers
the same generic alert as a message. Open Chat to join. If all paired
computers are offline, bring one back online and check its status.

Your computer gives ordinary delivery a five-second head start. For a
recent message still waiting for your browser, it can send an empty request
through the browser’s push provider. The provider can see delivery timing
and the computer’s IP address. The generic alert contains no message,
sender name or link supplied by a peer. Multiple paired computers can send
the same wake-up. The browser groups these alerts where supported.

An open web app requests pending deliveries when it receives a wake-up,
regains connectivity or comes back into view. You can open the app to catch
up without sending a message. A closed app syncs through your fleet when
you reopen it. Old history, live Support sessions and call activity outside
this queue do not trigger a wake.

Turn off **Chat when the app is closed** to revoke subscriptions.
Pairing stores a signing key and the subscription endpoint in each
computer’s local Chat database. Protect that file like your Chat history.
If you remove the browser from the signed roster, the computer stops
sending to it. No AMS notification server or incoming port is required.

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

**In the web app**, expand **Browser connections** to check latency to
a connected computer, log connection changes while viewing or check site
storage. **Keep site data** asks the browser to retain local data where
supported. You can capture browser traffic here. To see system processes,
hardware usage or temperatures, open Performance on the computer itself.

**On desktop**, Performance opens in **System** by default and shows
total device usage. Switch to **AllMyStuff** to isolate the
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
- **Pop out** opens the full dashboard the first time, with 100% opacity
  and **Always on top** off. Choose **Compact** for a four-graph widget or
  **Expand** for the dashboard. Each view remembers its own monitor, size
  and position. AMS also remembers which view was open when you quit.

Both windows and the previews share five minutes of history. By default,
AMS samples every 30 seconds in the background and every two seconds while
the dashboard is visible or the popout is open. Adjust these intervals,
temperature colors and popout appearance under **Settings → Apps → Performance**.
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

Desktop counts encoded screen and audio separately from MyOwnMesh
application and background frames, before transport overhead. The web app
counts WebRTC data channel frames, including screen frames, and tracks
signaling events separately. Expect different totals for the same session.

## Support

Open **Tasks → Support**. In the web app, choose **Help someone** to
connect to another computer or **Get help** to receive a request. When
receiving help in the web app, you can chat and, where supported, choose
a screen to show. Keyboard and mouse control stay with you. For hands-on
control or local diagnostics, run the desktop app on the computer receiving
help.

On desktop, your Connect Number comes first. Select it to copy
the number. **Offer support** is on the right, or at the bottom on narrow
screens. To help someone, enter your name and their nine-digit
Connect Number and choose **Send request**. They review your request before a connection opens. Reconnect from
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

When helping a desktop user, the helper starts with Toolbox and chat. They
can open full remote control from chat if needed. On a compatible computer
you have permission to control, **Remote control → Open Toolbox** also
opens its tools directly. Supported remote applications run on that
computer and appear in their own windows on yours. Both people share the
same desktop input, so coordinate before using the mouse or keyboard.

<a id="support-number-approval"></a>

### Approve a support request

In **Devices**, select **Support** on the card for an eligible PC or
KVM in your fleet. The remote approval dialog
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

Open **This Device** at the right of the header to manage this computer.

- Select its icon to change the icon and colors on both this page and the
  graph. Select the pencil to rename it. Clear the name to use the hostname.
- Use **Rescan** to refresh hardware and storage details. The gear next to it
  opens the same device actions as the graph card.
- Review active connections and notification history. Copy the device ID
  if you need to identify this computer to another person.

The Settings app opens **This Device**. Choose **Fleet** just below it, then
select the device count to expand the list of members. Owners can edit
**Fleet owner** here. **Settings → Devices** manages remembered devices.
Use **Font Size** for text scaling and **Files** for storage.
Under **Settings → Apps**, choose **Agents** for skill setup, **Chat** for
attachments and identity, or **Performance** for sampling and popout
settings on desktop. Open **Sharing** or **Support** from Home.

On Windows, the desktop and PowerShell installers default to
`%LOCALAPPDATA%\AllMyStuff`. Choose another folder in the installer or
pass `-Prefix` to the PowerShell script. The [terminal installers](../README.md#install)
can update your user PATH or shell startup file.

The Windows desktop installer includes Microsoft’s signed Visual C++
runtime for the mesh daemon. The PowerShell installer downloads and verifies
the same prerequisite. The app and node include their own C/C++ runtime,
including in portable downloads and self-updates.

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

From another authorized device, [open a terminal](#terminal) and check the
host name. For command-line access, use [amst](#run-a-command-with-amst).

## Agents

The [published skill](https://allmystuff.works/SKILL.md) can update between
app releases. Use it for the latest instructions, even if you installed
the desktop app earlier.

On Home, open **Agents** and choose **Install skill**
for a detected agent. **View skill** opens the source and **Copy setup
prompt** gives you a message you can paste into your agent.

To start from an agent before installing the app, paste this prompt:

```text
Install the AllMyStuff skill from https://allmystuff.works/SKILL.md for this agent, including its linked reference guides. Compare any existing copy and preserve local edits. Then check which devices I can reach from here. Ask before installing software or changing access.
```

Reload skills or start a new agent session if needed. Run the agent on the
computer with AllMyStuff access. An agent running in a cloud workspace may
have no way to reach the app on your computer.

**Already installed?** The desktop installer leaves existing copies alone.
Use **Copy setup prompt** to compare the folder shown under **Agents** with
the [published skill](https://allmystuff.works/SKILL.md) and its linked
guides. Review any personal changes before updating the folder together.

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
npx skills add https://allmystuff.works -g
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

For offline access to every guide, download the standalone
`allmystuff-skill-<version>.zip` and its matching checksum from the
[AMS release](https://github.com/mrjeeves/AllMyStuff/releases/latest).
Verify the checksum and extract the `allmystuff` folder into your agent's
skills directory. Keep `references/` beside `SKILL.md`. The desktop
installer also includes these guides. A single-file install from
[the website](https://allmystuff.works/SKILL.md) can read missing guides
online from the public AMS repository.
These are the default personal paths used by **Settings → Apps → Agents**. If you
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

For [Apps](APPS.md), give the agent the result you want. It can use the
builder on a computer with AMS controls, or prepare a portable app file
when it only has a shell.

- “Make a private app for our review dashboard on the studio PC. A link to
  cut 42 should open that cut. Test it here and leave it unsent.”
- “Share Review with Alex’s fleet in Chat at cut 42. Grant access to the
  review service only. Leave the media drive private.”
- “Install the app from Studio’s original Chat invitation on this computer.
  Open the linked cut and check that it plays.”

A link selects an item. A service grant covers the whole service for the
receiving fleet. Use the service’s own permissions to limit access to a
particular project. A portable private file installs as a copy. To invite
another fleet, create the original in the builder.

The skill explains how to use the app and its terminal. Your existing
permissions still apply. Seeing a device in the list only confirms discovery.

## When something looks stale

| What you see | Try first |
| --- | --- |
| The phone pairing code expired | Choose **New code** on the PC. Scan it from inside the [Home Screen app](#connect-a-phone). |
| The browser can’t see a nearby PC | Use [QR or Connect Number pairing](#use-a-browser-as-a-device) or review an offer on a [shared mesh](#claim-a-remote-computer). |
| The web app looks out of date | Use the toolbar refresh to check for a new build and choose **Reload & update** when offered. On a phone, pull down on the app name or title bar, even partway down a list. Release when you see **Release to refresh**. You can also pull from the top of the page. Avoid clearing site data, which can erase the browser identity. |
| A monitor stopped updating | Wait for the computer to come back online or click the active monitor again to reconnect its video. |
| No alerts with the phone locked | Check [closed-app alerts](#chat-alerts-for-a-closed-browser) for a paired PC that's online. |
| Missing desktop hardware or connections | Use **Refresh** in the main toolbar. It rescans this computer and refreshes connections. |
| One computer's details are stale | Use **Refresh** on its device card. Check that it is awake and online. |
| A fleet appears twice | Check [Devices and fleet grouping](#devices-and-fleet-grouping) before changing membership. |
| A drive is unavailable | Check the source, then choose **Refresh mapping** under **Files & drives → Drives**. |
| A hosted port is missing | Confirm the service is listening on the host, then choose **Rescan** in **Services**. |
| Components have different versions | Open **Settings → Updates** and compare installed and pinned versions. Repair only the component that is out of sync. |

If a device is visible but a control is missing, check what access you have
through fleet membership, a share, a call, or a support session. Joining
another mesh does not grant more permissions.

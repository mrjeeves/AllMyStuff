# Remote access and services

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

| I need to | Open |
| --- | --- |
| See or control a desktop | [Remote control](#remote-control) · [Linux session setup](linux-remote-desktop.md) |
| Use a shell or run a command | [Terminal](#terminal) · [amst](#run-a-command-with-amst) |
| Keep a computer reachable after quitting AMS | [Always On](#always-on) |
| Open a private site or connect to a port | [Services](#sites) · [Create a client app](APPS.md#create-your-own-app) |
| Power on a machine or use its firmware | [Hardware KVM](#kvms) |
| Check resource use or network traffic | [Performance](#performance) |
| Run AMS without a desktop | [Headless install](#headless-machines) · [Request a connection](USING-ALLMYSTUFF.md#contact-a-headless-device) |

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

Use a [Chat call](MESSAGES.md#start-or-join-a-call) to share a monitor or app for one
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
  [Files & drives](FILES.md#files-in-the-web-app) for file transfers.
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

To run a command on another computer, open **Terminal** on desktop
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
- **Reopen windows** is on by default for this computer. When AllMyStuff
  starts, it brings back the app windows you left open in their saved
  positions. If you start minimized, open AllMyStuff from the tray or menu
  bar first. A locked desktop waits for unlock. Remote sessions, terminal
  sessions, calls and invitations require a fresh action. Turning this off
  leaves **Start with computer** and the background service unchanged.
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

Open **Services** to reach a private dashboard, database or other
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

## KVMs

Open **Remote control → KVMs** to see available KVMs grouped by fleet.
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

# Using AllMyStuff

[All guides](README.md) · [Open the web app](https://allmystuff.works/app/) · [Download for desktop](https://allmystuff.works/download/) · [Troubleshooting](#when-something-looks-stale)

Start with the device you want to reach. A **fleet** groups your devices.
A **mesh** helps them find each other. To work with someone who keeps
ownership of their computer, [connect your fleets](SHARING.md#connect-two-fleets)
and choose what to share.

| What are you setting up? | Next step |
| --- | --- |
| My first computer | [Start a fleet](#first-time-setup) |
| Phone or tablet | [Scan the PC’s code](#connect-a-phone) · [Return to the same browser device](#use-a-browser-as-a-device) |
| A second computer | [Use its Connect Number](#add-a-computer-to-your-fleet) · [Across networks](#claim-a-remote-computer) |
| A server with no screen | [Install the node](REMOTE-ACCESS.md#headless-machines) · [Request a connection](#contact-a-headless-device) |
| A device I can already see | [Devices](#devices-and-fleet-grouping) · [Fleet roles](#fleet-settings-by-role) · [Meshes](#meshes) |
| An agent | [Install the skill](#install-from-an-agent) · [First connection](#first-connection) |

## Which app should I use?

- **On the computer you want to reach**, install the desktop app. Enable
  [Always On](REMOTE-ACCESS.md#always-on) if you want it to stay reachable after you quit.
- **On a phone or another computer**, use the [web app](#use-a-browser-as-a-device)
  to control a desktop, open a terminal, transfer files, or chat. The browser
  stores its own identity. On a phone, install the Home Screen app before
  pairing and use that same app when you return. For alerts while it's closed,
  [pair an Always On computer](MESSAGES.md#chat-alerts-for-a-closed-browser).
- **On a server without a display**, follow the [headless setup](REMOTE-ACCESS.md#headless-machines).

## First time setup

Install AllMyStuff on a computer you want to reach while you're away.
On macOS and Linux you can [install from a terminal](../README.md#install).
Enable [Always On](REMOTE-ACCESS.md#always-on) if you want the computer to stay available
after you quit the app.

On the first computer, choose **Start a fleet**. Then choose what to link.

- **Phone or tablet** — [Scan the private QR code](#connect-a-phone).
- **Second computer** — Choose **Link another computer**. On the new
  computer, choose **Join my fleet**. Follow the [Connect Number steps](#add-a-computer-to-your-fleet).
- **Just this computer** — Choose **Link another computer → Start with just
  this computer**. Enter the computer name and your name, then select
  **Start my fleet**.

If you skipped setup, return to **Settings → Fleet**. Choose **Make claimable**
when another computer will invite this one. A computer you intend to keep
in a different fleet can [connect without joining](SHARING.md#connect-two-fleets).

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
   [Always On computer will send alerts](MESSAGES.md#chat-alerts-for-a-closed-browser).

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
3. Choose **Approve member** or **Decline**. Follow the [fleet approval](HOME.md#fleet-authenticator)
   prompt if one appears. Keep all three devices online until the new device appears.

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
else's computer while they keep ownership, use [Sharing](SHARING.md#share-with-another-person)
or [Support](SHARING.md#support) with their nine-digit Connect Number.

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

### Devices and fleet grouping

Open **Devices** to see the [device graph](design/allmystuff-app.svg).
Use **Grid** for connections and drag-to-share, or **List** to search by
device, fleet or mesh. Cards fill the available width in both views.
Searching opens matching fleets. Clear the search to restore your folds.
Open **Device claiming** to find nearby devices or send a request by
Connect Number. Choose [remote claiming](#claim-a-remote-computer) for
other methods. Use the mesh filter to narrow the graph. **Venn** groups
devices by their overlapping memberships.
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

To [share with another fleet](SHARING.md#share-with-another-person), drag a device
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

Open **Settings → Devices** to find a computer by name, fleet, mesh or ID.
Use **Add device** to pair one. If a device is already offering to join,
choose **Review** under **Ready to claim** to check its identity first.

- **Your fleet** shows your devices. Expand one for **Manage fleet** or
  open an online computer with **View in Devices**.
- **Connections** includes shared access, Support, active sessions and
  requests waiting for fleet approval. A pending device hasn’t joined yet.
- **Saved** lists devices you chose to remember on this computer or browser.
  Saving a device or removing it from this list leaves access unchanged.
- **Discovered** shows other devices seen on your meshes. Choose **Save**
  to find one later. Choose **Show all** to clear the category filter.

Select a status count like **offline** to narrow the list. Expand a device for the last
time it was seen and its last known details. These local records can be a few
minutes behind. **Discovered → Forget offline** only clears matching offline
discoveries after confirmation. Devices that reconnect, gain a relationship
or start joining your fleet are kept. A forgotten device can appear again on
a shared mesh.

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

## Fleet connections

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
your draft. **Continue** applies the change. A legacy external authenticator
may still require its own code. Devices may briefly reconnect.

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

## Answer app requests from another device

When an app asks for access on your computer, open the bell or **App Library**
on your phone or another unlocked fleet device. Look for **App permissions**.
Check the app name, the device that asked and what it wants to do. You can
also approve a single copy of a Requestable app for another fleet here.

Your answer applies to the device named on the card. The first answer it
receives closes the request across the fleet. To change a saved choice,
open **Settings → Apps** on that device and select the app. Clearing an
alert leaves the request in App Library until someone answers or it expires.

Keep AMS open and connected on both devices. Limited devices and external
managers can’t answer for your fleet. Enter PINs, answer system prompts and
review captured photos or recordings on the device using them.

## Agents

The [published skill](https://allmystuff.works/SKILL.md) can update between
app releases. Use it for the latest instructions, even if you installed
the desktop app earlier.

On Home, open **Agents** and choose **Install skill**
for a detected agent. **View skill** opens the source and **Copy setup
prompt** gives you a message you can paste into your agent.

To start from an agent before installing the app, paste this prompt:

```text
Install or update the AllMyStuff skill from https://allmystuff.works/SKILL.md, including its linked guides. Preserve local edits. Check the installed AMS commands and show me what you can do in my open apps, plus how you can create or update an app. Leave apps, permissions and devices unchanged.
```

Reload skills or start a new agent session if needed. Run the agent on the
computer with AllMyStuff access. An agent running in a cloud workspace may
have no way to reach the app on your computer.

Try asking your agent to **keep score as you call out points**. It can
[discover the actions in your open app](../skills/allmystuff/references/controlling-apps.md)
and use them to read the board, add points and check the result. Local agents
can connect by default while the app is open and AMS is unlocked. Use **Stop**
to end a session. To review or block connections, choose **Ask every time** or
**Deny** under **Settings → Apps → [app] → Agent access** on that computer.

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

## Windows installation notes

On Windows, the desktop and PowerShell installers default to
`%LOCALAPPDATA%\AllMyStuff`. Choose another folder in the installer or
pass `-Prefix` to the PowerShell script. The [terminal installers](../README.md#install)
can update your user PATH or shell startup file.

The Windows desktop installer includes Microsoft’s signed Visual C++
runtime for the mesh daemon. The PowerShell installer downloads and verifies
the same prerequisite. The app and node include their own C/C++ runtime,
including in portable downloads and self-updates.

## When something looks stale

| What you see | Try first |
| --- | --- |
| The phone pairing code expired | Choose **New code** on the PC. Scan it from inside the [Home Screen app](#connect-a-phone). |
| The browser can’t see a nearby PC | Use [QR or Connect Number pairing](#use-a-browser-as-a-device) or review an offer on a [shared mesh](#claim-a-remote-computer). |
| The web app looks out of date | Use the toolbar refresh to check for a new build and choose **Reload & update** when offered. On a phone, pull down on the app name or title bar, even partway down a list. Release when you see **Release to refresh**. You can also pull from the top of the page. Avoid clearing site data, which can erase the browser identity. |
| A monitor stopped updating | Wait for the computer to come back online or click the active monitor again to reconnect its video. |
| No alerts with the phone locked | Check [closed-app alerts](MESSAGES.md#chat-alerts-for-a-closed-browser) for a paired PC that's online. |
| Missing desktop hardware or connections | Use **Refresh** in the main toolbar. It rescans this computer and refreshes connections. |
| One computer's details are stale | Use **Refresh** on its device card. Check that it is awake and online. |
| A fleet appears twice | Check [Devices and fleet grouping](#devices-and-fleet-grouping) before changing membership. |
| A drive is unavailable | Check the source, then choose **Refresh mapping** under **Files & drives → Drives**. |
| A hosted port is missing | Confirm the service is listening on the host, then choose **Rescan** in **Services**. |
| Components have different versions | Open **Settings → Updates** and compare installed and pinned versions. Repair only the component that is out of sync. |

If a device is visible but a control is missing, check what access you have
through fleet membership, a share, a call, or a support session. Joining
another mesh does not grant more permissions.

## Related guides

**[Home, widgets and settings](HOME.md)**<br>
<a name="the-main-view"></a>[The main view](HOME.md#the-main-view) ·
<a name="this-device-and-settings"></a>[This device and settings](HOME.md#this-device-and-settings)

**[Remote access and services](REMOTE-ACCESS.md)**<br>
<a name="remote-control"></a>[Remote control](REMOTE-ACCESS.md#remote-control) ·
<a name="terminal"></a>[Terminal](REMOTE-ACCESS.md#terminal) ·
<a name="run-a-command-with-amst"></a>[Run a command with amst](REMOTE-ACCESS.md#run-a-command-with-amst) ·
<a name="always-on"></a>[Always On](REMOTE-ACCESS.md#always-on) ·
<a name="sites"></a>[Sites](REMOTE-ACCESS.md#sites) ·
<a name="kvms"></a>[KVMs](REMOTE-ACCESS.md#kvms) ·
<a name="performance"></a>[Performance](REMOTE-ACCESS.md#performance) ·
<a name="investigate-recurring-network-traffic"></a>[Investigate recurring network traffic](REMOTE-ACCESS.md#investigate-recurring-network-traffic) ·
<a name="headless-machines"></a>[Headless machines](REMOTE-ACCESS.md#headless-machines)

**[Files, storage and mapped drives](FILES.md)**<br>
<a name="files-and-drives"></a>[Files and drives](FILES.md#files-and-drives) ·
<a name="files-in-the-web-app"></a>[Files in the web app](FILES.md#files-in-the-web-app) ·
<a name="keep-a-file-on-this-device"></a>[Keep a file on this device](FILES.md#keep-a-file-on-this-device) ·
<a name="work-with-files"></a>[Work with files](FILES.md#work-with-files) ·
<a name="file-history-and-storage"></a>[File history and storage](FILES.md#file-history-and-storage) ·
<a name="browse-a-device-directly"></a>[Browse a device directly](FILES.md#browse-a-device-directly) ·
<a name="map-a-drive-or-folder"></a>[Map a drive or folder](FILES.md#map-a-drive-or-folder)

**[Sharing and Support](SHARING.md)**<br>
<a name="share-with-another-person"></a>[Share with another person](SHARING.md#share-with-another-person) ·
<a name="connect-two-fleets"></a>[Connect two fleets](SHARING.md#connect-two-fleets) ·
<a name="review-your-shares"></a>[Review your shares](SHARING.md#review-your-shares) ·
<a name="when-fleets-manage-each-other"></a>[When fleets manage each other](SHARING.md#when-fleets-manage-each-other) ·
<a name="choose-what-to-share"></a>[Choose what to share](SHARING.md#choose-what-to-share) ·
<a name="manage-incoming-and-outgoing-shares"></a>[Manage incoming and outgoing shares](SHARING.md#manage-incoming-and-outgoing-shares) ·
<a name="bring-older-shares-into-a-fleet"></a>[Bring older shares into a fleet](SHARING.md#bring-older-shares-into-a-fleet) ·
<a name="support"></a>[Support](SHARING.md#support) ·
<a name="use-toolbox"></a>[Use Toolbox](SHARING.md#use-toolbox) ·
<a name="support-number-approval"></a><a name="approve-a-support-request"></a>[Approve a support request](SHARING.md#approve-a-support-request)

**[Chat, calls and notifications](MESSAGES.md)**<br>
<a name="chat"></a>[Chat](MESSAGES.md#chat) ·
<a name="rooms"></a><a name="start-or-join-a-call"></a>[Start or join a call](MESSAGES.md#start-or-join-a-call) ·
<a name="messages-and-conversation-controls"></a>[Messages and conversation controls](MESSAGES.md#messages-and-conversation-controls) ·
<a name="how-delivery-works"></a>[How delivery works](MESSAGES.md#how-delivery-works) ·
<a name="chat-attachments"></a>[Chat attachments](MESSAGES.md#chat-attachments) ·
<a name="view-photos-and-videos"></a>[View photos and videos](MESSAGES.md#view-photos-and-videos) ·
<a name="where-attachments-are-stored"></a>[Where attachments are stored](MESSAGES.md#where-attachments-are-stored) ·
<a name="notifications"></a>[Notifications](MESSAGES.md#notifications) ·
<a name="chat-alerts-for-a-closed-browser"></a>[Chat alerts for a closed browser](MESSAGES.md#chat-alerts-for-a-closed-browser)

# Sharing and Support

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

| What should the other person be able to do? | Where to start |
| --- | --- |
| Find you and start a conversation | [Connect two fleets](#connect-two-fleets) |
| Use a particular drive, service, screen or terminal | [Choose what to share](#choose-what-to-share) |
| Help you for one session | [Support](#support) · [Review a request](#approve-a-support-request) |
| Manage devices on an ongoing basis | [External managers](external-managers.md) |
| Use an app you made | [Send an app in Chat](APPS.md#share-in-chat) |

To check both directions of an existing relationship, [review your shares](#review-your-shares).
For a computer you own, [add it to your fleet](USING-ALLMYSTUFF.md#add-a-computer-to-your-fleet).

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

For a one-time presentation, start a call in [Chat](MESSAGES.md#chat). For help with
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

## Support

Open **Support**. In the web app, choose **Help someone** to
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

# Chat, calls and notifications

[All guides](README.md) · [Get started](USING-ALLMYSTUFF.md) · [Troubleshooting](USING-ALLMYSTUFF.md#when-something-looks-stale)

[Start a conversation](#chat) · [Call someone](#start-or-join-a-call) · [Attachments](#chat-attachments) · [Notifications](#notifications) · [Phone alerts](#chat-alerts-for-a-closed-browser)

Looking for a friend? [Connect your fleets](SHARING.md#connect-two-fleets).
To invite them into a game, see [Play together](GAMES.md#play-together).
For message formats and verification, see [Chat security](CHAT.md).

## Chat

Open **Chat** and choose **My devices** or a fleet on a shared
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

In a conversation with friends, choose **Play** beside the call button to
[invite them to a game](GAMES.md#play-together). On a narrow screen, open
the share menu and choose **Play a game**. If you have no compatible games,
the picker offers **Browse App Library**.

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

Choose **Reply with update** when an earlier message needs a correction.
Anyone in the chat can post an update. **See update** on the original
jumps to the latest one. Select the quote to jump back. On the device
that wrote the original, **Mark as outdated** and **Mark as current** post
a visible status reply. The original stays searchable.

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

Files sent together appear under one caption. Select a thumbnail to see
its controls or download a document from its own row. Separate sends stay
separate. Older versions may display individual files and ordinary replies.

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

On desktop, **Settings → Apps → Chat** and **Settings → Storage → Chat attachments** edit the same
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

Open the bell or **This Device → Notification history**. Matching alerts
sync across your fleet when devices reconnect. Each device has its own
notification preferences.

System notifications start off on each device. The bell and notification
history still work. Choose **Set up notifications** in the **App Status**
widget or open **Settings → Notifications**. Turn on **Show system
notifications** and allow the system prompt if asked. Desktop alerts work
while AllMyStuff is running, including in the tray.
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

The red dot on the bell means unread notifications. The yellow dot means
unseen items in **Needs attention**. The two can appear together. Use
**Show all** on a group of failed PIN checks to review individual attempts.

### Security alerts for a closed browser

In **Settings → Notifications**, allow system notifications, choose one
online computer in your own fleet under **Security alerts while closed**
and select **Enable security alerts**. Keep the desktop app running on that
computer. Both devices need an updated version of AMS.

This separate option starts off. A new PIN incident can trigger a generic
**Review security activity in AMS** alert. Open Security to review details
after unlocking AMS. The push request carries no incident details. External
managers cannot send these alerts. Repeated attempts may produce a single
alert. Check Security for the full record if the phone or computer was offline.

### Chat alerts for a closed browser

On a phone, [link the Home Screen app](USING-ALLMYSTUFF.md#connect-a-phone) first. If you
paired a tab instead, you may need to link the Home Screen app separately.

1. Keep a trusted fleet computer online with [Always On](REMOTE-ACCESS.md#always-on)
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

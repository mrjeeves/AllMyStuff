# Let another fleet manage devices

Use this only for a fleet you trust with Remote Control, Terminal, files, Sites and computer management. Its authorized managers can add or remove devices and manage other managers. Those changes can give new devices normal fleet access, and they remain after you remove the link. Only direct owners can change ownership or grant external access.

## Set up a link

1. In the helping fleet, choose an owner device that stays online. Open **Settings → Fleet → External managers → Fleets we manage** on that device. Select **Make manager code**. Send the code privately to the other owner. It works once for ten minutes. Creating another code replaces it.
2. In the fleet receiving help, a direct owner opens **Settings → Fleet → External managers → Who manages us**. Choose **Add external fleet**, then select an online owner or manager under **Host the bridge on**. Use a device that normally stays on.
3. Paste the code and choose **Review fleet**. Compare the fleet and device fingerprints with the other owner over a trusted channel. A display name alone cannot identify the other party.
4. Leave **Include their managers** off to accept only the other fleet’s owners. Turn it on to include both its direct and inherited managers. Select **Grant manager access**.

Use an updated native AMS app on the linked devices and any computer you want to open. A manager code is a one-time invitation. A Connect Number helps locate the already identified computer. The number alone grants no access.

## What happens to shares

Management replaces ordinary shares in the direction of access. If you manage Studio, Studio’s existing shares to your fleet retire. Your shares to Studio stay independent. To manage each other, repeat the setup with the fleets switched. Each owner approves the other fleet separately and decides whether to include managers. A delegated request still cannot loop back to the starting fleet.

**Remove access** ends that approval. To give that fleet a particular folder or console afterward, make a new share. Pausing the bridge, forgetting a destination or changing which managers are included does not restore any previous share. A legacy roster-only grant leaves ordinary device shares alone.

**Check every source device.** Update AMS on the bridge host and the devices that shared resources. In **Who manages us**, expand the cleanup notice to see devices that have not confirmed the change. Keep the bridge host online until those devices reconnect and refresh the list. A disconnected or older source can still honor its local permissions until it processes the update. Check outstanding shares directly before relying on withdrawal or retiring the bridge computer.

The signing host records the most recent retirement for each known recipient. It sends the history to its own fleet over the closed fleet network, including when a device reconnects after both approval and removal. Each source checks the host’s current role and saves the retirement and updated grants together before confirming. The update uses the linked device key, connected fleet roster and confirmed invitation bindings. A matching display name alone cannot retire a share.

## Connection and device controls

After approval, AMS creates a dedicated mesh for the two linked devices. Ordinary fleet members do not join that mesh. It carries management messages between those two identities. AMS can also reach the linked device over an existing mesh or use its Connect Number for a temporary rendezvous. It checks the full device identity on every route.

- In **Networking → Fleet bridges** or **Settings → Fleet → External managers**, either side can turn its management bridge off. The grant and active device sessions remain valid. A separate **Direct** connection grants no management access.
- **Delete mesh** removes the bridge on this device. Review the warning first. Without a shared route, use the other linked computer’s Connect Number to restore the bridge. **Remove access** in **Who manages us** revokes the grant across routes.
- In **Fleets we manage**, choose a fleet and select **Connect** beside a computer. Open the tools from its card or drawer. Only that computer and the requesting device join the temporary device session. Disconnect from its drawer or roster. You can also choose an action directly in **Devices**. AMS requests access when you click. Opening the graph only checks the roster. Browser clients cannot host these sessions.
- On an attached computer, **Insert Media via KVM** and **Power** target the appliance. **Drives** targets the computer. Controls that don't fit on the card continue at the top of the gear menu in the same order.
- Select **Connect** beside a hardware KVM to control it directly, even when its computer is off. Use firmware with managed sessions. The KVM, requesting device and fleet bridge hosts must be online. If the attached computer hosts a bridge, move that bridge to another online fleet device before shutting it down.
- The appliance checks the closed fleet, the current signer and the issuing owner on every renewal. Temporary sessions allow screen, input, host power and remote media. They do not grant appliance administration, Wi-Fi changes, support approvals or fleet membership. **Attach** goes through the fleet signer and can select only another computer in that fleet. Update older firmware before using external manager access.
- AMS renews active device access every 30 seconds through the original chain. A session with no active routes closes after about five minutes. Revocation sends a stop request immediately. A host that misses it stops accepting access after 55 seconds without a successful renewal. If a paired device or an intermediate signer goes offline, reconnect after it returns.
- Grants saved by a roster-only preview need fresh approval before allowing device access. Remove and re-create those grants if needed.

The management commands cannot change owners. Someone using your desktop or terminal can still act as the signed-in OS user, including using their open apps. Choose external managers as carefully as you would choose a local administrator.

In Devices, open the gear next to a managed fleet to jump to its roster. AMS checks visible destinations through online bridge hosts when you open or refresh Devices. It also checks deeper routes you have already visited in this session. It does not search the entire chain or poll in the background. If a gear is missing, open **Settings → Fleet → External managers → Fleets we manage**, check the list of hosts that couldn’t be reached and refresh.

## Use a manager for Chat delivery

Your fleet computers and eligible direct external managers can relay
Chat and turn-based games automatically. Leave **Settings → Notifications
→ Send from** on **Automatic** to include them in closed-app alerts.
Choosing one sender limits alerts to that sender. Chat still works with
alerts turned off.

If you start a [turn game](CHAT.md#fleet-hosted-turns), all players
who can reach your manager can use it for that match. For example, two
friends can exchange moves while your phone and PC are asleep. Neither
friend needs a manager. Your other chats and their fleet access stay
unchanged.

Open the web app with the existing management link online to learn the
route. A previously introduced friend needs a current delivery address
and a Chat connection to the relay to send while your PC is asleep.
Otherwise ordinary Chat catches up when a route returns. Removing the
grant stops new handoffs when the relay learns of the change.

A paired sender gets a push address for generic alerts. A relay can see
device IDs, timing and sizes. It can hold up to 64 sealed copies for each
browser and link for up to three days. Friends using that route can see
the relay’s device ID. Relaying gives nobody a new place in the conversation.
[Delivery details](CHAT.md#automatic-chat-relays) explain the checks.

## Move a bridge to another computer

A direct owner can move their own end of a link without a new code. Keep the current host, the replacement and the other fleet’s host online with updated native AMS apps. Both sides must have the bridge switched on.

1. Open **Settings → Fleet → External managers**. Under **Fleets we manage**, choose **Bridge**. Under **Who manages us**, choose **Access**. The **Via** label identifies the current host.
2. Select **Move bridge**. Check the current host, the linked computer and your preferred replacement. All three need AllMyStuff **0.5.9 or later**. Select **Update** beside an outdated computer if you have permission, or ask its owner. Updating restarts AllMyStuff there. Choose **Check again** when it reconnects. An unknown version means the device hasn't reported a build. The service still checks compatibility before releasing the bridge.
3. Pick another owner device, or a manager device if **Include their managers** is enabled on the grant. The granting fleet verifies that choice before the move.
4. Confirm the move. Reconnect any open sessions. The same grant ID, approving owner, manager policy and device permissions remain in effect.

A manager hosting the helping end can only forward manager-level requests. Turning off **Include their managers** blocks that route, even for an owner using it. Move it back to a device that was already an owner when the bridge went to a manager. From there you can move it to a newer owner.

A failed initial check leaves the current host in place. If confirmation is lost during the switch, refresh and choose **Finish move** on the original host’s entry. AMS keeps that copy inactive until the move finishes. Bring the same devices back online to resume. An offline host does not automatically fail over to another computer.

### Move the other end

From **Fleets we manage**, choose **Devices** beside a directly linked fleet. Under **Remote bridge**, select the new host, check its device ID and confirm **Move remote bridge**. This requires an active direct grant. An inherited manager cannot move a bridge through an intermediate fleet. The current signing computer must be an owner and must be online. If it is a manager, a local owner in that fleet can move the bridge using **Who manages us**. The original approving owner, roles and device permissions stay the same.

## Keep a roster available during an outage

In the fleet receiving help, open **Who manages us → Access → Roster failover** on an owner-hosted grant. Select two to six more stable, online computers and enable failover. Owners qualify. Managers qualify only when **Include their managers** is on. Keep the usual single host for smaller fleets. Open **Devices** in the helping fleet once while both hosts are online so the helping bridge can learn the backup routes.

If the signing computer disconnects, the helping bridge can request a read-only roster. The responding computer must get live agreement from a majority of the enrolled computers, including itself. That means two of three, three of five or four of six, even during an outage. They must agree on the grant and roles. A refusal from the signer stops the request. Claims, changes and device sessions still need the signer. The helping bridge must stay online.

Turn off failover before moving either end or changing the grant. **Remove access** immediately stops the signer from accepting requests on that grant. If **Roster withdrawal pending** appears, a disconnected majority may still answer read requests. Bring the computers online and choose **Retry withdrawal** if needed. AMS also retries outstanding withdrawals when a peer returns.

## Manage devices

On the helping side, open **Fleets we manage**. Select **Devices** beside a fleet. The list checks online owners and managers in your fleet when you open or refresh it. You can claim an offered device under the signer’s existing claim rules, promote a member to manager, step a manager down or remove a member or manager. You can connect to an owner or signing device. Their roles are protected. A legacy MFA-protected signer requires a local change. The managed fleet’s [Fleet Authenticator](HOME.md#fleet-authenticator) rules apply on its AMS signer. Keep the signer and enrolled owner online. No security code is sent to another fleet.

### Choose where a device joins

In the native app, choose **Review** on a nearby device or enter a private claim ID and choose **Review**. If you manage other fleets, **Add device to** appears at this step and defaults to your own fleet. Select a different fleet to check the signing device’s access. Compare the short fleet ID if names match. The final button names the fleet that will receive the device. QR and Connect Number pairing link to your own fleet.

- **Nearby device** — The destination’s signing device must see an eligible offer. If only your computer can see it, use a remote claim ID. If only the signer can see it, open the selected roster under **Fleets we manage** and claim it there.
- **Remote claim ID** — On the device being added, [get the private ID](USING-ALLMYSTUFF.md#claim-a-remote-computer). On the helping device, open **Settings → Networking → Device claiming → More options → Use a remote claim ID**. Enter the full ID, choose **Review**, then select the destination. You can also enter the ID directly on a managed roster. Verify the destination and trusted route before confirming. The designated helping host, any intermediate signers and the final signer receive the private ID. Use only a route you trust with that ID. The signer uses it for this single attempt. Saved public claiming settings stay unchanged.
- **Another level of delegation** — Select the first managed fleet to reveal its destinations, then select the one you intend to manage. Access is checked at each hop.

If a signing device is unavailable, bring it online and choose **Refresh**. A failed external claim never retries in your own fleet. After a timeout, check the destination roster before trying again. The dedicated **Add phone** pairing flow links to the computer’s own fleet.

To withdraw access, go back to **Who manages us** on the receiving side, select **Access** beside the fleet, then **Remove access**. Check for additional grants on other hosts. **Forget fleet** on the helping side only removes a saved destination. Review any devices added and roles changed while access was active.

## What each side trusts

The code selects a specific owner device as the trusted representative of the helping fleet. That device checks the caller against its current signed roster and forwards the request over an authenticated mesh channel. The receiving signer trusts that representative to check who is acting. It verifies the peer, fleet, link, level and local authorizing owner before applying the usual MyOwnMesh operations. The signed record identifies the local signer. There is no independent signature from the external operator.

Both designated devices must be online. If either loses its required role, the link cannot act. The receiving fleet’s owner who granted access must retain ownership but can be offline when a separate signer is available. A manager link grants on-demand device access without distributing the fleet key or adding the caller to the local owner roster.

Each link after the first treats the request as manager access, even if an owner initiated it. For example, if A manages B and B manages C, A can manage C through B only if C includes B’s managers and B’s signing device also hosts the link to C. The route is limited to five links, rejects repeated fleets and follows one selected path. Each signing device stores at most 100 inbound links and 100 destinations. No recursive owner enumeration is needed.

## Test with disposable fleets

- Create two fleets and link them as above. Check that a second owner can view the managed roster and a member cannot. Promote a spare member and verify the change on another device in the receiving fleet.
- Verify the helping manager is denied. Enable **Include their managers** and repeat. Check that owner roles cannot be changed remotely. Move the remote end directly, then confirm that an inherited manager cannot repeat the move.
- Enroll two backups and visit the roster from the helping bridge. Stop the signer. Verify both backups together allow a fresh read-only roster, then isolate either backup and confirm refresh fails. Restore the signer, remove access and verify the returning backup cannot revive the old generation.
- Stop a designated device and verify a new action fails. Start it, refresh, unlink and retry from a still-open roster. The next action should be denied. Earlier changes should remain.
- With two destinations sharing a name, confirm the fleet ID in the picker. Try both a visible offer and a remote ID. Change the destination during ID review and verify that the confirmation changes. Check the new device appears only in the selected roster.
- Remove a link while a remote ID is waiting for its device. When the device comes online, verify the signer refuses the claim. Check that public claiming settings did not change.
- Move both the signing and helping ends independently. Verify the graph gear, both claim methods and device sessions via the new host. Confirm that a former host cannot act, blocked manager hosts are rejected and an interrupted move resumes without restoring a revoked grant.
- Try reuse of a consumed code and a cancelled code. Both must fail. Check a three-fleet route with the final manager option off and on.
- With two test fleets on independent networks, use the one-time code and check the two bridge controls. Turn one side off. Connect over a shared mesh and then try with only the Connect Number route available. Verify a same-number impostor cannot redirect a request.
- Open one native member. Verify screen, input, files, Terminal and Sites while an unrelated computer remains inaccessible. Delete the bridge and check the warning and wrong-number rejection. Restore and restart. Revoke during a session, then try again with the linked devices disconnected to exercise expiry.

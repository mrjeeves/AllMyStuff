# Let another fleet manage devices

Use this only for a fleet you trust with Remote Control, Terminal, files, Sites and computer management. Its authorized managers can add or remove devices and manage other managers. Those changes can give new devices normal fleet access, and they remain after you remove the link. Only direct owners can change ownership or grant external access.

## Set up a link

1. In the helping fleet, choose an owner device that stays online. Open **Settings → Fleet → External managers → Fleets we manage** on that device. Select **Make manager code**. Send the code privately to the other owner. It works once for ten minutes. Creating another code replaces it.
2. In the fleet receiving help, a direct owner opens **Settings → Fleet → External managers → Who can manage us**. Choose an online owner or manager under **Sign changes on**. Use a device that normally stays on.
3. Select **Add external fleet**, paste the code and choose **Review fleet**. Compare the fleet and device fingerprints with the other owner over a trusted channel. A display name alone cannot identify the other party.
4. Leave **Include their managers** off to accept only the other fleet’s owners. Turn it on to include both its direct and inherited managers. Select **Grant manager access**.

Use an updated native AMS app on the linked devices and any computer you want to open. A manager code is a one-time invitation. A Connect Number helps locate the already identified computer. The number alone grants no access.

## Connection and device controls

After approval, AMS creates a dedicated mesh for the two linked devices. Ordinary fleet members do not join that mesh. It carries management messages between those two identities. AMS can also reach the linked device over an existing mesh or use its Connect Number for a temporary rendezvous. It checks the full device identity on every route.

- In **Networking → Fleet manager bridges** or **Settings → Fleet → External managers**, either side can turn its bridge off. The grant and active device sessions remain valid.
- **Delete mesh** removes the bridge on this device. Review the warning first. Without a shared route, use the other linked computer’s Connect Number to restore the bridge. **Remove** in **Who can manage us** revokes the grant across routes.
- In **Fleets we manage**, choose a fleet and select **Connect** beside a computer. Open the tools from its card or drawer. Only that computer and the requesting device join the temporary device session. Disconnect from its drawer or roster. Browser clients and KVM firmware cannot host these sessions.
- AMS renews active device access every 30 seconds through the original chain. A session with no active routes closes after about five minutes. Revocation sends a stop request immediately. A host that misses it stops accepting access after 55 seconds without a successful renewal. If a paired device or an intermediate signer goes offline, reconnect after it returns.
- Grants saved by a roster-only preview need fresh approval before allowing device access. Remove and re-create those grants if needed.

The management commands cannot change owners. Someone using your desktop or terminal can still act as the signed-in OS user, including using their open apps. Choose external managers as carefully as you would choose a local administrator.

In Devices, open the gear next to a managed fleet to jump to its roster. AMS checks visible destinations through online owner devices when you open or refresh Devices. It also checks deeper routes you have already visited in this session. It does not search the entire chain or poll in the background. If a gear is missing, open **Settings → Fleet → External managers → Fleets we manage**, choose the linked owner device and check the route.

## Manage devices

On the helping side, open **Fleets we manage**. Select the owner device that generated the code, refresh and select a fleet. You can claim an offered device under the signer’s existing claim rules, promote a member to manager, step a manager down or remove a member or manager. You can connect to an owner or signing device. Their roles are protected. An MFA-protected signer requires a local change. No security code is sent to another fleet.

### Choose where a device joins

In the native app, open a claim from **Overview**, the device graph or a device’s details. **Add device to** defaults to your own fleet. If there are no managed destinations, the picker stays hidden. Select a different fleet to check the signing device’s access. Compare the short fleet ID if names match. The button names the fleet that will receive the device.

- **Nearby device** — The destination’s signing device must see an eligible offer. If only your computer can see it, use a remote claim ID. If only the signer can see it, open the selected roster under **Fleets we manage** and claim it there.
- **Remote claim ID** — On the device being added, [get the private ID](USING-ALLMYSTUFF.md#claim-a-remote-computer). On the helping device, open **Settings → Fleet → Claim a remote device**, select the destination, enter the full ID and review **Claim into …**. You can also enter the ID directly on a managed roster. Verify the destination and trusted route before confirming. The designated helping owner, any intermediate signers and the final signer receive the private ID. Use only a route you trust with that ID. The signer uses it for this single attempt. Saved public claiming settings stay unchanged.
- **Another level of delegation** — Select the first managed fleet to reveal its destinations, then select the one you intend to manage. Access is checked at each hop.

If a signing device is unavailable, bring it online and choose **Refresh**. A failed external claim never retries in your own fleet. After a timeout, check the destination roster before trying again. The dedicated **Add phone** pairing flow links to the computer’s own fleet.

To withdraw access, go back to **Who can manage us** on the receiving side, select the original signing device and remove the link. Each signer holds its own links. Check other signers if you set up additional links. **Forget** on the helping side only removes a saved destination. Review any devices added and roles changed while access was active.

## What each side trusts

The code selects a specific owner device as the trusted representative of the helping fleet. That device checks the caller against its current signed roster and forwards the request over an authenticated mesh channel. The receiving signer trusts that representative to check who is acting. It verifies the peer, fleet, link, level and local authorizing owner before applying the usual MyOwnMesh operations. The signed record identifies the local signer. There is no independent signature from the external operator.

Both designated devices must be online. If either loses its required role, the link cannot act. The receiving fleet’s owner who granted access must retain ownership but can be offline when a separate signer is available. A manager link grants on-demand device access without distributing the fleet key or adding the caller to the local owner roster.

Each link after the first treats the request as manager access, even if an owner initiated it. For example, if A manages B and B manages C, A can manage C through B only if C includes B’s managers and B’s signing device is also the owner device linked to C. The route is limited to five links, rejects repeated fleets and follows one selected path. Each signing device stores at most 100 inbound links and 100 destinations. No recursive owner enumeration is needed.

## Test with disposable fleets

- Create two fleets and link them as above. Check that a second owner can view the managed roster and a member cannot. Promote a spare member and verify the change on another device in the receiving fleet.
- Verify the helping manager is denied. Enable **Include their managers** and repeat. Check that neither the signing device nor owners can be changed remotely.
- Stop a designated device and verify a new action fails. Start it, refresh, unlink and retry from a still-open roster. The next action should be denied. Earlier changes should remain.
- With two destinations sharing a name, confirm the fleet ID in the picker. Try both a visible offer and a remote ID. Change the destination during ID review and verify that the confirmation changes. Check the new device appears only in the selected roster.
- Remove a link while a remote ID is waiting for its device. When the device comes online, verify the signer refuses the claim. Check that public claiming settings did not change.
- Try reuse of a consumed code and a cancelled code. Both must fail. Check a three-fleet route with the final manager option off and on.
- With two test fleets on independent networks, use the one-time code and check the two bridge controls. Turn one side off. Connect over a shared mesh and then try with only the Connect Number route available. Verify a same-number impostor cannot redirect a request.
- Open one native member. Verify screen, input, files, Terminal and Sites while an unrelated computer remains inaccessible. Delete the bridge and check the warning and wrong-number rejection. Restore and restart. Revoke during a session, then try again with the linked devices disconnected to exercise expiry.

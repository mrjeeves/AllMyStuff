# Determine who can use a device or resource

Write down the source device, the exact resource or capability, and the person or fleet that needs it. “Let them use my app” can mean **send a copy**, **connect to my service**, or **operate my computer**. Only the last requires device control.

## Check existing access first

In **Settings → Fleet**, members can see the roster and leave. Managers can claim devices and administer members and managers. Direct owners can also change ownership and grant external access. Check the role on the device doing the work.

**Protected roster changes.** Check **Security → Owner PIN → Roster approvals**. Once configured, adding a member normally follows existing roles. Removing members and changing managers normally require an enrolled owner. Ownership changes always require an Owner PIN. An AMS command can wait up to two minutes for the person to review the device and action in AMS. Have them enter any required code directly in AMS. Never collect PINs, codes, recovery files or owner keys in chat or shell arguments. If an approval times out, read the roster again before retrying. Keep the requester and the enrolled owner online. Do not route around a prompt through another client. See [Security](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/HOME.md#security).

The **Fleet PIN** gates Security even when window locking is off. The separate **Owner PIN** is shared across owners. Ask the user to unlock Fleet Authenticator, inspect **Pending changes** and use **Manage devices** for either side. An Owner PIN backup resets the PIN only on an enrolled owner with its original local key. A current owner must be reachable for returning owners to sync a change.

**Recovery and activity.** Use **Settings → Apps → Security** for screen and camera consent and the two clearly labeled recovery files. Keep recovery entirely in AMS. A device passkey can reopen Fleet Authenticator here. The Owner PIN is still required for security changes. Owners can filter **Security → Security activity** and choose **Alerts** on each device. These are reports. Confirm a change with `allmystuff devices list`.

**Manager PIN.** An owner can enable this requirement separately for each roster action in Security. Have the manager register a PIN on each manager device and an owner approve the registration. Each eligible action prompts that manager on that device. An owner must revoke that registration before removing the manager or changing their role. The Manager PIN cannot authorize ownership or policy edits. Keep all PIN entry in AMS.

**Limited devices.** Verify the signed role in `allmystuff devices list` and check for a compatible daemon on every receiver. With explicit permission, use `allmystuff devices role ID limited --yes` for an existing member and `allmystuff devices role ID member --yes` to restore ordinary access. A Limited endpoint can receive sessions and use explicit shares or Support grants. A device-specific share survives eviction. Review remaining shares separately and ask before revoking them.

For remote capabilities, check these sources in the order AMS evaluates them. Stop at the first that actually covers the operation.

1. **External management.** Check direction, eligible role, bridge availability and target. A legacy roster-only link cannot open the computer.
2. **Owner or fleet access.** Verify the signed membership of the acting device and the target's fleet.
3. **Saved share.** In **Sharing**, expand the other fleet and match the source and item. A folder is narrower than all Files. A service is narrower than a terminal.
4. **Support.** Check the approved capabilities and active session before requesting anything further.
5. **Chat or call.** A temporary session covers only what was offered and accepted.

A narrower temporary session should never force an approval prompt for a capability already granted. Check the precise target, active route and OS permissions if it does. `amst` and `allmystuff` have no general sharing editor. Use **Sharing** for changes. The app invitation's optional fleet grant has a narrower purpose.

## Connect two fleets and share one resource

Desktop Sharing grants the receiving fleet access on **all current and future devices**. **Share from** selects the source computer. It cannot restrict the recipient to a single laptop or person. If the request covers only one friend in a larger fleet, do not grant fleet-wide access. Check for an existing authenticated application account, an independent copy or a temporary session that meets the request. Clarify the audience before changing access.

1. In **Sharing → Connect a fleet** or **Chat → Can't see a fleet?**, scan the other screen or enter its Connect Number. Send the authorized request. On newer versions **Waiting for approval** confirms receipt. If still sending, check reachability and the number before retrying. The recipient can reopen **Chat → Review connection request** or **Sharing → Connection requests**. Older versions may receive without acknowledging.
2. Compare codes on both devices. An owner or manager chooses **Connect fleets** after verifying the other party. On updated clients only the approving endpoints appear initially. After syncing, another fleet device can send a first message without the approving computer online. Sending or sharing from it reveals that device under the same approval. Never send a test message to check visibility without authorization. Older clients may still publish their full roster. Access to resources remains unchanged.
3. Expand that fleet in **Sharing → List**. Arrows point to the recipient of access. **Shared by you** shows outgoing grants. Choose **+ Share → Share from** and search for the computer that actually hosts the item. Editing another computer requires it online and a suitable role. Select only the intended folder, drive or service. Review the actual folder boundary, changes and audience, then **Apply changes** if authorized.
4. Open the resource from the receiving account. For persistent **Remote Control** or **Terminal**, review the broader impact with the user. Use a call for a single presentation.
5. To revoke a saved outgoing share, deselect it and apply. Verify from the receiving side and check other access paths. Dismissing an incoming item hides it across your fleet. Disconnecting a route or unmapping a drive also leaves the grant intact.

To end a direct fleet connection, use **Networking → Fleet bridges → Disconnect** on the device that connected your fleet. Other devices show **Manage on** with its name. Confirm the fleet and Connect Number before removal. Verify the direct entry disappears. Shared meshes, resource grants and external management remain separate. A Local sighting can remain after disconnecting.

## External management goes one way at a time

If **we manage Studio**, eligible devices here can manage Studio. Our shares to Studio still carry their own risks. If **Studio manages us** as well, Studio already has broad access and the management warning covers it. Each fleet approves its own direction.

For an authorized setup use **Settings → Fleet → External managers**. On the helping fleet's always-available owner device choose **Fleets we manage → Make manager code**. On the receiving side a direct owner chooses **Who manages us → Add external fleet**, selects an online bridge host and reviews the one-use code. Verify both fingerprints independently. **Include their managers** extends access beyond their owners. Confirm that scope before granting. Check the managed roster and one requested operation through the chosen link.

Management retires ordinary shares in the covered direction as source devices sync. Check the cleanup notice for stale or offline sources. Legacy roster-only grants leave shares alone. To revoke management use **Who manages us → Remove access** and check other links. Turning off a bridge or forgetting a destination leaves the grant in place. Prior shares stay retired. Review any devices added or roles changed, and create fresh narrow grants only if requested. See [bridge recovery and delegation](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/external-managers.md).

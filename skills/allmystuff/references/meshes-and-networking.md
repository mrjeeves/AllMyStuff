# Discovery, meshes and venues

## Find a missing neighbor

- In **Devices**, filter by **Local** to include likely neighbors. A device on several meshes keeps one card. A fresh browser can appear under its Connect Number with **Possibly nearby**. Shared gateways can make distant devices look local. Confirm the number on the other screen before connecting. Discovery alone grants no access.
- Filtering changes only the view. Turning off **Local** in Networking leaves other meshes intact. If a device is missing, check Local, the public venue and whether requests are paused in Support. QR and Connect Number entry remain available under **Add device**.
- Check **Settings → Networking → Local network** on a native computer for the `ams.local` host or standby. For LAN discovery issues, check mDNS and guest network isolation.

A shared gateway is only a hint. Test whether the intended peer appears and receives a request. For a browser, use QR or its normal Connect Number if needed. Avoid automatic requests to the native LAN bridge. A filter never changes mesh membership.

## Manage a device's switches

Use the running node and start with `allmystuff devices list`. Match the device ID and label before acting. `allmystuff meshes list` shows local switches. Add `--device ID` to list or change another device as an owner or manager. The commands return JSON.

- `allmystuff meshes add NAME` joins here. Other fleet devices save the mesh switched off. A custom `--config FILE` supplies venue settings, including any relay credentials. Check that the whole fleet may receive them.
- `allmystuff meshes add NAME --device ID` saves a public mesh on that device's fleet. It starts off. Use this when the user wants the mesh available without joining it.
- `allmystuff meshes on NAME --device ID` connects just that device. Use `off` to disconnect it. Check the result with `allmystuff meshes list --device ID`. A pending KVM switch needs confirmation from its next device report. In Devices, use the mesh button on the card.
- `allmystuff meshes delete NAME --yes` (optionally followed by `--device ID`) removes the mesh across the fleet, including devices that reconnect later. Confirm fleet-wide removal before using it. The fleet mesh is protected.
- For external management, use `allmystuff devices managed GATEWAY`, then `allmystuff devices managed GATEWAY LINK` to verify the destination and device. Append `--via GATEWAY LINK FLEET` after `--device ID` to list, add, delete or switch meshes. Verify the target fleet before editing its list. Roster-only grants cannot change meshes.

To connect a laptop to a mesh that is already saved, list its switches first, enable that mesh with the laptop's ID and read back the same device. If the user only wants to leave on that device, switch it off. Deleting a saved mesh is fleet-wide.

## Invite a friend or change venues

In Chat choose **Mesh** from the share menu. **Include venue settings** starts off. Review any custom endpoints, and keep private TURN logins out unless the user authorizes disclosure to the entire conversation. The recipient can activate the mesh or choose **Export Mesh** to save a file. Verify the intended switch and peer visibility separately.

Under **Networking → Venues & meshes**, check the selected venue and mesh together. A paused venue leaves saved switches intact. **Sync Lock** links switches for a mesh across venues. When changing fleet venues, an owner should enable and verify the replacement before withdrawing a working route. Keep at least one fleet venue.

- Nearby native devices can discover peers with mDNS. Across networks signaling and STUN help form direct connections. TURN can relay encrypted traffic. Servers can see connection metadata. Check both venue and mesh under **Networking → Venues & meshes**.
- For self-hosting follow the [MyOwnMesh guide](https://github.com/mrjeeves/MyOwnMesh/blob/main/docs/SERVICES.md). Add a venue, join the same mesh and test from separate networks. Check enabled meshes, default relays and outbound connections before claiming isolation. Empty signaling can fall back to public servers.
- To verify link protection, query the daemon serving this identity with `myownmesh ctl networks list` and `myownmesh ctl peers <network>`. Report the observed `data_protection` per link or unknown. Distinguish ordered data (`hybrid_tls` or `classical_dtls`), native live media and [Chat](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/CHAT.md).

[Mesh settings](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#meshes) · [Fleet connections](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#fleet-connections)

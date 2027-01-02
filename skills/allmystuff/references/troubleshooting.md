# Find the first failing step

Start from the receiver's account and intended outcome. Record a short reproduction, which side observed the failure and the last successful step. Check installed command help and versions on both devices.

| Symptom | Check first | Next check |
| --- | --- | --- |
| No peer | Power, node identity and `allmystuff service status --json` | Local filter, enabled mesh, venue and paused requests |
| Fleet request never arrives | Confirm the Connect Number, recipient's Home and pending requests in Sharing or Chat | Distinguish sending from receipt on updated clients. Check both versions and try a known route |
| Visible but missing action | Target device, KVM attachment, platform and advertised capability | Effective access and the bridge or consent covering that action |
| Drive or service waiting | Open the source folder or test the listener on its host | Check the grant, client mapping, free port or letter and account |
| Live action missing or unavailable | Check `allmystuff apps --help --json`, then `apps live ID --json` on the desktop running the app | Check the exact installation, advertised actions, lock and permission. Follow [live command discovery](controlling-apps.md) before requesting access |
| Icon present but app won't run | `apps inspect ID --json` and `apps launch ID --dry-run` | Local executable, bindings, cached package and a reachable device holding the version |
| Saved progress missing | Exact installation instance and storage type | Check `apps sync ID` for checkpoints and `apps data ID` for files. Check conflicts before writing |
| Alert missing | Check the actual Chat conversation | Distinguish message delivery from the closed-browser push route |

Refresh only what's stale. Use **Refresh details** on a device or `allmystuff devices refresh ID`. On builds with window refresh, refreshing Home also reloads open app contents. Save work first. Refresh inside the affected app for a narrower check. Confirm the intended result after refreshing.

Check power, host and node status, device IDs, roster, external management and the relevant grant before changing access. For temporary sessions verify the active support or call scope. Avoid resetting identity, reclaiming devices, widening access or purging app tombstones to fix a connection. A purge discards older offline changes. After leaving a fleet, check the device-only fleet group for apps that need new connections or a fresh private invitation.

For slow or chatty devices compare **Performance → System** and **AllMyStuff**. Capture up to two minutes of **Network traffic → Traffic over time**. Report the mesh, frame type and any partial results. Use `allmystuff scan --json` for local inventory and `allmystuff update check --json` for available updates. Bare `allmystuff update` can install software.

If the fault persists, report the smallest reproducible failure with redacted diagnostics and what remains uncertain. See the [user guide](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md) for platform details.

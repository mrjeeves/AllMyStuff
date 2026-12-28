# Set up a service someone can use

Start from the desired result. For “edit from my laptop,” determine whether Resolve should run on the workstation or the laptop. [Remote control](devices-and-remote-control.md) can use the workstation in place. A local editor needs its own compatible software, project service and matching media paths. For a live Chrome window use [Browser sessions](browser-sessions.md).

## Find what already works

1. Match the client, host, OS users and intended audience. Check existing [management and grants](fleets-and-access.md#check-existing-access-first). Preserve active editing, drive and service sessions.
2. On the unlocked desktop run `apps list --json`, `apps inspect ID --json` for a matching app and `apps resources --json` for available service and folder keys. Confirm the actual host and resource. The list only covers what this device can see. `allmystuff service status --json` reports AMS Always On, never the health of the user's database.
3. Check the actual service on the host using its own read-only health check. Inspect **Services → Hosted**, then **Available** and **Mapped** on the client. Reuse a healthy route. If the local endpoint waits, check host availability, access and local port conflicts before recreating anything.

## Fill only the gap

| Missing piece | Action |
| --- | --- |
| Server process | Use the application's supported host setup. For an existing Resolve library, identify the installed service and current database first. Never provision over it |
| Published route | On the host, review **Services → Local ports → Expose to fleet** for the intended listener. Keep application authentication enabled |
| Recipient access | Check **Sharing**. Confirm the exact audience and the full set of operations exposed before adding a grant. For an app invitation, review [Use mine and Run their own](sharing-and-maintaining-apps.md#send-the-right-invitation) |
| Local port or drive | For a direct desktop mapping choose **Available → Map service** or [map a drive](files-drives-and-services.md#connect-an-editing-workstation). Record the actual local endpoint or path under the client account |
| App setup | [Bind existing resources](creating-apps.md#bind-once-set-up-each-device) on an editable original or independent copy. Preview `apps setup ID --dry-run` and `apps launch ID --dry-run` on the client. Sender-connected copies retain the sender's bindings |

Check installed help first. Where AMS only exposes an action in the UI, identify the exact step, then resume verification. Never guess a CLI verb or substitute a broader grant.

## Prove the outcome

- **Website** — Request the intended page as the receiving user. Web **Check HTTP service** only previews plain HTTP. A local database port or OS mount requires a desktop client.
- **DaVinci** — [Check both roles](creating-apps.md#davinci-server-and-davinci-client). Verify an authenticated project library read at the actual mapped address, then open the intended project and play a linked clip. Confirm Resolve Path Mapping on the laptop. A listing alone can hide unreadable online-only media.
- **Other services** — Make one harmless application-level request from the real client. Distinguish a successful host probe, a usable route and a usable application.

Report what was reused, changed and verified. Identify the first failing step. Undo only changes made for this request when authorized. **Unmap** removes a client endpoint, **Stop hosting** withdraws the exposure and **Sharing** controls grants. Check grants even if an invitation failed.

[Service setup and persistence](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#sites) · [Service invitations](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/APPS.md#share-a-service) · [Studio example](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/APPS.md#prepare-davinci-resolve-for-a-studio)

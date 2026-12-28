# Browser sessions

Check `apps browser --help --json` before promising a handoff. A Home icon, a saved address and a running session solve different requests.

| Goal | First check |
| --- | --- |
| Open a site from Home on every device | [Install to Fleet](creating-apps.md#install-to-fleet) |
| Continue a signed-in Chrome window on a phone | Match an entry in `desktops` to `devices` in `apps browser --action status --json` |
| Return to an ordinary hosted tab | Find the computer in `hosts`, then confirm the tab is still there |
| Resume a website through the host's whole desktop | Review [Web apps](sharing-and-maintaining-apps.md#web-apps) and explain the screen access involved |
| Keep a tab only on this device | Choose **Private** in Browser. Private tabs are excluded from the CLI |

For either hosted mode, any device in the same fleet can take over the signed-in session. The user signs in directly. Never collect passwords, cookies or profiles. Leave the host awake, AMS unlocked and the window open. Ending the last tab or quitting host AMS can discard the session and unsaved downloads.

## Chrome desktop

1. Use the advertised host ID, or `host` for this computer. Preview `apps browser --action desktop --device HOST --dry-run`. After authorization replace `--dry-run` with `--yes`.
2. On the phone choose **Browser → Chrome desktop** and the same host. Verify the original page and position, user control and **Sound**. Confirm control passed from the old viewer. Disconnect the viewer, then resume to check continuity.
3. If the host is missing, check membership, desktop lock, version and guest readiness. See the [Windows x64 and WSL 2 setup guide](https://github.com/mrjeeves/AllMyStuff/blob/d1b8ff711794035bc108af815a100941896a8116/docs/APPS.md#sign-in-once-and-resume-chrome-on-your-phone). Confirm the installation drive before provisioning several GB. End an active session only with authorization. A different host starts with a clean profile.

## Regular hosted tabs

1. Run `apps browser --json` on the receiving device. Match `devices` to `hosts`. The host needs Edge, Chrome or Chromium. These tabs have a separate profile from Chrome desktop.
2. Use `apps browser --action tabs --device HOST --json` before opening anything. Preview `apps browser TAB --action resume --device HOST --dry-run`, or start a new tab with `apps browser --action new --device HOST --url URL --dry-run`. Use HTTP or HTTPS without credentials, queries or fragments.
3. Replace `--dry-run` with `--yes` for an authorized change. Confirm the same tab ID on the host. On a phone select that computer in Browser and check the actual content. The CLI manages sessions and navigation. It cannot read or type into the page.
4. For an existing tab use its ID and host with `--action navigate --url URL`, `--action reload`, `--action back`, `--action forward` or `--action close`. Navigation may discard work. Preview `apps browser --action stop --dry-run` on the host before ending a session for everyone.

## Other tasks

Use `apps browser --action open --dry-run` to open Browser. Preview `apps browser --action default --device HOST --dry-run` before changing where installed sites open. Choose `--device system` to restore the system browser or `--device local` for this computer.

| Goal | Commands |
| --- | --- |
| Save or find a page | `apps browser --action bookmark --url URL --dry-run`, `apps browser --action bookmarks`, `apps browser ID --action forget --dry-run` |
| Sync addresses | `apps browser --action sync --mode on --dry-run` shares visited addresses across the fleet. Paths can still contain private information. Use `--mode off` to stop new entries, `apps browser --action history` to review and `apps browser --action clear-history --dry-run` to clear fleet history. |
| Open a service | `apps browser --action services`, then `apps browser ID --action service --dry-run` on the computer with the mapping |
| Keep a download | `apps browser --action downloads --device HOST`, then `apps browser ID --action save --device HOST --dry-run` for the host's Fleetfiles Desktop. Check the filename and receiving fleet. |

[Hosted tab behavior and limits](https://github.com/mrjeeves/AllMyStuff/blob/d1b8ff711794035bc108af815a100941896a8116/docs/APPS.md#pick-up-a-live-browser-tab-on-another-device)

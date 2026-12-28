# Install AMS or join a fleet

Decide who should control the new device. Joining gives the destination fleet lasting control. To chat or share with someone else's fleet, keep the fleets separate and use **Connect a fleet**. For one repair, use **Support**.

## Install on the right account

Look on PATH, in `%LOCALAPPDATA%\AllMyStuff` on Windows, or in `~/.local/bin` and `/usr/local/bin` on Unix. Check `allmystuff --version` under the intended account before installing a second copy.

For a new install, confirm the target, account and authorization for software installation, persistent access and permission changes. If the installer would change PATH or a shell startup file, explain that change and obtain explicit approval first. Use the [official download](https://allmystuff.works/download/) or inspect the appropriate installer and preview it in a fresh directory. Keep OS security checks enabled. MyOwnMesh is included.

| Platform | Preview | Install | Headless option |
| --- | --- | --- | --- |
| [Windows PowerShell](https://raw.githubusercontent.com/mrjeeves/AllMyStuff/main/scripts/install.ps1) | `.\install.ps1 -DryRun` | `.\install.ps1` | `-NoGui` |
| [macOS or Linux](https://raw.githubusercontent.com/mrjeeves/AllMyStuff/main/scripts/install.sh) | `sh install.sh --dry-run` | `sh install.sh` | `--no-gui` |

Reopen the shell and verify `allmystuff --version` and `amst --version`. Run `allmystuff` for desktop or `allmystuff serve` in the foreground.

**Unattended use.** Check **Settings → Always On** or `allmystuff service status --json`. Use `allmystuff service install` when authorized. Windows needs elevation. macOS and Linux default to login. For a boot service use `allmystuff service install --system` and check the same scope. Verify reachability with the app closed. Preserve active sessions, drives and service routes.

## Add a device to this fleet

On an unclaimed device, **Devices → This device → Make claimable** lets another device claim it. **Start fleet** creates a new fleet owned here. Choose that only when the user wants a separate fleet.

- **Computer.** On an owner or manager device, open **Home → Add device → Other device**. On the new computer, open **Join my fleet** or **Support**. Scan its QR or enter its Connect Number on the coordinator, then **Send request**. Verify the requesting device, number and fleet on the new computer before approving **Join fleet**. If expired, check for an existing membership before sending again.
- **Browser or phone.** Open [AMS on the web](https://allmystuff.works/app/). Each browser profile has its own identity. On a phone add it to the Home Screen and launch there before pairing. Open **Add device** on the PC and leave it open. Scan the PC's setup QR with the phone or enter the PC's number and choose **Ask to join**. Review on the coordinator. The PC needs no camera. Clearing site data can lose the identity and local files.
- **Delegated claim.** Check the destination fleet and bridge before using the [remote claiming flow](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#claim-a-remote-computer). A private claim ID belongs only in that flow. If it fails, check that roster before retrying. Never fall back to the coordinator's own fleet without authorization.

**Headless.** Check `allmystuff connect --help`. Have the coordinator create a contact file in **Add device → Other device → More options → Device without a screen?**. On the target use `allmystuff connect request FILE` or start it with `allmystuff serve --contact-file FILE`. The file requests one introduction in ten minutes. It grants no trust or access. If the coordinator sends a separate invitation, use `allmystuff connect requests` locally. Verify the requesting device, number and fleet. Only with explicit authorization, use `allmystuff connect approve TICKET` or `allmystuff connect decline TICKET`. Check membership afterward. Keep files, tokens and tickets private.

Verify the device appears once under the intended fleet and has the expected role. Test the requested capability from the other device. A nearby card by itself only confirms discovery.

[Phone setup](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#connect-a-phone) · [Headless devices](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#contact-a-headless-device) · [Always On](https://github.com/mrjeeves/AllMyStuff/blob/main/docs/USING-ALLMYSTUFF.md#always-on)

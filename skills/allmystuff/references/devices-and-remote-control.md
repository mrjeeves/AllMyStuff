# Work on the intended computer

Use `allmystuff devices list` on the running node to match the device, fleet and ID. For a remote shell check terminal access separately. A remembered name or an advertised capability can outlast a connection or grant.

## Run a command

`amst` runs commands in an OS shell. Omitting a target runs locally. Check `amst --help` and use an exact name or unique ID prefix without the trailing ellipsis. Confirm the host and account before making changes.

```text
amst --list
amst "studio-pc" --run "hostname"
amst "studio-pc" --run "whoami"
```

Use the remote shell's syntax. For a Windows PowerShell target try `amst "studio-pc" --run 'Get-PSDrive -PSProvider FileSystem'`. For macOS/Linux try `amst "studio-pc" --run 'df -h "$HOME"'`. Check the output and resulting state. PowerShell can report an error with a successful exit status. Inspect timed-out writes before retrying.

`amst "studio-pc"` starts an interactive shell. Use `--sessions` to list shells and `--attach ID` only when asked to share one. `--admin` checks for an elevated Windows shell. AMS access rules still apply. Keep secrets out of commands.

### Windows Always On terminals

Run these separately from PowerShell after confirming the target.

```powershell
amst "studio-pc" --run 'whoami'
amst "studio-pc" --run 'Get-Command allmystuff,amst | Select-Object Name,CommandType'
amst "studio-pc" --run 'allmystuff --version'
amst "studio-pc" --run 'amst --version'
```

If the shell reports SYSTEM and the commands are functions, ordinary shell commands still run as SYSTEM. Calling `allmystuff` or `amst` by name runs that command as the signed-in Windows console user. The account must match the Always On installation and have a standard, unelevated session. Use noninteractive commands. For an interactive session, connect from your original `amst` client.

If the account differs or nobody is signed in, stop. For a missing function, check the running Always On version and open a fresh PowerShell terminal after a coordinated update. Never launch a user-writable executable directly as SYSTEM. For app commands, [check the desktop session](sharing-and-maintaining-apps.md) too.

For a read-only investigation, inspect relevant status and logs first. Identify the user running a service separately from the interactive user. A service shell may have different drives and credentials. Verify the reported machine and account before interpreting a missing path.

## Choose the display or hardware

In **Devices** use the actions directly on the card, including **Files**, **Terminal** and **Meshes** when available. The gear holds fleet actions, **Refresh details** and **Forget this node** where applicable.

In **Remote control**, select the intended display. Choose **View** for observation or **Control** for input. Coordinate with the person at the keyboard. Camera access is separate. For an unexpected prompt, review existing management, fleet and share access before opening another Support session.

For boot, firmware or an offline computer, look for the separate KVM node and verify its attachment. **Connect** opens video and input. **Web console** is a separate service. Access to one need not confer the other. Confirm the physical target and requested operation before a power signal or media change. Verify the resulting display.

## Change a device record

`allmystuff devices refresh ID` refreshes details. `allmystuff devices forget ID --yes` clears a local node. `allmystuff devices remove ID --yes` removes a fleet member. Use `allmystuff devices role ID manager --yes` for a confirmed role change. Other roles are `owner`, `limited` and `member`. `--yes` confirms intent. Keep AMS open and have the user handle any protected request inside AMS. Never pass PINs or Fleet Authenticator codes through the CLI. Check the [approval and recovery guide](fleets-and-access.md) before retrying.

Read back the roster after a role change or removal. Forgetting a node does not revoke access. For mesh switches and external manager routes use the networking guide.

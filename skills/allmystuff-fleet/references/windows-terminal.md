# Windows terminal commands

For commands with quotes, `$` variables, or multiline PowerShell, encode the script as UTF-16LE on the machine running `amst` and invoke Windows PowerShell on the receiver. This lets the receiver expand its own variables and avoids the local shell rewriting the remote command. The encoding only protects quoting. Keep credentials out of command arguments and output.

This read-only example checks the remote host, account, and installed AMS service:

```powershell
$computer = '<exact hostname from amst --list>'
$remote = @'
$ErrorActionPreference = 'Stop'
try {
    $service = Get-Service -Name AllMyStuff -ErrorAction SilentlyContinue
    $account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $state = if ($service) { [string]$service.Status } else { 'Not installed' }
    "AMS_CHECK host=$env:COMPUTERNAME account=$account service=$state"
    exit 0
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
'@
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($remote))
amst $computer --run "powershell.exe -NoProfile -NonInteractive -EncodedCommand $encoded"
```

`amst` uses a terminal stream, which can include echoed input, prompts, ANSI control sequences, and wrapped rows. For a scripted check, capture a short result line and the exit status. Use explicit `exit 0` and `exit 1` in the child script when status matters.

## Account and service checks

- Verify the remote identity before using `%LOCALAPPDATA%`, Downloads, or a user-scoped drive letter. A terminal served by Windows Always On can run as LocalSystem, with a different profile and drive namespace from the signed-in desktop user.
- `amst "<hostname>" --admin --run "<command>"` requires a Windows target with a working AMS Always On service. It checks the connected shell for administrator access and returns an error when that access is unavailable. If the service is configured as Automatic, check its current state as well.
- For a Windows mapping diagnosis, `Get-SmbMapping -LocalPath 'X:'` checks the visible SMB mapping and `Get-SmbGlobalMapping -LocalPath 'X:'` checks the system-wide mapping. Verify the letter and remote path before removing anything. Prefer a normal disconnect. If Windows reports open files, have the user close them or obtain approval for an interrupted connection.
- For current Windows node errors, check `%ProgramData%\AllMyStuff\logs\allmystuff-serve.log` for Always On and `%LOCALAPPDATA%\AllMyStuff\logs\allmystuff-serve.log` for the desktop node. Choose the matching node and time range, then filter for the relevant operation.

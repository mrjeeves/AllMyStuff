# Run in the account that uses the AMS desktop. Installs one dedicated
# Ubuntu distribution. Never repurpose or unregister another distribution.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Location,
    [switch]$Update
)
$ErrorActionPreference = 'Stop'
$Location = [IO.Path]::GetFullPath($Location).TrimEnd('\')
if ($Location -notmatch '^[a-zA-Z]:\\.+') { throw 'Choose a new folder on a local disk.' }
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
$recipe = Join-Path $PSScriptRoot 'setup-browser-guest.sh'
if (!(Test-Path -LiteralPath $recipe -PathType Leaf)) { throw 'Keep both setup scripts together.' }
function Get-AmsBrowserLocation {
    $guest = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss' |
        Get-ItemProperty | Where-Object { $_.DistributionName -eq 'AMS-Browser' }
    if ($guest) {
        if ($guest.Version -ne 2) { throw 'The browser requires WSL 2.' }
        return ($guest.BasePath -replace '^\\\\\?\\', '').TrimEnd('\')
    }
}
if ($Update) {
    if ((Get-AmsBrowserLocation) -ne $Location) { throw 'The existing guest is at a different location.' }
    if ((& $wsl --list --running --quiet | ForEach-Object { ($_ -replace "\x00",'').Trim() }) -contains 'AMS-Browser') {
        throw 'Close Chrome and wait for the AMS-Browser guest to stop before updating.'
    }
} else {
    if ((Get-AmsBrowserLocation) -or (Test-Path -LiteralPath $Location)) {
        throw 'Already installed or location in use. To update the existing browser, use -Update.'
    }
    $temp = "$Location-Setup"
    if (!(Test-Path -LiteralPath $temp)) { New-Item -ItemType Directory -Path $temp | Out-Null }
    $oldTemp, $oldTmp = $env:TEMP, $env:TMP
    try {
        $env:TEMP = $env:TMP = $temp
        & $wsl --install Ubuntu-24.04 --name AMS-Browser --location $Location --version 2 --no-launch --web-download
        if ($LASTEXITCODE -ne 0) { throw 'Installing the dedicated Ubuntu distribution failed.' }
    } finally {
        $env:TEMP = $oldTemp
        $env:TMP = $oldTmp
    }
}
if ((Get-AmsBrowserLocation) -ne $Location) { throw 'Unexpected browser distribution location.' }
# Windows PowerShell writes CRLF to native pipeline stdin.
[IO.File]::ReadAllText($recipe) | & $wsl -d AMS-Browser -u root --cd / --exec /bin/bash -o pipefail -c 'tr -d "\r" | /bin/bash -se'
if ($LASTEXITCODE -ne 0) { throw 'Browser setup failed. Fix the reported error and retry with -Update.' }
& $wsl --terminate AMS-Browser
if ($LASTEXITCODE -ne 0) { throw 'Could not apply guest isolation settings.' }
Start-Sleep -Seconds 2
& $wsl -d AMS-Browser -u amsbrowser --cd / --exec /bin/bash -ec 'test -f /etc/ams-browser-v1; test ! -e /mnt/c/Windows; google-chrome-stable --version'
if ($LASTEXITCODE -ne 0) { throw 'The isolated browser did not pass its startup check.' }
[IO.File]::WriteAllText((Join-Path $Location 'ready-v1'),"1")
Write-Output 'Chrome desktop is ready. Open Browser in AMS on a device in this fleet.'

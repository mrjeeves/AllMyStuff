# Read local Windows Update and CBS evidence. This never searches online or runs a repair.
$ErrorActionPreference = 'Stop'
$result = @{
    update_history_read = $false
    last_update_at = $null
    reboot_required = $null
    sfc = $null
    defender_active_threats = $null
}

try {
    $systemInfo = New-Object -ComObject Microsoft.Update.SystemInfo
    $result.reboot_required = [bool]$systemInfo.RebootRequired
} catch {}

try {
    $session = New-Object -ComObject Microsoft.Update.Session
    $searcher = $session.CreateUpdateSearcher()
    $count = $searcher.GetTotalHistoryCount()
    $limit = [Math]::Min($count, 512)
    for ($offset = 0; $offset -lt $limit; $offset += 64) {
        $size = [Math]::Min(64, $limit - $offset)
        $update = $searcher.QueryHistory($offset, $size) |
            Where-Object {
                $_.Operation -eq 1 -and $_.ResultCode -eq 2 -and
                $_.Title -match '\bKB\d+\b' -and $_.Title -notmatch '\bKB2267602\b'
            } | Select-Object -First 1
        if ($null -ne $update) {
            $date = [DateTime]::SpecifyKind($update.Date, [DateTimeKind]::Utc)
            $result.last_update_at = ([DateTimeOffset]$date).ToUnixTimeSeconds()
            break
        }
    }
    # KB2267602 is Defender intelligence. Its recurring refreshes should not
    # make an SFC scan outdated. Driver and Store records without a KB also
    # cannot establish a Windows servicing update.
    $result.update_history_read = $null -ne $result.last_update_at -or $count -eq $limit
} catch {}

try {
    $log = Join-Path $env:SystemRoot 'Logs\CBS\CBS.log'
    $repairCount = $null
    foreach ($line in (Get-Content -LiteralPath $log -Tail 16000)) {
        if ($line -notmatch '\[SR\]') { continue }
        if ($line -match '\[SR\]\s+Verifying\b') {
            $repairCount = $null
        } elseif ($line -match '\[SR\]\s+Repairing (\d+) components') {
            $repairCount = [int]$Matches[1]
        } elseif ($null -ne $repairCount -and $line -match '^(?<stamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}),.*\[SR\]\s+Repair complete\b') {
            # Ordinary "Verify complete" entries close batches, not the scan.
            $date = [DateTime]::ParseExact($Matches.stamp, 'yyyy-MM-dd HH:mm:ss',
                [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeLocal)
            $timestamp = ([DateTimeOffset]$date).ToUnixTimeSeconds()
            $result.sfc = @{
                started_at = $timestamp
                finished_at = $timestamp
                outcome = if ($repairCount -eq 0) { 'clean' } else { 'inconclusive' }
            }
            $repairCount = $null
        }
    }
} catch {}

try {
    # Return only a count. This provider can be unavailable when Defender is absent.
    $parameters = @{
        Namespace = 'root\Microsoft\Windows\Defender'
        ClassName = 'MSFT_MpThreat'
        Filter = 'IsActive = TRUE'
        Property = 'IsActive'
        OperationTimeoutSec = 2
        ErrorAction = 'Stop'
    }
    $result.defender_active_threats = @(Get-CimInstance @parameters).Count
} catch {}

$result | ConvertTo-Json -Compress -Depth 4

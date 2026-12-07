$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$limit = 20
$result = @{ system = $null; reliability = $null }

function Limit-EventText([string]$text) {
    $text = ($text -replace '\s+', ' ').Trim()
    if ($text.Length -le 320) { return $text }
    $end = if ([char]::IsHighSurrogate($text[319])) { 319 } else { 320 }
    return $text.Substring(0, $end) + [char]0x2026
}

try {
    $events = @()
    try {
        $events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Level = 1 } -MaxEvents $limit)
    } catch {
        if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound,*') { throw }
    }
    $result.system = @($events | Where-Object TimeCreated | ForEach-Object {
        $message = ''
        try { $message = Limit-EventText ($_.FormatDescription()) } catch {}
        if (!$message) { $message = 'Description unavailable.' }
        @{
            at = ([DateTimeOffset]$_.TimeCreated).ToUnixTimeSeconds()
            log = 'System'
            record = $_.RecordId
            id = $_.Id
            source = $_.ProviderName
            message = $message
        }
    } | Sort-Object -Property { $_.at } -Descending)
} catch {}

try {
    # Only failure categories. Exclude installs, update history and WER copies of
    # application crashes already represented by Application Error / Hang.
    $filter = @(
        "(SourceName='Application Error' AND EventIdentifier=1000)"
        "(SourceName='Application Hang' AND EventIdentifier=1002)"
        "(SourceName='Windows Error Reporting' AND EventIdentifier=1001)"
        "(SourceName='Microsoft-Windows-WER-SystemErrorReporting' AND EventIdentifier=1001)"
        "(SourceName='EventLog' AND EventIdentifier=6008)"
    ) -join ' OR '
    $parameters = @{
        ClassName = 'Win32_ReliabilityRecords'
        Filter = $filter
        OperationTimeoutSec = 3
        Property = 'TimeGenerated','Logfile','RecordNumber','SourceName','EventIdentifier','ProductName','InsertionStrings'
    }
    $records = @(Get-CimInstance @parameters)
    $result.reliability = @($records | Where-Object TimeGenerated | Sort-Object TimeGenerated -Descending |
        ForEach-Object {
            $event = $_
            $product = if ($event.ProductName) { $event.ProductName } else { 'An application' }
            $message = switch ($event.SourceName) {
                'Application Error' { "$product stopped working."; break }
                'Application Hang' { "$product stopped responding."; break }
                'EventLog' { 'Windows shut down unexpectedly.'; break }
                'Microsoft-Windows-WER-SystemErrorReporting' { 'Windows restarted after a system crash.'; break }
                'Windows Error Reporting' {
                    if ($event.InsertionStrings[2] -eq 'BlueScreen') { 'Windows recorded a blue-screen crash.' }
                    elseif ($event.InsertionStrings[2] -eq 'LiveKernelEvent') { 'Windows recorded a hardware or driver failure.' }
                    break
                }
            }
            if ($message) {
                @{
                    at = ([DateTimeOffset]$event.TimeGenerated).ToUnixTimeSeconds()
                    log = $event.Logfile
                    record = $event.RecordNumber
                    id = $event.EventIdentifier
                    source = $event.SourceName
                    message = Limit-EventText $message
                }
            }
        } | Select-Object -First $limit)
} catch {}

$result | ConvertTo-Json -Depth 4 -Compress

param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [string]$Source
)

$ErrorActionPreference = 'Stop'
$download = $null
try {
    if (!$Source) {
        $download = Join-Path ([IO.Path]::GetDirectoryName($Destination)) 'PawnIO_setup.download.exe'
        $url = 'https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe'
        curl.exe --fail --silent --show-error --location --retry 3 --max-time 30 --output $download $url
        if ($LASTEXITCODE -ne 0) { return }
        $Source = $download
    }
    $expected = '1f519a22e47187f70a1379a48ca604981c4fcf694f4e65b734aaa74a9fba3032'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $Source).Hash -ne $expected) {
        throw 'PawnIO installer SHA-256 did not match the release pin.'
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $Source
    $nameType = [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo($nameType, $false) -ne 'namazso.eu') {
        throw 'PawnIO installer Authenticode verification failed.'
    }
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
} finally {
    if ($download -and (Test-Path -LiteralPath $download)) {
        Remove-Item -LiteralPath $download
    }
}

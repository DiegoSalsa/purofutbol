param(
    [Parameter(Mandatory = $true)]
    [string] $InstallDirectory
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$version = '9.1'
$source = "https://github.com/GyanD/codexffmpeg/releases/download/$version/ffmpeg-$version-essentials_build.zip"
$expectedArchive = 'B9BBBB3ACECE000CBEEC994F856649354E52C773807841E78908374B24D658FD60'
$player = Join-Path $InstallDirectory 'ffplay.exe'
$installedVersion = Join-Path $InstallDirectory 'ffplay.version'

if ((Test-Path -LiteralPath $player) -and (Test-Path -LiteralPath $installedVersion) -and
    (Get-Content -LiteralPath $installedVersion -Raw).Trim() -eq $expectedArchive) {
    Write-Output "FFplay $version ya instalado."
    exit 0
}

$download = Join-Path ([IO.Path]::GetTempPath()) ("PuroFutbol-ffmpeg-" + [guid]::NewGuid())
[IO.Directory]::CreateDirectory($download) | Out-Null
[IO.Directory]::CreateDirectory($InstallDirectory) | Out-Null
$archive = Join-Path $download 'ffmpeg.zip'
$pending = Join-Path $InstallDirectory ('ffplay-' + [guid]::NewGuid() + '.tmp')

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Write-Output "Descargando FFplay $version desde Gyan."
    Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $archive -TimeoutSec 900
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedArchive) {
        throw 'La suma SHA-256 de la descarga no coincide.'
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        $root = "ffmpeg-$version-essentials_build"
        $entry = $zip.GetEntry("$root/bin/ffplay.exe")
        $license = $zip.GetEntry("$root/LICENSE")
        if ($null -eq $entry -or $null -eq $license) {
            throw 'El archivo de FFmpeg no contiene el reproductor y su licencia.'
        }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $pending, $false)
        [IO.Compression.ZipFileExtensions]::ExtractToFile(
            $license, (Join-Path $InstallDirectory 'FFmpeg-LICENSE.txt'), $true
        )
    } finally {
        $zip.Dispose()
    }

    Move-Item -LiteralPath $pending -Destination $player -Force
    Set-Content -LiteralPath $installedVersion -Encoding Ascii -Value $expectedArchive
    Write-Output "FFplay $version instalado."
} finally {
    if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Force }
    if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive -Force }
    Remove-Item -LiteralPath $download -Force
}

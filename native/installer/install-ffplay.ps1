param(
    [Parameter(Mandatory = $true)]
    [string] $InstallDirectory
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$version = '9.1'
$sources = @(
    "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-$version-essentials_build.zip",
    "https://github.com/GyanD/codexffmpeg/releases/download/$version/ffmpeg-$version-essentials_build.zip"
)
$expectedArchive = 'B9BBBB3ACECE000CBEEC994F856649354E52C773807841E78908374B24D658FD'
if ($expectedArchive -cnotmatch '^[0-9A-F]{64}$') {
    throw 'La suma SHA-256 configurada para FFplay debe tener 64 caracteres hexadecimales.'
}
$maxDownloadAttempts = 3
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
$partialArchive = Join-Path $download 'ffmpeg.zip.part'
$pending = Join-Path $InstallDirectory ('ffplay-' + [guid]::NewGuid() + '.tmp')

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $downloaded = $false
    foreach ($source in $sources) {
        for ($attempt = 1; $attempt -le $maxDownloadAttempts -and -not $downloaded; $attempt++) {
            try {
                Write-Output "Descargando FFplay $version desde Gyan (intento $attempt de $maxDownloadAttempts)."
                if (Test-Path -LiteralPath $partialArchive) {
                    Remove-Item -LiteralPath $partialArchive -Force
                }
                Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $partialArchive -TimeoutSec 900
                $actualArchive = (Get-FileHash -LiteralPath $partialArchive -Algorithm SHA256).Hash
                if ($actualArchive -ne $expectedArchive) {
                    Remove-Item -LiteralPath $partialArchive -Force
                    if ($attempt -eq $maxDownloadAttempts) {
                        Write-Output "La descarga recibida desde $source no coincide con la suma esperada ($actualArchive)."
                    }
                    continue
                }
                Move-Item -LiteralPath $partialArchive -Destination $archive -Force
                $downloaded = $true
            } catch {
                if (Test-Path -LiteralPath $partialArchive) {
                    Remove-Item -LiteralPath $partialArchive -Force
                }
                if ($attempt -eq $maxDownloadAttempts) {
                    Write-Output "No se pudo descargar FFplay desde $source en $maxDownloadAttempts intentos. $($_.Exception.Message)"
                }
            }
        }
        if ($downloaded) { break }
    }

    if (-not $downloaded) {
        throw 'No se pudo descargar una copia verificada de FFplay.'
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
    if (Test-Path -LiteralPath $partialArchive) { Remove-Item -LiteralPath $partialArchive -Force }
    if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download -Recurse -Force }
}

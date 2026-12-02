param(
    [Parameter(Mandatory = $true)]
    [string] $InstallDirectory,
    [string] $LogFile
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($LogFile) {
    Start-Transcript -LiteralPath $LogFile -Force | Out-Null
}

$version = '9.1'
$sources = @(
    "https://github.com/GyanD/codexffmpeg/releases/download/$version/ffmpeg-$version-essentials_build.zip",
    "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-$version-essentials_build.zip"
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
$systemDirectory = [Environment]::SystemDirectory
$systemModules = Join-Path $systemDirectory 'WindowsPowerShell\v1.0\Modules'
$env:PSModulePath = "$systemModules;$env:PSModulePath"
$curl = Join-Path $systemDirectory 'curl.exe'
$hasCurl = Test-Path -LiteralPath $curl -PathType Leaf

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $downloaded = $false
    for ($attempt = 1; $attempt -le $maxDownloadAttempts -and -not $downloaded; $attempt++) {
        foreach ($source in $sources) {
            try {
                $sourceHost = ([Uri]$source).Host
                Write-Output "Descargando FFplay $version desde $sourceHost (intento $attempt de $maxDownloadAttempts)."
                if (Test-Path -LiteralPath $partialArchive) {
                    Remove-Item -LiteralPath $partialArchive -Force
                }
                if ($hasCurl) {
                    & $curl --fail --location --silent --show-error --proto '=https' --proto-redir '=https' --connect-timeout 20 --speed-limit 1024 --speed-time 30 --max-time 600 --output $partialArchive -- $source
                    if ($LASTEXITCODE -ne 0) {
                        throw "curl devolvió el código $LASTEXITCODE."
                    }
                } else {
                    Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $partialArchive -TimeoutSec 900
                }
                $sha256 = [Security.Cryptography.SHA256]::Create()
                $archiveStream = [IO.File]::OpenRead($partialArchive)
                try {
                    $actualArchive = [BitConverter]::ToString($sha256.ComputeHash($archiveStream)).Replace('-', '')
                } finally {
                    $archiveStream.Dispose()
                    $sha256.Dispose()
                }
                if ($actualArchive -ne $expectedArchive) {
                    Remove-Item -LiteralPath $partialArchive -Force
                    if ($attempt -eq $maxDownloadAttempts) {
                        Write-Output "La descarga recibida desde $source no coincide con la suma esperada ($actualArchive)."
                    }
                    continue
                }
                Move-Item -LiteralPath $partialArchive -Destination $archive -Force
                $downloaded = $true
                break
            } catch {
                if (Test-Path -LiteralPath $partialArchive) {
                    Remove-Item -LiteralPath $partialArchive -Force
                }
                if ($attempt -eq $maxDownloadAttempts) {
                    Write-Output "No se pudo descargar FFplay desde $source en $maxDownloadAttempts intentos. $($_.Exception.Message)"
                }
            }
        }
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

param(
    [string] $MakeNsis,
    [string] $OutputDirectory,
    [string] $SignTool,
    [string] $Certificate,
    [string] $TimestampUrl = 'http://timestamp.digicert.com'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$manifest = Join-Path $repo 'native/Cargo.toml'
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $repo 'release/native' }
$OutputDirectory = [IO.Directory]::CreateDirectory($OutputDirectory).FullName

if (-not $MakeNsis) {
    $onPath = Get-Command makensis.exe -ErrorAction SilentlyContinue
    if ($onPath) {
        $MakeNsis = $onPath.Source
    } else {
        $existing = Join-Path ${env:ProgramFiles(x86)} 'NSIS/makensis.exe'
        if (Test-Path -LiteralPath $existing) { $MakeNsis = $existing }
    }
}
if (-not $MakeNsis) { throw 'Instala NSIS 3 o indica su ruta con -MakeNsis.' }
if ($Certificate -and -not $env:PUROFUTBOL_CERT_PASSWORD) {
    throw 'Define PUROFUTBOL_CERT_PASSWORD antes de usar -Certificate.'
}
if ($Certificate -and -not $SignTool) {
    $signToolCommand = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($signToolCommand) { $SignTool = $signToolCommand.Source }
    else { throw 'Indica -SignTool o instala el Windows SDK para obtener signtool.exe.' }
}
function Sign-PeFile([string] $Path, [string] $Description) {
    if (-not $Certificate) { return }
    & $SignTool sign /f $Certificate /p $env:PUROFUTBOL_CERT_PASSWORD /fd SHA256 /tr $TimestampUrl /td SHA256 /d $Description $Path
    if ($LASTEXITCODE -ne 0) { throw "No se pudo firmar $Path." }
    & $SignTool verify /pa /all $Path
    if ($LASTEXITCODE -ne 0) { throw "La firma de $Path no se pudo verificar." }
}

$meta = cargo metadata --locked --manifest-path $manifest --format-version 1 --no-deps | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'No se pudo leer la configuracion de Cargo.' }
$package = $meta.packages | Where-Object name -EQ 'purofutbol-native'
if ($package.version -notmatch '^\d+\.\d+\.\d+$') { throw 'La version debe tener el formato X.Y.Z.' }

cargo build --release --locked --manifest-path $manifest --bin purofutbol-native
if ($LASTEXITCODE -ne 0) { throw 'No se pudo compilar PuroFutbol.' }

$buildDirectory = $meta.target_directory
if ($env:CARGO_BUILD_TARGET) { $buildDirectory = Join-Path $buildDirectory $env:CARGO_BUILD_TARGET }
$buildDirectory = Join-Path $buildDirectory 'release'
$exe = Join-Path $buildDirectory 'purofutbol-native.exe'
$loader = Join-Path $buildDirectory 'WebView2Loader.dll'
$pe = [IO.File]::ReadAllBytes($exe)
$machine = [BitConverter]::ToUInt16($pe, [BitConverter]::ToInt32($pe, 60) + 4)
if ($machine -ne 0x8664) { throw 'El instalador requiere una compilacion de Windows x64.' }
Sign-PeFile $exe 'PuroFútbol'
if (Test-Path -LiteralPath $loader) { Sign-PeFile $loader 'PuroFútbol WebView2 loader' }

$work = [IO.Directory]::CreateDirectory((Join-Path $OutputDirectory 'build')).FullName
$bootstrapper = Join-Path $work 'MicrosoftEdgeWebview2Setup.exe'
if (-not (Test-Path -LiteralPath $bootstrapper)) {
    $pending = "$bootstrapper.tmp"
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $pending -TimeoutSec 30
        Move-Item -LiteralPath $pending -Destination $bootstrapper
    } finally {
        if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Force }
    }
}
$signature = Get-AuthenticodeSignature -LiteralPath $bootstrapper
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') {
    throw 'El instalador de WebView2 no tiene una firma valida de Microsoft.'
}

$output = Join-Path $OutputDirectory 'PuroFutbol-Setup-x64.exe'
& $MakeNsis "/DOUTPUT_PATH=$output" "/DAPP_VERSION=$($package.version)" "/DPROJECT_DIR=$repo" "/DBUILD_DIR=$buildDirectory" "/DRUNTIME_INSTALLER=$bootstrapper" (Join-Path $PSScriptRoot 'PuroFutbol.nsi')
if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar el instalador.' }
Sign-PeFile $output 'PuroFútbol installer'

$checksum = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath "$output.sha256" -Encoding Ascii -Value "$checksum  PuroFutbol-Setup-x64.exe"
Write-Output $output

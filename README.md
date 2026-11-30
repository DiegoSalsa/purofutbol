# PuroFútbol

Guía deportiva para Windows con el calendario en hora de Chile y un reproductor integrado. Puedes seguir a Universidad de Chile, consultar los partidos del día y abrir un canal desde la misma aplicación.

[**Descargar el instalador para Windows x64**](https://github.com/DiegoSalsa/purofutbol/releases/latest/download/PuroFutbol-Setup-x64.exe) · [Versiones publicadas](https://github.com/DiegoSalsa/purofutbol/releases)

## Instalar y usar

1. Descarga `PuroFutbol-Setup-x64.exe` y ejecútalo en Windows 10 u 11 de 64 bits.
2. Completa el asistente. El instalador incluye la app, descarga FFplay e instala Microsoft Edge WebView2 cuando falta.
3. Abre **PuroFútbol** desde el menú Inicio. En **La U** puedes consultar el próximo partido del club y en **Canales** puedes abrir una transmisión.

El archivo `.exe` se puede compartir directamente. La instalación y la consulta de agendas y transmisiones requieren Internet. La aplicación funciona con una cuenta local de Windows y la descarga pública de GitHub está disponible sin iniciar sesión. Esta primera versión se distribuye sin firma de editor.

| Sección | Qué puedes hacer |
|---|---|
| **Partidos** | Explorar siete días de agenda y filtrar por deporte, equipo o liga. |
| **La U** | Ver el escudo y los próximos partidos de Universidad de Chile con los datos de ESPN. |
| **Canales** | Elegir un canal independiente del calendario y cambiar de señal desde el panel. |
| **Reproducción** | Ver señales HLS, MPEG-TS y reproductores WebView2 en el panel de la aplicación. |

La guía y el calendario de La U consultan sus fuentes cada minuto mientras los usas. La disponibilidad de los partidos y de las señales depende de la programación y de los proveedores que las publican.

## Compilar la aplicación de Windows

Usa [Rust](https://www.rust-lang.org/tools/install) 1.100 o posterior y un enlazador para Windows. El target MSVC usa Visual Studio C++ Build Tools. El target GNU usa MinGW-w64, incluido `dlltool`.

```powershell
cargo test --locked --manifest-path native/Cargo.toml
cargo run --locked --release --manifest-path native/Cargo.toml --bin purofutbol-native
```

La ejecución desde el código usa `ffplay.exe` junto al ejecutable o en `PATH`. WebView2 usa el runtime Evergreen de Windows. Las opciones `--demo` y `--tnt` del binario `audit` comprueban la muestra HLS y los canales guardados, respectivamente. La comprobación HLS con `audit --demo` usa FFmpeg en `PATH`.

### Generar el instalador

Con [NSIS 3](https://nsis.sourceforge.io/Download) instalado, ejecuta desde PowerShell:

```powershell
.\native\installer\package.ps1
```

El comando genera `release/native/PuroFutbol-Setup-x64.exe` y su archivo `.sha256`. Si NSIS está en otra carpeta, puedes indicar la ubicación de `makensis.exe` con `-MakeNsis`.

## Versiones web y Electron

El repo también conserva la guía web instalable y el observatorio de transmisiones en Electron. Requieren Node.js 24 o posterior.

```powershell
npm ci
npm test
npm run build
npm run start:web
```

La guía web escucha en `http://localhost:4173`. Para abrir el observatorio de Electron usa `npm start`. `npm run dist` genera el instalador de Electron. La edición de Windows que se publica en **Releases** es la nativa en Rust.

## Licencia y fuentes

El código de PuroFútbol está disponible bajo la [licencia MIT](LICENSE). Las agendas, marcas, escudos y transmisiones pertenecen a sus titulares. Consulta los [avisos de terceros](THIRD-PARTY-NOTICES.md) para conocer los componentes y sus condiciones.

La app consulta las agendas configuradas en `config/sources.ts` y las señales configuradas en `config/resolvers.toml`. El relay del reproductor escucha en loopback durante la reproducción.
### Firmar el instalador

La compilación pública se entrega sin firma de editor. Para una distribución propia, consigue un certificado de firma de código emitido por una autoridad certificadora o usa Azure Artifact Signing. Un certificado autofirmado sirve para pruebas internas, pero Windows no lo reconocerá como editor público.

Con un certificado PFX y el Windows SDK instalado, configura la contraseña fuera del comando y ejecuta desde PowerShell:

    $env:PUROFUTBOL_CERT_PASSWORD = Read-Host "Contraseña del certificado"
    .\native\installer\package.ps1 -MakeNsis "C:\Program Files (x86)\NSIS\makensis.exe" -Certificate "C:\certificados\purofutbol.pfx"

El script firma el ejecutable principal, WebView2Loader.dll y el instalador con SHA-256 y marca RFC 3161. Después verifica las firmas antes de escribir el checksum. SignTool es parte del Windows SDK y Microsoft recomienda SHA256, un timestamp RFC 3161 y verificación Authenticode. Documentación de SignTool: https://learn.microsoft.com/en-us/windows/win32/seccrypto/using-signtool-to-sign-a-file

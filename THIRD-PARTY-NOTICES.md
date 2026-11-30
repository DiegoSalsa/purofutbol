# Componentes de terceros

La licencia MIT del repositorio se aplica al código propio de PuroFútbol. Los componentes, servicios, marcas y contenidos de terceros conservan sus condiciones y titulares.

- **FFplay 9.1.** El instalador descarga la compilación Essentials de Gyan Doshi, verifica su SHA-256 y conserva el texto de licencia como `FFmpeg-LICENSE.txt` junto al programa. El reproductor se ejecuta como un proceso separado. [Compilación y licencia GPLv3](https://www.gyan.dev/ffmpeg/builds/) · [Código fuente de FFmpeg 9.1](https://github.com/FFmpeg/FFmpeg/tree/n9.1)
- **Microsoft Edge WebView2.** El instalador incluye el cargador redistribuible y el bootstrapper Evergreen de Microsoft. El runtime se instala cuando falta. [Distribución de WebView2](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)
- **Universidad de Chile y ESPN.** La pestaña **La U** consulta el calendario y el escudo publicados por ESPN. La identificación del club y el escudo pertenecen a sus respectivos titulares. [Calendario](https://www.espn.cl/futbol/equipo/calendario/_/id/4139) · [Escudo](https://a.espncdn.com/i/teamlogos/soccer/500/4139.png)
- **Calendario incorporado.** La versión de respaldo de la Liga de Primera 2026 deriva de la programación del Campeonato Chileno. [Fuente](https://www.campeonatochileno.cl/pagina-2026/)
- **Dependencias del código.** Rust y Node fijan sus versiones en `native/Cargo.lock` y `package-lock.json`. Cada dependencia se distribuye con su licencia.
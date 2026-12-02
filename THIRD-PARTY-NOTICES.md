# Componentes de terceros

La licencia MIT del repositorio se aplica al código propio de PuroFútbol. Los componentes, servicios, marcas y contenidos de terceros conservan sus condiciones y titulares.

- **FFplay 9.1 y SDL 2.32.10.** El instalador incluye FFplay (LGPL 2.1 o posterior) y SDL2 (licencia zlib). El reproductor se ejecuta como un proceso separado. Las fuentes exactas y la receta de compilación se distribuyen junto al instalador como `PuroFutbol-FFplay-fuentes.tar`. Las licencias quedan junto al reproductor. [FFmpeg](https://ffmpeg.org/legal.html) · [SDL2](https://github.com/libsdl-org/SDL/releases/tag/release-2.32.10)
- **Microsoft Edge WebView2.** El instalador incluye el cargador redistribuible y el instalador autónomo x64 de Microsoft para instalar el runtime cuando falta. [Distribución de WebView2](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)
- **Universidad de Chile y ESPN.** La pestaña **La U** consulta el calendario y el escudo publicados por ESPN. La identificación del club y el escudo pertenecen a sus respectivos titulares. [Calendario](https://www.espn.cl/futbol/equipo/calendario/_/id/4139) · [Escudo](https://a.espncdn.com/i/teamlogos/soccer/500/4139.png)
- **Calendario incorporado.** La versión de respaldo de la Liga de Primera 2026 deriva de la programación del Campeonato Chileno. [Fuente](https://www.campeonatochileno.cl/pagina-2026/)
- **Dependencias del código.** Rust y Node fijan sus versiones en `native/Cargo.lock` y `package-lock.json`. Cada dependencia se distribuye con su licencia.

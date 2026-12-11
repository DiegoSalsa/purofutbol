# Verificación

Corrida: 2026-12-10, `python3 -m http.server 8080 --directory docs`, Chromium 390x844 móvil (Playwright).

| Criterio | Estado | Evidencia |
|---|---|---|
| Todas las rutas dan 200 (/, index, app.js, app.css, sw.js, manifest, 3 íconos, 2 JSON) | OK | `curl -w '%{http_code}'`: 11 respuestas 200 |
| Rutas relativas, sin `/algo` absoluto | OK | `grep -nE '(src\|href)="/'` sin resultados; prueba bajo `/purofutbol/`: scope `http://localhost:8081/purofutbol/`, 20 tarjetas, 0 errores |
| Datos renderizan | OK | Partidos 20, La U 30, Canales 2 |
| Tabs inferiores funcionan | OK | clic en las 3 tabs cambia el contenido |
| Reproductor abre; `playsinline`, `webkit-playsinline`, `controls`; overlay "Reproducir" | OK | `videoAttrs` todo true, overlay=1 |
| iframe y fallback "Abrir en Safari" | OK | `docs/app.js` (openPlayer/fail); botón presente en Canales (HBO Max) |
| Manifest standalone + íconos 180/192/512 | OK | `display: standalone`; `file docs/icons/*` |
| SW registra sin error de scope | OK | scope `http://localhost:8080/`, active true, 0 errores de consola |
| Cache: shell cache-first, data network-first, `CACHE_VERSION` | OK | `docs/sw.js:1`; recarga offline muestra tarjetas |
| Meta iOS (capable, status-bar-style, touch-icon, theme-color) | OK | `docs/index.html` líneas 7 a 12 |
| Dark mode, 44px, sin hover | OK | `prefers-color-scheme` en `docs/app.css`; altura mínima medida 44 |
| safe-area-insets y viewport-fit=cover | OK | `docs/index.html:4`, `docs/app.css` (`env(safe-area-inset-*)`) |
| No se tocó C#/ffplay/instalador, sin bundlers | OK | `git diff --stat 8ed7a26 HEAD` solo `docs/`, `tools/`, `*.md` |
| IP local para probar | OK | `http://192.0.2.2:8080` (IP del contenedor, no alcanzable desde tu teléfono; usa tu IP LAN) |
| Push de `feat/ios-pwa` | Ver sección Cierre | |

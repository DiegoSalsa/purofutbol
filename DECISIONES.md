# Decisiones

1. **Capa web**: la existente depende de Vite, React y un servidor Node. Se creó una capa estática nueva en `docs/` sin bundler, reutilizando íconos y datos.
2. **Canales**: no se migraron las IPs sueltas ni los sitios de restream de canales de pago (TNT Sports Premium y otros). Publicar esos enlaces en una web pública equivale a distribuir señales no autorizadas. Plan B: `canales.json` contiene solo HBO Max (oficial, tipo `iframe`, se abre en Safari porque HBO bloquea el embed) y la señal de prueba HLS ya aprobada en `sources.ts`. Para agregar canales propios, edita `docs/data/canales.json`.
3. **`estado` de partidos**: no existe en el origen, queda `null`. `canal` viene del campo de cobertura TV.
4. **Sin partidos futuros** (hoy 2026-12-10, el calendario termina 2026-12-06): la pestaña Partidos muestra los últimos 20 con un aviso.
5. **Rama**: `feat/ios-pwa` en el fork `calvojimenez25-arch/purofutbol`. GitHub Pages sirve `main`/`docs`, así que hay que fusionar la rama a `main`.
6. **Prompt**: `PROMPT_IOS.md` y `CLAUDE.md` no existen en el repo; se usó el texto de la tarea como especificación.
7. **Generador**: `tools/extract_ios_data.py` regenera los JSON desde el calendario.

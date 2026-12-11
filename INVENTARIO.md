# Inventario (Fase 0)

| Archivo | Qué contiene | Reutilizable |
|---|---|---|
| `config/calendar-2026.json` | 240 partidos Liga de Primera 2026 (ANFP), 30 de La U | Sí, fuente de `partidos.json` |
| `config/resolvers.toml` | Canales: 1 oficial (HBO Max), varios "saved_channel" por IP y sitios de restream | Parcial (ver DECISIONES.md) |
| `config/sources.ts` | Endpoints de agendas de terceros, `nativeClub` (La U, cobertura TV) | No para la PWA estática |
| `public/guide.webmanifest`, `guide-sw.js`, `guide-192/512.png` | PWA de la guía servida por Node | Íconos sí; manifest/SW no (rutas absolutas, requieren servidor) |
| `guide.html`, `src/guide/*.tsx`, `vite.config.ts` | Guía React + Vite | No (bundler y API `/api/agenda`) |
| `native/`, `build/`, `.github/workflows/macos.yml` | App Rust, ffplay, instalador | No tocar |

Calendario: `config/calendar-2026.json`. Canales: `config/resolvers.toml`. La U: filtro `fila[11] == 1` del calendario y campo `fila[8]` (cobertura TV).

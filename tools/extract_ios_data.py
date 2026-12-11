#!/usr/bin/env python3
"""Genera docs/data/*.json desde config/calendar-2026.json. Nada inventado: lo ausente va null."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
rows = json.loads((root / "config/calendar-2026.json").read_text(encoding="utf-8"))
nz = lambda v: v if v not in ("", None) else None
partidos = []
for r in rows:
    partidos.append({
        "id": r[0], "fecha": r[3], "hora": nz(r[4]), "inicio_utc": nz(r[5]),
        "torneo": "Liga de Primera", "ronda": nz(r[6]), "estadio": nz(r[7]),
        "local": r[1], "visita": r[2], "canal": nz(r[8]), "referencia": nz(r[9]) or nz(r[10]),
        "estado": None, "la_u": r[11] == 1,
    })
canales = [
    {"id": "hbomax-tnt", "nombre": "HBO Max · TNT Sports (oficial)", "logo": None,
     "url": "https://www.hbomax.com/cl/es/sports/tnt-sports", "tipo": "iframe", "fallback": None, "externo": True},
    {"id": "demo-hls", "nombre": "Señal de prueba HLS", "logo": None,
     "url": "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", "tipo": "hls", "fallback": None, "externo": False},
]
out = root / "docs/data"
(out / "partidos.json").write_text(json.dumps(partidos, ensure_ascii=False, indent=1), encoding="utf-8")
(out / "canales.json").write_text(json.dumps(canales, ensure_ascii=False, indent=1), encoding="utf-8")
print(len(partidos), "partidos", sum(p["la_u"] for p in partidos), "La U", len(canales), "canales")

# PuroFútbol en iPhone (PWA)

1. En GitHub: **Settings, Pages**. En *Build and deployment* elige **Deploy from a branch**, Branch **main**, carpeta **/docs**, **Save** (primero fusiona `feat/ios-pwa` a `main`).
2. Espera 1 a 2 minutos. La URL será `https://calvojimenez25-arch.github.io/purofutbol/`.
3. Ábrela en **Safari** del iPhone (iOS 17+).
4. Toca **Compartir**, luego **Añadir a pantalla de inicio**.

Prueba local: `python3 -m http.server 8080 --directory docs` y abre `http://IP-DEL-PC:8080` en el teléfono (el service worker solo se activa con HTTPS o localhost).
Datos: edita `docs/data/*.json` o corre `python3 tools/extract_ios_data.py`.

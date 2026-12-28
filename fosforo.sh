#!/usr/bin/env bash
# Prepara lo que falte y abre el juego en el navegador.
set -euo pipefail
cd "$(dirname "$0")"
url="http://127.0.0.1:${FOSFORO_PUERTO:-4780}"
[ -d node_modules ] || bash scripts/setup.sh
[ -f dist/index.html ] || bash scripts/node.sh npm run build
(
  sleep 3
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$url"; elif command -v open >/dev/null 2>&1; then open "$url"; fi
) >/dev/null 2>&1 &
echo "Fósforo y Sal en $url. Cierra esta ventana para apagarlo."
exec bash scripts/node.sh npm start

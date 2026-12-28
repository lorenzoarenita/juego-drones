#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

NODE_VERSION="22.13.0"

node_ok() {
  command -v node >/dev/null 2>&1 &&
    node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'
}

if ! node_ok && [ ! -d .tools/node ]; then
  echo "Node 22.13 o superior no está instalado: se descarga una copia local en .tools/"
  case "$(uname -m)" in
    arm64|aarch64) arch="arm64" ;;
    *) arch="x64" ;;
  esac
  mkdir -p .tools
  case "$(uname -s)" in
    Darwin) name="node-v${NODE_VERSION}-darwin-${arch}"; ext="tar.gz" ;;
    Linux) name="node-v${NODE_VERSION}-linux-${arch}"; ext="tar.gz" ;;
    *) name="node-v${NODE_VERSION}-win-${arch}"; ext="zip" ;;
  esac
  curl -fL "https://nodejs.org/dist/v${NODE_VERSION}/${name}.${ext}" -o ".tools/node.${ext}"
  if [ "$ext" = "zip" ]; then
    powershell.exe -NoProfile -Command "Expand-Archive -Force .tools/node.zip .tools"
  else
    tar -xzf ".tools/node.${ext}" -C .tools
  fi
  mv ".tools/${name}" .tools/node
  rm -f ".tools/node.${ext}"
fi

bash scripts/node.sh npm install --no-audit --no-fund
echo "Listo. Arranca el juego con: bash scripts/node.sh npm start"

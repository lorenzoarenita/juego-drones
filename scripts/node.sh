#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
if [ -d "$root/.tools/node/bin" ]; then
  export PATH="$root/.tools/node/bin:$PATH"
elif [ -d "$root/.tools/node" ]; then
  export PATH="$root/.tools/node:$PATH"
fi
cd "$root"
exec "$@"

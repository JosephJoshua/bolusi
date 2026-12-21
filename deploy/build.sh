#!/usr/bin/env bash
# Builds what the production server runs, in this checkout: the server, its migrations, the
# customer web page and the back office. deploy.sh runs it on the host; CI runs it in a clean
# checkout, so a build that only works after others already ran fails there, not on the host.
set -euo pipefail
cd "$(dirname "$0")/.."
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 ELECTRON_SKIP_BINARY_DOWNLOAD=1

# Only what the server, its migrations and the web pages need: no phone app dependencies. The back
# office (apps/web's /app build) runs the PC's screens and core, so their packages are built too.
pnpm install --frozen-lockfile --config.engine-strict=false \
  --filter bolusi --filter '@bolusi/server...' --filter '@bolusi/db-server...' --filter '@bolusi/web...'
# packages/ui-web first: tsc remembers it as missing if the modules are built before it.
pnpm exec tsc -b packages/ui-web/tsconfig.build.json apps/server/tsconfig.build.json \
  packages/device/tsconfig.build.json packages/db-client/tsconfig.build.json \
  packages/modules/tsconfig.desktop.json
pnpm --filter @bolusi/web build

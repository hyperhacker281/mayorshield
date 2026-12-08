#!/bin/sh
# Runs the demo suite in Docker, so nothing is installed on the host.
#   sh tests/run.sh                       # check the working copy
#   DEMO_URL=https://… sh tests/run.sh    # check a deployment
# The image ships the browsers but not @playwright/test, so the runner installs
# the matching version into a throwaway directory inside the container.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
VERSION=1.49.1
IMAGE=mcr.microsoft.com/playwright:v${VERSION}-noble

docker run --rm --network=host \
  -v "$REPO":/work -w /work \
  -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
  -e CI=1 \
  -e DEMO_URL="${DEMO_URL:-}" \
  "$IMAGE" bash -lc "
    set -e
    mkdir -p /tmp/pw && cd /tmp/pw
    npm init -y >/dev/null 2>&1
    npm install --no-audit --no-fund @playwright/test@${VERSION} >/tmp/pw/install.log 2>&1 || { cat /tmp/pw/install.log; exit 1; }
    cd /work
    NODE_PATH=/tmp/pw/node_modules /tmp/pw/node_modules/.bin/playwright test \
      --config=tests/playwright.config.js
  "

#!/usr/bin/env bash
# Runs the stand-in tests and the page tests. Pi Roam's test kit refuses a Pi Roam installed inside the plugin's own
# folder, so they run in a copy whose node_modules is a link to this checkout's.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
[ -d "$root/node_modules" ] || { echo "run npm ci --ignore-scripts first" >&2; exit 1; }
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/plugin"
tar -C "$root" --exclude=./node_modules --exclude=./.git -cf - . | tar -C "$stage/plugin" -xf -
ln -s "$root/node_modules" "$stage/plugin/node_modules"
cd "$stage/plugin"
npm test
npm run test:page

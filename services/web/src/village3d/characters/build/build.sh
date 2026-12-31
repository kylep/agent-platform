#!/bin/sh
# Bundles build.mjs (so NODE_PATH works for ES modules) and runs it. See build.mjs.
set -e
here=$(cd "$(dirname "$0")" && pwd)
export OUT="${OUT:-$here/../../assets/characters}"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
"$NODE_PATH/.bin/esbuild" "$here/build.mjs" --bundle --platform=node --format=esm --outfile="$tmp/b.mjs" --log-level=warning --banner:js="import{createRequire as cr}from'node:module';const require=cr(import.meta.url);"
node "$tmp/b.mjs" "$@"

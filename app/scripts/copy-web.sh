#!/usr/bin/env bash
# Copies the website's game files (the repo root) into app/www for Capacitor. Nothing is changed or rebuilt:
# the app runs exactly the files the website serves. Test, server and repo-only files are left out.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=..
rm -rf www && mkdir -p www
cp "$ROOT"/index.html "$ROOT"/privacy.html "$ROOT"/credits.html "$ROOT"/manifest.webmanifest "$ROOT"/puzzles.json "$ROOT"/LICENSE www/
cp "$ROOT"/*.js www/
cp "$ROOT"/*.css www/
cp "$ROOT"/*.png www/
cp -r "$ROOT"/engine "$ROOT"/vendor www/
rm -f www/sw.js                                   # no offline cache needed: every file is already in the app
echo "copied $(find www -type f | wc -l) files into app/www"

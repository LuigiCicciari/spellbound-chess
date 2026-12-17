#!/usr/bin/env bash
# Builds a debug APK. Used by .github/workflows/android.yml (needs Node 22, JDK 21 and the Android SDK).
set -euo pipefail
cd "$(dirname "$0")/.."
npm install --no-audit --no-fund
bash scripts/copy-web.sh
[ -d android ] || npx cap add android
# icons and launch screen from the game's own icon (assets/)
npx capacitor-assets generate --android --iconBackgroundColor '#15161B' --iconBackgroundColorDark '#15161B' --splashBackgroundColor '#15161B' --splashBackgroundColorDark '#15161B'
npx cap sync android
cd android && chmod +x gradlew && ./gradlew --no-daemon assembleDebug
ls -la app/build/outputs/apk/debug/

#!/usr/bin/env bash
# Builds a debug APK. Used by .github/workflows/android.yml (needs Node 22, JDK 21 and the Android SDK).
# Firebase (notifications): the app's google-services.json comes from the GOOGLE_SERVICES_JSON build secret, never the repo.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install --no-audit --no-fund
bash scripts/copy-web.sh
[ -d android ] || npx cap add android
# icons and launch screen from the game's own icon (assets/)
npx capacitor-assets generate --android --iconBackgroundColor '#15161B' --iconBackgroundColorDark '#15161B' --splashBackgroundColor '#15161B' --splashBackgroundColorDark '#15161B'
# notifications: Firebase config, the small white notification icon, and their defaults in the app's manifest
if [ -n "${GOOGLE_SERVICES_JSON:-}" ]; then printf '%s' "$GOOGLE_SERVICES_JSON" > android/app/google-services.json; echo "google-services.json added"; else echo "WARNING: no GOOGLE_SERVICES_JSON; notifications won't work in this build"; fi
cp -r assets/notification/drawable-* android/app/src/main/res/
MANIFEST=android/app/src/main/AndroidManifest.xml
if ! grep -q default_notification_icon "$MANIFEST"; then
  sed -i 's#</application>#    <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/ic_stat_spellbound" />\n        <meta-data android:name="com.google.firebase.messaging.default_notification_color" android:resource="@color/sb_notification" />\n        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="moves" />\n    </application>#' "$MANIFEST"
  mkdir -p android/app/src/main/res/values
  printf '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="sb_notification">#7FB8D8</color></resources>\n' > android/app/src/main/res/values/sb_colors.xml
fi
# Android 15+ draws the status and navigation bars over the app window: make that window the game's dark colour
# (otherwise the strips behind the bars are white), with light icons on it
STYLES=android/app/src/main/res/values/styles.xml
if ! grep -q sb_window "$STYLES"; then
  sed -i 's#<style name="AppTheme.NoActionBar"\([^>]*\)>#<style name="AppTheme.NoActionBar"\1>\n        <item name="android:windowBackground">@color/sb_window</item>\n        <item name="android:windowLightStatusBar">false</item>\n        <item name="android:windowLightNavigationBar">false</item>#' "$STYLES"
  sed -i 's#<style name="AppTheme"\([^>]*\)>#<style name="AppTheme"\1>\n        <item name="android:windowBackground">@color/sb_window</item>#' "$STYLES"
  printf '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="sb_window">#15161B</color></resources>\n' > android/app/src/main/res/values/sb_window.xml
  echo "--- styles.xml"; cat "$STYLES"
fi
npx cap sync android
cd android && chmod +x gradlew && ./gradlew --no-daemon assembleDebug
ls -la app/build/outputs/apk/debug/

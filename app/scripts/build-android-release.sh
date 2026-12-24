#!/usr/bin/env bash
# Builds the Google Play release: a signed Android App Bundle (.aab) plus a signed APK, after build-android.sh made the project.
# Signing uses the upload key from the build secrets (ANDROID_UPLOAD_KEYSTORE_B64, ANDROID_UPLOAD_STORE_PASSWORD,
# ANDROID_UPLOAD_KEY_ALIAS, ANDROID_UPLOAD_KEY_PASSWORD). Without them a throwaway key is made, only to test the steps:
# that output says TEST-SIGNED and must never be uploaded to Google Play.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(sed -n "s/.*appVersion: '\([0-9.]*\)'.*/\1/p" ../config.js)
IFS=. read -r MA MI PA <<< "$VERSION"
CODE=$(( MA * 1000000 + MI * 1000 + PA ))          # 1.13.1 -> 1013001: always grows with the game's version
KS=/tmp/spellbound-upload.jks
if [ -n "${ANDROID_UPLOAD_KEYSTORE_B64:-}" ]; then
  printf '%s' "$ANDROID_UPLOAD_KEYSTORE_B64" | base64 -d > "$KS"; KIND=release
else
  echo "WARNING: no upload key in the build secrets: making a throwaway TEST key (not for Google Play)"
  export ANDROID_UPLOAD_STORE_PASSWORD=testtest ANDROID_UPLOAD_KEY_PASSWORD=testtest ANDROID_UPLOAD_KEY_ALIAS=test
  keytool -genkeypair -keystore "$KS" -storepass testtest -keypass testtest -alias test -keyalg RSA -keysize 2048 -validity 365 -dname "CN=Test" >/dev/null 2>&1
  KIND=TEST-SIGNED
fi
export SB_KEYSTORE="$KS"
GRADLE=android/app/build.gradle
if ! grep -q "sbUpload" "$GRADLE"; then
  python3 - "$GRADLE" "$CODE" "$VERSION" <<'PY'
import re, sys
p, code, ver = sys.argv[1], sys.argv[2], sys.argv[3]; s = open(p).read()
s = re.sub(r'versionCode \d+', f'versionCode {code}', s, count=1)
s = re.sub(r'versionName "[^"]*"', f'versionName "{ver}"', s, count=1)
sign = '''
    signingConfigs {
        sbUpload {
            storeFile file(System.getenv("SB_KEYSTORE"))
            storePassword System.getenv("ANDROID_UPLOAD_STORE_PASSWORD")
            keyAlias System.getenv("ANDROID_UPLOAD_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_UPLOAD_KEY_PASSWORD")
        }
    }
'''
s = s.replace('    buildTypes {', sign + '    buildTypes {', 1)
s = re.sub(r'(release \{)', r'\1\n            signingConfig signingConfigs.sbUpload', s, count=1)
open(p, 'w').write(s)
PY
fi
grep -n "versionCode\|versionName\|signingConfig" "$GRADLE"
cd android && ./gradlew --no-daemon bundleRelease assembleRelease
mkdir -p ../out
cp app/build/outputs/bundle/release/app-release.aab "../out/spellbound-chess-$VERSION-$KIND.aab"
cp app/build/outputs/apk/release/app-release.apk "../out/spellbound-chess-$VERSION-$KIND.apk"
# show what it is signed with (the upload key's fingerprint goes into Play Console's records)
keytool -printcert -jarfile "../out/spellbound-chess-$VERSION-$KIND.apk" | grep -E "SHA256:|Owner:" | head -2 || true
ls -la ../out
rm -f "$KS"
# v1.13.3: what Google Play will read from the bundle: package, version, and the key that signed it
AAB="../out/spellbound-chess-$VERSION-$KIND.aab"
APKX="../out/spellbound-chess-$VERSION-$KIND.apk"
AAPT2=$(ls "$ANDROID_HOME"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1)
[ -n "$AAPT2" ] && "$AAPT2" dump badging "$APKX" 2>/dev/null | head -1 | sed 's/^/release apk: /'
unzip -p "$AAB" base/manifest/AndroidManifest.xml | strings | grep -m1 -o 'studio\.spicyflamingo\.[a-z]*' | sed 's/^/release aab package: /'
keytool -printcert -jarfile "$AAB" 2>/dev/null | grep -m1 'SHA256:' | sed 's/^ */release aab signed by /'

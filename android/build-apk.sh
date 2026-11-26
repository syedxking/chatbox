#!/usr/bin/env bash
# Build the ChatBox Android app without Gradle.
#
#   android/build-apk.sh [output-dir]
#
# Uses aapt2 + javac + d8 + zipalign + apksigner from the Android SDK. Produces
# a v1+v2+v3 signed APK named after versionName, the base64 copy the website
# serves, and leaves the release key in android/chatbox-release.jks so later
# builds install as updates rather than as a different app.
set -euo pipefail

cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-$HOME/android-sdk}"
BT="$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* 2>/dev/null | sort -V | tail -1)"
OUT_DIR="${1:-$PWD/../downloads}"

[ -n "$BT" ] || { echo "no build-tools under $SDK" >&2; exit 1; }
[ -n "$PLATFORM" ] || { echo "no platform under $SDK" >&2; exit 1; }
[ -f keystore.properties ] || { echo "android/keystore.properties is missing" >&2; exit 1; }

# shellcheck disable=SC1091
. ./keystore.properties
VERSION_NAME="$(sed -n 's/.*versionName "\(.*\)".*/\1/p' app/build.gradle | head -1)"
VERSION_CODE="$(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' app/build.gradle | head -1)"

BUILD="$PWD/.apk-build"
rm -rf "$BUILD"
mkdir -p "$BUILD/res" "$BUILD/gen" "$BUILD/classes" "$BUILD/dex"

echo "ChatBox $VERSION_NAME ($VERSION_CODE)"
echo "  build-tools  $(basename "$BT")"
echo "  platform     $(basename "$PLATFORM")"

"$BT/aapt2" compile --dir app/src/main/res -o "$BUILD/res.zip"

"$BT/aapt2" link \
  -o "$BUILD/base.apk" \
  -I "$PLATFORM/android.jar" \
  --manifest app/src/main/AndroidManifest.xml \
  --java "$BUILD/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  "$BUILD/res.zip"

find app/src/main/java "$BUILD/gen" -name '*.java' > "$BUILD/sources.txt"
javac -source 17 -target 17 -Xlint:-options \
  -classpath "$PLATFORM/android.jar" \
  -d "$BUILD/classes" @"$BUILD/sources.txt"

find "$BUILD/classes" -name '*.class' > "$BUILD/classes.txt"
"$BT/d8" --lib "$PLATFORM/android.jar" --min-api 24 \
  --output "$BUILD/dex" @"$BUILD/classes.txt"

( cd "$BUILD/dex" && zip -q "$BUILD/base.apk" classes.dex )
"$BT/zipalign" -f -p 4 "$BUILD/base.apk" "$BUILD/aligned.apk"

mkdir -p "$OUT_DIR"
APK="$OUT_DIR/ChatBox-$VERSION_NAME.apk"
"$BT/apksigner" sign \
  --ks keystore.properties.jks \
  --ks-pass "pass:$storePassword" \
  --key-pass "pass:$keyPassword" \
  --ks-key-alias "$keyAlias" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$APK" "$BUILD/aligned.apk"

"$BT/apksigner" verify --print-certs "$APK" | head -6

# Firebase/Vercel both refuse .apk uploads on some plans, so the site ships the
# package base64-encoded and rebuilds the file in the browser (landing.js).
base64 -w 0 "$APK" > "$OUT_DIR/ChatBox-$VERSION_NAME.apk.b64"
echo "  apk          $APK ($(du -h "$APK" | cut -f1))"
echo "  base64       $OUT_DIR/ChatBox-$VERSION_NAME.apk.b64"

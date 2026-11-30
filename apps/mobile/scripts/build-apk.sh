#!/usr/bin/env bash
# Builds Sārathi's phone app as a release APK, signed with YOUR key.
#
# The key lives outside the repo (~/.config/sarathi-release, or
# $SARATHI_KEYS) and is made on the first run; back it up: an update must be
# signed with the same key, or the phone refuses it, and ekatva pins the
# app's approval to how it is signed.
#
#   apps/mobile/scripts/build-apk.sh [out.apk] [abis]
#     default out: apps/mobile/dist/sarathi.apk; abis: arm64-v8a (the phone)
#     (the headless emulator needs x86_64: pass "arm64-v8a,x86_64")
#   adb install -r apps/mobile/dist/sarathi.apk
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
keys=${SARATHI_KEYS:-$HOME/.config/sarathi-release}
sdk=${ANDROID_HOME:-$HOME/Android/Sdk}
export ANDROID_HOME=$sdk
tools=$(ls -d "$sdk"/build-tools/* | sort -V | tail -1)
out=${1:-$here/dist/sarathi.apk}
abis=${2:-arm64-v8a}
apk=$here/android/app/build/outputs/apk/release/app-release.apk

# 1. Your key, made once. The password is random and stays in a file only you can read.
if [ ! -f "$keys/release.jks" ]; then
  mkdir -p "$keys" && chmod 700 "$keys"
  (umask 077; head -c 32 /dev/urandom | base64 | tr -d '\n=+/' > "$keys/keystore.pass")
  keytool -genkeypair -keystore "$keys/release.jks" -storetype PKCS12 -alias sarathi \
    -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=Sarathi" \
    -storepass:file "$keys/keystore.pass" -keypass:file "$keys/keystore.pass" >/dev/null
  echo "Made your signing key in $keys: back it up."
fi

# 2. The native project (generated, not in git) and the release build, JS bundled in.
cd "$here"
[ -d android ] || npx expo prebuild --platform android --no-install
(cd android && ./gradlew --quiet assembleRelease -PreactNativeArchitectures="$abis")

# 3. Signed with your key.
mkdir -p "$(dirname "$out")"
"$tools/zipalign" -f -p 4 "$apk" "$out.aligned"
"$tools/apksigner" sign --out "$out" --ks "$keys/release.jks" --ks-pass "file:$keys/keystore.pass" \
  --ks-key-alias sarathi "$out.aligned"
rm -f "$out.aligned" "$out.idsig"
"$tools/apksigner" verify --print-certs "$out" | grep 'certificate SHA-256' | head -1 || true
echo "$out"

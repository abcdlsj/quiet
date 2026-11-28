#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:-sim}" # sim | device

cd "$ROOT_DIR"

echo "==> Building @quiet/ios-editor WebView bundle"
pnpm --filter @quiet/ios-editor build

if [[ "$TARGET" == "device" ]]; then
  echo "==> Building quiet-ffi-ios (aarch64-apple-ios, release)"
  cargo build -p quiet-ffi-ios --target aarch64-apple-ios --release
else
  HOST_ARCH="$(uname -m)"
  if [[ "$HOST_ARCH" == "arm64" ]]; then
    RUST_SIM_TARGET="aarch64-apple-ios-sim"
    XCODE_SIM_ARCH="arm64"
  else
    RUST_SIM_TARGET="x86_64-apple-ios"
    XCODE_SIM_ARCH="x86_64"
  fi
  echo "==> Building quiet-ffi-ios ($RUST_SIM_TARGET, release)"
  cargo build -p quiet-ffi-ios --target "$RUST_SIM_TARGET" --release
fi

echo "==> Generating Xcode project via XcodeGen"
(cd "$ROOT_DIR/apps/ios" && xcodegen generate)

if [[ "$TARGET" == "device" ]]; then
  echo "==> Building Quiet.app for iOS device (unsigned archive check)"
  xcodebuild -project "$ROOT_DIR/apps/ios/Quiet.xcodeproj" \
    -scheme Quiet \
    -sdk iphoneos \
    -configuration Release \
    CODE_SIGNING_ALLOWED=NO \
    build
else
  echo "==> Building Quiet.app for iOS Simulator ($XCODE_SIM_ARCH)"
  xcodebuild -project "$ROOT_DIR/apps/ios/Quiet.xcodeproj" \
    -scheme Quiet \
    -sdk iphonesimulator \
    -destination "generic/platform=iOS Simulator" \
    ARCHS="$XCODE_SIM_ARCH" \
    ONLY_ACTIVE_ARCH=YES \
    -configuration Debug \
    build
fi

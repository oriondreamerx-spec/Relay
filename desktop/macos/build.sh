#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD_DIR="$SCRIPT_DIR/build"
APP_NAME="Relay.app"
APP_BUNDLE="$BUILD_DIR/$APP_NAME"
INSTALL_PATH="/Applications/$APP_NAME"
ICONSET_DIR="$BUILD_DIR/Relay.iconset"

mkdir -p "$BUILD_DIR"
rm -rf "$APP_BUNDLE" "$ICONSET_DIR"

echo "1/4 Generating Relay app icon..."
swift "$SCRIPT_DIR/generate_icon.swift" "$ICONSET_DIR"
iconutil -c icns "$ICONSET_DIR" -o "$BUILD_DIR/AppIcon.icns"

echo "2/4 Compiling native macOS binary (Swift + WebKit)..."
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
swiftc -O \
  -framework Cocoa \
  -framework WebKit \
  "$SCRIPT_DIR/RelayApp.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/Relay"

echo "3/4 Assembling Relay.app bundle..."
cp "$SCRIPT_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$BUILD_DIR/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
codesign --force --deep --sign - "$APP_BUNDLE" >/dev/null 2>&1 || true

if [[ "${1:-}" == "--no-install" ]]; then
  echo "Done (skipped /Applications install): $APP_BUNDLE"
  exit 0
fi

echo "4/4 Installing to $INSTALL_PATH..."
if [[ -d "$INSTALL_PATH" ]]; then
  rm -rf "$INSTALL_PATH"
fi
cp -R "$APP_BUNDLE" "$INSTALL_PATH"

echo "Installed successfully: $INSTALL_PATH"
du -sh "$INSTALL_PATH"

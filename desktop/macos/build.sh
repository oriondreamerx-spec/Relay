#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_DIR="$SCRIPT_DIR/build"
APP_NAME="Nova.app"
EXEC_NAME="Nova"
APP_BUNDLE="$BUILD_DIR/$APP_NAME"
INSTALL_PATH="/Applications/$APP_NAME"
LEGACY_INSTALL_PATH="/Applications/Dawn.app"
ICNS_SRC="$SCRIPT_DIR/icons/NovaAppIcon-light.icns"

mkdir -p "$BUILD_DIR"
rm -rf "$APP_BUNDLE" "$BUILD_DIR/Dawn.app"

echo "1/4 Preparing Nova app icon (ivory light .icns)..."
if [[ ! -f "$ICNS_SRC" ]]; then
  echo "Error: Missing $ICNS_SRC" >&2
  exit 1
fi
cp "$ICNS_SRC" "$BUILD_DIR/AppIcon.icns"

echo "2/4 Compiling native macOS binary (Swift + WebKit)..."
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
swiftc -O \
  -framework Cocoa \
  -framework WebKit \
  -framework AVFoundation \
  -framework Speech \
  -framework UserNotifications \
  -framework Security \
  -framework Network \
  -framework ApplicationServices \
  -framework ScreenCaptureKit \
  "$SCRIPT_DIR/main.swift" \
  "$SCRIPT_DIR/LocalEngineSupervisor.swift" \
  "$SCRIPT_DIR/LocalBridgeTransport.swift" \
  "$SCRIPT_DIR/DawnDragWebView.swift" \
  "$SCRIPT_DIR/EmergencyStopMonitor.swift" \
  "$SCRIPT_DIR/NativeGuiBridge.swift" \
  "$SCRIPT_DIR/RelayApp.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/$EXEC_NAME"

echo "3/4 Assembling Nova.app bundle and signing..."
cp "$SCRIPT_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$BUILD_DIR/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

# Prefer a stable Developer ID or Apple Development certificate so macOS TCC
# (Accessibility & Screen Recording) binds to the stable certificate identity
# instead of an ephemeral ad-hoc CDHash that breaks on every rebuild.
RESOLVED_SIGN_ID="${SIGN_IDENTITY:-}"
if [[ -z "$RESOLVED_SIGN_ID" ]]; then
  RESOLVED_SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null \
    | grep -E '"(Developer ID Application|Apple Development):' \
    | head -n 1 \
    | awk '{print $2}' || true)"
fi

if [[ -n "$RESOLVED_SIGN_ID" ]]; then
  echo "    Signing with stable identity: $RESOLVED_SIGN_ID"
  codesign --force --deep --sign "$RESOLVED_SIGN_ID" "$APP_BUNDLE"
else
  echo "    No Apple Development / Developer ID cert found; falling back to ad-hoc signing (-)"
  codesign --force --deep --sign - "$APP_BUNDLE"
fi
codesign --verify --deep --strict "$APP_BUNDLE"

if [[ "${1:-}" == "--no-install" ]]; then
  echo "Done (skipped /Applications install): $APP_BUNDLE"
  exit 0
fi

echo "4/4 Installing to $INSTALL_PATH..."
if [[ -d "$LEGACY_INSTALL_PATH" ]]; then
  echo "    Removing legacy $LEGACY_INSTALL_PATH..."
  rm -rf "$LEGACY_INSTALL_PATH"
fi
if [[ -d "$INSTALL_PATH" ]]; then
  rm -rf "$INSTALL_PATH"
fi
cp -R "$APP_BUNDLE" "$INSTALL_PATH"
touch "$INSTALL_PATH"

echo "Installed successfully: $INSTALL_PATH"
du -sh "$INSTALL_PATH"

#!/usr/bin/env bash
set -euo pipefail

# Install a locally built Onyx Linux release binary, desktop entry, and icons
# into ~/.local so it appears immediately in the Omarchy app launcher (Super+Space).

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PREFIX="${PREFIX:-$HOME/.local}"
BINARY="${REPO_ROOT}/src-tauri/target/release/onyx"

if [[ ! -x "$BINARY" ]]; then
  echo "Release binary not found at $BINARY. Build it first with:" >&2
  echo "  npm run tauri -- build --no-bundle -- --locked" >&2
  exit 1
fi

install -Dm755 "$BINARY" "${PREFIX}/bin/onyx"
install -d "${PREFIX}/share/applications"
sed "s|^Exec=onyx$|Exec=\"${PREFIX}/bin/onyx\"|" "${REPO_ROOT}/packaging/linux/onyx.desktop" > "${PREFIX}/share/applications/onyx.desktop"
chmod 644 "${PREFIX}/share/applications/onyx.desktop"
install -Dm644 "${REPO_ROOT}/src-tauri/icons/32x32.png" "${PREFIX}/share/icons/hicolor/32x32/apps/onyx.png"
install -Dm644 "${REPO_ROOT}/src-tauri/icons/128x128.png" "${PREFIX}/share/icons/hicolor/128x128/apps/onyx.png"
install -Dm644 "${REPO_ROOT}/src-tauri/icons/128x128@2x.png" "${PREFIX}/share/icons/hicolor/256x256/apps/onyx.png"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${PREFIX}/share/applications" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f "${PREFIX}/share/icons/hicolor" >/dev/null 2>&1 || true
fi

echo "Installed Onyx into ${PREFIX}/bin/onyx and ${PREFIX}/share/applications/onyx.desktop"

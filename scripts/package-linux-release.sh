#!/usr/bin/env bash
set -euo pipefail

# Package a built Onyx Linux release binary into:
#   1. A portable tarball (onyx-<version>-linux-<arch>.tar.gz)
#   2. A prebuilt Arch Linux / Omarchy package (onyx-iptv-<version>-1-<arch>.pkg.tar.zst)
#   3. A SHA256SUMS manifest for both artifacts.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION=""
OUTPUT_DIR="${REPO_ROOT}/src-tauri/target/release/bundle/linux"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION="${2:-}"
      shift 2
      ;;
    --output-dir)
      OUTPUT_DIR="${2:-}"
      shift 2
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "$VERSION" ]]; then
  VERSION="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "${REPO_ROOT}/package.json")"
fi

VERSION="$(python3 "${REPO_ROOT}/scripts/verify-release-version.py" "$VERSION" --root "$REPO_ROOT")"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|aarch64) ;;
  *)
    echo "Unsupported Linux release architecture: $ARCH" >&2
    exit 1
    ;;
esac

BINARY="${REPO_ROOT}/src-tauri/target/release/onyx"
if [[ ! -x "$BINARY" || ! -s "$BINARY" ]]; then
  echo "Release binary not found or empty at $BINARY. Build it first with:" >&2
  echo "  npm run tauri -- build --no-bundle --ci -- --locked" >&2
  exit 1
fi

echo "==> Verifying dynamic library linkage for $BINARY"
LDD_OUTPUT="$(ldd "$BINARY")"
if grep -q "not found" <<< "$LDD_OUTPUT"; then
  echo "Unresolved shared library dependencies detected:" >&2
  echo "$LDD_OUTPUT" >&2
  exit 1
fi
if ! grep -q "libmpv.so.2" <<< "$LDD_OUTPUT"; then
  echo "Expected system libmpv.so.2 linkage was not found:" >&2
  echo "$LDD_OUTPUT" >&2
  exit 1
fi

WORK_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT
chmod 755 "$WORK_DIR"

STAGE_NAME="onyx-${VERSION}-linux-${ARCH}"
STAGE_DIR="${WORK_DIR}/stage/${STAGE_NAME}"
install -Dm755 "$BINARY" "${STAGE_DIR}/bin/onyx"
install -Dm644 "${REPO_ROOT}/packaging/linux/onyx.desktop" "${STAGE_DIR}/share/applications/onyx.desktop"
install -Dm644 "${REPO_ROOT}/src-tauri/icons/32x32.png" "${STAGE_DIR}/share/icons/hicolor/32x32/apps/onyx.png"
install -Dm644 "${REPO_ROOT}/src-tauri/icons/128x128.png" "${STAGE_DIR}/share/icons/hicolor/128x128/apps/onyx.png"
install -Dm644 "${REPO_ROOT}/src-tauri/icons/128x128@2x.png" "${STAGE_DIR}/share/icons/hicolor/256x256/apps/onyx.png"
install -Dm644 "${REPO_ROOT}/LICENSE" "${STAGE_DIR}/share/licenses/onyx-iptv/LICENSE"

cat > "${STAGE_DIR}/install.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

# Install Onyx from this extracted release tarball into ~/.local (or $PREFIX).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PREFIX="${PREFIX:-$HOME/.local}"

install -Dm755 "${SCRIPT_DIR}/bin/onyx" "${PREFIX}/bin/onyx"
install -d "${PREFIX}/share/applications"
sed "s|^Exec=onyx$|Exec=\"${PREFIX}/bin/onyx\"|" "${SCRIPT_DIR}/share/applications/onyx.desktop" > "${PREFIX}/share/applications/onyx.desktop"
chmod 644 "${PREFIX}/share/applications/onyx.desktop"
install -Dm644 "${SCRIPT_DIR}/share/icons/hicolor/32x32/apps/onyx.png" "${PREFIX}/share/icons/hicolor/32x32/apps/onyx.png"
install -Dm644 "${SCRIPT_DIR}/share/icons/hicolor/128x128/apps/onyx.png" "${PREFIX}/share/icons/hicolor/128x128/apps/onyx.png"
install -Dm644 "${SCRIPT_DIR}/share/icons/hicolor/256x256/apps/onyx.png" "${PREFIX}/share/icons/hicolor/256x256/apps/onyx.png"
install -Dm644 "${SCRIPT_DIR}/share/licenses/onyx-iptv/LICENSE" "${PREFIX}/share/licenses/onyx-iptv/LICENSE"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${PREFIX}/share/applications" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f "${PREFIX}/share/icons/hicolor" >/dev/null 2>&1 || true
fi

echo "Installed Onyx into ${PREFIX}/bin/onyx and ${PREFIX}/share/applications/onyx.desktop"
EOF
chmod 755 "${STAGE_DIR}/install.sh"

echo "==> Scanning staged Linux bundle for secrets"
python3 "${REPO_ROOT}/scripts/scan-repository-secrets.py" "${WORK_DIR}/stage"

rm -rf "$OUTPUT_DIR"
mkdir -p "$OUTPUT_DIR"

TARBALL_NAME="${STAGE_NAME}.tar.gz"
TARBALL_PATH="${OUTPUT_DIR}/${TARBALL_NAME}"
echo "==> Creating portable tarball ${TARBALL_NAME}"
tar -C "${WORK_DIR}/stage" \
  --sort=name \
  --owner=0 \
  --group=0 \
  --numeric-owner \
  -cf - "$STAGE_NAME" | gzip -n > "$TARBALL_PATH"

if [[ ! -s "$TARBALL_PATH" ]]; then
  echo "Portable tarball is empty: $TARBALL_PATH" >&2
  exit 1
fi

TARBALL_SHA256="$(sha256sum "$TARBALL_PATH" | awk '{print $1}')"

echo "==> Building Arch Linux package via makepkg"
ARCH_BUILD_DIR="${WORK_DIR}/arch-build"
ARCH_OUT_DIR="${WORK_DIR}/arch-out"
mkdir -p "$ARCH_BUILD_DIR" "$ARCH_OUT_DIR"
cp "$TARBALL_PATH" "${ARCH_BUILD_DIR}/${TARBALL_NAME}"

cat > "${ARCH_BUILD_DIR}/PKGBUILD" <<EOF
pkgname=onyx-iptv
pkgver=${VERSION}
pkgrel=1
pkgdesc='Local-first desktop IPTV player built with Tauri, React, and native libmpv'
arch=('${ARCH}')
url='https://github.com/Guts444/Onyx'
license=('MIT')
depends=(
  'mpv>=1:0.38.0'
  'webkit2gtk-4.1'
  'gtk3'
  'dbus'
  'libglvnd'
)
optdepends=(
  'gnome-keyring: Secret Service backend for storing Xtream passwords and playlist/EPG URLs'
  'kwallet: KDE Secret Service backend'
  'keepassxc: KeePassXC Secret Service backend'
)
provides=('onyx')
conflicts=('onyx')
options=('!debug')
source=('${TARBALL_NAME}')
sha256sums=('${TARBALL_SHA256}')

package() {
  cd "\${srcdir}/${STAGE_NAME}"
  install -Dm755 bin/onyx "\${pkgdir}/usr/bin/onyx"
  install -Dm644 share/applications/onyx.desktop "\${pkgdir}/usr/share/applications/onyx.desktop"
  install -Dm644 share/icons/hicolor/32x32/apps/onyx.png "\${pkgdir}/usr/share/icons/hicolor/32x32/apps/onyx.png"
  install -Dm644 share/icons/hicolor/128x128/apps/onyx.png "\${pkgdir}/usr/share/icons/hicolor/128x128/apps/onyx.png"
  install -Dm644 share/icons/hicolor/256x256/apps/onyx.png "\${pkgdir}/usr/share/icons/hicolor/256x256/apps/onyx.png"
  install -Dm644 share/licenses/onyx-iptv/LICENSE "\${pkgdir}/usr/share/licenses/\${pkgname}/LICENSE"
}
EOF

if [[ "$(id -u)" -eq 0 ]]; then
  if ! id -u builder >/dev/null 2>&1; then
    useradd -m builder
  fi
  chown -R builder:builder "$ARCH_BUILD_DIR" "$ARCH_OUT_DIR"
  su -s /bin/bash builder -c "cd '${ARCH_BUILD_DIR}' && PKGDEST='${ARCH_OUT_DIR}' PKGEXT='.pkg.tar.zst' makepkg --noconfirm --clean"
else
  (
    cd "$ARCH_BUILD_DIR"
    PKGDEST="$ARCH_OUT_DIR" PKGEXT='.pkg.tar.zst' makepkg --noconfirm --clean
  )
fi

shopt -s nullglob
BUILT_PKGS=("${ARCH_OUT_DIR}"/*.pkg.tar.zst)
shopt -u nullglob
if [[ "${#BUILT_PKGS[@]}" -ne 1 ]]; then
  echo "Expected exactly one .pkg.tar.zst artifact, found ${#BUILT_PKGS[@]}." >&2
  exit 1
fi

EXPECTED_PKG_NAME="onyx-iptv-${VERSION}-1-${ARCH}.pkg.tar.zst"
BUILT_PKG_NAME="$(basename "${BUILT_PKGS[0]}")"
if [[ "$BUILT_PKG_NAME" != "$EXPECTED_PKG_NAME" ]]; then
  echo "Unexpected Arch package filename: got '$BUILT_PKG_NAME', expected '$EXPECTED_PKG_NAME'." >&2
  exit 1
fi

PKG_PATH="${OUTPUT_DIR}/${EXPECTED_PKG_NAME}"
mv "${BUILT_PKGS[0]}" "$PKG_PATH"
if [[ ! -s "$PKG_PATH" ]]; then
  echo "Arch package is empty: $PKG_PATH" >&2
  exit 1
fi

echo "==> Inspecting Arch package metadata and contents"
pacman -Qip "$PKG_PATH"
pacman -Qlp "$PKG_PATH"

echo "==> Writing Linux SHA256SUMS"
(
  cd "$OUTPUT_DIR"
  LC_ALL=C sha256sum "$EXPECTED_PKG_NAME" "$TARBALL_NAME" > SHA256SUMS
)
cat "${OUTPUT_DIR}/SHA256SUMS"

echo ""
echo "Onyx ${VERSION} Linux release artifacts created successfully:"
echo "  Tarball: ${TARBALL_PATH}"
echo "  Arch:    ${PKG_PATH}"
echo "  SHA256:  ${OUTPUT_DIR}/SHA256SUMS"

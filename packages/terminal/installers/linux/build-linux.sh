#!/bin/bash
# Builds labshelf-helper-linux.deb (system-wide: XDG autostart and the labshelf:// handler for every user) and labshelf-helper-linux.tar.gz
# (per-user: install.sh runs --register, uninstall.sh runs --uninstall).
# Usage: build-linux.sh <helper binary> <version> <output dir> <deb architecture: amd64|arm64>
set -euo pipefail

binary="${1:?usage: build-linux.sh <helper binary> <version> <output dir> <amd64|arm64>}"
version="${2:?missing version}"
out="${3:?missing output dir}"
arch="${4:?missing deb architecture}"
here="$(cd "$(dirname "$0")" && pwd)"
install_dir="/usr/lib/labshelf-helper"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

# PLATFORM: the system-wide equivalents of what --register writes per user; dpkg owns the files, so removing the package removes them.
pkg="$work/deb"
install -d "$pkg/DEBIAN" "$pkg$install_dir" "$pkg/etc/xdg/autostart" "$pkg/usr/share/applications"
install -m 755 "$binary" "$pkg$install_dir/labshelf-helper"
cat > "$pkg/etc/xdg/autostart/labshelf-helper.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=LabShelf Helper
Comment=Lets the LabShelf website reach your library folder and build projects
Exec=$install_dir/labshelf-helper --serve
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
DESKTOP
cat > "$pkg/usr/share/applications/labshelf-helper.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=LabShelf Helper
Exec=$install_dir/labshelf-helper %u
MimeType=x-scheme-handler/labshelf;
Terminal=false
NoDisplay=true
DESKTOP
chmod 644 "$pkg/etc/xdg/autostart/labshelf-helper.desktop" "$pkg/usr/share/applications/labshelf-helper.desktop"
# The desktop database maps x-scheme-handler/labshelf to the handler after install and drops it after removal.
for script in postinst postrm; do
  printf '#!/bin/sh\nset -e\nif command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database -q /usr/share/applications || true; fi\n' > "$pkg/DEBIAN/$script"
  chmod 755 "$pkg/DEBIAN/$script"
done
sed -e "s/@VERSION@/$version/" -e "s/@ARCH@/$arch/" "$here/control" > "$pkg/DEBIAN/control"
dpkg-deb --build --root-owner-group "$pkg" "$out/labshelf-helper-linux.deb"

tarball="$work/tar"
install -d "$tarball/labshelf-helper"
install -m 755 "$binary" "$tarball/labshelf-helper/labshelf-helper"
# The per-user install script; --with-python also installs Python for calculations, and a failure there never fails the helper install.
cat > "$tarball/labshelf-helper/install.sh" <<'INSTALL'
#!/bin/bash
# Installs LabShelf Helper for your user, registers its login item and labshelf:// handler, and starts it.
# Usage: ./install.sh [--with-python]
set -euo pipefail

with_python=0
for arg in "$@"; do
  case "$arg" in
    --with-python) with_python=1 ;;
    *) echo "usage: ./install.sh [--with-python]" >&2; exit 2 ;;
  esac
done

here="$(cd "$(dirname "$0")" && pwd)"
bin_dir="${XDG_DATA_HOME:-$HOME/.local/share}/labshelf-helper/bin"
mkdir -p "$bin_dir"
install -m 755 "$here/labshelf-helper" "$bin_dir/labshelf-helper"
"$bin_dir/labshelf-helper" --register
if [ "$with_python" = 1 ]; then
  "$bin_dir/labshelf-helper" --install-python || echo "The Python install failed; the helper is installed without it." >&2
fi
# The login item starts it at the next login; start it now as well.
nohup "$bin_dir/labshelf-helper" --serve >/dev/null 2>&1 &
INSTALL
chmod 755 "$tarball/labshelf-helper/install.sh"
# The per-user uninstall: --uninstall removes the login item, the handler and the helper's bin/ folder; projects and logs stay.
cat > "$tarball/labshelf-helper/uninstall.sh" <<'UNINSTALL'
#!/bin/bash
# Removes LabShelf Helper for your user: its login item, its labshelf:// handler and the installed binary.
set -euo pipefail
helper="${XDG_DATA_HOME:-$HOME/.local/share}/labshelf-helper/bin/labshelf-helper"
[ -x "$helper" ] || { echo "LabShelf Helper is not installed at $helper" >&2; exit 1; }
pkill -f "$helper --serve" || true
"$helper" --uninstall
UNINSTALL
chmod 755 "$tarball/labshelf-helper/uninstall.sh"
install -m 644 "$here/README.txt" "$tarball/labshelf-helper/README.txt"
tar -C "$tarball" -czf "$out/labshelf-helper-linux.tar.gz" labshelf-helper

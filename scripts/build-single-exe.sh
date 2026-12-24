#!/usr/bin/env bash
# Build a single-file Windows executable: release/AetherIDE.exe (~13 MB).
#
# How it works: scripts/windows-launcher.c is cross-compiled to a native
# Windows x86_64 PE with `zig cc` (Zig is fetched from PyPI as the `ziglang`
# wheel — no Wine/MinGW needed). The packaged Electron app (app.asar) is
# appended to the launcher. On the user's Windows machine, first run
# downloads the official Electron win32-x64 runtime from GitHub to
# %LOCALAPPDATA%\Programs\AetherIDE and launches the app from there;
# later runs just refresh app.asar from the exe and launch instantly.
# Updating the app = replacing this one .exe file.
#
# Equivalent standard path (when GitHub release downloads are reachable):
#   npm run dist   # electron-builder NSIS installer
set -euo pipefail
cd "$(dirname "$0")/.."

ELECTRON_VERSION="32.3.3"   # must match `electron` in package.json
ZIG_VERSION="0.17.1"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "==> Building app (renderer + main process)"
npm run build

echo "==> Fetching Zig cross-compiler (PyPI ziglang wheel)"
python3 -m pip download "ziglang==${ZIG_VERSION}" --no-deps -d "$WORK/zigdl" >/dev/null
python3 - <<PYEOF
import glob, zipfile
wheel = glob.glob("$WORK/zigdl/*.whl")[0]
zipfile.ZipFile(wheel).extractall("$WORK/zigpkg")
PYEOF
ZIG="$WORK/zigpkg/ziglang/zig"
chmod +x "$ZIG"

echo "==> Staging app payload for app.asar"
mkdir -p "$WORK/appstage"
cp -r dist "$WORK/appstage/dist"
find "$WORK/appstage/dist" -name "*.map" -delete
cp -r dist-electron "$WORK/appstage/dist-electron"
APPSTAGE="$WORK/appstage" python3 - <<'PYEOF'
import json, os, pathlib
pkg = json.loads(pathlib.Path("package.json").read_text())
staged = {k: pkg[k] for k in ("name", "version", "main") if k in pkg}
staged["productName"] = "AetherIDE"
pathlib.Path(os.environ["APPSTAGE"] + "/package.json").write_text(json.dumps(staged, indent=2))
PYEOF

echo "==> Packing app.asar"
npx -y @electron/asar pack "$WORK/appstage" "$WORK/app.asar"

echo "==> Cross-compiling Windows launcher (x86_64-windows-gnu)"
"$ZIG" cc -target x86_64-windows-gnu -O2 -Wl,--subsystem,console \
  scripts/windows-launcher.c -o "$WORK/launcher.exe"

echo "==> Assembling single-file exe with appended payload + trailer"
mkdir -p release
python3 - "$WORK" <<'PYEOF'
import struct, sys
work = sys.argv[1]
launcher = open(f"{work}/launcher.exe", "rb").read()
asar = open(f"{work}/app.asar", "rb").read()
assert launcher[:2] == b"MZ"
marker = b"AETHERIDE_ASAR1\x00"
assert len(marker) == 16
trailer = marker + struct.pack("<Q", len(asar)) + struct.pack("<Q", len(launcher))
open("release/AetherIDE.exe", "wb").write(launcher + asar + trailer)
print(f"launcher={len(launcher)} asar={len(asar)} total={len(launcher) + len(asar) + 32}")
PYEOF

echo "==> Done: release/AetherIDE.exe"
ls -lh release/AetherIDE.exe
sha256sum release/AetherIDE.exe || shasum -a 256 release/AetherIDE.exe
echo "Note: Electron runtime version pinned in launcher is v${ELECTRON_VERSION}."

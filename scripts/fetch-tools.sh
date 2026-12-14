#!/usr/bin/env bash
# Fetch the command line tools Shutta ships with, so it runs on a Mac without Homebrew:
#   ffmpeg and ffprobe  static arm64 macOS builds by Martin Riedl, the Apple Silicon builds linked from
#                       https://ffmpeg.org/download.html (https://ffmpeg.martin-riedl.de)
#   yt-dlp              the standalone yt-dlp_macos from https://github.com/yt-dlp/yt-dlp/releases (checked against
#                       its SHA2-256SUMS)
# into vendor/bin/. `pnpm app` copies vendor/bin into the app as Contents/Resources/bin (package.json
# build.extraResources), and electron/tools.mjs looks there first. In dev, tools.mjs uses vendor/bin directly.
#
# Licences: ffmpeg is LGPL 2.1+, and these static builds include GPL parts (x264, x265 and others), which makes
# the binaries GPL. Shutta itself is AGPL-3.0, which is compatible, but shipping ffmpeg means shipping its licence:
# a LICENSE note for ffmpeg (which build, its licence text, and where its source is) must go alongside the
# binaries in the app (for example vendor/bin/LICENSE-ffmpeg.txt next to them). yt-dlp is Unlicense (public domain).
#
# Run it by hand, once, before `pnpm app`: bash scripts/fetch-tools.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
bin="$root/vendor/bin"
mkdir -p "$bin"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ "$(uname -m)" != "arm64" ]; then
  echo "Note: these are arm64 builds; this Mac is $(uname -m)." >&2
fi

fetch() { curl -fL --retry 3 --proto '=https' --tlsv1.2 -o "$2" "$1"; }

for tool in ffmpeg ffprobe; do
  echo "Fetching $tool"
  mkdir -p "$work/$tool"
  fetch "https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/$tool.zip" "$work/$tool.zip"
  unzip -q -o "$work/$tool.zip" -d "$work/$tool"
  found="$(find "$work/$tool" -type f -name "$tool" | head -n 1)"
  [ -n "$found" ] || { echo "No $tool in the download" >&2; exit 1; }
  install -m 0755 "$found" "$bin/$tool"
done

echo "Fetching yt-dlp"
fetch "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos" "$work/yt-dlp_macos"
fetch "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS" "$work/SHA2-256SUMS"
want="$(awk '$2 == "yt-dlp_macos" { print $1 }' "$work/SHA2-256SUMS")"
got="$(shasum -a 256 "$work/yt-dlp_macos" | awk '{ print $1 }')"
[ -n "$want" ] && [ "$want" = "$got" ] || { echo "yt-dlp_macos does not match its SHA2-256SUMS" >&2; exit 1; }
install -m 0755 "$work/yt-dlp_macos" "$bin/yt-dlp"

# Downloaded with curl they carry no quarantine flag; clear it anyway in case they were copied in another way.
xattr -dr com.apple.quarantine "$bin" 2>/dev/null || true

echo
"$bin/ffmpeg" -version | head -n 1
"$bin/ffprobe" -version | head -n 1
echo "yt-dlp $("$bin/yt-dlp" --version)"
echo
echo "In $bin. Remember the ffmpeg LICENSE note (see the top of this script)."

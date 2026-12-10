#!/bin/sh
# Export the PNGs in this folder from source.html.
# Set CHROME if Google Chrome is not in the default macOS location.
set -eu
cd "$(dirname "$0")"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PROFILE="$(mktemp -d)"
trap 'rm -rf "$PROFILE"' EXIT

# render <output> <panel> <theme> <width,height> <scale>
render() {
  "$CHROME" --headless --disable-gpu --hide-scrollbars --no-first-run \
    --user-data-dir="$PROFILE" --default-background-color=00000000 \
    --window-size="$4" --force-device-scale-factor="$5" \
    --virtual-time-budget=8000 --screenshot="$PWD/$1" \
    "file://$PWD/source.html?panel=$2&theme=$3" 2>/dev/null
}

render banner.png banner light 1280,400 2
render social-preview.png social light 1280,640 1
for theme in light dark; do
  render "seat-lifecycle-$theme.png" lifecycle "$theme" 1000,420 2
  render "architecture-$theme.png" architecture "$theme" 1000,470 2
done

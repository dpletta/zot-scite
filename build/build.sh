#!/usr/bin/env bash
#
# build.sh — package zot-scite as a .xpi (ZIP with manifest.json at root)
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
BUILD_DIR="$PROJECT_DIR/build"
XPI_NAME="zot-scite-$(${PROJECT_DIR}/.venv/bin/python3 -c "import tomllib; print(tomllib.load(open('${PROJECT_DIR}/pyproject.toml','rb'))['project']['version'])" 2>/dev/null || echo '0.1.0').xpi"
XPI_PATH="$BUILD_DIR/$XPI_NAME"

mkdir -p "$BUILD_DIR"

# Create a temp staging dir
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

# Copy files that belong in the .xpi
cp "$PROJECT_DIR/manifest.json" "$STAGE/"
cp "$PROJECT_DIR/bootstrap.js" "$STAGE/"
cp "$PROJECT_DIR/LICENSE" "$STAGE/"

# Copy src/ directory
mkdir -p "$STAGE/src"
cp "$PROJECT_DIR/src/"*.js "$STAGE/src/"

# Copy preferences directory
mkdir -p "$STAGE/preferences"
cp "$PROJECT_DIR/preferences/"* "$STAGE/preferences/"

# Remove any stale .xpi files
rm -f "$BUILD_DIR"/zot-scite-*.xpi

# Create the .xpi (it's just a ZIP)
cd "$STAGE"
zip -r -q "$XPI_PATH" . -x ".*"
cd "$SCRIPT_DIR"

echo "Built: $XPI_PATH"
ls -lh "$XPI_PATH"
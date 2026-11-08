#!/bin/bash
# Uninstalls Alacrán from this Mac.
#
# A standalone script, not a button inside the app: the running app IS the
# thing being deleted, and a live Node server deleting its own executing
# .app bundle mid-request is exactly the kind of self-modifying flow this
# project deliberately avoids for updates too (see
# lib/updates/perform-linux-update-impl.ts's comment for the same reasoning).
# There's also no package manager involved on macOS (no `brew uninstall`,
# no apt) — the .app was dragged in, so it has to be dragged/removed by hand
# or with this script.
#
# Usage: bash scripts/uninstall-macos.sh

set -euo pipefail

APP_NAME="Alacrán"
# The bundle is named WITHOUT the accent while the data directory keeps it —
# these are deliberately different and must not be re-merged into one variable.
# The Electron build's productName is unaccented because macOS stores a bundle
# filename NFD-normalized while Info.plist carries it NFC, and the mismatch
# stops Electron resolving its own executable (SIGTRAP on every launch) — see
# the macOS shell/electron-builder.json's note. The data directory is
# resolved by lib/data-dir.ts, which has always written the ACCENTED name and
# must keep doing so: that is where an existing user's companies.json lives,
# and renaming it would orphan every registered company.
BUNDLE_PATH="/Applications/Alacran.app"
APP_PATH="$BUNDLE_PATH"
[ -d "$APP_PATH" ] || APP_PATH="/Applications/$APP_NAME.app" # pre-0.34 accented bundle
DATA_DIR="$HOME/Library/Application Support/$APP_NAME" # legacy (pre-1.0)
NEW_DATA_DIR="$HOME/.alacran"

if [ ! -d "$APP_PATH" ] && [ ! -d "$DATA_DIR" ] && [ ! -d "$NEW_DATA_DIR" ]; then
  echo "Nothing to remove — $APP_NAME isn't installed at $APP_PATH."
  exit 0
fi

# Since 1.0 the companies the app created live in ~/.alacran/companies. Those
# are the user's own git repositories, so they are NEVER removed here — only
# the app's own registry, settings, chats and imported-skills library
# (~/.alacran/skills, copies only — the originals stay where they were) beside them.
COMPANIES_DIR="$NEW_DATA_DIR/companies"
KEEP_COMPANIES="0"
if [ -d "$COMPANIES_DIR" ] && [ -n "$(ls -A "$COMPANIES_DIR")" ]; then
  KEEP_COMPANIES="1"
fi

echo "This will remove:"
[ -d "$APP_PATH" ] && echo "  $APP_PATH"
if [ -d "$NEW_DATA_DIR" ]; then
  if [ "$KEEP_COMPANIES" = "1" ]; then
    echo "  everything in $NEW_DATA_DIR except companies/ (settings, chats, imported skills)"
  else
    echo "  $NEW_DATA_DIR"
  fi
fi
if [ -d "$DATA_DIR" ]; then
  echo "  $DATA_DIR (Alacrán's pre-1.0 registry and settings)"
fi
if [ "$KEEP_COMPANIES" = "1" ]; then
  echo "It will KEEP your companies in $COMPANIES_DIR."
fi
echo "Companies anywhere else on disk are not touched."

read -r -p "Continue? [y/N] " confirm
if [ "$confirm" != "y" ] && [ "$confirm" != "Y" ]; then
  echo "Cancelled."
  exit 0
fi

if [ -d "$APP_PATH" ]; then
  rm -rf "$APP_PATH"
  echo "Removed $APP_PATH"
fi

if [ -n "$HOME" ] && [ -d "$NEW_DATA_DIR" ]; then
  if [ "$KEEP_COMPANIES" = "1" ]; then
    find "$NEW_DATA_DIR" -mindepth 1 -maxdepth 1 ! -name companies -exec rm -rf {} +
    echo "Removed Alacrán's own data from $NEW_DATA_DIR"
    echo "Kept your companies in $COMPANIES_DIR — delete that folder yourself if you want them gone."
  else
    rm -rf "$NEW_DATA_DIR"
    echo "Removed $NEW_DATA_DIR"
  fi
fi

if [ -d "$DATA_DIR" ]; then
  rm -rf "$DATA_DIR"
  echo "Removed $DATA_DIR"
fi

echo "Done."

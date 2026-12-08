#!/usr/bin/env bash
# One-step installer for AI Canvas on macOS and Linux.
# Finds Python 3.11-3.13, runs setup.py, and makes start.sh executable.
# Usage:  bash install.sh [--maps] [--check]
#   --maps   also install learned map processors (large PyTorch download)
#   --check  dry run: report what would happen, change nothing
set -eu
cd "$(dirname "$0")"

MAPS=""; CHECK=0
for arg in "$@"; do
  case "$arg" in
    --maps) MAPS="--maps" ;;
    --check) CHECK=1 ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

find_python() {
  for candidate in python3.12 python3.13 python3.11 python3 python; do
    if command -v "$candidate" >/dev/null 2>&1; then
      if "$candidate" -c 'import sys; sys.exit(0 if (3, 11) <= sys.version_info[:2] <= (3, 13) else 1)' >/dev/null 2>&1; then
        echo "$candidate"; return 0
      fi
    fi
  done
  return 1
}

echo "AI Canvas installer"
if ! PY="$(find_python)"; then
  echo
  echo "Python 3.11, 3.12 or 3.13 was not found." >&2
  echo "Install Python 3.12 from https://www.python.org/downloads/ (or your package manager," >&2
  echo "for example: brew install python@3.12  /  sudo apt install python3.12 python3.12-venv)," >&2
  echo "then run this installer again." >&2
  exit 1
fi
echo "Using Python: $PY ($("$PY" --version 2>&1))"

if [ "$CHECK" = 1 ]; then
  echo
  echo "Check only - nothing was changed. Would run:"
  echo "  $PY setup.py $MAPS"
  echo "  chmod +x start.sh"
  exit 0
fi

# shellcheck disable=SC2086
"$PY" setup.py $MAPS
chmod +x start.sh 2>/dev/null || true

echo
echo "Done. Start AI Canvas with:  ./start.sh"
if [ "$(uname -s)" = "Linux" ]; then
  echo "Linux note: saving API keys needs a Secret Service keyring (GNOME Keyring or KWallet)."
fi

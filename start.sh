#!/usr/bin/env bash
# Start AI Canvas (macOS/Linux). Extra arguments go to start.py, e.g.  ./start.sh --port 4174
cd "$(dirname "$0")" || exit 1
if [ ! -x ".venv/bin/python" ]; then
  echo "AI Canvas is not installed yet. Run:  bash install.sh" >&2
  exit 1
fi
exec .venv/bin/python start.py "$@"

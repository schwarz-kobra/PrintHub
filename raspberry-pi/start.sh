#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${APP_DIR}"

if [[ ! -d ".venv" ]]; then
  echo "Virtuelle Umgebung (.venv) nicht gefunden. Bitte zuerst sudo ./install.sh ausführen."
  exit 1
fi

exec "${APP_DIR}/.venv/bin/gunicorn" \
  --workers 2 \
  --threads 4 \
  --bind 0.0.0.0:5000 \
  --access-logfile - \
  --error-logfile - \
  app:app

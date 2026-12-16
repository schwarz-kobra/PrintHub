#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo ausführen: sudo ./uninstall.sh"
  exit 1
fi

systemctl stop printhub-agent.service || true
systemctl disable printhub-agent.service || true
rm -f /etc/systemd/system/printhub-agent.service
rm -f /etc/udev/rules.d/99-epson-tm-t20ii.rules
systemctl daemon-reload
rm -rf /opt/printhub-agent

echo "PrintHub Agent wurde entfernt. Konfigurationsdateien in /etc/printhub-agent bleiben zur Sicherheit erhalten."

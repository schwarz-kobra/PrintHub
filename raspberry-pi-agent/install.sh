#!/usr/bin/env bash
set -euo pipefail

# Installationsskript für den PrintHub Raspberry-Pi-Agenten (Raspberry Pi 4B)
APP_DIR="/opt/printhub-agent"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_USER="${SUDO_USER:-pi}"

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo ausführen: sudo ./install.sh"
  exit 1
fi

echo "[1/5] Systempakete & LibreOffice-Konverter installieren..."
apt-get update -qq
apt-get install -y -qq python3 python3-venv python3-pip libusb-1.0-0-dev libjpeg-dev libreoffice-writer libreoffice-calc usbutils

echo "[2/5] USB-udev-Regel für Epson TM-T20II (04b8) anlegen..."
cat <<'EOF' > /etc/udev/rules.d/99-epson-tm-t20ii.rules
SUBSYSTEM=="usb", ATTR{idVendor}=="04b8", MODE="0660", GROUP="lp"
KERNEL=="lp*", SUBSYSTEM=="usbmisc", MODE="0660", GROUP="lp"
EOF
usermod -a -G lp,dialout "${SERVICE_USER}" || true
udevadm control --reload-rules && udevadm trigger

echo "[3/5] Agent nach ${APP_DIR} installieren..."
mkdir -p "${APP_DIR}" /etc/printhub-agent
cp -r "${SRC_DIR}/." "${APP_DIR}/"
chown -R "${SERVICE_USER}:lp" "${APP_DIR}" /etc/printhub-agent

sudo -u "${SERVICE_USER}" python3 -m venv "${APP_DIR}/.venv"
sudo -u "${SERVICE_USER}" "${APP_DIR}/.venv/bin/pip" install --upgrade pip -q
sudo -u "${SERVICE_USER}" "${APP_DIR}/.venv/bin/pip" install -r "${APP_DIR}/requirements.txt" -q

echo "[4/5] systemd-Dienst einrichten..."
sed "s/User=pi/User=${SERVICE_USER}/" "${APP_DIR}/printhub-agent.service" > /etc/systemd/system/printhub-agent.service
systemctl daemon-reload
systemctl enable printhub-agent.service

echo "[5/5] Einrichtung abgeschlossen!"
echo "Nächster Schritt: Koppeln Sie den Raspberry Pi mit Ihrem Code aus der PrintHub Cloud:"
echo "  sudo -u ${SERVICE_USER} ${APP_DIR}/.venv/bin/python -m agent --pair --url https://IHRE-RENDER-DOMAIN --code IHR-KOPPLUNGSCODE"
echo "  sudo systemctl start printhub-agent"

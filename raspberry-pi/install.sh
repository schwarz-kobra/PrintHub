#!/usr/bin/env bash
set -euo pipefail

# PrintHub Installationsskript für Raspberry Pi 4 Model B (Raspberry Pi OS / Debian)
# Richtet Systempakete, USB-udev-Regeln für Epson TM-T20II, Python-venv, SQLite und systemd ein.

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_NAME="printhub"
CURRENT_USER="${SUDO_USER:-$USER}"

echo "=== PrintHub Installation (Raspberry Pi 4B + Epson TM-T20II) ==="
echo "Installationsverzeichnis: ${APP_DIR}"

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo ausführen: sudo ./install.sh"
  exit 1
fi

echo "[1/6] Systempakete installieren..."
apt-get update -qq
apt-get install -y -qq \
  python3 \
  python3-venv \
  python3-pip \
  libusb-1.0-0-dev \
  libjpeg-dev \
  zlib1g-dev \
  usbutils

echo "[2/6] USB-Berechtigungen (udev) für Epson Thermodrucker einrichten..."
cat <<'EOF' > /etc/udev/rules.d/99-epson-tm-t20ii.rules
# Seiko Epson Corp. Thermodrucker (Vendor 0x04b8)
SUBSYSTEM=="usb", ATTR{idVendor}=="04b8", MODE="0666", GROUP="lp"
KERNEL=="lp*", SUBSYSTEM=="usbmisc", MODE="0666", GROUP="lp"
EOF

usermod -a -G lp,dialout "${CURRENT_USER}" || true
udevadm control --reload-rules
udevadm trigger

echo "[3/6] Python Virtual Environment und Abhängigkeiten installieren..."
sudo -u "${CURRENT_USER}" python3 -m venv "${APP_DIR}/.venv"
sudo -u "${CURRENT_USER}" "${APP_DIR}/.venv/bin/pip" install --upgrade pip -q
sudo -u "${CURRENT_USER}" "${APP_DIR}/.venv/bin/pip" install -r "${APP_DIR}/requirements.txt" -q

echo "[4/6] SQLite-Datenbank initialisieren..."
mkdir -p "${APP_DIR}/database"
chown -R "${CURRENT_USER}:${CURRENT_USER}" "${APP_DIR}/database"
sudo -u "${CURRENT_USER}" "${APP_DIR}/.venv/bin/python" -c "import app; app.init_db()"

echo "[5/6] Verbundene Epson USB-Drucker prüfen..."
if lsusb | grep -i "04b8" >/dev/null 2>&1; then
  echo "Epson USB-Drucker erkannt:"
  lsusb | grep -i "04b8"
else
  echo "Hinweis: Aktuell kein Epson-Drucker (04b8) am USB-Port erkannt."
  echo "Sie können ihn später anschließen und in PrintHub unter Einstellungen erkennen lassen."
fi

echo "[6/6] Systemd-Dienst für automatischen Start einrichten..."
chmod +x "${APP_DIR}/start.sh"

cat <<EOF > "/etc/systemd/system/${SERVICE_NAME}.service"
[Unit]
Description=PrintHub Raspberry Pi Thermal Printer Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${CURRENT_USER}
Group=lp
WorkingDirectory=${APP_DIR}
Environment="PYTHONUNBUFFERED=1"
ExecStart=${APP_DIR}/start.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}.service"
systemctl restart "${SERVICE_NAME}.service"

LOCAL_IP=$(hostname -I | awk '{print $1}')
echo ""
echo "=== PrintHub erfolgreich installiert ==="
echo "Web-Oberfläche im lokalen Netzwerk erreichbar unter:"
echo "  http://${LOCAL_IP:-<raspberry-pi-ip>}:5000"
echo ""
echo "Beim ersten Aufruf legen Sie Ihr Administratorpasswort fest."

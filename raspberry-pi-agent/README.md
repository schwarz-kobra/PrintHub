# PrintHub Raspberry Pi 4B Agent

Eigenständiger Python-Agent für den **Raspberry Pi 4 Model B** und **Epson TM-T20II** (USB / ESC/POS). Der Agent baut ausschließlich **ausgehende HTTPS-Verbindungen** zur PrintHub Cloud (Render) auf — es sind keine Portweiterleitungen nötig.

## Installation in 4 Schritten

1. **Dateien auf den Raspberry Pi kopieren** und entpacken.
2. **Epson TM-T20II** per USB-Kabel verbinden und einschalten.
3. **Installationsskript starten**:
   ```bash
   chmod +x install.sh uninstall.sh
   sudo ./install.sh
   ```
4. **Mit der Cloud koppeln** (Kopplungscode in der Weboberfläche unter *Geräte → Gerät hinzufügen* erzeugen):
   ```bash
   cd /opt/printhub-agent
   sudo -u pi .venv/bin/python -m agent --pair --url https://ihre-printhub-domain.onrender.com --code IHR-CODE
   sudo systemctl start printhub-agent
   ```

## Dienst prüfen
```bash
sudo systemctl status printhub-agent
sudo journalctl -u printhub-agent -f
```

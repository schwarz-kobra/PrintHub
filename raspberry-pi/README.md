# PrintHub — Raspberry Pi 4B Druckserver für Epson TM-T20II

PrintHub ist ein vollständig lokales Druckserver- und Belegdesign-System für den **Raspberry Pi 4 Model B** und den Thermodrucker **Epson TM-T20II** (USB, ESC/POS).

## Voraussetzungen

- **Hardware**: Raspberry Pi 4 Model B (Raspberry Pi OS Lite oder Desktop, 32-bit/64-bit), Epson TM-T20II mit 80 mm oder 58 mm Thermopapier, USB-Typ-B-Kabel
- **Netzwerk**: LAN (Ethernet) oder WLAN im lokalen Heim-/Geschäftsnetzwerk

## Schritt-für-Schritt-Installation

### 1. Dateien auf den Raspberry Pi übertragen
Kopieren Sie den Ordner `raspberry-pi` (oder entpacken Sie das aus der Web-Oberfläche exportierte ZIP-Archiv) in Ihr Home-Verzeichnis auf dem Raspberry Pi:

```bash
cd ~
unzip printhub-raspberry-pi.zip -d printhub
cd printhub
```

### 2. Epson TM-T20II per USB verbinden
Schließen Sie den Epson TM-T20II per USB-Kabel an einen USB-Port des Raspberry Pi an und schalten Sie den Drucker ein.

### 3. Installationsskript ausführen
Das Skript installiert Python-Abhängigkeiten (`Flask`, `python-escpos`, `pyusb`, `Pillow`, `qrcode`, `psutil`), richtet udev-Zugriffsrechte für USB-Drucker ein, initialisiert die SQLite-Datenbank und aktiviert den `systemd`-Autostart:

```bash
chmod +x install.sh start.sh
sudo ./install.sh
```

### 4. PrintHub im Browser öffnen
Öffnen Sie auf einem Smartphone, Tablet oder PC im selben Netzwerk die lokale IP-Adresse Ihres Raspberry Pi:

```text
http://<IP-ADRESSE-DES-RASPBERRY-PI>:5000
```

Beim ersten Öffnen legen Sie das Administratorpasswort fest. Danach gelangen Sie direkt zum Dashboard.

## Optionale Firewall-Absicherung (nur lokales Netzwerk)

```bash
sudo apt-get install -y ufw
sudo ufw allow from 192.168.0.0/16 to any port 5000
sudo ufw allow from 10.0.0.0/8 to any port 5000
sudo ufw allow from 172.16.0.0/12 to any port 5000
sudo ufw enable
```

## Dienst verwalten

- Status prüfen: `sudo systemctl status printhub`
- Logs ansehen: `sudo journalctl -u printhub -f`
- Neustarten: `sudo systemctl restart printhub`

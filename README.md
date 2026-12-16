# PrintHub — Cloud-Druckmanagementsystem (Render + PostgreSQL + Raspberry Pi 4B)

## Projektstruktur

```text
.
├── render.yaml                     # Render Blueprint (Web Service + PostgreSQL)
├── cloud/                          # Cloud-Webanwendung (Python FastAPI + PostgreSQL)
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── .env.example
│   ├── migrations/001_initial.sql  # PostgreSQL-Datenbankschema (10 Tabellen)
│   └── app/
│       ├── main.py                 # FastAPI Server, REST API v1, Agent Polling, Security
│       ├── config.py
│       ├── database.py             # Connection Pool & Migrations-Runner
│       ├── security.py             # Argon2id, TOTP 2FA, Rate Limiting, Upload-Check
│       ├── storage.py              # Austauschbares Storage (Lokal / Cloudflare R2)
│       ├── templates/index.html
│       └── static/
├── raspberry-pi-agent/             # Raspberry Pi 4B Print-Agent (Ausgehendes HTTPS)
│   ├── agent.py                    # Polling-Dienst, Heartbeat, Reconnect, Queue-Schutz
│   ├── printer.py                  # Epson TM-T20II ESC/POS & optional CUPS
│   ├── api_client.py               # HTTPS-Client mit strikter TLS-Prüfung
│   ├── config.py                   # Sichere Token-Speicherung (chmod 0600)
│   ├── document_converter.py       # PDF, PNG, JPG, TXT, CSV, DOCX/XLSX (LibreOffice)
│   ├── requirements.txt
│   ├── install.sh / uninstall.sh
│   ├── printhub-agent.service      # systemd Autostart
│   └── README.md
└── server.ts & src/                # Interaktive Live-Webkonsole (Vorschau auf Port 3000)
```

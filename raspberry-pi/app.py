#!/usr/bin/env python3
"""
PrintHub — Raspberry Pi 4B Printer Management Server (Epson TM-T20II)
Lokales Druckserver-System mit Flask, python-escpos, SQLite und CSRF-Schutz.
"""

from __future__ import annotations

import base64
import functools
import io
import json
import os
import re
import secrets
import socket
import sqlite3
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

import psutil
import qrcode
from flask import (
    Flask,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from flask_wtf.csrf import CSRFError, CSRFProtect, generate_csrf
from PIL import Image, ImageOps
from werkzeug.security import check_password_hash, generate_password_hash

# Optionale Hardware-Imports (auf dem Raspberry Pi installiert)
try:
    import usb.core
    import usb.util
    HAS_PYUSB = True
except ImportError:
    HAS_PYUSB = False

try:
    from escpos.printer import Usb as EscposUsb, File as EscposFile, Dummy as EscposDummy
    from escpos.exceptions import Error as EscposError
    HAS_ESCPOS = True
except ImportError:
    HAS_ESCPOS = False
    EscposError = Exception  # type: ignore

BASE_DIR = Path(__file__).resolve().parent
DATABASE_DIR = BASE_DIR / "database"
DATABASE_PATH = DATABASE_DIR / "printhub.db"
SCHEMA_PATH = DATABASE_DIR / "schema.sql"
SECRET_KEY_PATH = DATABASE_DIR / ".secret_key"

DEFAULT_SETTINGS: dict[str, str] = {
    "printer_model": "Epson TM-T20II",
    "connection_type": "USB",
    "usb_vendor_id": "0x04b8",
    "usb_product_id": "0x0e15",
    "usb_in_ep": "0x82",
    "usb_out_ep": "0x01",
    "usb_device_path": "/dev/usb/lp0",
    "paper_width_mm": "80",
    "chars_per_line": "48",
    "print_density": "2",
    "auto_feed_lines": "4",
    "auto_cut": "1",
    "company_name": "PrintHub Store",
    "company_address": "Musterstraße 12, 80331 München",
    "default_footer": "Vielen Dank für Ihren Einkauf!",
    "admin_password_hash": "",
}


def load_or_create_secret_key() -> str:
    env_secret = os.environ.get("PRINTHUB_SECRET_KEY", "").strip()
    if env_secret:
        return env_secret
    DATABASE_DIR.mkdir(parents=True, exist_ok=True)
    if SECRET_KEY_PATH.exists():
        key = SECRET_KEY_PATH.read_text(encoding="utf-8").strip()
        if len(key) >= 32:
            return key
    key = secrets.token_hex(32)
    SECRET_KEY_PATH.write_text(key, encoding="utf-8")
    os.chmod(SECRET_KEY_PATH, 0o600)
    return key


app = Flask(__name__)
app.config.update(
    SECRET_KEY=load_or_create_secret_key(),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    MAX_CONTENT_LENGTH=2 * 1024 * 1024,  # 2 MB Limit für Logo-Uploads
    WTF_CSRF_TIME_LIMIT=3600 * 8,
)
csrf = CSRFProtect(app)


# ---------------------------------------------------------------------------
# Datenbank-Hilfsfunktionen (SQLite, ausschließlich parametrisierte Abfragen)
# ---------------------------------------------------------------------------

def get_db() -> sqlite3.Connection:
    if "db" not in g:
        DATABASE_DIR.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DATABASE_PATH, timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        g.db = conn
    return g.db


@app.teardown_appcontext
def close_db(_exc: BaseException | None) -> None:
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db() -> None:
    DATABASE_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH, timeout=10.0)
    conn.row_factory = sqlite3.Row
    try:
        schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
        conn.executescript(schema_sql)
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )
        conn.commit()
    finally:
        conn.close()


def get_all_settings() -> dict[str, str]:
    db = get_db()
    rows = db.execute("SELECT key, value FROM settings").fetchall()
    result = dict(DEFAULT_SETTINGS)
    for row in rows:
        result[row["key"]] = row["value"]
    return result


def set_setting(key: str, value: str) -> None:
    db = get_db()
    db.execute(
        """
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = datetime('now', 'localtime')
        """,
        (key, value),
    )
    db.commit()


def is_admin_configured() -> bool:
    if os.environ.get("PRINTHUB_ADMIN_PASSWORD", "").strip():
        return True
    settings = get_all_settings()
    return bool(settings.get("admin_password_hash", "").strip())


def verify_admin_password(candidate: str) -> bool:
    env_pw = os.environ.get("PRINTHUB_ADMIN_PASSWORD", "").strip()
    if env_pw:
        return secrets.compare_digest(candidate, env_pw)
    pw_hash = get_all_settings().get("admin_password_hash", "").strip()
    if not pw_hash:
        return False
    return check_password_hash(pw_hash, candidate)


# ---------------------------------------------------------------------------
# Authentifizierung & CSRF
# ---------------------------------------------------------------------------

def login_required(view):
    @functools.wraps(view)
    def wrapped(*args, **kwargs):
        if not is_admin_configured():
            if request.path.startswith("/api/"):
                return jsonify({"error": "Administratorpasswort noch nicht eingerichtet."}), 401
            return redirect(url_for("setup_page"))
        if not session.get("authenticated"):
            if request.path.startswith("/api/"):
                return jsonify({"error": "Nicht angemeldet. Bitte einloggen."}), 401
            return redirect(url_for("login_page"))
        return view(*args, **kwargs)

    return wrapped


@app.errorhandler(CSRFError)
def handle_csrf_error(err: CSRFError):
    if request.path.startswith("/api/"):
        return jsonify({"error": f"CSRF-Schutz: {err.description}"}), 400
    return render_template("login.html", error="Ungültiges CSRF-Token. Bitte Seite neu laden."), 400


@app.context_processor
def inject_globals():
    return {
        "csrf_token_value": generate_csrf,
        "local_ip": get_local_ip(),
    }


# ---------------------------------------------------------------------------
# Netzwerk & Raspberry Pi Systemmetriken
# ---------------------------------------------------------------------------

def get_local_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(0.2)
        sock.connect(("10.255.255.255", 1))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except OSError:
        pass
    for iface_addrs in psutil.net_if_addrs().values():
        for addr in iface_addrs:
            if addr.family == socket.AF_INET and not addr.address.startswith("127."):
                return addr.address
    return "127.0.0.1"


def get_system_metrics() -> dict[str, Any]:
    cpu_percent = psutil.cpu_percent(interval=0.1)
    mem = psutil.virtual_memory()
    disk = psutil.disk_usage("/")
    boot_time = datetime.fromtimestamp(psutil.boot_time())
    uptime_seconds = int((datetime.now() - boot_time).total_seconds())
    hours, rem = divmod(uptime_seconds, 3600)
    minutes, _ = divmod(rem, 60)

    temp_c: float | None = None
    thermal_path = Path("/sys/class/thermal/thermal_zone0/temp")
    if thermal_path.exists():
        try:
            temp_c = round(int(thermal_path.read_text(encoding="utf-8").strip()) / 1000.0, 1)
        except (OSError, ValueError):
            temp_c = None

    return {
        "hostname": socket.gethostname(),
        "local_ip": get_local_ip(),
        "cpu_percent": round(cpu_percent, 1),
        "ram_percent": round(mem.percent, 1),
        "ram_used_mb": round(mem.used / (1024 * 1024)),
        "ram_total_mb": round(mem.total / (1024 * 1024)),
        "disk_percent": round(disk.percent, 1),
        "cpu_temp_c": temp_c,
        "uptime": f"{hours}h {minutes}m",
    }


# ---------------------------------------------------------------------------
# USB-Erkennung & Epson TM-T20II Hardwarestatus
# ---------------------------------------------------------------------------

HEX_ID_RE = re.compile(r"^0x[0-9a-fA-F]{2,4}$")


def parse_hex_int(value: str, fallback: int) -> int:
    clean = value.strip()
    if HEX_ID_RE.match(clean):
        return int(clean, 16)
    return fallback


def detect_usb_printers() -> list[dict[str, str]]:
    devices: list[dict[str, str]] = []
    if HAS_PYUSB:
        try:
            found = usb.core.find(find_all=True)
            for dev in found:
                is_printer_class = dev.bDeviceClass == 7
                if not is_printer_class and dev.configurations():
                    for cfg in dev:
                        for intf in cfg:
                            if intf.bInterfaceClass == 7:
                                is_printer_class = True
                                break
                # Epson Vendor ID = 0x04b8
                if is_printer_class or dev.idVendor == 0x04B8:
                    manufacturer = ""
                    product = ""
                    try:
                        if dev.iManufacturer:
                            manufacturer = usb.util.get_string(dev, dev.iManufacturer) or ""
                        if dev.iProduct:
                            product = usb.util.get_string(dev, dev.iProduct) or ""
                    except Exception:
                        pass
                    devices.append(
                        {
                            "vendor_id": f"0x{dev.idVendor:04x}",
                            "product_id": f"0x{dev.idProduct:04x}",
                            "manufacturer": manufacturer or "Unbekannt",
                            "product": product or "USB-Thermodrucker",
                            "bus": f"{dev.bus:03d}:{dev.address:03d}",
                            "source": "pyusb",
                        }
                    )
        except Exception:
            pass

    for lp_index in range(4):
        lp_path = Path(f"/dev/usb/lp{lp_index}")
        if lp_path.exists():
            devices.append(
                {
                    "vendor_id": "0x04b8",
                    "product_id": "lp" + str(lp_index),
                    "manufacturer": "Linux usblp",
                    "product": f"Geräteknoten {lp_path}",
                    "bus": str(lp_path),
                    "source": "usblp",
                }
            )
    return devices


def get_printer_status(settings: dict[str, str]) -> dict[str, Any]:
    vid = parse_hex_int(settings.get("usb_vendor_id", "0x04b8"), 0x04B8)
    pid = parse_hex_int(settings.get("usb_product_id", "0x0e15"), 0x0E15)
    in_ep = parse_hex_int(settings.get("usb_in_ep", "0x82"), 0x82)
    out_ep = parse_hex_int(settings.get("usb_out_ep", "0x01"), 0x01)
    lp_path = Path(settings.get("usb_device_path", "/dev/usb/lp0"))

    base_info = {
        "model": settings.get("printer_model", "Epson TM-T20II"),
        "connection": "USB",
        "vendor_id": f"0x{vid:04x}",
        "product_id": f"0x{pid:04x}",
        "device_path": str(lp_path),
    }

    if not HAS_ESCPOS:
        return {
            **base_info,
            "status": "Fehler",
            "detail": "python-escpos ist in dieser Umgebung nicht installiert.",
        }

    # 1. Direktprüfung via pyusb
    if HAS_PYUSB:
        try:
            dev = usb.core.find(idVendor=vid, idProduct=pid)
            if dev is not None:
                try:
                    printer = EscposUsb(vid, pid, in_ep=in_ep, out_ep=out_ep, timeout=1500)
                    try:
                        online = printer.is_online()
                    except Exception:
                        online = True
                    printer.close()
                    if online:
                        return {
                            **base_info,
                            "status": "Online",
                            "detail": f"Verbunden über USB ({base_info['vendor_id']}:{base_info['product_id']})",
                        }
                    return {
                        **base_info,
                        "status": "Fehler",
                        "detail": "Drucker gemeldet als Offline (Papierfach oder Abdeckung prüfen).",
                    }
                except usb.core.USBError as err:
                    if getattr(err, "errno", None) == 13:
                        return {
                            **base_info,
                            "status": "Fehler",
                            "detail": "Keine USB-Zugriffsberechtigung (udev-Regeln oder Gruppe 'lp' prüfen).",
                        }
                    if getattr(err, "errno", None) == 16 and lp_path.exists():
                        return {
                            **base_info,
                            "status": "Online",
                            "detail": f"Aktiv über {lp_path} (usblp-Kernelmodul)",
                        }
                    return {
                        **base_info,
                        "status": "Fehler",
                        "detail": f"USB-Kommunikationsfehler: {err}",
                    }
        except Exception as err:
            return {
                **base_info,
                "status": "Fehler",
                "detail": f"USB-Abfrage fehlgeschlagen: {err}",
            }

    # 2. Fallback: Linux usblp-Gerät prüfen
    if lp_path.exists():
        readable = os.access(lp_path, os.W_OK)
        if readable:
            return {
                **base_info,
                "status": "Online",
                "detail": f"Verbunden über {lp_path}",
            }
        return {
            **base_info,
            "status": "Fehler",
            "detail": f"Kein Schreibzugriff auf {lp_path}.",
        }

    return {
        **base_info,
        "status": "Offline",
        "detail": "Epson TM-T20II nicht am USB-Port gefunden. Kabel und Stromversorgung prüfen.",
    }


def open_escpos_printer(settings: dict[str, str]):
    if not HAS_ESCPOS:
        raise RuntimeError("python-escpos ist nicht installiert.")

    vid = parse_hex_int(settings.get("usb_vendor_id", "0x04b8"), 0x04B8)
    pid = parse_hex_int(settings.get("usb_product_id", "0x0e15"), 0x0E15)
    in_ep = parse_hex_int(settings.get("usb_in_ep", "0x82"), 0x82)
    out_ep = parse_hex_int(settings.get("usb_out_ep", "0x01"), 0x01)
    lp_path = Path(settings.get("usb_device_path", "/dev/usb/lp0"))

    if HAS_PYUSB:
        dev = usb.core.find(idVendor=vid, idProduct=pid)
        if dev is not None:
            try:
                return EscposUsb(vid, pid, in_ep=in_ep, out_ep=out_ep, timeout=3000)
            except Exception as usb_err:
                if lp_path.exists() and os.access(lp_path, os.W_OK):
                    return EscposFile(str(lp_path))
                raise RuntimeError(f"USB-Verbindung fehlgeschlagen: {usb_err}") from usb_err

    if lp_path.exists():
        return EscposFile(str(lp_path))

    raise RuntimeError(
        f"Kein Drucker erkannt (USB {vid:#06x}:{pid:#06x} und {lp_path} nicht verfügbar)."
    )


# ---------------------------------------------------------------------------
# ESC/POS-Druckauftrags-Renderer (inkl. Belegdichte, Logo, QR-Code, Schnitt)
# ---------------------------------------------------------------------------

def apply_density_escpos(printer: Any, density_level: int) -> None:
    """
    Setzt die Druckdichte per ESC/POS (GS ( E / DC2 # oder Standard-Heizzeit).
    density_level: 0 (hell), 1 (normal), 2 (mittel-dunkel), 3 (dunkel), 4 (sehr dunkel)
    """
    clamped = max(0, min(4, density_level))
    heating_dots = 7 + clamped * 2
    heating_time = 80 + clamped * 25
    heating_interval = 2
    # ESC 7 n1 n2 n3 (Standard ESC/POS Druckenergie-Steuerung)
    printer._raw(bytes([0x1B, 0x37, heating_dots, heating_time, heating_interval]))


def decode_and_prepare_logo(logo_data_url: str, paper_width_mm: int) -> Image.Image | None:
    if not logo_data_url or not logo_data_url.startswith("data:image/"):
        return None
    try:
        _, encoded = logo_data_url.split(",", 1)
        raw = base64.b64decode(encoded)
        if len(raw) > 1_500_000:
            raise ValueError("Logo überschreitet die maximale Dateigröße von 1,5 MB.")
        img = Image.open(io.BytesIO(raw))
        # Transparenz auf weißen Hintergrund legen
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
            bg.paste(img.convert("RGBA"), mask=img.convert("RGBA").split()[3])
            img = bg.convert("L")
        else:
            img = ImageOps.grayscale(img)

        max_px = 384 if paper_width_mm <= 58 else 512
        if img.width > max_px:
            ratio = max_px / float(img.width)
            new_h = max(1, int(img.height * ratio))
            img = img.resize((max_px, new_h), Image.Resampling.LANCZOS)
        return img.convert("1")
    except Exception as exc:
        raise ValueError(f"Ungültiges Logo-Bild: {exc}") from exc


def format_line_pair(left: str, right: str, width: int) -> str:
    left_clean = left.strip()
    right_clean = right.strip()
    available_left = max(4, width - len(right_clean) - 1)
    if len(left_clean) > available_left:
        left_clean = left_clean[: available_left - 1] + "…"
    spaces = max(1, width - len(left_clean) - len(right_clean))
    return f"{left_clean}{' ' * spaces}{right_clean}"


def build_escpos_commands(
    job_type: str,
    payload: dict[str, Any],
    settings: dict[str, str],
) -> bytes:
    """
    Erzeugt echte ESC/POS-Befehlssequenzen über python-escpos Dummy-Drucker,
    damit Byte-Länge und Vorschau identisch zum physischen Ausdruck sind.
    """
    if not HAS_ESCPOS:
        return b""

    paper_width_mm = 58 if str(settings.get("paper_width_mm", "80")) == "58" else 80
    chars_per_line = 32 if paper_width_mm == 58 else int(settings.get("chars_per_line", "48") or 48)
    density = int(settings.get("print_density", "2") or 2)
    auto_feed = max(0, min(10, int(payload.get("feed_lines", settings.get("auto_feed_lines", "4")) or 4)))
    auto_cut = bool(payload.get("auto_cut", settings.get("auto_cut", "1") == "1"))

    dummy = EscposDummy()
    dummy.hw("INIT")
    apply_density_escpos(dummy, density)

    if job_type == "test":
        dummy.set(align="center", bold=True, double_height=True, double_width=True)
        dummy.text("PrintHub\n")
        dummy.set(align="center", bold=False, double_height=False, double_width=False)
        dummy.text("Epson TM-T20II Testdruck\n")
        dummy.text(("-" * chars_per_line) + "\n")
        dummy.set(align="left", bold=False)
        dummy.text(format_line_pair("Modell:", settings.get("printer_model", "Epson TM-T20II"), chars_per_line) + "\n")
        dummy.text(format_line_pair("Papierbreite:", f"{paper_width_mm} mm ({chars_per_line} Z.)", chars_per_line) + "\n")
        dummy.text(format_line_pair("Belegdichte:", f"Stufe {density}", chars_per_line) + "\n")
        dummy.text(format_line_pair("Netzwerk-IP:", get_local_ip(), chars_per_line) + "\n")
        dummy.text(format_line_pair("Zeitstempel:", datetime.now().strftime("%d.%m.%Y %H:%M:%S"), chars_per_line) + "\n")
        dummy.text(("=" * chars_per_line) + "\n")
        dummy.set(align="left", bold=True)
        dummy.text("Fettschrift-Test (ESC E)\n")
        dummy.set(align="left", bold=False, underline=1)
        dummy.text("Unterstreichung / Kursiv-Hinweis\n")
        dummy.set(align="center", bold=False, underline=0)
        dummy.text("Zentrierte Ausrichtung\n")
        dummy.set(align="right")
        dummy.text("Rechtsbündig\n")
        dummy.set(align="center")
        dummy.text(("-" * chars_per_line) + "\n")
        dummy.qr(f"http://{get_local_ip()}:5000", size=5)
        dummy.text("\nStatus: Betriebsbereit\n")

    elif job_type == "text":
        logo_url = str(payload.get("logo_data_url", ""))
        if logo_url:
            img = decode_and_prepare_logo(logo_url, paper_width_mm)
            if img is not None:
                with tempfile.NamedTemporaryFile(suffix=".png", delete=True) as tmp:
                    img.save(tmp.name, format="PNG")
                    dummy.set(align="center")
                    dummy.image(tmp.name, impl="bitImageRaster")

        align = payload.get("align", "left")
        if align not in ("left", "center", "right"):
            align = "left"
        bold = bool(payload.get("bold", False))
        italic_underline = bool(payload.get("italic", False))
        size_mode = payload.get("size", "normal")
        double_h = size_mode in ("double_height", "large")
        double_w = size_mode in ("double_width", "large")

        dummy.set(
            align=align,
            bold=bold,
            underline=1 if italic_underline else 0,
            double_height=double_h,
            double_width=double_w,
        )
        text_body = str(payload.get("text", "")).strip()
        if text_body:
            dummy.text(text_body + "\n")

        if payload.get("divider"):
            dummy.set(align="left", bold=False, underline=0, double_height=False, double_width=False)
            dummy.text(("-" * chars_per_line) + "\n")

        qr_content = str(payload.get("qr_text", "")).strip()
        if qr_content:
            dummy.set(align="center", bold=False, underline=0, double_height=False, double_width=False)
            dummy.qr(qr_content, size=5)

    elif job_type == "receipt":
        logo_url = str(payload.get("logo_data_url", ""))
        if logo_url:
            img = decode_and_prepare_logo(logo_url, paper_width_mm)
            if img is not None:
                with tempfile.NamedTemporaryFile(suffix=".png", delete=True) as tmp:
                    img.save(tmp.name, format="PNG")
                    dummy.set(align="center")
                    dummy.image(tmp.name, impl="bitImageRaster")

        company = str(payload.get("company_name", settings.get("company_name", "PrintHub Store"))).strip()
        address = str(payload.get("company_address", "")).strip()
        heading = str(payload.get("heading", "KASSENBELEG")).strip()
        align_header = payload.get("header_align", "center")
        if align_header not in ("left", "center", "right"):
            align_header = "center"

        if company:
            dummy.set(align=align_header, bold=True, double_height=True, double_width=True)
            dummy.text(company + "\n")
        if address:
            dummy.set(align=align_header, bold=False, double_height=False, double_width=False)
            for line in address.splitlines():
                if line.strip():
                    dummy.text(line.strip() + "\n")

        dummy.set(align=align_header, bold=True, double_height=False, double_width=False)
        if heading:
            dummy.text(heading + "\n")

        dummy.set(align="left", bold=False)
        dummy.text(("-" * chars_per_line) + "\n")

        if payload.get("show_datetime", True):
            now_str = datetime.now().strftime("%d.%m.%Y %H:%M")
            dummy.text(format_line_pair("Datum/Zeit:", now_str, chars_per_line) + "\n")
            dummy.text(("-" * chars_per_line) + "\n")

        items = payload.get("items", [])
        subtotal = 0.0
        for item in items:
            name = str(item.get("name", "Artikel")).strip()
            qty = max(1, int(item.get("qty", 1) or 1))
            price = float(item.get("price", 0.0) or 0.0)
            line_total = qty * price
            subtotal += line_total
            label = f"{qty}x {name}" if qty > 1 else name
            dummy.text(format_line_pair(label, f"{line_total:.2f} EUR", chars_per_line) + "\n")

        dummy.text(("-" * chars_per_line) + "\n")
        tax_rate = float(payload.get("tax_rate", 19.0) or 0.0)
        discount = max(0.0, float(payload.get("discount", 0.0) or 0.0))
        total = max(0.0, subtotal - discount)
        net = total / (1.0 + tax_rate / 100.0) if tax_rate > 0 else total
        tax_amount = total - net

        dummy.text(format_line_pair("Zwischensumme:", f"{subtotal:.2f} EUR", chars_per_line) + "\n")
        if discount > 0:
            dummy.text(format_line_pair("Rabatt:", f"-{discount:.2f} EUR", chars_per_line) + "\n")
        if tax_rate > 0:
            dummy.text(format_line_pair(f"inkl. MwSt ({tax_rate:.0f}%):", f"{tax_amount:.2f} EUR", chars_per_line) + "\n")

        dummy.text(("=" * chars_per_line) + "\n")
        dummy.set(align="left", bold=True, double_height=True, double_width=False)
        dummy.text(format_line_pair("GESAMT", f"{total:.2f} EUR", chars_per_line) + "\n")
        dummy.set(align="left", bold=False, double_height=False, double_width=False)
        dummy.text(("=" * chars_per_line) + "\n")

        qr_value = str(payload.get("qr_text", "")).strip()
        if qr_value:
            dummy.set(align="center")
            dummy.qr(qr_value, size=5)
            dummy.text("\n")

        footer = str(payload.get("footer", "")).strip()
        if footer:
            dummy.set(align="center")
            for line in footer.splitlines():
                if line.strip():
                    dummy.text(line.strip() + "\n")

    if auto_feed > 0:
        dummy.text("\n" * auto_feed)
    if auto_cut:
        dummy.cut()

    return dummy.output


def execute_print_job(
    document_name: str,
    job_type: str,
    payload: dict[str, Any],
    copies: int = 1,
) -> dict[str, Any]:
    copies = max(1, min(10, int(copies)))
    settings = get_all_settings()
    now = datetime.now()
    job_date = now.strftime("%Y-%m-%d")
    job_time = now.strftime("%H:%M:%S")
    payload_str = json.dumps(payload, ensure_ascii=False)

    raw_bytes = build_escpos_commands(job_type, payload, settings)
    status = "Erfolgreich"
    error_message = ""

    try:
        printer = open_escpos_printer(settings)
        try:
            for _ in range(copies):
                printer._raw(raw_bytes)
        finally:
            printer.close()
    except Exception as exc:
        status = "Fehler"
        error_message = str(exc)

    db = get_db()
    cursor = db.execute(
        """
        INSERT INTO print_jobs
        (job_date, job_time, document_name, job_type, status, error_message, copies, payload_json, escpos_bytes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            job_date,
            job_time,
            document_name[:120],
            job_type,
            status,
            error_message[:500],
            copies,
            payload_str,
            len(raw_bytes) * copies,
        ),
    )
    db.commit()
    job_id = cursor.lastrowid

    return {
        "id": job_id,
        "job_date": job_date,
        "job_time": job_time,
        "document_name": document_name,
        "job_type": job_type,
        "status": status,
        "error_message": error_message,
        "copies": copies,
        "escpos_bytes": len(raw_bytes) * copies,
    }


# ---------------------------------------------------------------------------
# Seitenrouten (HTML)
# ---------------------------------------------------------------------------

@app.route("/setup", methods=["GET", "POST"])
def setup_page():
    if is_admin_configured():
        return redirect(url_for("login_page"))
    error = None
    if request.method == "POST":
        password = request.form.get("password", "")
        confirm = request.form.get("confirm_password", "")
        if len(password) < 8:
            error = "Das Administratorpasswort muss mindestens 8 Zeichen lang sein."
        elif password != confirm:
            error = "Die Passwörter stimmen nicht überein."
        else:
            set_setting("admin_password_hash", generate_password_hash(password))
            session["authenticated"] = True
            return redirect(url_for("dashboard_page"))
    return render_template("setup.html", error=error)


@app.route("/login", methods=["GET", "POST"])
def login_page():
    if not is_admin_configured():
        return redirect(url_for("setup_page"))
    if session.get("authenticated"):
        return redirect(url_for("dashboard_page"))
    error = None
    if request.method == "POST":
        password = request.form.get("password", "")
        if verify_admin_password(password):
            session["authenticated"] = True
            return redirect(url_for("dashboard_page"))
        error = "Ungültiges Administratorpasswort."
    return render_template("login.html", error=error)


@app.route("/logout", methods=["POST"])
@login_required
def logout_action():
    session.clear()
    return redirect(url_for("login_page"))


@app.route("/")
@login_required
def dashboard_page():
    settings = get_all_settings()
    printer = get_printer_status(settings)
    metrics = get_system_metrics()
    db = get_db()
    total_row = db.execute(
        "SELECT COALESCE(SUM(copies), 0) AS total_printed FROM print_jobs WHERE status = 'Erfolgreich'"
    ).fetchone()
    recent_jobs = db.execute(
        "SELECT id, job_date, job_time, document_name, job_type, status, error_message, copies FROM print_jobs ORDER BY id DESC LIMIT 6"
    ).fetchall()
    return render_template(
        "dashboard.html",
        active_nav="dashboard",
        printer=printer,
        metrics=metrics,
        total_printed=total_row["total_printed"] if total_row else 0,
        recent_jobs=recent_jobs,
    )


@app.route("/print")
@login_required
def print_page():
    settings = get_all_settings()
    return render_template("print.html", active_nav="print", settings=settings)


@app.route("/designer")
@login_required
def designer_page():
    settings = get_all_settings()
    return render_template("designer.html", active_nav="designer", settings=settings)


@app.route("/history")
@login_required
def history_page():
    db = get_db()
    jobs = db.execute(
        "SELECT id, job_date, job_time, document_name, job_type, status, error_message, copies, escpos_bytes FROM print_jobs ORDER BY id DESC LIMIT 200"
    ).fetchall()
    return render_template("history.html", active_nav="history", jobs=jobs)


@app.route("/settings")
@login_required
def settings_page():
    settings = get_all_settings()
    printer = get_printer_status(settings)
    usb_devices = detect_usb_printers()
    return render_template(
        "settings.html",
        active_nav="settings",
        settings=settings,
        printer=printer,
        usb_devices=usb_devices,
        local_ip=get_local_ip(),
    )


# ---------------------------------------------------------------------------
# JSON API Endpunkte
# ---------------------------------------------------------------------------

@app.route("/api/status", methods=["GET"])
@login_required
def api_status():
    settings = get_all_settings()
    return jsonify(
        {
            "printer": get_printer_status(settings),
            "system": get_system_metrics(),
        }
    )


@app.route("/api/usb/detect", methods=["GET"])
@login_required
def api_usb_detect():
    return jsonify({"devices": detect_usb_printers()})


@app.route("/api/print/test", methods=["POST"])
@login_required
def api_print_test():
    result = execute_print_job("Testseite (Epson TM-T20II)", "test", {}, copies=1)
    status_code = 200 if result["status"] == "Erfolgreich" else 502
    return jsonify(result), status_code


@app.route("/api/print/text", methods=["POST"])
@login_required
def api_print_text():
    data = request.get_json(silent=True) or {}
    text = str(data.get("text", "")).strip()
    qr_text = str(data.get("qr_text", "")).strip()
    if not text and not qr_text and not data.get("logo_data_url"):
        return jsonify({"error": "Bitte Text, Logo oder QR-Code eingeben."}), 400
    if len(text) > 8000:
        return jsonify({"error": "Der Text darf maximal 8000 Zeichen lang sein."}), 400

    copies = max(1, min(10, int(data.get("copies", 1) or 1)))
    doc_name = str(data.get("document_name", "")).strip() or "Freier Textdruck"
    payload = {
        "text": text,
        "align": data.get("align", "left"),
        "bold": bool(data.get("bold", False)),
        "italic": bool(data.get("italic", False)),
        "size": data.get("size", "normal"),
        "divider": bool(data.get("divider", False)),
        "qr_text": qr_text[:500],
        "logo_data_url": str(data.get("logo_data_url", "")),
        "feed_lines": max(0, min(10, int(data.get("feed_lines", 4) or 4))),
        "auto_cut": bool(data.get("auto_cut", True)),
    }
    result = execute_print_job(doc_name, "text", payload, copies=copies)
    status_code = 200 if result["status"] == "Erfolgreich" else 502
    return jsonify(result), status_code


@app.route("/api/print/receipt", methods=["POST"])
@login_required
def api_print_receipt():
    data = request.get_json(silent=True) or {}
    items = data.get("items", [])
    if not isinstance(items, list) or len(items) == 0:
        return jsonify({"error": "Mindestens eine Position für den Beleg angeben."}), 400
    if len(items) > 100:
        return jsonify({"error": "Maximal 100 Positionen pro Beleg erlaubt."}), 400

    clean_items = []
    for item in items:
        name = str(item.get("name", "")).strip()
        if not name:
            continue
        qty = max(1, min(999, int(item.get("qty", 1) or 1)))
        price = max(0.0, min(99999.99, float(item.get("price", 0) or 0)))
        clean_items.append({"name": name[:60], "qty": qty, "price": price})

    if not clean_items:
        return jsonify({"error": "Keine gültigen Artikelpositionen gefunden."}), 400

    copies = max(1, min(10, int(data.get("copies", 1) or 1)))
    doc_name = str(data.get("document_name", "")).strip() or f"Beleg: {data.get('company_name', 'PrintHub')}"
    payload = {
        "company_name": str(data.get("company_name", ""))[:80],
        "company_address": str(data.get("company_address", ""))[:200],
        "heading": str(data.get("heading", "KASSENBELEG"))[:80],
        "header_align": data.get("header_align", "center"),
        "show_datetime": bool(data.get("show_datetime", True)),
        "items": clean_items,
        "tax_rate": max(0.0, min(50.0, float(data.get("tax_rate", 19) or 0))),
        "discount": max(0.0, float(data.get("discount", 0) or 0)),
        "qr_text": str(data.get("qr_text", ""))[:500],
        "footer": str(data.get("footer", ""))[:300],
        "logo_data_url": str(data.get("logo_data_url", "")),
        "auto_cut": bool(data.get("auto_cut", True)),
    }
    result = execute_print_job(doc_name, "receipt", payload, copies=copies)
    status_code = 200 if result["status"] == "Erfolgreich" else 502
    return jsonify(result), status_code


@app.route("/api/history/<int:job_id>/reprint", methods=["POST"])
@login_required
def api_reprint(job_id: int):
    db = get_db()
    row = db.execute(
        "SELECT document_name, job_type, payload_json, copies FROM print_jobs WHERE id = ?",
        (job_id,),
    ).fetchone()
    if row is None:
        return jsonify({"error": "Druckauftrag nicht gefunden."}), 404
    payload = json.loads(row["payload_json"])
    result = execute_print_job(
        f"{row['document_name']} (Nachdruck)",
        row["job_type"],
        payload,
        copies=row["copies"],
    )
    status_code = 200 if result["status"] == "Erfolgreich" else 502
    return jsonify(result), status_code


@app.route("/api/settings", methods=["POST"])
@login_required
def api_save_settings():
    data = request.get_json(silent=True) or {}
    allowed_fields = {
        "printer_model",
        "usb_vendor_id",
        "usb_product_id",
        "usb_in_ep",
        "usb_out_ep",
        "usb_device_path",
        "paper_width_mm",
        "print_density",
        "auto_feed_lines",
        "auto_cut",
        "company_name",
        "company_address",
        "default_footer",
    }

    for key in allowed_fields:
        if key not in data:
            continue
        val = str(data[key]).strip()
        if key in ("usb_vendor_id", "usb_product_id", "usb_in_ep", "usb_out_ep"):
            if not HEX_ID_RE.match(val):
                return jsonify({"error": f"Ungültiges Hex-Format für {key} (z. B. 0x04b8)."}), 400
        elif key == "paper_width_mm":
            if val not in ("58", "80"):
                return jsonify({"error": "Papierbreite muss 58 mm oder 80 mm sein."}), 400
            set_setting("chars_per_line", "32" if val == "58" else "48")
        elif key == "print_density":
            if val not in ("0", "1", "2", "3", "4"):
                return jsonify({"error": "Belegdichte muss zwischen 0 und 4 liegen."}), 400
        elif key == "auto_feed_lines":
            try:
                num = int(val)
                if num < 0 or num > 10:
                    raise ValueError
            except ValueError:
                return jsonify({"error": "Papiervorschub muss zwischen 0 und 10 Zeilen liegen."}), 400
        elif key == "auto_cut":
            val = "1" if val in ("1", "true", "True") else "0"
        elif key == "usb_device_path":
            if val and not re.match(r"^/dev/usb/lp[0-9]$", val):
                return jsonify({"error": "Gerätepfad muss dem Muster /dev/usb/lp0 entsprechen."}), 400
        set_setting(key, val[:200])

    return jsonify({"ok": True, "settings": get_all_settings()})


@app.route("/api/settings/password", methods=["POST"])
@login_required
def api_change_password():
    if os.environ.get("PRINTHUB_ADMIN_PASSWORD", "").strip():
        return jsonify({"error": "Passwort wird über Umgebungsvariable verwaltet."}), 400
    data = request.get_json(silent=True) or {}
    current_pw = str(data.get("current_password", ""))
    new_pw = str(data.get("new_password", ""))
    if not verify_admin_password(current_pw):
        return jsonify({"error": "Aktuelles Passwort ist falsch."}), 403
    if len(new_pw) < 8:
        return jsonify({"error": "Neues Passwort muss mindestens 8 Zeichen lang sein."}), 400
    set_setting("admin_password_hash", generate_password_hash(new_pw))
    return jsonify({"ok": True})


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "5000")), debug=False)

"""Epson TM-T20II USB ESC/POS Treiber (mit optionalem CUPS-Fallback)."""

from __future__ import annotations

import subprocess
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

from PIL import Image

try:
    import usb.core
    HAS_PYUSB = True
except ImportError:
    HAS_PYUSB = False

try:
    from escpos.printer import File as EscposFile, Usb as EscposUsb
    HAS_ESCPOS = True
except ImportError:
    HAS_ESCPOS = False

from .config import AgentConfig
from .document_converter import convert_document_to_raster_pages


def _parse_hex(value: str, fallback: int) -> int:
    try:
        return int(value, 16)
    except ValueError:
        return fallback


def check_printer_status(cfg: AgentConfig) -> tuple[str, str]:
    vid = _parse_hex(cfg.usb_vendor_id, 0x04B8)
    pid = _parse_hex(cfg.usb_product_id, 0x0E15)
    lp_path = Path(cfg.usb_device_path)

    if HAS_PYUSB and HAS_ESCPOS:
        dev = usb.core.find(idVendor=vid, idProduct=pid)
        if dev is not None:
            try:
                p = EscposUsb(vid, pid, timeout=1500)
                online = True
                try:
                    online = p.is_online()
                except Exception:
                    pass
                p.close()
                return ("Online", f"USB {cfg.usb_vendor_id}:{cfg.usb_product_id}") if online else (
                    "Papierende",
                    "Drucker Offline oder Abdeckung offen.",
                )
            except Exception as err:
                if lp_path.exists():
                    return ("Online", f"Verbunden über {lp_path}")
                return ("Fehler", f"USB-Fehler: {err}")

    if lp_path.exists():
        return ("Online", f"Geräteknoten {lp_path}")

    return ("Offline", "Epson TM-T20II nicht über USB erkannt.")


def _open_printer(cfg: AgentConfig):
    vid = _parse_hex(cfg.usb_vendor_id, 0x04B8)
    pid = _parse_hex(cfg.usb_product_id, 0x0E15)
    lp_path = Path(cfg.usb_device_path)

    if HAS_PYUSB and HAS_ESCPOS and usb.core.find(idVendor=vid, idProduct=pid) is not None:
        return EscposUsb(vid, pid, timeout=4000)
    if HAS_ESCPOS and lp_path.exists():
        return EscposFile(str(lp_path))
    raise RuntimeError("Kein USB-Drucker verfügbar.")


def _format_pair(left: str, right: str, width: int) -> str:
    l = left.strip()
    r = right.strip()
    max_l = max(4, width - len(r) - 1)
    if len(l) > max_l:
        l = l[: max_l - 1] + "…"
    return l + " " * max(1, width - len(l) - len(r)) + r


def print_job(cfg: AgentConfig, job: dict[str, Any], document_bytes: bytes | None = None) -> None:
    """Führt einen PrintHub-Druckauftrag auf dem Epson TM-T20II aus."""
    payload = job.get("payload_json") or {}
    job_type = job.get("job_type", "text")
    copies = max(1, min(20, int(job.get("copies", 1))))
    width = 32 if cfg.paper_width_mm <= 58 else 48

    if cfg.cups_printer_name and job_type == "document" and document_bytes is not None:
        with tempfile.NamedTemporaryFile(suffix=".bin", delete=True) as tmp:
            tmp.write(document_bytes)
            tmp.flush()
            subprocess.run(
                ["lp", "-d", cfg.cups_printer_name, "-n", str(copies), tmp.name],
                check=True,
                timeout=20,
            )
        return

    printer = _open_printer(cfg)
    try:
        for _ in range(copies):
            printer.hw("INIT")
            # Druckenergie (Belegdichte) setzen
            d = max(0, min(4, cfg.print_density))
            printer._raw(bytes([0x1B, 0x37, 7 + d * 2, 80 + d * 25, 2]))

            if job_type == "test":
                printer.set(align="center", bold=True, double_height=True, double_width=True)
                printer.text("PrintHub Cloud\n")
                printer.set(align="center", bold=False, double_height=False, double_width=False)
                printer.text("Epson TM-T20II Agent-Testdruck\n")
                printer.text("-" * width + "\n")
                printer.text(datetime.now().strftime("%d.%m.%Y %H:%M:%S") + "\n")
                printer.qr("https://printhub.local", size=5)

            elif job_type == "text":
                align = payload.get("align", "left")
                size = payload.get("size", "normal")
                printer.set(
                    align=align if align in ("left", "center", "right") else "left",
                    bold=bool(payload.get("bold")),
                    underline=1 if payload.get("italic") else 0,
                    double_height=size in ("double_height", "large"),
                    double_width=size in ("double_width", "large"),
                )
                printer.text(str(payload.get("text", "")).strip() + "\n")
                if payload.get("divider"):
                    printer.set(align="left", bold=False, underline=0, double_height=False, double_width=False)
                    printer.text("-" * width + "\n")
                if payload.get("qr_text"):
                    printer.set(align="center")
                    printer.qr(str(payload["qr_text"]), size=5)

            elif job_type == "code":
                code_type = payload.get("code_type", "QR")
                value = str(payload.get("value", "")).strip()
                printer.set(align="center")
                if code_type == "QR":
                    printer.qr(value, size=6)
                elif code_type in ("EAN13", "EAN8", "CODE128", "CODE39"):
                    printer.barcode(value, code_type, width=2, height=64, pos="BELOW")

            elif job_type == "receipt":
                printer.set(align="center", bold=True, double_height=True, double_width=True)
                if payload.get("company_name"):
                    printer.text(str(payload["company_name"]) + "\n")
                printer.set(align="center", bold=False, double_height=False, double_width=False)
                if payload.get("heading"):
                    printer.text(str(payload["heading"]) + "\n")
                printer.set(align="left")
                printer.text("-" * width + "\n")
                subtotal = 0.0
                for item in payload.get("items", []):
                    qty = max(1, int(item.get("qty", 1)))
                    price = float(item.get("price", 0.0))
                    subtotal += qty * price
                    label = f"{qty}x {item.get('name', 'Artikel')}" if qty > 1 else str(item.get("name", "Artikel"))
                    printer.text(_format_pair(label, f"{qty * price:.2f} EUR", width) + "\n")
                printer.text("=" * width + "\n")
                printer.set(bold=True, double_height=True)
                printer.text(_format_pair("GESAMT", f"{subtotal:.2f} EUR", width) + "\n")
                printer.set(bold=False, double_height=False)
                if payload.get("qr_text"):
                    printer.set(align="center")
                    printer.qr(str(payload["qr_text"]), size=5)
                if payload.get("footer"):
                    printer.set(align="center")
                    printer.text(str(payload["footer"]) + "\n")

            elif job_type == "document" and document_bytes is not None:
                ext = str(payload.get("extension", ".png"))
                pages: list[Image.Image] = convert_document_to_raster_pages(
                    document_bytes, ext, cfg.paper_width_mm
                )
                for page_img in pages:
                    with tempfile.NamedTemporaryFile(suffix=".png", delete=True) as tmp:
                        page_img.save(tmp.name, format="PNG")
                        printer.set(align="center")
                        printer.image(tmp.name, impl="bitImageRaster")

            if cfg.auto_feed_lines > 0:
                printer.text("\n" * cfg.auto_feed_lines)
            if cfg.auto_cut:
                printer.cut()
    finally:
        printer.close()

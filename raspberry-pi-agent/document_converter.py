"""Sichere Dokumentkonvertierung in druckbare 1-Bit Thermodrucker-Rasterbilder."""

from __future__ import annotations

import io
import subprocess
import tempfile
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFont, ImageOps


def _fit_and_dither(img: Image.Image, max_width_px: int) -> Image.Image:
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
        bg.paste(img.convert("RGBA"), mask=img.convert("RGBA").split()[3])
        gray = bg.convert("L")
    else:
        gray = ImageOps.grayscale(img)

    if gray.width != max_width_px:
        ratio = max_width_px / float(gray.width)
        new_h = max(1, int(gray.height * ratio))
        gray = gray.resize((max_width_px, new_h), Image.Resampling.LANCZOS)
    return gray.convert("1")


def convert_document_to_raster_pages(
    content: bytes,
    extension: str,
    paper_width_mm: int = 80,
) -> list[Image.Image]:
    """
    Wandelt PDF, PNG, JPG, TXT, CSV, DOCX oder XLSX in skalierte 1-Bit-Bilder
    passend zur Druckbreite des Epson TM-T20II (576 px @ 80mm, 384 px @ 58mm) um.
    """
    max_px = 384 if paper_width_mm <= 58 else 576
    ext = extension.lower()

    if ext in (".png", ".jpg", ".jpeg"):
        img = Image.open(io.BytesIO(content))
        return [_fit_and_dither(img, max_px)]

    if ext in (".txt", ".csv"):
        text = content.decode("utf-8", errors="replace")
        lines = text.splitlines()[:200] or [""]
        font = ImageFont.load_default()
        line_h = 16
        height = max(40, len(lines) * line_h + 20)
        canvas = Image.new("L", (max_px, height), 255)
        draw = ImageDraw.Draw(canvas)
        for idx, line in enumerate(lines):
            draw.text((8, 10 + idx * line_h), line[:72], fill=0, font=font)
        return [canvas.convert("1")]

    if ext == ".pdf":
        pages: list[Image.Image] = []
        with fitz.open(stream=content, filetype="pdf") as doc:
            for page_idx in range(min(len(doc), 10)):
                page = doc[page_idx]
                zoom = max_px / max(1.0, page.rect.width)
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                pages.append(_fit_and_dither(img, max_px))
        return pages

    if ext in (".docx", ".xlsx"):
        # Kontrollierte Konvertierung via LibreOffice ohne Shell-Aufruf
        with tempfile.TemporaryDirectory(prefix="printhub_conv_") as tmp_dir:
            tmp_path = Path(tmp_dir)
            src_file = tmp_path / f"input{ext}"
            src_file.write_bytes(content)
            subprocess.run(
                [
                    "libreoffice",
                    "--headless",
                    "--norestore",
                    "--invisible",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    str(tmp_path),
                    str(src_file),
                ],
                check=True,
                timeout=45,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            pdf_file = tmp_path / "input.pdf"
            if not pdf_file.exists():
                raise RuntimeError("LibreOffice konnte kein PDF erzeugen.")
            return convert_document_to_raster_pages(pdf_file.read_bytes(), ".pdf", paper_width_mm)

    raise ValueError(f"Nicht unterstütztes Dateiformat: {ext}")

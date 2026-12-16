from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import time
from collections import defaultdict
from pathlib import Path
from typing import Iterable

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import HTTPException, Request

from .config import get_settings

# Argon2id Konfiguration gemäß OWASP-Empfehlungen
_argon2 = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=2,
    hash_len=32,
    salt_len=16,
)

# Prozessweiter Fallback nur für lokale Tests, falls SECRET_KEY nicht gesetzt ist
_EPHEMERAL_SECRET = secrets.token_hex(32)


def get_signing_secret() -> bytes:
    configured = get_settings().secret_key.strip()
    if configured:
        return configured.encode("utf-8")
    return _EPHEMERAL_SECRET.encode("utf-8")


def hash_password(password: str) -> str:
    return _argon2.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _argon2.verify(password_hash, password)
    except (VerifyMismatchError, ValueError):
        return False


def hash_token(raw_token: str) -> str:
    """SHA-256 HMAC-Hash für API-Keys, Geräte-Tokens und Pairing-Codes."""
    return hmac.new(get_signing_secret(), raw_token.encode("utf-8"), hashlib.sha256).hexdigest()


def generate_api_key() -> tuple[str, str, str]:
    """Erzeugt (klartext_key, prefix, key_hash). Klartext wird nur 1x angezeigt."""
    raw = f"ph_live_{secrets.token_urlsafe(32)}"
    return raw, raw[:14], hash_token(raw)


def generate_device_token() -> tuple[str, str]:
    raw = f"ph_dev_{secrets.token_urlsafe(32)}"
    return raw, hash_token(raw)


def generate_totp_secret() -> str:
    return pyotp.random_base32()


def verify_totp_code(secret: str, code: str) -> bool:
    clean = re.sub(r"\s+", "", code)
    if not re.match(r"^\d{6}$", clean):
        return False
    return pyotp.TOTP(secret).verify(clean, valid_window=1)


def get_client_ip(request: Request) -> str:
    """Liest die Client-IP unter Berücksichtigung von Cloudflare / Render Proxys."""
    settings = get_settings()
    if settings.cloudflare_proxied:
        cf_ip = request.headers.get("CF-Connecting-IP", "").strip()
        if cf_ip:
            return cf_ip
    forwarded = request.headers.get("X-Forwarded-For", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


# In-Memory Sliding-Window Rate Limiter (zusätzlich zu Cloudflare WAF)
_rate_buckets: dict[str, list[float]] = defaultdict(list)


def check_rate_limit(bucket_key: str, max_requests: int, window_seconds: int) -> None:
    now = time.monotonic()
    cutoff = now - window_seconds
    timestamps = [t for t in _rate_buckets[bucket_key] if t > cutoff]
    if len(timestamps) >= max_requests:
        raise HTTPException(
            status_code=429,
            detail="Zu viele Anfragen. Bitte warten Sie einen Moment.",
        )
    timestamps.append(now)
    _rate_buckets[bucket_key] = timestamps


ALLOWED_EXTENSIONS = {".pdf", ".txt", ".png", ".jpg", ".jpeg", ".csv", ".docx", ".xlsx"}
SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def sanitize_filename(filename: str) -> str:
    base = Path(filename).name
    cleaned = SAFE_FILENAME_RE.sub("_", base).strip("._")
    return (cleaned or "dokument")[:120]


def validate_upload(filename: str, content: bytes) -> tuple[str, str]:
    """
    Prüft Dateiendung, Dateigröße und Magic Bytes ohne Vertrauen auf Client-MIME-Typen.
    Gibt (safe_filename, detected_mime) zurück.
    """
    settings = get_settings()
    max_bytes = settings.max_upload_mb * 1024 * 1024
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="Die hochgeladene Datei ist leer.")
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Maximale Dateigröße von {settings.max_upload_mb} MB überschritten.",
        )

    safe_name = sanitize_filename(filename)
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"Dateityp {ext or '(unbekannt)'} nicht erlaubt.")

    # Magic-Byte-Prüfung
    if ext == ".pdf" and not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Ungültige PDF-Signatur.")
    if ext == ".png" and not content.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(status_code=400, detail="Ungültige PNG-Signatur.")
    if ext in (".jpg", ".jpeg") and not content.startswith(b"\xff\xd8\xff"):
        raise HTTPException(status_code=400, detail="Ungültige JPEG-Signatur.")
    if ext in (".docx", ".xlsx") and not content.startswith(b"PK\x03\x04"):
        raise HTTPException(status_code=400, detail="Ungültiges Office-ZIP-Format.")
    if ext in (".txt", ".csv"):
        try:
            content.decode("utf-8")
        except UnicodeDecodeError:
            try:
                content.decode("latin-1")
            except UnicodeDecodeError as exc:
                raise HTTPException(status_code=400, detail="Ungültige Textkodierung.") from exc

    mime_map = {
        ".pdf": "application/pdf",
        ".txt": "text/plain",
        ".csv": "text/csv",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }
    return safe_name, mime_map[ext]


def verify_csrf(expected_token: str, provided_token: str | None) -> None:
    if not provided_token or not hmac.compare_digest(expected_token, provided_token):
        raise HTTPException(status_code=403, detail="Ungültiges oder fehlendes CSRF-Token.")

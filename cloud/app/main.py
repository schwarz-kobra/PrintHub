from __future__ import annotations

import json
import secrets
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pyotp
from fastapi import Depends, FastAPI, File, Header, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response as RawResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field

from .config import get_settings
from .database import get_conn, run_migrations
from .security import (
    check_rate_limit,
    generate_api_key,
    generate_device_token,
    generate_totp_secret,
    get_client_ip,
    hash_password,
    hash_token,
    verify_csrf,
    verify_password,
    verify_totp_code,
    validate_upload,
)
from .storage import generate_storage_key, get_storage

BASE_DIR = Path(__file__).resolve().parent
templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))


def seed_default_templates() -> None:
    defaults = [
        (
            "Inventarbeleg Standard",
            "Inventarbeleg",
            "Kompakter Lager- und Entnahmebeleg für das Inventarsystem",
            {
                "header": "LAGER & INVENTAR",
                "companyName": "PrintHub Lagerbestand",
                "paperWidthMm": 80,
                "items": [
                    {"name": "Thermopapierrolle 80mm", "qty": 4, "price": 2.9},
                    {"name": "Barcodescanner USB", "qty": 1, "price": 49.0},
                ],
                "qrValue": "INV-2026-0042",
                "barcodeType": "code128",
                "barcodeValue": "INV20260042",
                "footer": "Geprüft und verbucht.",
                "showDate": True,
                "autoCut": True,
            },
        ),
        (
            "Verkaufsbeleg Kasse",
            "Verkaufsbeleg",
            "Kassenbon mit Einzelpreisen, Zwischensumme und QR-Belegnummer",
            {
                "header": "KASSENBELEG",
                "companyName": "PrintHub Store",
                "paperWidthMm": 80,
                "items": [
                    {"name": "Artikel Beispiel A", "qty": 2, "price": 12.5},
                    {"name": "Artikel Beispiel B", "qty": 1, "price": 19.9},
                ],
                "qrValue": "BON-2026-1001",
                "barcodeType": "ean13",
                "barcodeValue": "4006381333931",
                "footer": "Vielen Dank für Ihren Einkauf!",
                "showDate": True,
                "autoCut": True,
            },
        ),
        (
            "Lieferschein Kompakt",
            "Lieferschein",
            "Schmaler Versand- und Packbeleg mit Bestellreferenz",
            {
                "header": "LIEFERSCHEIN",
                "companyName": "PrintHub Versand",
                "paperWidthMm": 80,
                "items": [
                    {"name": "Position #1", "qty": 3, "price": 0.0},
                    {"name": "Position #2", "qty": 1, "price": 0.0},
                ],
                "qrValue": "LS-2026-8801",
                "barcodeType": "code128",
                "barcodeValue": "LS20268801",
                "footer": "Ware vollständig verpackt.",
                "showDate": True,
                "autoCut": True,
            },
        ),
    ]
    with get_conn() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM print_templates").fetchone()["c"]
        if cnt == 0:
            for name, category, desc, layout in defaults:
                conn.execute(
                    """
                    INSERT INTO print_templates (name, category, description, layout_json)
                    VALUES (%s, %s, %s, %s::jsonb)
                    """,
                    (name, category, desc, json.dumps(layout, ensure_ascii=False)),
                )
            conn.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    run_migrations()
    seed_default_templates()
    yield


app = FastAPI(
    title="PrintHub Cloud API",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    lifespan=lifespan,
)

settings = get_settings()
allowed_origins = [o.strip() for o in settings.allowed_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "Idempotency-Key"],
)
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response: Response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; "
        "connect-src 'self'; "
        "frame-ancestors 'none'; "
        "base-uri 'self'"
    )
    if get_settings().app_env == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


# ---------------------------------------------------------------------------
# Audit Logging & Auth Dependencies
# ---------------------------------------------------------------------------

def write_audit(
    conn,
    actor_type: str,
    actor_id: str,
    action: str,
    target_type: str = "",
    target_id: str = "",
    ip_address: str = "",
    details: dict[str, Any] | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, ip_address, details_json)
        VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb)
        """,
        (
            actor_type,
            str(actor_id),
            action,
            target_type,
            str(target_id),
            ip_address,
            json.dumps(details or {}, ensure_ascii=False),
        ),
    )


def get_current_user(request: Request) -> dict[str, Any]:
    session_id = request.cookies.get("ph_session", "")
    if not session_id:
        raise HTTPException(status_code=401, detail="Nicht angemeldet.")
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT s.id AS session_id, s.csrf_token, s.expires_at, s.revoked,
                   u.id AS user_id, u.email, u.display_name, u.role, u.totp_enabled, u.is_active
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.id = %s
            """,
            (session_id,),
        ).fetchone()
    if not row or row["revoked"] or not row["is_active"]:
        raise HTTPException(status_code=401, detail="Sitzung ungültig oder widerrufen.")
    if row["expires_at"] < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Sitzung abgelaufen.")

    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        verify_csrf(row["csrf_token"], request.headers.get("X-CSRF-Token"))
    return row


def get_print_actor(
    request: Request,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    """Erlaubt Authentifizierung per Web-Session (+CSRF) ODER per API-Key (Bearer)."""
    if authorization and authorization.startswith("Bearer "):
        raw_key = authorization[7:].strip()
        key_hash = hash_token(raw_key)
        with get_conn() as conn:
            key_row = conn.execute(
                "SELECT id, name, scopes, is_active FROM api_keys WHERE key_hash = %s",
                (key_hash,),
            ).fetchone()
            if not key_row or not key_row["is_active"]:
                raise HTTPException(status_code=401, detail="Ungültiger oder deaktivierter API-Key.")
            conn.execute("UPDATE api_keys SET last_used_at = NOW() WHERE id = %s", (key_row["id"],))
            conn.commit()
        return {"actor_type": "api_key", "actor_id": key_row["id"], "scopes": key_row["scopes"]}

    user = get_current_user(request)
    return {
        "actor_type": "user",
        "actor_id": user["user_id"],
        "scopes": ["print:read", "print:write", "print:cancel"],
    }


def require_scope(actor: dict[str, Any], scope: str) -> None:
    if scope not in actor.get("scopes", []):
        raise HTTPException(status_code=403, detail=f"Fehlende API-Berechtigung: {scope}")


def get_agent_device(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Geräte-Token fehlt.")
    raw_token = authorization[7:].strip()
    token_hash = hash_token(raw_token)
    with get_conn() as conn:
        device = conn.execute(
            "SELECT id, name, device_uid, is_paired, is_active FROM devices WHERE token_hash = %s",
            (token_hash,),
        ).fetchone()
    if not device or not device["is_active"]:
        raise HTTPException(status_code=401, detail="Geräte-Token ungültig oder Gerät deaktiviert.")
    return device


# ---------------------------------------------------------------------------
# Health Check & Web UI Entry
# ---------------------------------------------------------------------------

@app.get("/healthz")
def healthz():
    try:
        with get_conn() as conn:
            conn.execute("SELECT 1").fetchone()
        return {"status": "ok", "database": "connected"}
    except Exception as exc:
        return JSONResponse({"status": "error", "detail": str(exc)}, status_code=503)


@app.get("/", response_class=HTMLResponse)
def index_page(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})


# ---------------------------------------------------------------------------
# Auth & Security Endpoints
# ---------------------------------------------------------------------------

class SetupBody(BaseModel):
    email: str = Field(min_length=4, max_length=160)
    display_name: str = Field(min_length=2, max_length=80)
    password: str = Field(min_length=10, max_length=128)


class LoginBody(BaseModel):
    email: str = Field(min_length=3, max_length=160)
    password: str = Field(min_length=1, max_length=128)
    totp_code: str = Field(default="", max_length=12)


@app.get("/api/auth/status")
def auth_status(request: Request):
    with get_conn() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
    user = None
    csrf_token = ""
    session_id = request.cookies.get("ph_session", "")
    if session_id:
        with get_conn() as conn:
            row = conn.execute(
                """
                SELECT s.csrf_token, s.expires_at, s.revoked,
                       u.id, u.email, u.display_name, u.role, u.totp_enabled, u.is_active
                FROM sessions s JOIN users u ON u.id = s.user_id
                WHERE s.id = %s
                """,
                (session_id,),
            ).fetchone()
        if row and not row["revoked"] and row["is_active"] and row["expires_at"] > datetime.now(timezone.utc):
            user = {
                "id": row["id"],
                "email": row["email"],
                "display_name": row["display_name"],
                "role": row["role"],
                "totp_enabled": row["totp_enabled"],
            }
            csrf_token = row["csrf_token"]
    return {"configured": cnt > 0, "authenticated": user is not None, "user": user, "csrf_token": csrf_token}


@app.post("/api/auth/setup")
def auth_setup(body: SetupBody, request: Request, response: Response):
    ip = get_client_ip(request)
    check_rate_limit(f"setup:{ip}", 5, 300)
    with get_conn() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
        if cnt > 0:
            raise HTTPException(status_code=409, detail="Administrator wurde bereits eingerichtet.")
        pw_hash = hash_password(body.password)
        user = conn.execute(
            """
            INSERT INTO users (email, display_name, password_hash, role)
            VALUES (%s, %s, %s, 'admin') RETURNING id, email, display_name, role
            """,
            (body.email.strip().lower(), body.display_name.strip(), pw_hash),
        ).fetchone()
        session_id = secrets.token_urlsafe(32)
        csrf_token = secrets.token_urlsafe(24)
        expires_at = datetime.now(timezone.utc) + timedelta(hours=12)
        conn.execute(
            """
            INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (session_id, user["id"], csrf_token, ip, request.headers.get("User-Agent", "")[:200], expires_at),
        )
        write_audit(conn, "user", str(user["id"]), "admin_setup", "user", str(user["id"]), ip)
        conn.commit()

    response.set_cookie(
        "ph_session",
        session_id,
        httponly=True,
        secure=get_settings().app_env == "production",
        samesite="lax",
        max_age=43200,
    )
    return {"user": user, "csrf_token": csrf_token}


@app.post("/api/auth/login")
def auth_login(body: LoginBody, request: Request, response: Response):
    ip = get_client_ip(request)
    check_rate_limit(f"login:{ip}", 15, 300)

    with get_conn() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE email = %s",
            (body.email.strip().lower(),),
        ).fetchone()
        if not user or not user["is_active"]:
            raise HTTPException(status_code=401, detail="E-Mail oder Passwort ungültig.")

        if user["locked_until"] and user["locked_until"] > datetime.now(timezone.utc):
            raise HTTPException(
                status_code=423,
                detail="Konto vorübergehend wegen zu vieler Fehlversuche gesperrt.",
            )

        if not verify_password(body.password, user["password_hash"]):
            attempts = user["failed_login_attempts"] + 1
            locked_until = (
                datetime.now(timezone.utc) + timedelta(minutes=15) if attempts >= 5 else None
            )
            conn.execute(
                "UPDATE users SET failed_login_attempts = %s, locked_until = %s WHERE id = %s",
                (attempts, locked_until, user["id"]),
            )
            write_audit(conn, "user", str(user["id"]), "login_failed", "user", str(user["id"]), ip)
            conn.commit()
            raise HTTPException(status_code=401, detail="E-Mail oder Passwort ungültig.")

        if user["totp_enabled"]:
            if not body.totp_code:
                return JSONResponse(
                    {"requires_totp": True, "detail": "2FA-Code erforderlich."},
                    status_code=401,
                )
            if not user["totp_secret"] or not verify_totp_code(user["totp_secret"], body.totp_code):
                raise HTTPException(status_code=401, detail="Ungültiger 2FA-Code.")

        session_id = secrets.token_urlsafe(32)
        csrf_token = secrets.token_urlsafe(24)
        expires_at = datetime.now(timezone.utc) + timedelta(hours=12)
        conn.execute(
            "UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = %s",
            (user["id"],),
        )
        conn.execute(
            """
            INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (session_id, user["id"], csrf_token, ip, request.headers.get("User-Agent", "")[:200], expires_at),
        )
        write_audit(conn, "user", str(user["id"]), "login_success", "user", str(user["id"]), ip)
        conn.commit()

    response.set_cookie(
        "ph_session",
        session_id,
        httponly=True,
        secure=get_settings().app_env == "production",
        samesite="lax",
        max_age=43200,
    )
    return {
        "user": {
            "id": user["id"],
            "email": user["email"],
            "display_name": user["display_name"],
            "role": user["role"],
            "totp_enabled": user["totp_enabled"],
        },
        "csrf_token": csrf_token,
    }


@app.post("/api/auth/logout")
def auth_logout(request: Request, response: Response, user=Depends(get_current_user)):
    with get_conn() as conn:
        conn.execute("UPDATE sessions SET revoked = TRUE WHERE id = %s", (user["session_id"],))
        write_audit(conn, "user", str(user["user_id"]), "logout", "session", user["session_id"], get_client_ip(request))
        conn.commit()
    response.delete_cookie("ph_session")
    return {"ok": True}


@app.post("/api/auth/2fa/setup")
def totp_setup(user=Depends(get_current_user)):
    secret = generate_totp_secret()
    uri = pyotp.TOTP(secret).provisioning_uri(name=user["email"], issuer_name="PrintHub")
    with get_conn() as conn:
        conn.execute("UPDATE users SET totp_secret = %s WHERE id = %s", (secret, user["user_id"]))
        conn.commit()
    return {"secret": secret, "otpauth_uri": uri}


class TotpVerifyBody(BaseModel):
    code: str = Field(min_length=6, max_length=12)


@app.post("/api/auth/2fa/enable")
def totp_enable(body: TotpVerifyBody, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("SELECT totp_secret FROM users WHERE id = %s", (user["user_id"],)).fetchone()
        if not row or not row["totp_secret"] or not verify_totp_code(row["totp_secret"], body.code):
            raise HTTPException(status_code=400, detail="Ungültiger 2FA-Bestätigungscode.")
        conn.execute("UPDATE users SET totp_enabled = TRUE WHERE id = %s", (user["user_id"],))
        write_audit(conn, "user", str(user["user_id"]), "totp_enabled", "user", str(user["user_id"]), get_client_ip(request))
        conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Print Jobs REST API v1 (Web UI & Externes Inventarsystem)
# ---------------------------------------------------------------------------

class PrintJobCreate(BaseModel):
    job_type: str = Field(pattern="^(text|receipt|document|code|test)$")
    title: str = Field(min_length=1, max_length=160)
    printer_id: int | None = None
    document_id: int | None = None
    external_reference_id: str | None = Field(default=None, max_length=120)
    priority: int = Field(default=5, ge=1, le=10)
    copies: int = Field(default=1, ge=1, le=20)
    payload: dict[str, Any] = Field(default_factory=dict)


@app.post("/api/v1/print/jobs")
def create_print_job(
    body: PrintJobCreate,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor=Depends(get_print_actor),
):
    require_scope(actor, "print:write")
    ip = get_client_ip(request)
    check_rate_limit(f"print:{actor['actor_type']}:{actor['actor_id']}", 60, 60)

    with get_conn() as conn:
        if idempotency_key:
            existing = conn.execute(
                "SELECT * FROM print_jobs WHERE idempotency_key = %s",
                (idempotency_key.strip()[:120],),
            ).fetchone()
            if existing:
                return {"job": existing, "idempotent_replay": True}

        printer_row = None
        if body.printer_id:
            printer_row = conn.execute("SELECT * FROM printers WHERE id = %s", (body.printer_id,)).fetchone()
        else:
            printer_row = conn.execute("SELECT * FROM printers ORDER BY id ASC LIMIT 1").fetchone()

        job_uid = f"job_{uuid.uuid4().hex[:16]}"
        source = "api" if actor["actor_type"] == "api_key" else "web"
        row = conn.execute(
            """
            INSERT INTO print_jobs (
                job_uid, printer_id, device_id, document_id, api_key_id, created_by,
                external_reference_id, idempotency_key, source, job_type, title,
                status, priority, copies, payload_json
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'Wartend', %s, %s, %s::jsonb)
            RETURNING *
            """,
            (
                job_uid,
                printer_row["id"] if printer_row else None,
                printer_row["device_id"] if printer_row else None,
                body.document_id,
                actor["actor_id"] if actor["actor_type"] == "api_key" else None,
                actor["actor_id"] if actor["actor_type"] == "user" else None,
                body.external_reference_id,
                idempotency_key.strip()[:120] if idempotency_key else None,
                source,
                body.job_type,
                body.title,
                body.priority,
                body.copies,
                json.dumps(body.payload, ensure_ascii=False),
            ),
        ).fetchone()
        write_audit(conn, actor["actor_type"], str(actor["actor_id"]), "job_created", "print_job", job_uid, ip)
        conn.commit()
    return {"job": row, "idempotent_replay": False}


@app.get("/api/v1/print/jobs")
def list_print_jobs(status: str | None = None, limit: int = 100, actor=Depends(get_print_actor)):
    require_scope(actor, "print:read")
    safe_limit = max(1, min(250, limit))
    with get_conn() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM print_jobs WHERE status = %s ORDER BY created_at DESC LIMIT %s",
                (status, safe_limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM print_jobs ORDER BY created_at DESC LIMIT %s",
                (safe_limit,),
            ).fetchall()
    return {"jobs": rows}


@app.get("/api/v1/print/jobs/{job_id}")
def get_print_job(job_id: str, actor=Depends(get_print_actor)):
    require_scope(actor, "print:read")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM print_jobs WHERE job_uid = %s OR id::text = %s",
            (job_id, job_id),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Druckauftrag nicht gefunden.")
    return {"job": row}


@app.post("/api/v1/print/jobs/{job_id}/cancel")
def cancel_print_job(job_id: str, request: Request, actor=Depends(get_print_actor)):
    require_scope(actor, "print:cancel")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM print_jobs WHERE job_uid = %s OR id::text = %s",
            (job_id, job_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Druckauftrag nicht gefunden.")
        if row["status"] not in ("Wartend", "Wird verarbeitet"):
            raise HTTPException(status_code=409, detail=f"Auftrag im Status '{row['status']}' kann nicht abgebrochen werden.")
        updated = conn.execute(
            "UPDATE print_jobs SET status = 'Abgebrochen', updated_at = NOW() WHERE id = %s RETURNING *",
            (row["id"],),
        ).fetchone()
        write_audit(conn, actor["actor_type"], str(actor["actor_id"]), "job_cancelled", "print_job", row["job_uid"], get_client_ip(request))
        conn.commit()
    return {"job": updated}


@app.post("/api/v1/print/jobs/{job_id}/retry")
def retry_print_job(job_id: str, request: Request, actor=Depends(get_print_actor)):
    require_scope(actor, "print:write")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM print_jobs WHERE job_uid = %s OR id::text = %s",
            (job_id, job_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Druckauftrag nicht gefunden.")
        if row["status"] == "Unklar":
            raise HTTPException(
                status_code=409,
                detail="Status ist 'Unklar' (möglicher Teildruck). Bitte zuerst manuell prüfen.",
            )
        new_uid = f"job_{uuid.uuid4().hex[:16]}"
        created = conn.execute(
            """
            INSERT INTO print_jobs (
                job_uid, printer_id, device_id, document_id, created_by,
                external_reference_id, source, job_type, title, status, priority, copies, payload_json
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'Wartend', %s, %s, %s)
            RETURNING *
            """,
            (
                new_uid,
                row["printer_id"],
                row["device_id"],
                row["document_id"],
                actor["actor_id"] if actor["actor_type"] == "user" else None,
                row["external_reference_id"],
                row["source"],
                row["job_type"],
                f"{row['title']} (Wiederholung)",
                row["priority"],
                row["copies"],
                json.dumps(row["payload_json"], ensure_ascii=False),
            ),
        ).fetchone()
        write_audit(conn, actor["actor_type"], str(actor["actor_id"]), "job_retried", "print_job", new_uid, get_client_ip(request))
        conn.commit()
    return {"job": created}


# ---------------------------------------------------------------------------
# Raspberry Pi Agent Outbound Polling Endpoints
# ---------------------------------------------------------------------------

class AgentPairBody(BaseModel):
    pairing_code: str = Field(min_length=6, max_length=64)
    device_name: str = Field(min_length=2, max_length=80)
    local_ip: str = Field(default="", max_length=64)
    firmware_version: str = Field(default="1.0.0", max_length=32)


@app.post("/api/v1/agent/pair")
def agent_pair(body: AgentPairBody, request: Request):
    ip = get_client_ip(request)
    check_rate_limit(f"pair:{ip}", 10, 300)
    code_hash = hash_token(body.pairing_code.strip())
    raw_device_token, device_token_hash = generate_device_token()

    with get_conn() as conn:
        dev = conn.execute(
            """
            SELECT * FROM devices
            WHERE pairing_code_hash = %s AND is_paired = FALSE AND pairing_expires_at > NOW()
            """,
            (code_hash,),
        ).fetchone()
        if not dev:
            raise HTTPException(status_code=401, detail="Kopplungscode ungültig oder abgelaufen.")

        conn.execute(
            """
            UPDATE devices
            SET name = %s, token_hash = %s, is_paired = TRUE, pairing_code_hash = NULL,
                status = 'Online', local_ip = %s, firmware_version = %s, last_seen_at = NOW()
            WHERE id = %s
            """,
            (body.device_name.strip(), device_token_hash, body.local_ip, body.firmware_version, dev["id"]),
        )
        write_audit(conn, "device", str(dev["id"]), "device_paired", "device", str(dev["id"]), ip)
        conn.commit()
    return {"device_uid": dev["device_uid"], "device_token": raw_device_token}


class HeartbeatBody(BaseModel):
    local_ip: str = ""
    printer_status: str = Field(default="Online", pattern="^(Online|Offline|Fehler|Papierende)$")
    printer_detail: str = Field(default="", max_length=200)
    paper_width_mm: int = Field(default=80)


@app.post("/api/v1/agent/heartbeat")
def agent_heartbeat(body: HeartbeatBody, device=Depends(get_agent_device)):
    with get_conn() as conn:
        conn.execute(
            "UPDATE devices SET status = 'Online', local_ip = %s, last_seen_at = NOW() WHERE id = %s",
            (body.local_ip[:64], device["id"]),
        )
        conn.execute(
            """
            UPDATE printers SET status = %s, status_detail = %s, updated_at = NOW()
            WHERE device_id = %s
            """,
            (body.printer_status, body.printer_detail, device["id"]),
        )
        # Druckaufträge, die länger als 3 Minuten auf 'Wird gedruckt' stehen, als 'Unklar' markieren
        conn.execute(
            """
            UPDATE print_jobs
            SET status = 'Unklar',
                unclear_reason = 'Verbindung während des Druckvorgangs unterbrochen; Status unklar.',
                updated_at = NOW()
            WHERE device_id = %s
              AND status = 'Wird gedruckt'
              AND claimed_at < NOW() - INTERVAL '3 minutes'
            """,
            (device["id"],),
        )
        printer = conn.execute(
            "SELECT paper_width_mm, print_density, auto_feed_lines, auto_cut FROM printers WHERE device_id = %s LIMIT 1",
            (device["id"],),
        ).fetchone()
        conn.commit()
    return {"ok": True, "printer_config": printer}


@app.get("/api/v1/agent/jobs/next")
def agent_next_job(device=Depends(get_agent_device)):
    with get_conn() as conn:
        with conn.transaction():
            job = conn.execute(
                """
                SELECT * FROM print_jobs
                WHERE status = 'Wartend' AND (device_id IS NULL OR device_id = %s)
                ORDER BY priority DESC, created_at ASC
                FOR UPDATE SKIP LOCKED
                LIMIT 1
                """,
                (device["id"],),
            ).fetchone()
            if not job:
                return {"job": None}
            updated = conn.execute(
                """
                UPDATE print_jobs
                SET status = 'Wird verarbeitet', device_id = %s, claimed_at = NOW(), updated_at = NOW()
                WHERE id = %s RETURNING *
                """,
                (device["id"], job["id"]),
            ).fetchone()
    return {"job": updated}


class AgentAckBody(BaseModel):
    status: str = Field(pattern="^(Wird gedruckt|Erfolgreich|Fehlgeschlagen|Unklar)$")
    error_message: str = Field(default="", max_length=400)
    unclear_reason: str = Field(default="", max_length=400)


@app.post("/api/v1/agent/jobs/{job_uid}/ack")
def agent_ack_job(job_uid: str, body: AgentAckBody, device=Depends(get_agent_device)):
    with get_conn() as conn:
        completed_sql = ", completed_at = NOW()" if body.status in ("Erfolgreich", "Fehlgeschlagen", "Unklar") else ""
        row = conn.execute(
            f"""
            UPDATE print_jobs
            SET status = %s, error_message = %s, unclear_reason = %s, updated_at = NOW() {completed_sql}
            WHERE job_uid = %s AND device_id = %s
            RETURNING *
            """,
            (body.status, body.error_message, body.unclear_reason, job_uid, device["id"]),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Auftrag nicht gefunden.")
        conn.commit()
    return {"job": row}


@app.get("/api/v1/agent/documents/{doc_id}")
def agent_download_document(doc_id: int, _device=Depends(get_agent_device)):
    with get_conn() as conn:
        doc = conn.execute("SELECT * FROM uploaded_documents WHERE id = %s", (doc_id,)).fetchone()
    if not doc:
        raise HTTPException(status_code=404, detail="Dokument nicht gefunden.")
    data = get_storage().get_object(doc["stored_key"])
    return RawResponse(content=data, media_type=doc["mime_type"])


# ---------------------------------------------------------------------------
# API-Keys, Geräte, Vorlagen, Dokumente & Dashboard
# ---------------------------------------------------------------------------

class ApiKeyCreateBody(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    scopes: list[str] = Field(default_factory=lambda: ["print:write", "print:read"])


@app.get("/api/v1/keys")
def list_api_keys(_user=Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, name, key_prefix, scopes, is_active, last_used_at, created_at FROM api_keys ORDER BY created_at DESC"
        ).fetchall()
    return {"keys": rows}


@app.post("/api/v1/keys")
def create_api_key(body: ApiKeyCreateBody, request: Request, user=Depends(get_current_user)):
    valid_scopes = {"print:write", "print:read", "print:cancel"}
    scopes = [s for s in body.scopes if s in valid_scopes] or ["print:read"]
    raw_key, prefix, key_hash = generate_api_key()
    with get_conn() as conn:
        row = conn.execute(
            """
            INSERT INTO api_keys (name, key_prefix, key_hash, scopes, created_by)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING id, name, key_prefix, scopes, is_active, created_at
            """,
            (body.name.strip(), prefix, key_hash, scopes, user["user_id"]),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "api_key_created", "api_key", str(row["id"]), get_client_ip(request))
        conn.commit()
    return {"key": row, "secret": raw_key}


@app.post("/api/v1/keys/{key_id}/toggle")
def toggle_api_key(key_id: int, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute(
            "UPDATE api_keys SET is_active = NOT is_active WHERE id = %s RETURNING id, is_active",
            (key_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="API-Key nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "api_key_toggled", "api_key", str(key_id), get_client_ip(request))
        conn.commit()
    return row


@app.post("/api/v1/documents")
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    user=Depends(get_current_user),
):
    content = await file.read()
    safe_name, mime = validate_upload(file.filename or "dokument", content)
    ext = Path(safe_name).suffix.lower()
    key, checksum = generate_storage_key(ext, content)
    storage = get_storage()
    storage.put_object(key, content, mime)

    with get_conn() as conn:
        row = conn.execute(
            """
            INSERT INTO uploaded_documents (
                original_filename, stored_key, mime_type, extension, size_bytes,
                sha256_checksum, storage_backend, uploaded_by
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                safe_name,
                key,
                mime,
                ext,
                len(content),
                checksum,
                get_settings().storage_backend,
                user["user_id"],
            ),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "document_uploaded", "document", str(row["id"]), get_client_ip(request))
        conn.commit()
    return {"document": row}


@app.get("/api/v1/documents")
def list_documents(_user=Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM uploaded_documents ORDER BY created_at DESC").fetchall()
    return {"documents": rows}


@app.delete("/api/v1/documents/{doc_id}")
def delete_document(doc_id: int, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("DELETE FROM uploaded_documents WHERE id = %s RETURNING stored_key", (doc_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Dokument nicht gefunden.")
        get_storage().delete_object(row["stored_key"])
        write_audit(conn, "user", str(user["user_id"]), "document_deleted", "document", str(doc_id), get_client_ip(request))
        conn.commit()
    return {"ok": True}


@app.post("/api/v1/print/jobs/{job_id}/resolve")
def resolve_unclear_job(
    job_id: str,
    body: dict[str, Any],
    request: Request,
    actor=Depends(get_print_actor),
):
    require_scope(actor, "print:write")
    resolution = str(body.get("status", "")).strip()
    if resolution not in ("Erfolgreich", "Fehlgeschlagen"):
        raise HTTPException(status_code=400, detail="Zielstatus muss 'Erfolgreich' oder 'Fehlgeschlagen' sein.")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM print_jobs WHERE job_uid = %s OR id::text = %s",
            (job_id, job_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Druckauftrag nicht gefunden.")
        if row["status"] != "Unklar":
            raise HTTPException(status_code=409, detail="Nur Aufträge mit Status 'Unklar' können geklärt werden.")
        updated = conn.execute(
            """
            UPDATE print_jobs
            SET status = %s, unclear_reason = '', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
            WHERE id = %s RETURNING *
            """,
            (resolution, row["id"]),
        ).fetchone()
        write_audit(
            conn,
            actor["actor_type"],
            str(actor["actor_id"]),
            "job_unclear_resolved",
            "print_job",
            row["job_uid"],
            get_client_ip(request),
            {"resolved_to": resolution},
        )
        conn.commit()
    return {"job": updated}


@app.get("/api/v1/dashboard")
def get_dashboard(_user=Depends(get_current_user)):
    with get_conn() as conn:
        counts_rows = conn.execute(
            "SELECT status, COUNT(*) AS cnt FROM print_jobs GROUP BY status"
        ).fetchall()
        counts = {r["status"]: r["cnt"] for r in counts_rows}
        devices = conn.execute(
            """
            SELECT id, name, device_uid, is_paired, is_active, status, firmware_version, local_ip, last_seen_at, created_at
            FROM devices ORDER BY created_at DESC
            """
        ).fetchall()
        printers = conn.execute(
            """
            SELECT p.*, d.name AS device_name, d.last_seen_at
            FROM printers p
            JOIN devices d ON d.id = p.device_id
            ORDER BY p.id ASC
            """
        ).fetchall()
        recent_jobs = conn.execute(
            "SELECT * FROM print_jobs ORDER BY created_at DESC LIMIT 12"
        ).fetchall()
        recent_audits = conn.execute(
            "SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 12"
        ).fetchall()
    return {
        "counts": {
            "total": sum(counts.values()),
            "wartend": counts.get("Wartend", 0),
            "aktiv": counts.get("Wird verarbeitet", 0) + counts.get("Wird gedruckt", 0),
            "erfolgreich": counts.get("Erfolgreich", 0),
            "fehlgeschlagen": counts.get("Fehlgeschlagen", 0),
            "abgebrochen": counts.get("Abgebrochen", 0),
            "unklar": counts.get("Unklar", 0),
        },
        "devices": devices,
        "printers": printers,
        "recent_jobs": recent_jobs,
        "recent_audits": recent_audits,
    }


class PairingCreateBody(BaseModel):
    name: str = Field(default="Raspberry Pi 4B", min_length=2, max_length=80)
    printer_name: str = Field(default="Epson TM-T20II", min_length=2, max_length=80)
    paper_width_mm: int = Field(default=80)


@app.get("/api/v1/devices")
def list_devices(_user=Depends(get_current_user)):
    with get_conn() as conn:
        devices = conn.execute(
            """
            SELECT id, name, device_uid, is_paired, is_active, status, firmware_version, local_ip, last_seen_at, pairing_expires_at, created_at
            FROM devices ORDER BY created_at DESC
            """
        ).fetchall()
        printers = conn.execute("SELECT * FROM printers ORDER BY id ASC").fetchall()
    return {"devices": devices, "printers": printers}


@app.post("/api/v1/devices/pairing")
def create_device_pairing(body: PairingCreateBody, request: Request, user=Depends(get_current_user)):
    pairing_code = f"PH-{secrets.token_hex(4).upper()}"
    code_hash = hash_token(pairing_code)
    device_uid = f"pi_{uuid.uuid4().hex[:12]}"
    placeholder_hash = hash_token(f"pending_{uuid.uuid4().hex}")
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
    paper_width = 58 if body.paper_width_mm == 58 else 80

    with get_conn() as conn:
        dev = conn.execute(
            """
            INSERT INTO devices (name, device_uid, token_hash, pairing_code_hash, pairing_expires_at, is_paired, status)
            VALUES (%s, %s, %s, %s, %s, FALSE, 'Offline')
            RETURNING id, name, device_uid, is_paired, is_active, status, pairing_expires_at, created_at
            """,
            (body.name.strip(), device_uid, placeholder_hash, code_hash, expires_at),
        ).fetchone()
        printer = conn.execute(
            """
            INSERT INTO printers (device_id, name, model, interface_type, paper_width_mm, status)
            VALUES (%s, %s, 'Epson TM-T20II', 'USB', %s, 'Offline')
            RETURNING *
            """,
            (dev["id"], body.printer_name.strip(), paper_width),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "device_pairing_created", "device", str(dev["id"]), get_client_ip(request))
        conn.commit()
    return {"device": dev, "printer": printer, "pairing_code": pairing_code}


@app.patch("/api/v1/devices/{device_id}")
def update_device(device_id: int, body: dict[str, Any], request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        dev = conn.execute("SELECT * FROM devices WHERE id = %s", (device_id,)).fetchone()
        if not dev:
            raise HTTPException(status_code=404, detail="Gerät nicht gefunden.")
        name = str(body.get("name", dev["name"])).strip()[:80] or dev["name"]
        is_active = bool(body.get("is_active", dev["is_active"]))
        status = dev["status"] if is_active else "Deaktiviert"
        updated = conn.execute(
            """
            UPDATE devices SET name = %s, is_active = %s, status = %s
            WHERE id = %s
            RETURNING id, name, device_uid, is_paired, is_active, status, firmware_version, local_ip, last_seen_at
            """,
            (name, is_active, status, device_id),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "device_updated", "device", str(device_id), get_client_ip(request))
        conn.commit()
    return {"device": updated}


@app.post("/api/v1/devices/{device_id}/rotate-token")
def rotate_device_token(device_id: int, request: Request, user=Depends(get_current_user)):
    raw_token, token_hash = generate_device_token()
    with get_conn() as conn:
        row = conn.execute(
            "UPDATE devices SET token_hash = %s, is_paired = TRUE WHERE id = %s RETURNING id, device_uid, name",
            (token_hash, device_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Gerät nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "device_token_rotated", "device", str(device_id), get_client_ip(request))
        conn.commit()
    return {"device": row, "device_token": raw_token}


@app.delete("/api/v1/devices/{device_id}")
def delete_device(device_id: int, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("DELETE FROM devices WHERE id = %s RETURNING id", (device_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Gerät nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "device_deleted", "device", str(device_id), get_client_ip(request))
        conn.commit()
    return {"ok": True}


class PrinterPatchBody(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    interface_type: str | None = Field(default=None, pattern="^(USB|CUPS)$")
    paper_width_mm: int | None = None
    print_density: int | None = Field(default=None, ge=0, le=4)
    auto_feed_lines: int | None = Field(default=None, ge=0, le=10)
    auto_cut: bool | None = None


@app.patch("/api/v1/printers/{printer_id}")
def update_printer(printer_id: int, body: PrinterPatchBody, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        cur = conn.execute("SELECT * FROM printers WHERE id = %s", (printer_id,)).fetchone()
        if not cur:
            raise HTTPException(status_code=404, detail="Drucker nicht gefunden.")
        paper_width = cur["paper_width_mm"]
        if body.paper_width_mm in (58, 80):
            paper_width = body.paper_width_mm
        updated = conn.execute(
            """
            UPDATE printers
            SET name = %s, interface_type = %s, paper_width_mm = %s,
                print_density = %s, auto_feed_lines = %s, auto_cut = %s, updated_at = NOW()
            WHERE id = %s RETURNING *
            """,
            (
                body.name.strip() if body.name else cur["name"],
                body.interface_type or cur["interface_type"],
                paper_width,
                body.print_density if body.print_density is not None else cur["print_density"],
                body.auto_feed_lines if body.auto_feed_lines is not None else cur["auto_feed_lines"],
                body.auto_cut if body.auto_cut is not None else cur["auto_cut"],
                printer_id,
            ),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "printer_updated", "printer", str(printer_id), get_client_ip(request))
        conn.commit()
    return {"printer": updated}


@app.delete("/api/v1/keys/{key_id}")
def delete_api_key(key_id: int, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("DELETE FROM api_keys WHERE id = %s RETURNING id", (key_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="API-Key nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "api_key_deleted", "api_key", str(key_id), get_client_ip(request))
        conn.commit()
    return {"ok": True}


class TemplateBody(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    category: str = Field(default="Beleg", max_length=60)
    description: str = Field(default="", max_length=300)
    layout: dict[str, Any] = Field(default_factory=dict)


@app.get("/api/v1/templates")
def list_templates(_user=Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM print_templates ORDER BY updated_at DESC, id DESC").fetchall()
    return {"templates": rows}


@app.post("/api/v1/templates")
def create_template(body: TemplateBody, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute(
            """
            INSERT INTO print_templates (name, category, description, layout_json, created_by)
            VALUES (%s, %s, %s, %s::jsonb, %s)
            RETURNING *
            """,
            (
                body.name.strip(),
                body.category.strip(),
                body.description.strip(),
                json.dumps(body.layout, ensure_ascii=False),
                user["user_id"],
            ),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "template_created", "template", str(row["id"]), get_client_ip(request))
        conn.commit()
    return {"template": row}


@app.put("/api/v1/templates/{template_id}")
def update_template(template_id: int, body: TemplateBody, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute(
            """
            UPDATE print_templates
            SET name = %s, category = %s, description = %s, layout_json = %s::jsonb, updated_at = NOW()
            WHERE id = %s RETURNING *
            """,
            (
                body.name.strip(),
                body.category.strip(),
                body.description.strip(),
                json.dumps(body.layout, ensure_ascii=False),
                template_id,
            ),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Vorlage nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "template_updated", "template", str(template_id), get_client_ip(request))
        conn.commit()
    return {"template": row}


@app.post("/api/v1/templates/{template_id}/duplicate")
def duplicate_template(template_id: int, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        src = conn.execute("SELECT * FROM print_templates WHERE id = %s", (template_id,)).fetchone()
        if not src:
            raise HTTPException(status_code=404, detail="Vorlage nicht gefunden.")
        row = conn.execute(
            """
            INSERT INTO print_templates (name, category, description, layout_json, created_by)
            VALUES (%s, %s, %s, %s::jsonb, %s) RETURNING *
            """,
            (
                f"{src['name']} (Kopie)",
                src["category"],
                src["description"],
                json.dumps(src["layout_json"], ensure_ascii=False),
                user["user_id"],
            ),
        ).fetchone()
        write_audit(conn, "user", str(user["user_id"]), "template_duplicated", "template", str(row["id"]), get_client_ip(request))
        conn.commit()
    return {"template": row}


@app.delete("/api/v1/templates/{template_id}")
def delete_template(template_id: int, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("DELETE FROM print_templates WHERE id = %s RETURNING id", (template_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Vorlage nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "template_deleted", "template", str(template_id), get_client_ip(request))
        conn.commit()
    return {"ok": True}


@app.get("/api/v1/audit")
def list_audit_logs(limit: int = 100, _user=Depends(get_current_user)):
    safe_limit = max(1, min(300, limit))
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT %s", (safe_limit,)).fetchall()
    return {"logs": rows}


@app.get("/api/v1/settings")
def get_system_settings(_user=Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value FROM system_settings").fetchall()
        printers = conn.execute("SELECT * FROM printers ORDER BY id ASC").fetchall()
    return {
        "settings": {r["key"]: r["value"] for r in rows},
        "printers": printers,
        "storage_backend": get_settings().storage_backend,
        "cloudflare_proxied": get_settings().cloudflare_proxied,
    }


@app.post("/api/v1/settings")
def save_system_settings(body: dict[str, Any], request: Request, user=Depends(get_current_user)):
    allowed_keys = {
        "company_name",
        "default_paper_width_mm",
        "default_density",
        "default_auto_feed",
        "default_auto_cut",
        "agent_poll_interval_sec",
    }
    with get_conn() as conn:
        for k, v in body.items():
            if k in allowed_keys:
                conn.execute(
                    """
                    INSERT INTO system_settings (key, value, updated_at)
                    VALUES (%s, %s, NOW())
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
                    """,
                    (k, str(v)[:200]),
                )
        write_audit(conn, "user", str(user["user_id"]), "settings_updated", "system", "settings", get_client_ip(request))
        conn.commit()
    return {"ok": True}


class PasswordChangeBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


@app.post("/api/auth/password")
def change_password(body: PasswordChangeBody, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("SELECT password_hash FROM users WHERE id = %s", (user["user_id"],)).fetchone()
        if not row or not verify_password(body.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Aktuelles Passwort ist falsch.")
        new_hash = hash_password(body.new_password)
        conn.execute("UPDATE users SET password_hash = %s, updated_at = NOW() WHERE id = %s", (new_hash, user["user_id"]))
        write_audit(conn, "user", str(user["user_id"]), "password_changed", "user", str(user["user_id"]), get_client_ip(request))
        conn.commit()
    return {"ok": True}


@app.post("/api/auth/2fa/disable")
def totp_disable(body: TotpVerifyBody, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("SELECT totp_secret FROM users WHERE id = %s", (user["user_id"],)).fetchone()
        if not row or not row["totp_secret"] or not verify_totp_code(row["totp_secret"], body.code):
            raise HTTPException(status_code=400, detail="Ungültiger 2FA-Bestätigungscode.")
        conn.execute("UPDATE users SET totp_enabled = FALSE, totp_secret = NULL WHERE id = %s", (user["user_id"],))
        write_audit(conn, "user", str(user["user_id"]), "totp_disabled", "user", str(user["user_id"]), get_client_ip(request))
        conn.commit()
    return {"ok": True}


@app.get("/api/auth/sessions")
def list_sessions(user=Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, ip_address, user_agent, expires_at, revoked, created_at
            FROM sessions
            WHERE user_id = %s AND revoked = FALSE AND expires_at > NOW()
            ORDER BY created_at DESC
            """,
            (user["user_id"],),
        ).fetchall()
    return {"sessions": rows, "current_session_id": user["session_id"]}


@app.post("/api/auth/sessions/{session_id}/revoke")
def revoke_session(session_id: str, request: Request, user=Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute(
            "UPDATE sessions SET revoked = TRUE WHERE id = %s AND user_id = %s RETURNING id",
            (session_id, user["user_id"]),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Sitzung nicht gefunden.")
        write_audit(conn, "user", str(user["user_id"]), "session_revoked", "session", session_id, get_client_ip(request))
        conn.commit()
    return {"ok": True}


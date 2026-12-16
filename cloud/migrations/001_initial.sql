-- PrintHub PostgreSQL Schema Migration 001
-- Erstellt alle 10 Kerntabellen inkl. Migrationstracking

CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'operator')),
    totp_secret TEXT DEFAULT NULL,
    totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ DEFAULT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS devices (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    device_uid TEXT NOT NULL UNIQUE,
    token_hash TEXT NOT NULL,
    pairing_code_hash TEXT DEFAULT NULL,
    pairing_expires_at TIMESTAMPTZ DEFAULT NULL,
    is_paired BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'Offline' CHECK (status IN ('Online', 'Offline', 'Deaktiviert')),
    firmware_version TEXT DEFAULT '',
    local_ip TEXT DEFAULT '',
    last_seen_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS printers (
    id BIGSERIAL PRIMARY KEY,
    device_id BIGINT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'Epson TM-T20II',
    interface_type TEXT NOT NULL DEFAULT 'USB' CHECK (interface_type IN ('USB', 'CUPS')),
    usb_vendor_id TEXT NOT NULL DEFAULT '0x04b8',
    usb_product_id TEXT NOT NULL DEFAULT '0x0e15',
    paper_width_mm INTEGER NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 80)),
    print_density INTEGER NOT NULL DEFAULT 2 CHECK (print_density BETWEEN 0 AND 4),
    auto_feed_lines INTEGER NOT NULL DEFAULT 4 CHECK (auto_feed_lines BETWEEN 0 AND 10),
    auto_cut BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'Offline' CHECK (status IN ('Online', 'Offline', 'Fehler', 'Papierende')),
    status_detail TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT[] NOT NULL DEFAULT ARRAY['print:write', 'print:read'],
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_used_at TIMESTAMPTZ DEFAULT NULL,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS print_templates (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Beleg',
    description TEXT NOT NULL DEFAULT '',
    layout_json JSONB NOT NULL,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS uploaded_documents (
    id BIGSERIAL PRIMARY KEY,
    original_filename TEXT NOT NULL,
    stored_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    extension TEXT NOT NULL,
    size_bytes BIGINT NOT NULL,
    sha256_checksum TEXT NOT NULL,
    storage_backend TEXT NOT NULL DEFAULT 'local',
    conversion_status TEXT NOT NULL DEFAULT 'Bereit' CHECK (conversion_status IN ('Bereit', 'Konvertiert', 'Fehler')),
    uploaded_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS print_jobs (
    id BIGSERIAL PRIMARY KEY,
    job_uid TEXT NOT NULL UNIQUE,
    printer_id BIGINT REFERENCES printers(id) ON DELETE SET NULL,
    device_id BIGINT REFERENCES devices(id) ON DELETE SET NULL,
    document_id BIGINT REFERENCES uploaded_documents(id) ON DELETE SET NULL,
    api_key_id BIGINT REFERENCES api_keys(id) ON DELETE SET NULL,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    external_reference_id TEXT DEFAULT NULL,
    idempotency_key TEXT DEFAULT NULL UNIQUE,
    source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'api', 'template')),
    job_type TEXT NOT NULL CHECK (job_type IN ('text', 'receipt', 'document', 'code', 'test')),
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Wartend' CHECK (
        status IN (
            'Wartend',
            'Wird verarbeitet',
            'Wird gedruckt',
            'Erfolgreich',
            'Fehlgeschlagen',
            'Abgebrochen',
            'Unklar'
        )
    ),
    priority INTEGER NOT NULL DEFAULT 5 CHECK (priority BETWEEN 1 AND 10),
    copies INTEGER NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 20),
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 2,
    payload_json JSONB NOT NULL,
    error_message TEXT NOT NULL DEFAULT '',
    unclear_reason TEXT NOT NULL DEFAULT '',
    claimed_at TIMESTAMPTZ DEFAULT NULL,
    completed_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_print_jobs_status_priority ON print_jobs(status, priority DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_print_jobs_ext_ref ON print_jobs(external_reference_id);

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'api_key', 'device', 'system')),
    actor_id TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

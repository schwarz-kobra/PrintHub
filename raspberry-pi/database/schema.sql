-- PrintHub SQLite Schema (Raspberry Pi 4B + Epson TM-T20II)

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS print_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    job_date TEXT NOT NULL,
    job_time TEXT NOT NULL,
    document_name TEXT NOT NULL,
    job_type TEXT NOT NULL CHECK (job_type IN ('test', 'text', 'receipt')),
    status TEXT NOT NULL CHECK (status IN ('Erfolgreich', 'Fehler', 'Ausstehend')),
    error_message TEXT DEFAULT '',
    copies INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    escpos_bytes INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_print_jobs_created_at ON print_jobs (created_at DESC);

CREATE TABLE IF NOT EXISTS receipt_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

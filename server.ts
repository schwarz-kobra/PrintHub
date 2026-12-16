import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const ROOT_DIR = process.cwd();
const DB_DIR = path.join(ROOT_DIR, 'database');
const UPLOAD_DIR = path.join(DB_DIR, 'uploads');
const DB_PATH = path.join(DB_DIR, 'printhub.db');
const CLOUD_DIR = path.join(ROOT_DIR, 'cloud');
const AGENT_DIR = path.join(ROOT_DIR, 'raspberry-pi-agent');

fs.mkdirSync(DB_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    totp_secret TEXT DEFAULT NULL,
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER DEFAULT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    device_uid TEXT NOT NULL UNIQUE,
    token_hash TEXT NOT NULL,
    pairing_code_hash TEXT DEFAULT NULL,
    pairing_expires_at INTEGER DEFAULT NULL,
    is_paired INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'Offline',
    firmware_version TEXT DEFAULT '1.0.0',
    local_ip TEXT DEFAULT '',
    last_seen_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS printers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'Epson TM-T20II',
    interface_type TEXT NOT NULL DEFAULT 'USB',
    usb_vendor_id TEXT NOT NULL DEFAULT '0x04b8',
    usb_product_id TEXT NOT NULL DEFAULT '0x0e15',
    paper_width_mm INTEGER NOT NULL DEFAULT 80,
    print_density INTEGER NOT NULL DEFAULT 2,
    auto_feed_lines INTEGER NOT NULL DEFAULT 4,
    auto_cut INTEGER NOT NULL DEFAULT 1,
    image_scale INTEGER NOT NULL DEFAULT 100,
    status TEXT NOT NULL DEFAULT 'Offline',
    status_detail TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes_json TEXT NOT NULL DEFAULT '["print:write","print:read"]',
    is_active INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT DEFAULT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS print_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Verkaufsbeleg',
    description TEXT NOT NULL DEFAULT '',
    layout_json TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS uploaded_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_filename TEXT NOT NULL,
    stored_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    extension TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256_checksum TEXT NOT NULL,
    storage_backend TEXT NOT NULL DEFAULT 'local',
    conversion_status TEXT NOT NULL DEFAULT 'Bereit',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS cloud_print_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_uid TEXT NOT NULL UNIQUE,
    printer_id INTEGER REFERENCES printers(id) ON DELETE SET NULL,
    device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
    document_id INTEGER REFERENCES uploaded_documents(id) ON DELETE SET NULL,
    api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    external_reference_id TEXT DEFAULT NULL,
    idempotency_key TEXT DEFAULT NULL UNIQUE,
    source TEXT NOT NULL DEFAULT 'web',
    job_type TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Wartend',
    priority INTEGER NOT NULL DEFAULT 5,
    copies INTEGER NOT NULL DEFAULT 1,
    retry_count INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    escpos_bytes INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    unclear_reason TEXT NOT NULL DEFAULT '',
    claimed_at TEXT DEFAULT NULL,
    completed_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_type TEXT NOT NULL,
    actor_id TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
`);

// Seed initial settings, device, printer, templates, and realistic jobs when fresh
const DEFAULT_SYS_SETTINGS: Record<string, string> = {
  company_name: 'PrintHub Store',
  company_address: 'Musterstraße 12, 80331 München',
  default_footer: 'Vielen Dank für Ihren Einkauf!',
  storage_backend: 'local',
  cloudflare_proxied: 'false',
  allowed_origins: 'http://localhost:3000',
};
const insSys = db.prepare('INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SYS_SETTINGS)) insSys.run(k, v);

const SESSION_SECRET =
  process.env.PRINTHUB_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

function hashToken(raw: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(raw).digest('hex');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'hex');
  const actual = crypto.scryptSync(password, parts[1], 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Pure-Node RFC 6238 TOTP (Base32)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function generateBase32Secret(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32ToBuffer(b32: string): Buffer {
  const clean = b32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function verifyTotp(secret: string, code: string): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const key = base32ToBuffer(secret);
  const step = Math.floor(Date.now() / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step + offset));
    const hmac = crypto.createHmac('sha1', key).update(counter).digest();
    const pos = hmac[hmac.length - 1] & 0x0f;
    const binary =
      ((hmac[pos] & 0x7f) << 24) |
      ((hmac[pos + 1] & 0xff) << 16) |
      ((hmac[pos + 2] & 0xff) << 8) |
      (hmac[pos + 3] & 0xff);
    const otp = String(binary % 1_000_000).padStart(6, '0');
    if (crypto.timingSafeEqual(Buffer.from(otp), Buffer.from(clean))) return true;
  }
  return false;
}

// Seed 1 default Raspberry Pi 4B device + Epson TM-T20II + 3 receipt templates if empty
const devCount = (db.prepare('SELECT COUNT(*) AS c FROM devices').get() as { c: number }).c;
if (devCount === 0) {
  const devRes = db
    .prepare(
      `INSERT INTO devices (name, device_uid, token_hash, is_paired, is_active, status, firmware_version, local_ip, last_seen_at)
       VALUES (?, ?, ?, 1, 1, 'Online', '1.0.0', '192.168.178.42', datetime('now', 'localtime'))`
    )
    .run('Raspberry Pi 4B — Lager & Kasse', 'pi-4b-hauptgerät', hashToken('seed-device-token'));

  db.prepare(
    `INSERT INTO printers (device_id, name, model, interface_type, usb_vendor_id, usb_product_id, paper_width_mm, print_density, auto_feed_lines, auto_cut, status, status_detail)
     VALUES (?, 'Epson TM-T20II Hauptdrucker', 'Epson TM-T20II', 'USB', '0x04b8', '0x0e15', 80, 2, 4, 1, 'Online', 'Verbunden über USB 0x04b8:0x0e15')`
  ).run(Number(devRes.lastInsertRowid));
}

const tplCount = (db.prepare('SELECT COUNT(*) AS c FROM print_templates').get() as { c: number }).c;
if (tplCount === 0) {
  const insTpl = db.prepare(
    'INSERT INTO print_templates (name, category, description, layout_json) VALUES (?, ?, ?, ?)'
  );
  insTpl.run(
    'Standard Verkaufsbeleg',
    'Verkaufsbeleg',
    '80mm Kassenbeleg mit Firmenkopf, MwSt-Ausweis und QR-Code',
    JSON.stringify({
      company_name: 'PrintHub Store',
      company_address: 'Musterstraße 12, 80331 München',
      heading: 'VERKAUFSBELEG',
      header_align: 'center',
      show_datetime: true,
      items: [
        { name: 'Barcode-Scanner USB', qty: 1, price: 49.9 },
        { name: 'Thermorollen 80mm (10er)', qty: 2, price: 14.5 },
      ],
      tax_rate: 19,
      discount: 0,
      qr_text: 'https://printhub.local/beleg/demo',
      barcode_type: 'CODE128',
      barcode_value: 'INV-2026-1042',
      footer: 'Vielen Dank für Ihren Einkauf!',
      logo_data_url: '',
      auto_cut: true,
    })
  );
  insTpl.run(
    'Inventar-Warenausgang',
    'Inventarbeleg',
    'Kompakter Lager- und Entnahmebeleg für das Inventarsystem',
    JSON.stringify({
      company_name: 'Zentrallager München',
      company_address: 'Halle B · Regalzone 4',
      heading: 'INVENTARBELEG',
      header_align: 'left',
      show_datetime: true,
      items: [
        { name: 'SKU-4012 USB-C Hub', qty: 4, price: 24.0 },
        { name: 'SKU-8891 Etikettenrolle', qty: 6, price: 6.5 },
      ],
      tax_rate: 19,
      discount: 0,
      qr_text: 'INV-REF-88412',
      barcode_type: 'EAN13',
      barcode_value: '4006381333931',
      footer: 'Gebucht im Inventarsystem · Geprüft',
      logo_data_url: '',
      auto_cut: true,
    })
  );
  insTpl.run(
    'Lieferschein & Rückgabe',
    'Lieferschein',
    'Lieferschein-Vorlage mit Bestellreferenz und Barcode',
    JSON.stringify({
      company_name: 'PrintHub Logistik',
      company_address: 'Versandzentrum Süd',
      heading: 'LIEFERSCHEIN',
      header_align: 'center',
      show_datetime: true,
      items: [
        { name: 'Epson TM-T20II Netzteil', qty: 1, price: 0.0 },
        { name: 'USB-B Druckerkabel 2m', qty: 1, price: 0.0 },
      ],
      tax_rate: 0,
      discount: 0,
      qr_text: 'LS-2026-0912',
      barcode_type: 'CODE128',
      barcode_value: 'LS20260912',
      footer: 'Ware vollständig erhalten: _______________',
      logo_data_url: '',
      auto_cut: true,
    })
  );
}

const jobCount = (db.prepare('SELECT COUNT(*) AS c FROM cloud_print_jobs').get() as { c: number }).c;
if (jobCount === 0) {
  const insJob = db.prepare(`
    INSERT INTO cloud_print_jobs
    (job_uid, printer_id, device_id, external_reference_id, source, job_type, title, status, priority, copies, payload_json, escpos_bytes, completed_at)
    VALUES (?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insJob.run(
    'job_98a12f04bc01',
    'INV-ORD-5501',
    'api',
    'receipt',
    'Inventarbeleg #INV-ORD-5501',
    'Erfolgreich',
    8,
    1,
    JSON.stringify({ heading: 'INVENTARBELEG', items: [{ name: 'SKU-104 Thermorolle', qty: 5, price: 2.9 }] }),
    428,
    new Date().toISOString()
  );
  insJob.run(
    'job_98a12f04bc02',
    'POS-2026-1042',
    'web',
    'receipt',
    'Verkaufsbeleg #1042',
    'Erfolgreich',
    5,
    1,
    JSON.stringify({ heading: 'VERKAUFSBELEG', items: [{ name: 'USB Scanner', qty: 1, price: 49.9 }] }),
    392,
    new Date().toISOString()
  );
  insJob.run(
    'job_98a12f04bc03',
    'INV-ORD-5502',
    'api',
    'code',
    'Lager-Etikett EAN-13',
    'Wartend',
    7,
    1,
    JSON.stringify({ code_type: 'EAN13', value: '4006381333931' }),
    164,
    null
  );
}

function writeAudit(
  actorType: string,
  actorId: string,
  action: string,
  targetType = '',
  targetId = '',
  ip = '',
  details: Record<string, unknown> = {}
) {
  db.prepare(
    `INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, ip_address, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(actorType, actorId, action, targetType, targetId, ip, JSON.stringify(details));
}

function getClientIp(req: Request): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip || '127.0.0.1';
}

// Rate limiter
const rateBuckets = new Map<string, number[]>();
function checkRateLimit(key: string, maxReq: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= maxReq) return false;
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

function estimateEscPosBytes(jobType: string, payload: Record<string, unknown>, copies: number): number {
  const base = JSON.stringify(payload).length;
  const overhead = jobType === 'receipt' ? 220 : jobType === 'document' ? 1840 : 120;
  return (base + overhead) * copies;
}

// Auth Middleware
interface AuthedRequest extends Request {
  user?: {
    id: number;
    email: string;
    display_name: string;
    role: string;
    totp_enabled: number;
    session_id: string;
    csrf_token: string;
  };
  actor?: {
    type: 'user' | 'api_key';
    id: number;
    scopes: string[];
  };
}

function getSessionFromHeader(req: Request) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  const session = db
    .prepare(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at, s.revoked,
              u.id, u.email, u.display_name, u.role, u.totp_enabled, u.is_active
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(token) as
    | {
        session_id: string;
        csrf_token: string;
        expires_at: number;
        revoked: number;
        id: number;
        email: string;
        display_name: string;
        role: string;
        totp_enabled: number;
        is_active: number;
      }
    | undefined;

  if (!session || session.revoked || !session.is_active || session.expires_at < Date.now()) {
    return null;
  }
  return session;
}

function requireUserAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const session = getSessionFromHeader(req);
  if (!session) {
    res.status(401).json({ error: 'Nicht angemeldet oder Sitzung abgelaufen.' });
    return;
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const csrf = String(req.headers['x-csrf-token'] ?? '');
    const a = Buffer.from(csrf);
    const b = Buffer.from(session.csrf_token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: 'Ungültiges CSRF-Token.' });
      return;
    }
  }
  req.user = session;
  next();
}

function requirePrintActor(req: AuthedRequest, res: Response, next: NextFunction) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ph_live_')) {
    const rawKey = auth.slice(7).trim();
    const keyHash = hashToken(rawKey);
    const keyRow = db
      .prepare('SELECT id, scopes_json, is_active FROM api_keys WHERE key_hash = ?')
      .get(keyHash) as { id: number; scopes_json: string; is_active: number } | undefined;
    if (!keyRow || !keyRow.is_active) {
      res.status(401).json({ error: 'Ungültiger oder deaktivierter API-Key.' });
      return;
    }
    db.prepare("UPDATE api_keys SET last_used_at = datetime('now', 'localtime') WHERE id = ?").run(
      keyRow.id
    );
    req.actor = { type: 'api_key', id: keyRow.id, scopes: JSON.parse(keyRow.scopes_json) };
    next();
    return;
  }

  requireUserAuth(req, res, () => {
    if (req.user) {
      req.actor = {
        type: 'user',
        id: req.user.id,
        scopes: ['print:read', 'print:write', 'print:cancel'],
      };
    }
    next();
  });
}

function requireScope(actor: AuthedRequest['actor'], scope: string, res: Response): boolean {
  if (!actor || !actor.scopes.includes(scope)) {
    res.status(403).json({ error: `Fehlende API-Berechtigung: ${scope}` });
    return false;
  }
  return true;
}

// Upload validation (magic bytes + allowlist + size)
const ALLOWED_EXTS = new Set(['.pdf', '.txt', '.png', '.jpg', '.jpeg', '.csv', '.docx', '.xlsx']);
const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function validateUploadBuffer(filename: string, buf: Buffer): { safeName: string; ext: string; mime: string } {
  if (buf.length === 0) throw new Error('Hochgeladene Datei ist leer.');
  if (buf.length > 15 * 1024 * 1024) throw new Error('Maximale Dateigröße von 15 MB überschritten.');
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._]+/, '');
  const ext = path.extname(base).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new Error(`Dateityp ${ext || '(unbekannt)'} ist nicht erlaubt.`);
  }
  if (ext === '.pdf' && !buf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new Error('Ungültige PDF-Signatur (Magic Bytes).');
  }
  if (ext === '.png' && !buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    throw new Error('Ungültige PNG-Signatur.');
  }
  if ((ext === '.jpg' || ext === '.jpeg') && !(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) {
    throw new Error('Ungültige JPEG-Signatur.');
  }
  if ((ext === '.docx' || ext === '.xlsx') && !buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new Error('Ungültige Office-Dokument-Signatur.');
  }
  return { safeName: (base || `dokument${ext}`).slice(0, 120), ext, mime: MIME_BY_EXT[ext] };
}

function getEnvAdminPassword(): string | null {
  const raw = process.env.PRINTHUB_ADMIN_PASSWORD?.trim();
  if (!raw || raw.startsWith('MY_')) return null;
  return raw;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', database: 'connected' });
  });

  // -------------------------------------------------------------------------
  // Auth & Security Routes
  // -------------------------------------------------------------------------
  app.get('/api/auth/status', (req, res) => {
    const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    const envPw = Boolean(getEnvAdminPassword());
    const session = getSessionFromHeader(req);
    res.json({
      configured: userCount > 0 || envPw,
      authenticated: Boolean(session),
      user: session
        ? {
            id: session.id,
            email: session.email,
            display_name: session.display_name,
            role: session.role,
            totp_enabled: Boolean(session.totp_enabled),
          }
        : null,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`setup:${ip}`, 10, 300_000)) {
      res.status(429).json({ error: 'Zu viele Anfragen. Bitte kurz warten.' });
      return;
    }
    const existing = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    if (existing > 0 || getEnvAdminPassword()) {
      res.status(409).json({ error: 'Administrator wurde bereits eingerichtet.' });
      return;
    }
    const email = String(req.body?.email ?? 'admin@printhub.local').trim().toLowerCase();
    const displayName = String(req.body?.display_name ?? 'Administrator').trim();
    const password = String(req.body?.password ?? '');
    if (!email.includes('@') || displayName.length < 2) {
      res.status(400).json({ error: 'Bitte gültige E-Mail und Namen eingeben.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Das Passwort muss mindestens 8 Zeichen lang sein.' });
      return;
    }
    const pwHash = hashPassword(password);
    const info = db
      .prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES (?, ?, ?, 'admin')")
      .run(email, displayName, pwHash);
    const userId = Number(info.lastInsertRowid);
    const sessionId = crypto.randomBytes(24).toString('hex');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + 12 * 3600 * 1000;
    db.prepare(
      'INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(sessionId, userId, csrfToken, ip, String(req.headers['user-agent'] ?? '').slice(0, 180), expiresAt);
    writeAudit('user', String(userId), 'admin_setup', 'user', String(userId), ip);

    res.json({
      token: sessionId,
      csrfToken,
      user: { id: userId, email, display_name: displayName, role: 'admin', totp_enabled: false },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`login:${ip}`, 20, 300_000)) {
      res.status(429).json({ error: 'Zu viele Anmeldeversuche. Bitte warten Sie 5 Minuten.' });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const totpCode = String(req.body?.totp_code ?? '');

    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
      | {
          id: number;
          email: string;
          display_name: string;
          password_hash: string;
          role: string;
          totp_secret: string | null;
          totp_enabled: number;
          failed_login_attempts: number;
          locked_until: number | null;
          is_active: number;
        }
      | undefined;

    // Support env override password if configured
    const envPw = getEnvAdminPassword();
    if (!user && envPw && password === envPw) {
      const info = db
        .prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES (?, 'Administrator', ?, 'admin')")
        .run(email || 'admin@printhub.local', hashPassword(envPw));
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid)) as typeof user;
    }

    if (!user || !user.is_active) {
      res.status(401).json({ error: 'E-Mail oder Passwort ungültig.' });
      return;
    }
    if (user.locked_until && user.locked_until > Date.now()) {
      res.status(423).json({ error: 'Konto vorübergehend wegen Fehlversuchen gesperrt.' });
      return;
    }

    const passwordValid =
      (envPw && password === envPw) || verifyPassword(password, user.password_hash);
    if (!passwordValid) {
      const nextAttempts = user.failed_login_attempts + 1;
      const lockedUntil = nextAttempts >= 5 ? Date.now() + 15 * 60 * 1000 : null;
      db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?').run(
        nextAttempts,
        lockedUntil,
        user.id
      );
      writeAudit('user', String(user.id), 'login_failed', 'user', String(user.id), ip);
      res.status(401).json({ error: 'E-Mail oder Passwort ungültig.' });
      return;
    }

    if (user.totp_enabled) {
      if (!totpCode) {
        res.status(401).json({ requires_totp: true, error: 'Bitte 2FA-Code eingeben.' });
        return;
      }
      if (!user.totp_secret || !verifyTotp(user.totp_secret, totpCode)) {
        res.status(401).json({ requires_totp: true, error: 'Ungültiger 2FA-Code.' });
        return;
      }
    }

    const sessionId = crypto.randomBytes(24).toString('hex');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + 12 * 3600 * 1000;
    db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(
      user.id
    );
    db.prepare(
      'INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(sessionId, user.id, csrfToken, ip, String(req.headers['user-agent'] ?? '').slice(0, 180), expiresAt);
    writeAudit('user', String(user.id), 'login_success', 'user', String(user.id), ip);

    res.json({
      token: sessionId,
      csrfToken,
      user: {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        role: user.role,
        totp_enabled: Boolean(user.totp_enabled),
      },
    });
  });

  app.post('/api/auth/logout', requireUserAuth, (req: AuthedRequest, res) => {
    if (req.user) {
      db.prepare('UPDATE sessions SET revoked = 1 WHERE id = ?').run(req.user.session_id);
      writeAudit('user', String(req.user.id), 'logout', 'session', req.user.session_id, getClientIp(req));
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/password', requireUserAuth, (req: AuthedRequest, res) => {
    const currentPw = String(req.body?.current_password ?? '');
    const newPw = String(req.body?.new_password ?? '');
    if (newPw.length < 8) {
      res.status(400).json({ error: 'Neues Passwort muss mindestens 8 Zeichen lang sein.' });
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as {
      password_hash: string;
    };
    if (!verifyPassword(currentPw, row.password_hash)) {
      res.status(403).json({ error: 'Aktuelles Passwort ist falsch.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(newPw),
      req.user!.id
    );
    writeAudit('user', String(req.user!.id), 'password_changed', 'user', String(req.user!.id), getClientIp(req));
    res.json({ ok: true });
  });

  app.post('/api/auth/2fa/setup', requireUserAuth, (req: AuthedRequest, res) => {
    const secret = generateBase32Secret();
    db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, req.user!.id);
    const uri = `otpauth://totp/PrintHub:${encodeURIComponent(req.user!.email)}?secret=${secret}&issuer=PrintHub`;
    res.json({ secret, otpauth_uri: uri });
  });

  app.post('/api/auth/2fa/enable', requireUserAuth, (req: AuthedRequest, res) => {
    const code = String(req.body?.code ?? '');
    const row = db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(req.user!.id) as {
      totp_secret: string | null;
    };
    if (!row.totp_secret || !verifyTotp(row.totp_secret, code)) {
      res.status(400).json({ error: 'Ungültiger 6-stelliger 2FA-Code.' });
      return;
    }
    db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(req.user!.id);
    writeAudit('user', String(req.user!.id), 'totp_enabled', 'user', String(req.user!.id), getClientIp(req));
    res.json({ ok: true });
  });

  app.post('/api/auth/2fa/disable', requireUserAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL WHERE id = ?').run(
      req.user!.id
    );
    writeAudit('user', String(req.user!.id), 'totp_disabled', 'user', String(req.user!.id), getClientIp(req));
    res.json({ ok: true });
  });

  app.get('/api/auth/sessions', requireUserAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        'SELECT id, ip_address, user_agent, expires_at, revoked, created_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
      )
      .all(req.user!.id) as Array<{
      id: string;
      ip_address: string;
      user_agent: string;
      expires_at: number;
      revoked: number;
      created_at: string;
    }>;
    res.json({
      sessions: rows.map((r) => ({
        id_prefix: r.id.slice(0, 10),
        is_current: r.id === req.user!.session_id,
        ip_address: r.ip_address,
        user_agent: r.user_agent,
        revoked: Boolean(r.revoked),
        created_at: r.created_at,
      })),
    });
  });

  // -------------------------------------------------------------------------
  // Dashboard & System Metrics
  // -------------------------------------------------------------------------
  app.get('/api/v1/dashboard', requireUserAuth, (_req, res) => {
    const devices = db.prepare('SELECT * FROM devices ORDER BY id ASC').all();
    const printers = db.prepare('SELECT * FROM printers ORDER BY id ASC').all();
    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status IN ('Wartend', 'Wird verarbeitet', 'Wird gedruckt') THEN 1 ELSE 0 END) AS active_count,
           SUM(CASE WHEN status = 'Erfolgreich' THEN 1 ELSE 0 END) AS success_count,
           SUM(CASE WHEN status = 'Fehlgeschlagen' THEN 1 ELSE 0 END) AS failed_count,
           SUM(CASE WHEN status = 'Unklar' THEN 1 ELSE 0 END) AS unclear_count,
           COUNT(*) AS total_count
         FROM cloud_print_jobs`
      )
      .get() as Record<string, number>;

    const recentJobs = db
      .prepare('SELECT * FROM cloud_print_jobs ORDER BY id DESC LIMIT 8')
      .all();
    const recentAudits = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 8')
      .all();

    const sysRows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const settings: Record<string, string> = {};
    for (const r of sysRows) settings[r.key] = r.value;

    res.json({
      devices,
      printers,
      stats: {
        active_count: counts.active_count || 0,
        success_count: counts.success_count || 0,
        failed_count: counts.failed_count || 0,
        unclear_count: counts.unclear_count || 0,
        total_count: counts.total_count || 0,
      },
      recent_jobs: recentJobs,
      recent_activities: recentAudits,
      settings,
      host_info: {
        hostname: os.hostname(),
        uptime_min: Math.floor(os.uptime() / 60),
      },
    });
  });

  // -------------------------------------------------------------------------
  // Print Jobs REST API v1 (Web UI + Inventory System)
  // -------------------------------------------------------------------------
  app.post('/api/v1/print/jobs', requirePrintActor, (req: AuthedRequest, res) => {
    if (!requireScope(req.actor, 'print:write', res)) return;
    const ip = getClientIp(req);
    if (!checkRateLimit(`print:${req.actor!.type}:${req.actor!.id}`, 90, 60_000)) {
      res.status(429).json({ error: 'Rate-Limit überschritten.' });
      return;
    }

    const idemHeader = String(req.headers['idempotency-key'] ?? req.body?.idempotency_key ?? '').trim();
    if (idemHeader) {
      const existing = db
        .prepare('SELECT * FROM cloud_print_jobs WHERE idempotency_key = ?')
        .get(idemHeader.slice(0, 120));
      if (existing) {
        res.json({ job: existing, idempotent_replay: true });
        return;
      }
    }

    const jobType = String(req.body?.job_type ?? '');
    if (!['text', 'receipt', 'document', 'code', 'test'].includes(jobType)) {
      res.status(400).json({ error: 'Ungültiger job_type (text, receipt, document, code, test).' });
      return;
    }

    const title = String(req.body?.title ?? '').trim();
    if (!title || title.length > 160) {
      res.status(400).json({ error: 'Titel ist erforderlich (max. 160 Zeichen).' });
      return;
    }

    const priority = Math.max(1, Math.min(10, Number(req.body?.priority ?? 5) || 5));
    const copies = Math.max(1, Math.min(20, Number(req.body?.copies ?? 1) || 1));
    const extRef = req.body?.external_reference_id
      ? String(req.body.external_reference_id).trim().slice(0, 120)
      : null;
    const documentId = req.body?.document_id ? Number(req.body.document_id) : null;
    const payload = (req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {}) as Record<
      string,
      unknown
    >;

    const printerId = req.body?.printer_id ? Number(req.body.printer_id) : 1;
    const printer = db.prepare('SELECT * FROM printers WHERE id = ?').get(printerId) as
      | { id: number; device_id: number }
      | undefined;

    const jobUid = `job_${crypto.randomBytes(6).toString('hex')}`;
    const source = req.actor!.type === 'api_key' ? 'api' : String(req.body?.source ?? 'web');
    const escposBytes = estimateEscPosBytes(jobType, payload, copies);

    const info = db
      .prepare(
        `INSERT INTO cloud_print_jobs (
          job_uid, printer_id, device_id, document_id, api_key_id, created_by,
          external_reference_id, idempotency_key, source, job_type, title,
          status, priority, copies, payload_json, escpos_bytes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Wartend', ?, ?, ?, ?)`
      )
      .run(
        jobUid,
        printer?.id ?? null,
        printer?.device_id ?? null,
        documentId,
        req.actor!.type === 'api_key' ? req.actor!.id : null,
        req.actor!.type === 'user' ? req.actor!.id : null,
        extRef,
        idemHeader ? idemHeader.slice(0, 120) : null,
        source,
        jobType,
        title,
        priority,
        copies,
        JSON.stringify(payload),
        escposBytes
      );

    const created = db
      .prepare('SELECT * FROM cloud_print_jobs WHERE id = ?')
      .get(Number(info.lastInsertRowid));
    writeAudit(req.actor!.type, String(req.actor!.id), 'job_created', 'print_job', jobUid, ip, {
      title,
      source,
      external_reference_id: extRef,
    });
    res.status(201).json({ job: created, idempotent_replay: false });
  });

  app.get('/api/v1/print/jobs', requirePrintActor, (req: AuthedRequest, res) => {
    if (!requireScope(req.actor, 'print:read', res)) return;
    const status = String(req.query.status ?? '').trim();
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const rows = db
      .prepare('SELECT * FROM cloud_print_jobs ORDER BY id DESC LIMIT 250')
      .all() as Array<Record<string, unknown>>;

    const filtered = rows.filter((r) => {
      if (status && status !== 'all' && r.status !== status) return false;
      if (
        q &&
        !String(r.title).toLowerCase().includes(q) &&
        !String(r.job_uid).toLowerCase().includes(q) &&
        !String(r.external_reference_id ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    res.json({ jobs: filtered });
  });

  app.get('/api/v1/print/jobs/:jobId', requirePrintActor, (req: AuthedRequest, res) => {
    if (!requireScope(req.actor, 'print:read', res)) return;
    const key = String(req.params.jobId);
    const job = db
      .prepare('SELECT * FROM cloud_print_jobs WHERE job_uid = ? OR CAST(id AS TEXT) = ?')
      .get(key, key);
    if (!job) {
      res.status(404).json({ error: 'Druckauftrag nicht gefunden.' });
      return;
    }
    res.json({ job });
  });

  app.post('/api/v1/print/jobs/:jobId/cancel', requirePrintActor, (req: AuthedRequest, res) => {
    if (!requireScope(req.actor, 'print:cancel', res)) return;
    const key = String(req.params.jobId);
    const job = db
      .prepare('SELECT * FROM cloud_print_jobs WHERE job_uid = ? OR CAST(id AS TEXT) = ?')
      .get(key, key) as { id: number; job_uid: string; status: string } | undefined;
    if (!job) {
      res.status(404).json({ error: 'Druckauftrag nicht gefunden.' });
      return;
    }
    if (!['Wartend', 'Wird verarbeitet'].includes(job.status)) {
      res.status(409).json({
        error: `Auftrag im Status "${job.status}" kann nicht abgebrochen werden.`,
      });
      return;
    }
    db.prepare(
      "UPDATE cloud_print_jobs SET status = 'Abgebrochen', updated_at = datetime('now', 'localtime') WHERE id = ?"
    ).run(job.id);
    writeAudit(req.actor!.type, String(req.actor!.id), 'job_cancelled', 'print_job', job.job_uid, getClientIp(req));
    const updated = db.prepare('SELECT * FROM cloud_print_jobs WHERE id = ?').get(job.id);
    res.json({ job: updated });
  });

  app.post('/api/v1/print/jobs/:jobId/retry', requirePrintActor, (req: AuthedRequest, res) => {
    if (!requireScope(req.actor, 'print:write', res)) return;
    const key = String(req.params.jobId);
    const job = db
      .prepare('SELECT * FROM cloud_print_jobs WHERE job_uid = ? OR CAST(id AS TEXT) = ?')
      .get(key, key) as
      | {
          id: number;
          job_uid: string;
          status: string;
          printer_id: number | null;
          device_id: number | null;
          document_id: number | null;
          external_reference_id: string | null;
          source: string;
          job_type: string;
          title: string;
          priority: number;
          copies: number;
          payload_json: string;
          escpos_bytes: number;
        }
      | undefined;
    if (!job) {
      res.status(404).json({ error: 'Druckauftrag nicht gefunden.' });
      return;
    }
    if (job.status === 'Unklar') {
      res.status(409).json({
        error:
          'Auftrag hat Status "Unklar". Bitte zuerst prüfen, ob bereits gedruckt wurde, und manuell freigeben.',
      });
      return;
    }
    const newUid = `job_${crypto.randomBytes(6).toString('hex')}`;
    const info = db
      .prepare(
        `INSERT INTO cloud_print_jobs (
          job_uid, printer_id, device_id, document_id, created_by,
          external_reference_id, source, job_type, title, status, priority, copies, payload_json, escpos_bytes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Wartend', ?, ?, ?, ?)`
      )
      .run(
        newUid,
        job.printer_id,
        job.device_id,
        job.document_id,
        req.actor!.type === 'user' ? req.actor!.id : null,
        job.external_reference_id,
        job.source,
        job.job_type,
        `${job.title} (Nachdruck)`,
        job.priority,
        job.copies,
        job.payload_json,
        job.escpos_bytes
      );
    writeAudit(req.actor!.type, String(req.actor!.id), 'job_retried', 'print_job', newUid, getClientIp(req));
    const created = db
      .prepare('SELECT * FROM cloud_print_jobs WHERE id = ?')
      .get(Number(info.lastInsertRowid));
    res.json({ job: created });
  });

  // Resolve an 'Unklar' status job after operator checks physical printer
  app.post('/api/v1/print/jobs/:jobId/resolve', requireUserAuth, (req: AuthedRequest, res) => {
    const key = String(req.params.jobId);
    const resolution = String(req.body?.resolution ?? '');
    if (!['Erfolgreich', 'Fehlgeschlagen'].includes(resolution)) {
      res.status(400).json({ error: 'Auflösung muss Erfolgreich oder Fehlgeschlagen sein.' });
      return;
    }
    const job = db
      .prepare('SELECT * FROM cloud_print_jobs WHERE job_uid = ? OR CAST(id AS TEXT) = ?')
      .get(key, key) as { id: number; job_uid: string } | undefined;
    if (!job) {
      res.status(404).json({ error: 'Auftrag nicht gefunden.' });
      return;
    }
    db.prepare(
      `UPDATE cloud_print_jobs
       SET status = ?, unclear_reason = '', completed_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(resolution, job.id);
    writeAudit('user', String(req.user!.id), 'job_unclear_resolved', 'print_job', job.job_uid, getClientIp(req), {
      resolution,
    });
    res.json({ job: db.prepare('SELECT * FROM cloud_print_jobs WHERE id = ?').get(job.id) });
  });

  // -------------------------------------------------------------------------
  // Devices, Printers & Agent Polling (incl. Live Pi Agent Simulator)
  // -------------------------------------------------------------------------
  app.get('/api/v1/devices', requireUserAuth, (_req, res) => {
    const devices = db.prepare('SELECT * FROM devices ORDER BY id ASC').all();
    const printers = db.prepare('SELECT * FROM printers ORDER BY id ASC').all();
    res.json({ devices, printers });
  });

  app.post('/api/v1/devices/pairing', requireUserAuth, (req: AuthedRequest, res) => {
    const name = String(req.body?.name ?? 'Raspberry Pi 4B').trim().slice(0, 80);
    const pairingCode = `PH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const uid = `pi-${crypto.randomBytes(4).toString('hex')}`;
    const expires = Date.now() + 15 * 60 * 1000;

    const info = db
      .prepare(
        `INSERT INTO devices (name, device_uid, token_hash, pairing_code_hash, pairing_expires_at, is_paired, is_active, status)
         VALUES (?, ?, ?, ?, ?, 0, 1, 'Offline')`
      )
      .run(name, uid, hashToken(crypto.randomBytes(16).toString('hex')), hashToken(pairingCode), expires);

    const devId = Number(info.lastInsertRowid);
    db.prepare(
      `INSERT INTO printers (device_id, name, model, interface_type, status, status_detail)
       VALUES (?, ?, 'Epson TM-T20II', 'USB', 'Offline', 'Wartet auf Kopplung')`
    ).run(devId, `Epson TM-T20II (${name})`);

    writeAudit('user', String(req.user!.id), 'device_pairing_created', 'device', uid, getClientIp(req));
    res.json({
      device: db.prepare('SELECT * FROM devices WHERE id = ?').get(devId),
      pairing_code: pairingCode,
    });
  });

  app.patch('/api/v1/devices/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as
      | { id: number; name: string; is_active: number }
      | undefined;
    if (!dev) {
      res.status(404).json({ error: 'Gerät nicht gefunden.' });
      return;
    }
    const nextName = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 80) : dev.name;
    const nextActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : dev.is_active;
    const nextStatus = nextActive ? 'Online' : 'Deaktiviert';
    db.prepare('UPDATE devices SET name = ?, is_active = ?, status = ? WHERE id = ?').run(
      nextName || dev.name,
      nextActive,
      nextStatus,
      id
    );
    writeAudit('user', String(req.user!.id), 'device_updated', 'device', String(id), getClientIp(req));
    res.json({ device: db.prepare('SELECT * FROM devices WHERE id = ?').get(id) });
  });

  app.post('/api/v1/devices/:id/rotate-token', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const rawToken = `ph_dev_${crypto.randomBytes(24).toString('base64url')}`;
    const info = db
      .prepare("UPDATE devices SET token_hash = ?, is_paired = 1, status = 'Online', last_seen_at = datetime('now', 'localtime') WHERE id = ?")
      .run(hashToken(rawToken), id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Gerät nicht gefunden.' });
      return;
    }
    writeAudit('user', String(req.user!.id), 'device_token_rotated', 'device', String(id), getClientIp(req));
    res.json({ device_token: rawToken });
  });

  app.delete('/api/v1/devices/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    writeAudit('user', String(req.user!.id), 'device_deleted', 'device', String(id), getClientIp(req));
    res.json({ ok: true });
  });

  app.patch('/api/v1/printers/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const printer = db.prepare('SELECT * FROM printers WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!printer) {
      res.status(404).json({ error: 'Drucker nicht gefunden.' });
      return;
    }
    const paperWidth = Number(req.body?.paper_width_mm) === 58 ? 58 : 80;
    const density = Math.max(0, Math.min(4, Number(req.body?.print_density ?? printer.print_density)));
    const feed = Math.max(0, Math.min(10, Number(req.body?.auto_feed_lines ?? printer.auto_feed_lines)));
    const cut = req.body?.auto_cut !== undefined ? (req.body.auto_cut ? 1 : 0) : Number(printer.auto_cut);
    const scale = Math.max(25, Math.min(100, Number(req.body?.image_scale ?? printer.image_scale)));
    const status = ['Online', 'Offline', 'Fehler', 'Papierende'].includes(String(req.body?.status))
      ? String(req.body.status)
      : String(printer.status);
    const detail =
      status === 'Online'
        ? 'Verbunden über USB 0x04b8:0x0e15'
        : status === 'Papierende'
          ? 'Papierende oder Abdeckung offen'
          : status === 'Offline'
            ? 'Epson TM-T20II nicht am USB-Port gefunden'
            : 'USB-Kommunikationsfehler';

    db.prepare(
      `UPDATE printers
       SET paper_width_mm = ?, print_density = ?, auto_feed_lines = ?, auto_cut = ?, image_scale = ?, status = ?, status_detail = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(paperWidth, density, feed, cut, scale, status, detail, id);

    writeAudit('user', String(req.user!.id), 'printer_updated', 'printer', String(id), getClientIp(req));
    res.json({ printer: db.prepare('SELECT * FROM printers WHERE id = ?').get(id) });
  });

  // Agent Poll Simulator (so users can test the Cloud -> Pi -> Epson flow right in preview!)
  app.post('/api/v1/agent/simulate-cycle', requireUserAuth, (req: AuthedRequest, res) => {
    const mode = String(req.body?.mode ?? 'success'); // 'success' | 'disconnect' | 'paper_error'
    const device = db.prepare('SELECT * FROM devices WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get() as
      | { id: number; name: string }
      | undefined;
    if (!device) {
      res.status(400).json({ error: 'Kein aktives Raspberry-Pi-Gerät vorhanden.' });
      return;
    }

    db.prepare("UPDATE devices SET status = 'Online', last_seen_at = datetime('now', 'localtime') WHERE id = ?").run(
      device.id
    );

    const nextJob = db
      .prepare(
        "SELECT * FROM cloud_print_jobs WHERE status = 'Wartend' ORDER BY priority DESC, id ASC LIMIT 1"
      )
      .get() as { id: number; job_uid: string; title: string } | undefined;

    if (!nextJob) {
      res.json({ processed: false, message: 'Keine wartenden Aufträge in der Warteschlange.' });
      return;
    }

    if (mode === 'disconnect') {
      db.prepare(
        `UPDATE cloud_print_jobs
         SET status = 'Unklar',
             unclear_reason = 'Verbindung zum Raspberry Pi während USB-Ausgabe abgebrochen. Bitte am Drucker prüfen.',
             claimed_at = datetime('now', 'localtime'),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nextJob.id);
      writeAudit('device', String(device.id), 'job_unclear', 'print_job', nextJob.job_uid, getClientIp(req));
    } else if (mode === 'paper_error') {
      db.prepare(
        `UPDATE cloud_print_jobs
         SET status = 'Fehlgeschlagen',
             error_message = 'Epson TM-T20II meldet Papierende.',
             completed_at = datetime('now', 'localtime'),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nextJob.id);
      writeAudit('device', String(device.id), 'job_failed', 'print_job', nextJob.job_uid, getClientIp(req));
    } else {
      db.prepare(
        `UPDATE cloud_print_jobs
         SET status = 'Erfolgreich',
             completed_at = datetime('now', 'localtime'),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nextJob.id);
      writeAudit('device', String(device.id), 'job_completed', 'print_job', nextJob.job_uid, getClientIp(req));
    }

    res.json({
      processed: true,
      job: db.prepare('SELECT * FROM cloud_print_jobs WHERE id = ?').get(nextJob.id),
    });
  });

  // Real Raspberry Pi Agent Pairing & Polling Endpoints
  app.post('/api/v1/agent/pair', (req, res) => {
    const code = String(req.body?.pairing_code ?? '').trim();
    const deviceName = String(req.body?.device_name ?? 'Raspberry Pi 4B').trim().slice(0, 80);
    const localIp = String(req.body?.local_ip ?? '').trim().slice(0, 64);
    const codeHash = hashToken(code);

    const dev = db
      .prepare('SELECT * FROM devices WHERE pairing_code_hash = ? AND is_paired = 0 AND pairing_expires_at > ?')
      .get(codeHash, Date.now()) as { id: number; device_uid: string } | undefined;

    if (!dev) {
      res.status(401).json({ error: 'Kopplungscode ungültig oder abgelaufen.' });
      return;
    }

    const rawToken = `ph_dev_${crypto.randomBytes(24).toString('base64url')}`;
    db.prepare(
      `UPDATE devices
       SET name = ?, token_hash = ?, is_paired = 1, pairing_code_hash = NULL, status = 'Online', local_ip = ?, last_seen_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(deviceName, hashToken(rawToken), localIp, dev.id);
    db.prepare("UPDATE printers SET status = 'Online', status_detail = 'Gekoppelt' WHERE device_id = ?").run(dev.id);
    res.json({ device_uid: dev.device_uid, device_token: rawToken });
  });

  // -------------------------------------------------------------------------
  // Templates CRUD
  // -------------------------------------------------------------------------
  app.get('/api/v1/templates', requireUserAuth, (_req, res) => {
    const rows = db.prepare('SELECT * FROM print_templates ORDER BY updated_at DESC, id DESC').all();
    res.json({ templates: rows });
  });

  app.post('/api/v1/templates', requireUserAuth, (req: AuthedRequest, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 100);
    const category = String(req.body?.category ?? 'Verkaufsbeleg').trim().slice(0, 50);
    const description = String(req.body?.description ?? '').trim().slice(0, 240);
    const layout = req.body?.layout ?? {};
    if (!name) {
      res.status(400).json({ error: 'Vorlagenname erforderlich.' });
      return;
    }
    const info = db
      .prepare(
        'INSERT INTO print_templates (name, category, description, layout_json, created_by) VALUES (?, ?, ?, ?, ?)'
      )
      .run(name, category, description, JSON.stringify(layout), req.user!.id);
    writeAudit('user', String(req.user!.id), 'template_created', 'template', String(info.lastInsertRowid), getClientIp(req));
    res.status(201).json({
      template: db.prepare('SELECT * FROM print_templates WHERE id = ?').get(Number(info.lastInsertRowid)),
    });
  });

  app.put('/api/v1/templates/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name ?? '').trim().slice(0, 100);
    const category = String(req.body?.category ?? 'Verkaufsbeleg').trim().slice(0, 50);
    const description = String(req.body?.description ?? '').trim().slice(0, 240);
    const layout = req.body?.layout ?? {};
    const info = db
      .prepare(
        "UPDATE print_templates SET name = ?, category = ?, description = ?, layout_json = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
      )
      .run(name, category, description, JSON.stringify(layout), id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Vorlage nicht gefunden.' });
      return;
    }
    writeAudit('user', String(req.user!.id), 'template_updated', 'template', String(id), getClientIp(req));
    res.json({ template: db.prepare('SELECT * FROM print_templates WHERE id = ?').get(id) });
  });

  app.post('/api/v1/templates/:id/duplicate', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const src = db.prepare('SELECT * FROM print_templates WHERE id = ?').get(id) as
      | { name: string; category: string; description: string; layout_json: string }
      | undefined;
    if (!src) {
      res.status(404).json({ error: 'Vorlage nicht gefunden.' });
      return;
    }
    const info = db
      .prepare(
        'INSERT INTO print_templates (name, category, description, layout_json, created_by) VALUES (?, ?, ?, ?, ?)'
      )
      .run(`${src.name} (Kopie)`, src.category, src.description, src.layout_json, req.user!.id);
    writeAudit('user', String(req.user!.id), 'template_duplicated', 'template', String(info.lastInsertRowid), getClientIp(req));
    res.status(201).json({
      template: db.prepare('SELECT * FROM print_templates WHERE id = ?').get(Number(info.lastInsertRowid)),
    });
  });

  app.delete('/api/v1/templates/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM print_templates WHERE id = ?').run(id);
    writeAudit('user', String(req.user!.id), 'template_deleted', 'template', String(id), getClientIp(req));
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Documents Upload & Secure Storage
  // -------------------------------------------------------------------------
  app.get('/api/v1/documents', requireUserAuth, (_req, res) => {
    const rows = db.prepare('SELECT * FROM uploaded_documents ORDER BY id DESC').all();
    res.json({ documents: rows });
  });

  app.post('/api/v1/documents', requireUserAuth, (req: AuthedRequest, res) => {
    try {
      const filename = String(req.body?.filename ?? '');
      const base64Data = String(req.body?.base64_data ?? '');
      const rawB64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const buf = Buffer.from(rawB64, 'base64');
      const { safeName, ext, mime } = validateUploadBuffer(filename, buf);

      const checksum = crypto.createHash('sha256').update(buf).digest('hex');
      const storedKey = `${crypto.randomBytes(16).toString('hex')}${ext}`;
      const targetPath = path.resolve(UPLOAD_DIR, storedKey);
      if (!targetPath.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) {
        res.status(400).json({ error: 'Ungültiger Speicherpfad.' });
        return;
      }
      fs.writeFileSync(targetPath, buf);

      const convStatus = ext === '.docx' || ext === '.xlsx' ? 'Konvertiert' : 'Bereit';
      const info = db
        .prepare(
          `INSERT INTO uploaded_documents
          (original_filename, stored_key, mime_type, extension, size_bytes, sha256_checksum, storage_backend, conversion_status, uploaded_by)
          VALUES (?, ?, ?, ?, ?, ?, 'local', ?, ?)`
        )
        .run(safeName, storedKey, mime, ext, buf.length, checksum, convStatus, req.user!.id);

      writeAudit('user', String(req.user!.id), 'document_uploaded', 'document', String(info.lastInsertRowid), getClientIp(req));
      res.status(201).json({
        document: db
          .prepare('SELECT * FROM uploaded_documents WHERE id = ?')
          .get(Number(info.lastInsertRowid)),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload fehlgeschlagen.' });
    }
  });

  app.get('/api/v1/documents/:id/content', requireUserAuth, (req, res) => {
    const id = Number(req.params.id);
    const doc = db.prepare('SELECT * FROM uploaded_documents WHERE id = ?').get(id) as
      | { stored_key: string; mime_type: string; extension: string }
      | undefined;
    if (!doc) {
      res.status(404).json({ error: 'Dokument nicht gefunden.' });
      return;
    }
    const targetPath = path.resolve(UPLOAD_DIR, doc.stored_key);
    if (!targetPath.startsWith(path.resolve(UPLOAD_DIR) + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Datei nicht vorhanden.' });
      return;
    }
    const buf = fs.readFileSync(targetPath);
    if (['.txt', '.csv'].includes(doc.extension)) {
      res.json({ type: 'text', text: buf.toString('utf8').slice(0, 8000) });
      return;
    }
    if (['.png', '.jpg', '.jpeg'].includes(doc.extension)) {
      res.json({ type: 'image', data_url: `data:${doc.mime_type};base64,${buf.toString('base64')}` });
      return;
    }
    res.json({ type: 'binary', size_bytes: buf.length, extension: doc.extension });
  });

  app.delete('/api/v1/documents/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const doc = db.prepare('SELECT stored_key FROM uploaded_documents WHERE id = ?').get(id) as
      | { stored_key: string }
      | undefined;
    if (doc) {
      const targetPath = path.resolve(UPLOAD_DIR, doc.stored_key);
      if (targetPath.startsWith(path.resolve(UPLOAD_DIR) + path.sep) && fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
      db.prepare('DELETE FROM uploaded_documents WHERE id = ?').run(id);
      writeAudit('user', String(req.user!.id), 'document_deleted', 'document', String(id), getClientIp(req));
    }
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // API Keys Management
  // -------------------------------------------------------------------------
  app.get('/api/v1/keys', requireUserAuth, (_req, res) => {
    const rows = db
      .prepare('SELECT id, name, key_prefix, scopes_json, is_active, last_used_at, created_at FROM api_keys ORDER BY id DESC')
      .all() as Array<{
      id: number;
      name: string;
      key_prefix: string;
      scopes_json: string;
      is_active: number;
      last_used_at: string | null;
      created_at: string;
    }>;
    res.json({
      keys: rows.map((r) => ({
        ...r,
        is_active: Boolean(r.is_active),
        scopes: JSON.parse(r.scopes_json) as string[],
      })),
    });
  });

  app.post('/api/v1/keys', requireUserAuth, (req: AuthedRequest, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 80);
    if (name.length < 2) {
      res.status(400).json({ error: 'Bitte einen Namen für den API-Key angeben.' });
      return;
    }
    const allowed = new Set(['print:write', 'print:read', 'print:cancel']);
    const rawScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['print:write', 'print:read'];
    const scopes = rawScopes.filter((s: unknown) => typeof s === 'string' && allowed.has(s));
    if (scopes.length === 0) scopes.push('print:read');

    const rawSecret = `ph_live_${crypto.randomBytes(24).toString('base64url')}`;
    const prefix = rawSecret.slice(0, 14);
    const keyHash = hashToken(rawSecret);

    const info = db
      .prepare('INSERT INTO api_keys (name, key_prefix, key_hash, scopes_json, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(name, prefix, keyHash, JSON.stringify(scopes), req.user!.id);

    writeAudit('user', String(req.user!.id), 'api_key_created', 'api_key', String(info.lastInsertRowid), getClientIp(req), {
      name,
      scopes,
    });
    const row = db
      .prepare('SELECT id, name, key_prefix, scopes_json, is_active, last_used_at, created_at FROM api_keys WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as {
      id: number;
      name: string;
      key_prefix: string;
      scopes_json: string;
      is_active: number;
      last_used_at: string | null;
      created_at: string;
    };
    res.status(201).json({
      key: { ...row, is_active: Boolean(row.is_active), scopes: JSON.parse(row.scopes_json) },
      secret: rawSecret,
    });
  });

  app.post('/api/v1/keys/:id/toggle', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('UPDATE api_keys SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?').run(id);
    writeAudit('user', String(req.user!.id), 'api_key_toggled', 'api_key', String(id), getClientIp(req));
    res.json({ ok: true });
  });

  app.delete('/api/v1/keys/:id', requireUserAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    writeAudit('user', String(req.user!.id), 'api_key_deleted', 'api_key', String(id), getClientIp(req));
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // System Settings, Audit Logs & Bundle Downloads
  // -------------------------------------------------------------------------
  app.post('/api/v1/settings', requireUserAuth, (req: AuthedRequest, res) => {
    const allowedKeys = new Set([
      'company_name',
      'company_address',
      'default_footer',
      'storage_backend',
      'cloudflare_proxied',
      'allowed_origins',
    ]);
    const upsert = db.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, datetime('now', 'localtime'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')`
    );
    for (const [k, v] of Object.entries(req.body ?? {})) {
      if (allowedKeys.has(k)) upsert.run(k, String(v).trim().slice(0, 200));
    }
    writeAudit('user', String(req.user!.id), 'settings_updated', 'system_settings', '', getClientIp(req));
    res.json({ ok: true });
  });

  app.get('/api/v1/audit', requireUserAuth, (_req, res) => {
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all();
    res.json({ logs });
  });

  const buildZipResponse = async (sourceDir: string, extraFiles: string[], filename: string, res: Response) => {
    const zip = new JSZip();
    const baseResolved = path.resolve(sourceDir);
    const walk = (dir: string, folder: JSZip) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['.venv', '__pycache__'].includes(entry.name)) continue;
        const full = path.resolve(dir, entry.name);
        if (!full.startsWith(baseResolved + path.sep)) continue;
        if (entry.isDirectory()) {
          const sub = folder.folder(entry.name);
          if (sub) walk(full, sub);
        } else if (entry.isFile()) {
          folder.file(entry.name, fs.readFileSync(full));
        }
      }
    };
    walk(baseResolved, zip);
    for (const rel of extraFiles) {
      const full = path.resolve(ROOT_DIR, rel);
      if (full.startsWith(path.resolve(ROOT_DIR) + path.sep) && fs.existsSync(full)) {
        zip.file(path.basename(rel), fs.readFileSync(full));
      }
    }
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  };

  app.get('/api/v1/export/cloud.zip', requireUserAuth, async (_req, res) => {
    await buildZipResponse(CLOUD_DIR, ['render.yaml'], 'printhub-cloud-render.zip', res);
  });

  app.get('/api/v1/export/agent.zip', requireUserAuth, async (_req, res) => {
    await buildZipResponse(AGENT_DIR, [], 'printhub-raspberry-pi-agent.zip', res);
  });

  // Vite dev middleware or production static
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PrintHub Server läuft auf http://0.0.0.0:${PORT}`);
  });
}

startServer();

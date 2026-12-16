export type NavSection =
  | 'dashboard'
  | 'print'
  | 'documents'
  | 'designer'
  | 'queue'
  | 'history'
  | 'templates'
  | 'api'
  | 'devices'
  | 'settings'
  | 'security';

export interface AuthUser {
  id: number;
  email: string;
  display_name: string;
  role: string;
  totp_enabled: boolean;
}

export interface DeviceRecord {
  id: number;
  name: string;
  device_uid: string;
  is_paired: number;
  is_active: number;
  status: 'Online' | 'Offline' | 'Deaktiviert';
  firmware_version: string;
  local_ip: string;
  last_seen_at: string | null;
  created_at: string;
}

export interface PrinterRecord {
  id: number;
  device_id: number;
  name: string;
  model: string;
  interface_type: 'USB' | 'CUPS';
  usb_vendor_id: string;
  usb_product_id: string;
  paper_width_mm: 58 | 80;
  print_density: number;
  auto_feed_lines: number;
  auto_cut: number;
  image_scale: number;
  status: 'Online' | 'Offline' | 'Fehler' | 'Papierende';
  status_detail: string;
  updated_at: string;
}

export type JobStatus =
  | 'Wartend'
  | 'Wird verarbeitet'
  | 'Wird gedruckt'
  | 'Erfolgreich'
  | 'Fehlgeschlagen'
  | 'Abgebrochen'
  | 'Unklar';

export interface CloudPrintJob {
  id: number;
  job_uid: string;
  printer_id: number | null;
  device_id: number | null;
  document_id: number | null;
  external_reference_id: string | null;
  idempotency_key: string | null;
  source: 'web' | 'api' | 'template';
  job_type: 'text' | 'receipt' | 'document' | 'code' | 'test';
  title: string;
  status: JobStatus;
  priority: number;
  copies: number;
  retry_count: number;
  payload_json: string;
  escpos_bytes: number;
  error_message: string;
  unclear_reason: string;
  claimed_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TemplateRecord {
  id: number;
  name: string;
  category: string;
  description: string;
  layout_json: string;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: number;
  original_filename: string;
  stored_key: string;
  mime_type: string;
  extension: string;
  size_bytes: number;
  sha256_checksum: string;
  storage_backend: string;
  conversion_status: string;
  created_at: string;
}

export interface ApiKeyRecord {
  id: number;
  name: string;
  key_prefix: string;
  scopes: string[];
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface AuditLogRecord {
  id: number;
  actor_type: string;
  actor_id: string;
  action: string;
  target_type: string;
  target_id: string;
  ip_address: string;
  details_json: string;
  created_at: string;
}

export interface ReceiptItem {
  name: string;
  qty: number;
  price: number;
}

export interface ReceiptPayload {
  company_name: string;
  company_address: string;
  heading: string;
  header_align: 'left' | 'center' | 'right';
  show_datetime: boolean;
  items: ReceiptItem[];
  tax_rate: number;
  discount: number;
  qr_text: string;
  barcode_type?: 'NONE' | 'CODE128' | 'EAN13' | 'EAN8';
  barcode_value?: string;
  footer: string;
  logo_data_url: string;
  copies: number;
  auto_cut: boolean;
}

export interface FreeTextPayload {
  document_name: string;
  heading?: string;
  text: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
  italic: boolean;
  size: 'normal' | 'double_height' | 'double_width' | 'large';
  divider: boolean;
  qr_text: string;
  barcode_type?: 'NONE' | 'CODE128' | 'EAN13' | 'EAN8';
  barcode_value?: string;
  logo_data_url: string;
  feed_lines: number;
  copies: number;
  auto_cut: boolean;
}

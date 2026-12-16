import { ChangeEvent, FormEvent, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  Printer,
  QrCode,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../api';
import type { CloudPrintJob, FreeTextPayload, PrinterRecord } from '../types';
import { ThermalPreview } from './ThermalPreview';

interface UniversalPrintViewProps {
  printer: PrinterRecord | undefined;
  onQueued: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function UniversalPrintView({ printer, onQueued, onNotify }: UniversalPrintViewProps) {
  const [tab, setTab] = useState<'text' | 'codes'>('text');
  const [submitting, setSubmitting] = useState(false);

  const [textForm, setTextForm] = useState<FreeTextPayload>({
    document_name: 'Hinweiszettel',
    heading: 'LAGERHINWEIS',
    text: 'Palettenplatz B-14 prüfen.\nWareneingang vollständig verbucht.',
    align: 'left',
    bold: false,
    italic: false,
    size: 'normal',
    divider: true,
    qr_text: '',
    barcode_type: 'NONE',
    barcode_value: '',
    logo_data_url: '',
    feed_lines: printer?.auto_feed_lines ?? 4,
    copies: 1,
    auto_cut: printer ? Boolean(printer.auto_cut) : true,
  });

  const [priority, setPriority] = useState(5);
  const [codeForm, setCodeForm] = useState<{
    title: string;
    codeType: 'QR' | 'CODE128' | 'EAN13' | 'EAN8';
    value: string;
    copies: number;
  }>({
    title: 'Artikel-Barcode',
    codeType: 'CODE128',
    value: 'ART-2026-0815',
    copies: 1,
  });

  const paperWidthMm: 58 | 80 = printer?.paper_width_mm === 58 ? 58 : 80;

  const handleLogo = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) {
      onNotify('Logo darf maximal 1,5 MB groß sein.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setTextForm((p) => ({ ...p, logo_data_url: String(reader.result || '') }));
    reader.readAsDataURL(file);
  };

  const submitText = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiFetch<{ job: CloudPrintJob }>('/api/v1/print/jobs', {
        method: 'POST',
        body: {
          job_type: 'text',
          title: textForm.document_name || 'Textdruck',
          printer_id: printer?.id,
          priority,
          copies: textForm.copies,
          payload: textForm,
        },
      });
      await onQueued();
      onNotify(`Druckauftrag ${res.job.job_uid} in Warteschlange eingereiht.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Fehler beim Einreihen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!codeForm.value.trim()) {
      onNotify('Bitte Code-Inhalt eingeben.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ job: CloudPrintJob }>('/api/v1/print/jobs', {
        method: 'POST',
        body: {
          job_type: 'code',
          title: codeForm.title || `${codeForm.codeType}-Code`,
          printer_id: printer?.id,
          priority,
          copies: codeForm.copies,
          payload: {
            code_type: codeForm.codeType,
            value: codeForm.value.trim(),
          },
        },
      });
      await onQueued();
      onNotify(`Code-Auftrag ${res.job.job_uid} eingereiht.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Fehler beim Code-Druck.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <h2 className="font-display text-base font-semibold text-zinc-900">
            Universeller Druckauftrag
          </h2>
          <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('text')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'text' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              Text &amp; Grafik
            </button>
            <button
              type="button"
              onClick={() => setTab('codes')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'codes' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              QR &amp; Barcodes
            </button>
          </div>
        </div>

        {tab === 'text' ? (
          <form onSubmit={submitText} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Auftragstitel
                </label>
                <input
                  type="text"
                  value={textForm.document_name}
                  onChange={(e) => setTextForm((p) => ({ ...p, document_name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Überschrift (optional)
                </label>
                <input
                  type="text"
                  value={textForm.heading || ''}
                  onChange={(e) => setTextForm((p) => ({ ...p, heading: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-zinc-700">Text &amp; Stil</label>
                <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-lg">
                  {(['left', 'center', 'right'] as const).map((al) => {
                    const Icon = al === 'left' ? AlignLeft : al === 'center' ? AlignCenter : AlignRight;
                    return (
                      <button
                        key={al}
                        type="button"
                        onClick={() => setTextForm((p) => ({ ...p, align: al }))}
                        className={`p-1.5 rounded-md cursor-pointer ${
                          textForm.align === al ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    );
                  })}
                  <span className="w-px h-4 bg-zinc-300 mx-0.5" />
                  <button
                    type="button"
                    onClick={() => setTextForm((p) => ({ ...p, bold: !p.bold }))}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      textForm.bold ? 'bg-white text-red-600 shadow-xs' : 'text-zinc-500'
                    }`}
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTextForm((p) => ({ ...p, italic: !p.italic }))}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      textForm.italic ? 'bg-white text-red-600 shadow-xs' : 'text-zinc-500'
                    }`}
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <textarea
                rows={5}
                value={textForm.text}
                onChange={(e) => setTextForm((p) => ({ ...p, text: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Schriftgröße
                </label>
                <select
                  value={textForm.size}
                  onChange={(e) =>
                    setTextForm((p) => ({ ...p, size: e.target.value as FreeTextPayload['size'] }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
                >
                  <option value="normal">Standard (1x)</option>
                  <option value="double_height">Doppelte Höhe</option>
                  <option value="double_width">Doppelte Breite</option>
                  <option value="large">Groß (2x2)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Kopien</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={textForm.copies}
                  onChange={(e) =>
                    setTextForm((p) => ({ ...p, copies: Math.max(1, Number(e.target.value) || 1) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Priorität (1–10)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={priority}
                  onChange={(e) => setPriority(Math.max(1, Math.min(10, Number(e.target.value) || 5)))}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Optionaler QR-Code
                </label>
                <input
                  type="text"
                  value={textForm.qr_text}
                  onChange={(e) => setTextForm((p) => ({ ...p, qr_text: e.target.value }))}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Logo / Bild (PNG/JPG)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={handleLogo}
                    className="w-full text-xs text-zinc-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-zinc-200 file:text-xs file:font-semibold file:bg-zinc-50"
                  />
                  {textForm.logo_data_url && (
                    <button
                      type="button"
                      onClick={() => setTextForm((p) => ({ ...p, logo_data_url: '' }))}
                      className="p-2 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-5 text-sm text-zinc-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={textForm.divider}
                  onChange={(e) => setTextForm((p) => ({ ...p, divider: e.target.checked }))}
                />
                <span>Trennlinie anhängen</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={textForm.auto_cut}
                  onChange={(e) => setTextForm((p) => ({ ...p, auto_cut: e.target.checked }))}
                />
                <span>Papierschnitt (GS V)</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              <Printer className="w-4 h-4" />
              <span>{submitting ? 'Wird eingereiht...' : 'Druckauftrag senden'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Bezeichnung</label>
              <input
                type="text"
                value={codeForm.title}
                onChange={(e) => setCodeForm((c) => ({ ...c, title: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Code-Typ</label>
                <select
                  value={codeForm.codeType}
                  onChange={(e) =>
                    setCodeForm((c) => ({
                      ...c,
                      codeType: e.target.value as 'QR' | 'CODE128' | 'EAN13' | 'EAN8',
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
                >
                  <option value="CODE128">Code128 (Alphanumerisch)</option>
                  <option value="EAN13">EAN-13 (13 Ziffern)</option>
                  <option value="EAN8">EAN-8 (8 Ziffern)</option>
                  <option value="QR">QR-Code</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Kopien</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={codeForm.copies}
                  onChange={(e) =>
                    setCodeForm((c) => ({ ...c, copies: Math.max(1, Number(e.target.value) || 1) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Wert / Inhalt
              </label>
              <input
                type="text"
                value={codeForm.value}
                onChange={(e) => setCodeForm((c) => ({ ...c, value: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              <QrCode className="w-4 h-4" />
              <span>{submitting ? 'Wird eingereiht...' : 'Code drucken'}</span>
            </button>
          </form>
        )}
      </div>

      <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        <h2 className="font-display text-base font-semibold text-zinc-900 mb-4">
          Live-Thermovorschau ({paperWidthMm} mm)
        </h2>
        {tab === 'text' ? (
          <ThermalPreview
            mode="text"
            paperWidthMm={paperWidthMm}
            density={printer?.print_density ?? 2}
            imageScale={printer?.image_scale ?? 100}
            freeText={textForm}
          />
        ) : (
          <ThermalPreview
            mode="code"
            paperWidthMm={paperWidthMm}
            density={printer?.print_density ?? 2}
            codePreview={{ codeType: codeForm.codeType, value: codeForm.value }}
          />
        )}
      </div>
    </div>
  );
}

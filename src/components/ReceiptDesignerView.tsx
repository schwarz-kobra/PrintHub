import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import { Plus, Printer, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import type { CloudPrintJob, PrinterRecord, ReceiptPayload, TemplateRecord } from '../types';
import { ThermalPreview } from './ThermalPreview';

interface ReceiptDesignerViewProps {
  printer: PrinterRecord | undefined;
  editingTemplate: TemplateRecord | null;
  onClearEditingTemplate: () => void;
  onQueued: () => Promise<void>;
  onTemplateSaved: () => void;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

const DEFAULT_RECEIPT: ReceiptPayload = {
  company_name: 'PrintHub Store',
  company_address: 'Musterstraße 12, 80331 München',
  heading: 'VERKAUFSBELEG',
  header_align: 'center',
  show_datetime: true,
  items: [
    { name: 'Espresso Doppio', qty: 2, price: 3.4 },
    { name: 'Buttercroissant', qty: 1, price: 2.2 },
  ],
  tax_rate: 19,
  discount: 0,
  qr_text: 'https://printhub.local/beleg/1043',
  barcode_type: 'CODE128',
  barcode_value: 'INV-2026-1043',
  footer: 'Vielen Dank für Ihren Einkauf!',
  logo_data_url: '',
  copies: 1,
  auto_cut: true,
};

export function ReceiptDesignerView({
  printer,
  editingTemplate,
  onClearEditingTemplate,
  onQueued,
  onTemplateSaved,
  onNotify,
}: ReceiptDesignerViewProps) {
  const [templateName, setTemplateName] = useState('Meine Beleg-Vorlage');
  const [templateCategory, setTemplateCategory] = useState('Verkaufsbeleg');
  const [receipt, setReceipt] = useState<ReceiptPayload>(DEFAULT_RECEIPT);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (editingTemplate) {
      setTemplateName(editingTemplate.name);
      setTemplateCategory(editingTemplate.category);
      try {
        const parsed = JSON.parse(editingTemplate.layout_json);
        setReceipt({ ...DEFAULT_RECEIPT, ...parsed });
      } catch {
        setReceipt(DEFAULT_RECEIPT);
      }
    }
  }, [editingTemplate]);

  const subtotal = receipt.items.reduce(
    (sum, item) => sum + Math.max(1, item.qty) * Math.max(0, item.price),
    0
  );
  const total = Math.max(0, subtotal - Math.max(0, receipt.discount || 0));

  const updateItem = (idx: number, patch: Partial<{ name: string; qty: number; price: number }>) => {
    setReceipt((prev) => ({
      ...prev,
      items: prev.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    }));
  };

  const handleLogo = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) {
      onNotify('Logo darf maximal 1,5 MB groß sein.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setReceipt((r) => ({ ...r, logo_data_url: String(reader.result || '') }));
    reader.readAsDataURL(file);
  };

  const handlePrint = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiFetch<{ job: CloudPrintJob }>('/api/v1/print/jobs', {
        method: 'POST',
        body: {
          job_type: 'receipt',
          title: `${receipt.heading || 'Beleg'} — ${receipt.company_name}`,
          printer_id: printer?.id,
          copies: receipt.copies,
          payload: receipt,
        },
      });
      await onQueued();
      onNotify(`Beleg-Auftrag ${res.job.job_uid} eingereiht.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Fehler beim Einreihen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) {
      onNotify('Bitte einen Vorlagennamen eingeben.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (editingTemplate) {
        await apiFetch(`/api/v1/templates/${editingTemplate.id}`, {
          method: 'PUT',
          body: {
            name: templateName.trim(),
            category: templateCategory,
            description: `${receipt.heading} · ${receipt.items.length} Positionen`,
            layout: receipt,
          },
        });
        onNotify(`Vorlage "${templateName}" aktualisiert.`, 'success');
      } else {
        await apiFetch('/api/v1/templates', {
          method: 'POST',
          body: {
            name: templateName.trim(),
            category: templateCategory,
            description: `${receipt.heading} · ${receipt.items.length} Positionen`,
            layout: receipt,
          },
        });
        onNotify(`Vorlage "${templateName}" gespeichert.`, 'success');
      }
      onTemplateSaved();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Visueller Beleg-Designer
            </h2>
            {editingTemplate && (
              <p className="text-xs text-red-700 mt-0.5">
                Bearbeitet Vorlage: {editingTemplate.name}{' '}
                <button
                  type="button"
                  onClick={onClearEditingTemplate}
                  className="underline ml-1 cursor-pointer"
                >
                  Neu erstellen
                </button>
              </p>
            )}
          </div>
          <span className="font-mono text-xs text-zinc-500 tabular-nums">
            Summe: {total.toFixed(2)} EUR
          </span>
        </div>

        {/* Vorlage speichern Leiste */}
        <div className="p-3.5 rounded-lg bg-zinc-50 border border-zinc-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-5">
            <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
              Vorlagenname
            </label>
            <input
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Kategorie</label>
            <select
              value={templateCategory}
              onChange={(e) => setTemplateCategory(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs"
            >
              <option>Verkaufsbeleg</option>
              <option>Inventarbeleg</option>
              <option>Bestellung</option>
              <option>Lieferschein</option>
              <option>Rechnung</option>
              <option>Rückgabebeleg</option>
              <option>Individueller Beleg</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <button
              type="button"
              onClick={handleSaveTemplate}
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{editingTemplate ? 'Aktualisieren' : 'Speichern'}</span>
            </button>
          </div>
        </div>

        <form onSubmit={handlePrint} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Firmenname</label>
              <input
                type="text"
                value={receipt.company_name}
                onChange={(e) => setReceipt((r) => ({ ...r, company_name: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Überschrift</label>
              <input
                type="text"
                value={receipt.heading}
                onChange={(e) => setReceipt((r) => ({ ...r, heading: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              Adresse / Kopftext
            </label>
            <textarea
              rows={2}
              value={receipt.company_address}
              onChange={(e) => setReceipt((r) => ({ ...r, company_address: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Kopf-Ausrichtung
              </label>
              <select
                value={receipt.header_align}
                onChange={(e) =>
                  setReceipt((r) => ({
                    ...r,
                    header_align: e.target.value as ReceiptPayload['header_align'],
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
              >
                <option value="center">Zentriert</option>
                <option value="left">Linksbündig</option>
                <option value="right">Rechtsbündig</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Logo hochladen
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={handleLogo}
                  className="w-full text-xs text-zinc-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-zinc-200 file:text-xs file:font-semibold file:bg-zinc-50"
                />
                {receipt.logo_data_url && (
                  <button
                    type="button"
                    onClick={() => setReceipt((r) => ({ ...r, logo_data_url: '' }))}
                    className="p-2 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-zinc-100">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold text-zinc-700">Artikelpositionen</span>
              <button
                type="button"
                onClick={() =>
                  setReceipt((r) => ({
                    ...r,
                    items: [...r.items, { name: 'Neuer Artikel', qty: 1, price: 2.0 }],
                  }))
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Position</span>
              </button>
            </div>
            <div className="space-y-2">
              {receipt.items.map((item, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={item.name}
                    onChange={(e) => updateItem(idx, { name: e.target.value })}
                    className="col-span-6 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-sm"
                  />
                  <input
                    type="number"
                    min={1}
                    value={item.qty}
                    onChange={(e) => updateItem(idx, { qty: Math.max(1, Number(e.target.value) || 1) })}
                    className="col-span-2 px-2 py-1.5 rounded-lg border border-zinc-200 font-mono text-sm text-right"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={item.price}
                    onChange={(e) => updateItem(idx, { price: Math.max(0, Number(e.target.value) || 0) })}
                    className="col-span-3 px-2 py-1.5 rounded-lg border border-zinc-200 font-mono text-sm text-right"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setReceipt((r) =>
                        r.items.length > 1
                          ? { ...r, items: r.items.filter((_, i) => i !== idx) }
                          : r
                      )
                    }
                    className="col-span-1 flex justify-center p-1.5 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">MwSt. (%)</label>
              <input
                type="number"
                step="0.5"
                value={receipt.tax_rate}
                onChange={(e) => setReceipt((r) => ({ ...r, tax_rate: Number(e.target.value) || 0 }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Rabatt (EUR)</label>
              <input
                type="number"
                step="0.01"
                value={receipt.discount}
                onChange={(e) => setReceipt((r) => ({ ...r, discount: Number(e.target.value) || 0 }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Kopien</label>
              <input
                type="number"
                min={1}
                max={20}
                value={receipt.copies}
                onChange={(e) =>
                  setReceipt((r) => ({ ...r, copies: Math.max(1, Number(e.target.value) || 1) }))
                }
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">QR-Code</label>
              <input
                type="text"
                value={receipt.qr_text}
                onChange={(e) => setReceipt((r) => ({ ...r, qr_text: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Barcode-Typ</label>
              <select
                value={receipt.barcode_type || 'NONE'}
                onChange={(e) =>
                  setReceipt((r) => ({
                    ...r,
                    barcode_type: e.target.value as ReceiptPayload['barcode_type'],
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
              >
                <option value="NONE">Kein Barcode</option>
                <option value="CODE128">Code128</option>
                <option value="EAN13">EAN-13</option>
                <option value="EAN8">EAN-8</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Barcode-Wert</label>
              <input
                type="text"
                value={receipt.barcode_value || ''}
                onChange={(e) => setReceipt((r) => ({ ...r, barcode_value: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Fußzeile</label>
            <textarea
              rows={2}
              value={receipt.footer}
              onChange={(e) => setReceipt((r) => ({ ...r, footer: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
            />
          </div>

          <div className="flex flex-wrap gap-5 text-sm text-zinc-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={receipt.show_datetime}
                onChange={(e) => setReceipt((r) => ({ ...r, show_datetime: e.target.checked }))}
              />
              <span>Datum &amp; Uhrzeit</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={receipt.auto_cut}
                onChange={(e) => setReceipt((r) => ({ ...r, auto_cut: e.target.checked }))}
              />
              <span>Automatisch schneiden</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <Printer className="w-4 h-4" />
            <span>{submitting ? 'Wird eingereiht...' : 'Beleg an Druckwarteschlange senden'}</span>
          </button>
        </form>
      </div>

      <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] lg:sticky lg:top-6">
        <h2 className="font-display text-base font-semibold text-zinc-900 mb-4">
          Live-Thermovorschau ({printer?.paper_width_mm ?? 80} mm)
        </h2>
        <ThermalPreview
          mode="receipt"
          paperWidthMm={printer?.paper_width_mm === 58 ? 58 : 80}
          density={printer?.print_density ?? 2}
          imageScale={printer?.image_scale ?? 100}
          receipt={receipt}
        />
      </div>
    </div>
  );
}

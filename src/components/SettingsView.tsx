import { FormEvent, useState } from 'react';
import { Download, Save } from 'lucide-react';
import { apiFetch, downloadZip } from '../api';
import type { PrinterRecord } from '../types';

interface SettingsViewProps {
  printer: PrinterRecord | undefined;
  sysSettings: Record<string, string>;
  onUpdated: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function SettingsView({
  printer,
  sysSettings,
  onUpdated,
  onNotify,
}: SettingsViewProps) {
  const [paperWidth, setPaperWidth] = useState<number>(printer?.paper_width_mm ?? 80);
  const [density, setDensity] = useState<number>(printer?.print_density ?? 2);
  const [feedLines, setFeedLines] = useState<number>(printer?.auto_feed_lines ?? 4);
  const [autoCut, setAutoCut] = useState<boolean>(printer ? Boolean(printer.auto_cut) : true);
  const [imageScale, setImageScale] = useState<number>(printer?.image_scale ?? 100);

  const [companyName, setCompanyName] = useState(sysSettings.company_name || 'PrintHub Store');
  const [companyAddress, setCompanyAddress] = useState(
    sysSettings.company_address || 'Musterstraße 12, 80331 München'
  );
  const [defaultFooter, setDefaultFooter] = useState(
    sysSettings.default_footer || 'Vielen Dank für Ihren Einkauf!'
  );
  const [storageBackend, setStorageBackend] = useState(sysSettings.storage_backend || 'local');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (printer) {
        await apiFetch(`/api/v1/printers/${printer.id}`, {
          method: 'PATCH',
          body: {
            paper_width_mm: paperWidth,
            print_density: density,
            auto_feed_lines: feedLines,
            auto_cut: autoCut,
            image_scale: imageScale,
            status: printer.status,
          },
        });
      }
      await apiFetch('/api/v1/settings', {
        method: 'POST',
        body: {
          company_name: companyName,
          company_address: companyAddress,
          default_footer: defaultFooter,
          storage_backend: storageBackend,
        },
      });
      await onUpdated();
      onNotify('Drucker- und Systemeinstellungen gespeichert.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        <h2 className="font-display text-base font-semibold text-zinc-900 mb-4">
          Drucker- &amp; Cloud-Einstellungen
        </h2>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Papierbreite (Epson TM-T20II)
              </label>
              <select
                value={paperWidth}
                onChange={(e) => setPaperWidth(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
              >
                <option value={80}>80 mm (576 px / 48 Zeichen)</option>
                <option value={58}>58 mm (384 px / 32 Zeichen)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Druckdichte (0–4)
              </label>
              <select
                value={density}
                onChange={(e) => setDensity(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
              >
                <option value={0}>0 — Hell</option>
                <option value={1}>1 — Standard</option>
                <option value={2}>2 — Mittel-Dunkel</option>
                <option value={3}>3 — Dunkel</option>
                <option value={4}>4 — Sehr dunkel</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Automatischer Papiervorschub (Zeilen)
              </label>
              <input
                type="number"
                min={0}
                max={10}
                value={feedLines}
                onChange={(e) => setFeedLines(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Bildskalierung ({imageScale}%)
              </label>
              <input
                type="range"
                min={30}
                max={100}
                step={5}
                value={imageScale}
                onChange={(e) => setImageScale(Number(e.target.value))}
                className="w-full accent-red-600 mt-2"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-sm text-zinc-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoCut}
              onChange={(e) => setAutoCut(e.target.checked)}
            />
            <span>Papierschnitt (GS V) nach jedem Druckauftrag aktivieren</span>
          </label>

          <div className="pt-3 border-t border-zinc-100 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Standard-Firmenname
              </label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Standard-Adresse
              </label>
              <input
                type="text"
                value={companyAddress}
                onChange={(e) => setCompanyAddress(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Standard-Fußzeile
              </label>
              <input
                type="text"
                value={defaultFooter}
                onChange={(e) => setDefaultFooter(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Dateiablage-Schnittstelle (Storage)
              </label>
              <select
                value={storageBackend}
                onChange={(e) => setStorageBackend(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm bg-white"
              >
                <option value="local">Lokaler Serverspeicher (Standard)</option>
                <option value="r2">Cloudflare R2 (S3-kompatibel über Umgebungsvariablen)</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Speichert...' : 'Einstellungen speichern'}</span>
          </button>
        </form>
      </div>

      <div className="lg:col-span-5 space-y-5">
        <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-3">
          <h2 className="font-display text-base font-semibold text-zinc-900">
            Produktions-Pakete herunterladen
          </h2>
          <p className="text-xs text-zinc-600 leading-relaxed">
            Laden Sie die vollständigen Deploy- und Installationspakete für Render (FastAPI +
            PostgreSQL + <code>render.yaml</code>) sowie den Raspberry Pi 4B Agenten direkt
            herunter.
          </p>
          <button
            type="button"
            onClick={() => downloadZip('/api/v1/export/cloud.zip', 'printhub-cloud-render.zip')}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Cloud-Backend &amp; Render Blueprint (.zip)</span>
          </button>
          <button
            type="button"
            onClick={() => downloadZip('/api/v1/export/agent.zip', 'printhub-raspberry-pi-agent.zip')}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-900 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Raspberry Pi 4B Agent Paket (.zip)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

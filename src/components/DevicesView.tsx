import { FormEvent, useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, Power, Printer, RefreshCw, Server, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import type { DeviceRecord, PrinterRecord } from '../types';

interface DevicesViewProps {
  onUpdated: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function DevicesView({ onUpdated, onNotify }: DevicesViewProps) {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [printers, setPrinters] = useState<PrinterRecord[]>([]);
  const [newName, setNewName] = useState('Raspberry Pi 4B — Filiale');
  const [pairingInfo, setPairingInfo] = useState<{ code: string; uid: string } | null>(null);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    try {
      const res = await apiFetch<{ devices: DeviceRecord[]; printers: PrinterRecord[] }>(
        '/api/v1/devices'
      );
      setDevices(res.devices);
      setPrinters(res.printers);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Geräte konnten nicht geladen werden.', 'error');
    }
  }, [onNotify]);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  const handleAddDevice = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ device: DeviceRecord; pairing_code: string }>(
        '/api/v1/devices/pairing',
        { method: 'POST', body: { name: newName } }
      );
      setPairingInfo({ code: res.pairing_code, uid: res.device.device_uid });
      await loadDevices();
      await onUpdated();
      onNotify('Neues Gerät angelegt. Kopplungscode ist 15 Minuten gültig.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Fehler beim Anlegen.', 'error');
    }
  };

  const handleRename = async (dev: DeviceRecord) => {
    const next = window.prompt('Neuer Gerätename:', dev.name);
    if (!next || !next.trim()) return;
    await apiFetch(`/api/v1/devices/${dev.id}`, {
      method: 'PATCH',
      body: { name: next.trim() },
    });
    await loadDevices();
    await onUpdated();
  };

  const handleToggleActive = async (dev: DeviceRecord) => {
    await apiFetch(`/api/v1/devices/${dev.id}`, {
      method: 'PATCH',
      body: { is_active: !dev.is_active },
    });
    await loadDevices();
    await onUpdated();
  };

  const handleRotateToken = async (devId: number) => {
    const res = await apiFetch<{ device_token: string }>(`/api/v1/devices/${devId}/rotate-token`, {
      method: 'POST',
      body: {},
    });
    setRotatedToken(res.device_token);
    await loadDevices();
    await onUpdated();
    onNotify('Neues Geräte-Token erstellt.', 'success');
  };

  const handleDeleteDevice = async (devId: number) => {
    await apiFetch(`/api/v1/devices/${devId}`, { method: 'DELETE' });
    await loadDevices();
    await onUpdated();
    onNotify('Gerät entfernt.', 'success');
  };

  const handlePrinterStatus = async (printer: PrinterRecord, status: PrinterRecord['status']) => {
    await apiFetch(`/api/v1/printers/${printer.id}`, {
      method: 'PATCH',
      body: {
        paper_width_mm: printer.paper_width_mm,
        print_density: printer.print_density,
        auto_feed_lines: printer.auto_feed_lines,
        auto_cut: Boolean(printer.auto_cut),
        image_scale: printer.image_scale,
        status,
      },
    });
    await loadDevices();
    await onUpdated();
    onNotify(`Druckerstatus auf "${status}" aktualisiert.`, 'success');
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        <h2 className="font-display text-base font-semibold text-zinc-900 mb-2">
          Raspberry Pi hinzufügen &amp; koppeln
        </h2>
        <p className="text-xs text-zinc-600 mb-4">
          Erzeugen Sie einen einmaligen Kopplungscode und führen Sie auf Ihrem Raspberry Pi{' '}
          <code>python -m agent --pair --url https://... --code CODE</code> aus.
        </p>
        <form onSubmit={handleAddDevice} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="flex-1 px-3.5 py-2 rounded-lg border border-zinc-200 text-sm"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Gerät &amp; Kopplungscode erstellen</span>
          </button>
        </form>

        {pairingInfo && (
          <div className="mt-4 p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs space-y-1.5">
            <div className="font-semibold text-emerald-900">
              Kopplungscode für Gerät {pairingInfo.uid}:
            </div>
            <div className="font-mono text-base font-bold text-emerald-950">{pairingInfo.code}</div>
            <div className="font-mono text-emerald-800">
              python -m agent --pair --url &lt;CLOUD_URL&gt; --code {pairingInfo.code}
            </div>
          </div>
        )}

        {rotatedToken && (
          <div className="mt-4 p-4 rounded-lg bg-zinc-900 text-zinc-100 text-xs space-y-1">
            <div className="font-semibold">Neues Geräte-Token (einmalig angezeigt):</div>
            <div className="font-mono break-all">{rotatedToken}</div>
          </div>
        )}
      </div>

      <div className="space-y-4">
        {devices.map((dev) => {
          const devPrinters = printers.filter((p) => p.device_id === dev.id);
          return (
            <div
              key={dev.id}
              className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-4"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-zinc-100 flex items-center justify-center shrink-0">
                    <Server className="w-5 h-5 text-zinc-700" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-semibold text-zinc-900">
                        {dev.name}
                      </h3>
                      <span
                        className={`text-xs font-semibold ${
                          dev.status === 'Online'
                            ? 'text-emerald-700'
                            : dev.status === 'Deaktiviert'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {dev.status}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-zinc-500 mt-0.5">
                      UID: {dev.device_uid} · IP: {dev.local_ip || '—'} · Letzter Kontakt:{' '}
                      {dev.last_seen_at || 'Ausstehend'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleRename(dev)}
                    className="px-3 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                  >
                    Umbenennen
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(dev)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{dev.is_active ? 'Deaktivieren' : 'Aktivieren'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRotateToken(dev.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Token erneuern</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDevice(dev.id)}
                    className="p-1.5 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                    title="Gerät entfernen"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {devPrinters.map((pr) => (
                <div
                  key={pr.id}
                  className="pt-4 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <Printer className="w-4 h-4 text-zinc-400 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-zinc-900">
                        {pr.name} ·{' '}
                        <span
                          className={
                            pr.status === 'Online' ? 'text-emerald-700' : 'text-red-700'
                          }
                        >
                          {pr.status}
                        </span>
                      </div>
                      <div className="font-mono text-xs text-zinc-500">
                        {pr.interface_type} {pr.usb_vendor_id}:{pr.usb_product_id} · {pr.paper_width_mm}{' '}
                        mm · Dichte {pr.print_density} · {pr.status_detail}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(['Online', 'Offline', 'Papierende'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handlePrinterStatus(pr, st)}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer ${
                          pr.status === st
                            ? 'border-red-300 bg-red-50 text-red-700'
                            : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

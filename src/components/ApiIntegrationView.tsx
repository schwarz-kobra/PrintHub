import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Copy, Key, Play, Power, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import type { ApiKeyRecord, CloudPrintJob } from '../types';

interface ApiIntegrationViewProps {
  onQueued: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function ApiIntegrationView({ onQueued, onNotify }: ApiIntegrationViewProps) {
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [keyName, setKeyName] = useState('Inventarsystem Render');
  const [scopes, setScopes] = useState<string[]>(['print:write', 'print:read']);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Inventory System live simulator state
  const [simOrderId, setSimOrderId] = useState('INV-2026-8841');
  const [simResult, setSimResult] = useState<string>('');
  const [simBusy, setSimBusy] = useState(false);

  const loadKeys = useCallback(async () => {
    try {
      const res = await apiFetch<{ keys: ApiKeyRecord[] }>('/api/v1/keys');
      setKeys(res.keys);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'API-Keys konnten nicht geladen werden.', 'error');
    }
  }, [onNotify]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const toggleScope = (scope: string) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setNewSecret(null);
    try {
      const res = await apiFetch<{ key: ApiKeyRecord; secret: string }>('/api/v1/keys', {
        method: 'POST',
        body: { name: keyName, scopes },
      });
      setNewSecret(res.secret);
      setKeyName('');
      await loadKeys();
      onNotify('Neuer API-Key erstellt (gehasht gespeichert).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erstellen fehlgeschlagen.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleKey = async (id: number) => {
    await apiFetch(`/api/v1/keys/${id}/toggle`, { method: 'POST', body: {} });
    await loadKeys();
  };

  const handleDeleteKey = async (id: number) => {
    await apiFetch(`/api/v1/keys/${id}`, { method: 'DELETE' });
    await loadKeys();
  };

  const handleInventoryDemo = async () => {
    setSimBusy(true);
    try {
      const idemKey = `idem-${simOrderId}`;
      const res = await apiFetch<{ job: CloudPrintJob; idempotent_replay: boolean }>(
        '/api/v1/print/jobs',
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idemKey },
          body: {
            job_type: 'receipt',
            title: `Inventarbeleg ${simOrderId}`,
            external_reference_id: simOrderId,
            priority: 8,
            copies: 1,
            payload: {
              company_name: 'Inventarsystem Render',
              heading: 'WARENAUSGANG',
              items: [
                { name: 'Scanner Pro USB', qty: 1, price: 89.0 },
                { name: 'Thermorolle 80mm', qty: 4, price: 3.5 },
              ],
              tax_rate: 19,
              qr_text: `https://inventory.example.com/orders/${simOrderId}`,
              footer: `Referenz: ${simOrderId}`,
            },
          },
        }
      );
      await onQueued();
      setSimResult(
        JSON.stringify(
          {
            idempotent_replay: res.idempotent_replay,
            job_uid: res.job.job_uid,
            status: res.job.status,
            external_reference_id: res.job.external_reference_id,
          },
          null,
          2
        )
      );
      onNotify(
        res.idempotent_replay
          ? `Idempotency-Schutz aktiv: Auftrag ${res.job.job_uid} nicht doppelt angelegt.`
          : `Inventarbeleg ${res.job.job_uid} erfolgreich eingereiht.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test fehlgeschlagen.', 'error');
    } finally {
      setSimBusy(false);
    }
  };

  const sampleJson = `{
  "job_type": "receipt",
  "title": "Inventarbeleg #INV-2026-8841",
  "external_reference_id": "INV-2026-8841",
  "priority": 8,
  "copies": 1,
  "payload": {
    "company_name": "Mein Inventar-Shop",
    "heading": "INVENTARBELEG",
    "items": [
      { "name": "Artikel A", "qty": 2, "price": 19.90 }
    ],
    "tax_rate": 19,
    "qr_text": "INV-2026-8841"
  }
}`;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* API Key Verwaltung */}
        <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900">
              API-Key-Verwaltung
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              API-Keys werden ausschließlich als HMAC-SHA256-Hash gespeichert. Der Klartext-Key
              wird nur einmal bei der Erstellung angezeigt und darf im Inventarsystem nur
              serverseitig (als Render Environment Variable) hinterlegt werden.
            </p>
          </div>

          {newSecret && (
            <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2">
              <div className="text-xs font-semibold text-emerald-900">
                Neuer API-Key (bitte jetzt kopieren — wird nicht erneut angezeigt):
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded bg-white border border-emerald-200 font-mono text-xs text-zinc-900 break-all">
                  {newSecret}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(newSecret);
                    onNotify('API-Key in Zwischenablage kopiert.', 'success');
                  }}
                  className="p-2 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateKey} className="space-y-3 p-4 rounded-lg bg-zinc-50 border border-zinc-200">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-7">
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Bezeichnung (z. B. Inventarsystem Backend)
                </label>
                <input
                  type="text"
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-white text-sm"
                />
              </div>
              <div className="sm:col-span-5">
                <button
                  type="submit"
                  disabled={creating}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>{creating ? 'Erstellt...' : 'API-Key generieren'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-zinc-700 pt-1">
              {(['print:write', 'print:read', 'print:cancel'] as const).map((sc) => (
                <label key={sc} className="inline-flex items-center gap-1.5 cursor-pointer font-mono">
                  <input
                    type="checkbox"
                    checked={scopes.includes(sc)}
                    onChange={() => toggleScope(sc)}
                  />
                  <span>{sc}</span>
                </label>
              ))}
            </div>
          </form>

          <div className="divide-y divide-zinc-100">
            {keys.length === 0 ? (
              <div className="py-4 text-sm text-zinc-500">Noch keine API-Keys angelegt.</div>
            ) : (
              keys.map((k) => (
                <div key={k.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-zinc-900">
                      {k.name}{' '}
                      <span
                        className={`ml-2 text-xs ${
                          k.is_active ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {k.is_active ? 'Aktiv' : 'Deaktiviert'}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-zinc-500">
                      {k.key_prefix}… · Rechte: {k.scopes.join(', ')}
                      {k.last_used_at ? ` · Zuletzt: ${k.last_used_at}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleKey(k.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{k.is_active ? 'Deaktivieren' : 'Aktivieren'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteKey(k.id)}
                      className="p-1.5 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Inventarsystem Demo & Endpoint-Doku */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-3">
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Inventarsystem-Integration testen
            </h2>
            <p className="text-xs text-zinc-600 leading-relaxed">
              Simuliert den Klick auf „Beleg drucken“ in Ihrem Inventarsystem inkl.{' '}
              <code>Idempotency-Key</code> (erneutes Klicken mit gleicher Referenz-ID verhindert
              Doppeldruck).
            </p>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Externe Referenz-ID
              </label>
              <input
                type="text"
                value={simOrderId}
                onChange={(e) => setSimOrderId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 font-mono text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleInventoryDemo}
              disabled={simBusy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Beleg drucken (Inventarsystem-Anfrage senden)</span>
            </button>
            {simResult && (
              <pre className="p-3 rounded-lg bg-zinc-900 text-zinc-100 font-mono text-[11px] overflow-x-auto">
                {simResult}
              </pre>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-3">
            <h2 className="font-display text-base font-semibold text-zinc-900">
              REST API v1 Endpunkte
            </h2>
            <ul className="space-y-1.5 font-mono text-xs text-zinc-700">
              <li>POST /api/v1/print/jobs</li>
              <li>GET  /api/v1/print/jobs</li>
              <li>GET  /api/v1/print/jobs/&#123;job_id&#125;</li>
              <li>POST /api/v1/print/jobs/&#123;job_id&#125;/cancel</li>
              <li>POST /api/v1/print/jobs/&#123;job_id&#125;/retry</li>
            </ul>
            <pre className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 font-mono text-[11px] text-zinc-800 overflow-x-auto">
              {sampleJson}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

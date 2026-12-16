import { useCallback, useEffect, useState } from 'react';
import { Copy, Edit3, Printer, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import type { CloudPrintJob, PrinterRecord, TemplateRecord } from '../types';

interface TemplatesViewProps {
  printer: PrinterRecord | undefined;
  onEditTemplate: (tpl: TemplateRecord) => void;
  onQueued: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function TemplatesView({
  printer,
  onEditTemplate,
  onQueued,
  onNotify,
}: TemplatesViewProps) {
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ templates: TemplateRecord[] }>('/api/v1/templates');
      setTemplates(res.templates);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Vorlagen konnten nicht geladen werden.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const handleDuplicate = async (id: number) => {
    try {
      await apiFetch(`/api/v1/templates/${id}/duplicate`, { method: 'POST', body: {} });
      await loadTemplates();
      onNotify('Vorlage dupliziert.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Duplizieren fehlgeschlagen.', 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/v1/templates/${id}`, { method: 'DELETE' });
      await loadTemplates();
      onNotify('Vorlage gelöscht.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Löschen fehlgeschlagen.', 'error');
    }
  };

  const handleQuickPrint = async (tpl: TemplateRecord) => {
    try {
      const payload = JSON.parse(tpl.layout_json);
      const res = await apiFetch<{ job: CloudPrintJob }>('/api/v1/print/jobs', {
        method: 'POST',
        body: {
          job_type: 'receipt',
          title: `Vorlage: ${tpl.name}`,
          printer_id: printer?.id,
          source: 'template',
          copies: 1,
          payload,
        },
      });
      await onQueued();
      onNotify(`Vorlage als Auftrag ${res.job.job_uid} eingereiht.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Drucken fehlgeschlagen.', 'error');
    }
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
      <div className="p-5 border-b border-zinc-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-zinc-900">
            Beleg- &amp; Etikettenvorlagen
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Vorlagen bearbeiten, duplizieren, löschen oder direkt in die Warteschlange senden.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="p-6 text-sm text-zinc-500">Vorlagen werden geladen...</div>
      ) : templates.length === 0 ? (
        <div className="p-10 text-center text-sm text-zinc-500">
          Keine Vorlagen vorhanden. Erstellen Sie eine im Beleg-Designer.
        </div>
      ) : (
        <div className="divide-y divide-zinc-100">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-zinc-50/60"
            >
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                  <span>{tpl.name}</span>
                  <span className="text-zinc-300">·</span>
                  <span className="text-xs font-medium text-zinc-500">{tpl.category}</span>
                </div>
                <p className="text-xs text-zinc-600 mt-1">{tpl.description || 'Gespeicherte Vorlage'}</p>
                <div className="text-[11px] font-mono text-zinc-400 mt-1">
                  Aktualisiert: {tpl.updated_at}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleQuickPrint(tpl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Drucken</span>
                </button>
                <button
                  type="button"
                  onClick={() => onEditTemplate(tpl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Bearbeiten</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDuplicate(tpl.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Duplizieren</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(tpl.id)}
                  className="inline-flex items-center p-1.5 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                  title="Löschen"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

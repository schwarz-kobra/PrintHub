import { ChangeEvent, useCallback, useEffect, useState } from 'react';
import { Eye, FileUp, Printer, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import type { CloudPrintJob, DocumentRecord, PrinterRecord } from '../types';
import { ThermalPreview } from './ThermalPreview';

interface DocumentsViewProps {
  printer: PrinterRecord | undefined;
  onQueued: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function DocumentsView({ printer, onQueued, onNotify }: DocumentsViewProps) {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    doc: DocumentRecord;
    textContent?: string;
    imageDataUrl?: string;
  } | null>(null);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ documents: DocumentRecord[] }>('/api/v1/documents');
      setDocs(res.documents);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Dokumente konnten nicht geladen werden.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      onNotify('Maximale Dateigröße beträgt 15 MB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
        reader.readAsDataURL(file);
      });
      await apiFetch<{ document: DocumentRecord }>('/api/v1/documents', {
        method: 'POST',
        body: { filename: file.name, base64_data: base64 },
      });
      await loadDocs();
      onNotify(`Dokument "${file.name}" sicher geprüft und gespeichert.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload fehlgeschlagen.', 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handlePreview = async (doc: DocumentRecord) => {
    try {
      const res = await apiFetch<{ type: string; text?: string; data_url?: string }>(
        `/api/v1/documents/${doc.id}/content`
      );
      setPreviewDoc({
        doc,
        textContent: res.text,
        imageDataUrl: res.data_url,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Vorschau fehlgeschlagen.', 'error');
    }
  };

  const handlePrintDoc = async (doc: DocumentRecord) => {
    try {
      const res = await apiFetch<{ job: CloudPrintJob }>('/api/v1/print/jobs', {
        method: 'POST',
        body: {
          job_type: 'document',
          title: `Dokument: ${doc.original_filename}`,
          document_id: doc.id,
          printer_id: printer?.id,
          copies: 1,
          payload: {
            extension: doc.extension,
            filename: doc.original_filename,
            paper_width_mm: printer?.paper_width_mm ?? 80,
          },
        },
      });
      await onQueued();
      onNotify(`Dokumentauftrag ${res.job.job_uid} zur Konvertierung & Druck eingereiht.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Druckauftrag fehlgeschlagen.', 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/v1/documents/${id}`, { method: 'DELETE' });
      if (previewDoc?.doc.id === id) setPreviewDoc(null);
      await loadDocs();
      onNotify('Dokument gelöscht.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Löschen fehlgeschlagen.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
        <div className="p-5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Dokumentendruck (PDF, Bilder, Office, Text)
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Erlaubt: PDF, PNG, JPG, TXT, CSV, DOCX, XLSX (max. 15 MB, Magic-Byte-Prüfung,
              nicht-öffentliche Ablage).
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
            <FileUp className="w-4 h-4" />
            <span>{uploading ? 'Prüft Datei...' : 'Datei hochladen'}</span>
            <input
              type="file"
              accept=".pdf,.txt,.png,.jpg,.jpeg,.csv,.docx,.xlsx"
              onChange={handleUpload}
              disabled={uploading}
              className="hidden"
            />
          </label>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-zinc-500">Dokumente werden geladen...</div>
        ) : docs.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500">
            Noch keine Dokumente hochgeladen. Laden Sie eine PDF-, Bild-, CSV- oder Office-Datei
            hoch, um sie auf 80 mm / 58 mm Thermopapier zu rastern.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs font-semibold text-zinc-500 bg-zinc-50/70">
                  <th className="text-left py-2.5 px-5">Dateiname</th>
                  <th className="text-left py-2.5 px-3">Format</th>
                  <th className="text-right py-2.5 px-3">Größe</th>
                  <th className="text-right py-2.5 px-5">Aktionen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {docs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-zinc-50/70">
                    <td className="py-3 px-5">
                      <div className="font-medium text-zinc-900">{doc.original_filename}</div>
                      <div className="font-mono text-[11px] text-zinc-400">
                        SHA256: {doc.sha256_checksum.slice(0, 14)}… · {doc.conversion_status}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-zinc-600">
                      {doc.extension.replace('.', '').toUpperCase()}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-zinc-600">
                      {(doc.size_bytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => handlePreview(doc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Vorschau</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintDoc(doc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Drucken</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(doc.id)}
                        className="inline-flex items-center p-1.5 rounded-lg border border-zinc-200 text-zinc-500 hover:text-red-600 cursor-pointer"
                        title="Löschen"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        <h2 className="font-display text-base font-semibold text-zinc-900 mb-4">
          Raster-Druckvorschau
        </h2>
        {previewDoc ? (
          <ThermalPreview
            mode="document"
            paperWidthMm={printer?.paper_width_mm === 58 ? 58 : 80}
            density={printer?.print_density ?? 2}
            imageScale={printer?.image_scale ?? 100}
            documentPreview={{
              filename: previewDoc.doc.original_filename,
              extension: previewDoc.doc.extension,
              textContent: previewDoc.textContent,
              imageDataUrl: previewDoc.imageDataUrl,
            }}
          />
        ) : (
          <div className="bg-[#ECECEF] rounded-xl p-10 text-center text-sm text-zinc-500 min-h-[420px] flex items-center justify-center">
            Wählen Sie links bei einem Dokument „Vorschau“, um die Thermodruck-Rasterausgabe zu
            prüfen.
          </div>
        )}
      </div>
    </div>
  );
}

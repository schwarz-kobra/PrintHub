import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, Check, Play, RotateCcw, Search } from 'lucide-react';
import { apiFetch } from '../api';
import type { CloudPrintJob, JobStatus } from '../types';

interface QueueHistoryViewProps {
  mode: 'queue' | 'history';
  onChanged: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

const QUEUE_STATUSES: JobStatus[] = [
  'Wartend',
  'Wird verarbeitet',
  'Wird gedruckt',
  'Unklar',
  'Fehlgeschlagen',
  'Erfolgreich',
  'Abgebrochen',
];

export function QueueHistoryView({ mode, onChanged, onNotify }: QueueHistoryViewProps) {
  const [jobs, setJobs] = useState<CloudPrintJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(
    mode === 'queue' ? 'all' : 'Erfolgreich'
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setStatusFilter(mode === 'queue' ? 'all' : 'Erfolgreich');
  }, [mode]);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const res = await apiFetch<{ jobs: CloudPrintJob[] }>(`/api/v1/print/jobs?${params.toString()}`);
      setJobs(res.jobs);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Aufträge konnten nicht geladen werden.', 'error');
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter, onNotify]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  const handleAction = async (
    jobUid: string,
    action: 'cancel' | 'retry' | 'resolve_ok' | 'resolve_fail'
  ) => {
    setBusyId(jobUid);
    try {
      if (action === 'cancel') {
        await apiFetch(`/api/v1/print/jobs/${jobUid}/cancel`, { method: 'POST', body: {} });
        onNotify(`Auftrag ${jobUid} abgebrochen.`, 'success');
      } else if (action === 'retry') {
        const res = await apiFetch<{ job: CloudPrintJob }>(`/api/v1/print/jobs/${jobUid}/retry`, {
          method: 'POST',
          body: {},
        });
        onNotify(`Neuer Auftrag ${res.job.job_uid} erstellt.`, 'success');
      } else {
        const resolution = action === 'resolve_ok' ? 'Erfolgreich' : 'Fehlgeschlagen';
        await apiFetch(`/api/v1/print/jobs/${jobUid}/resolve`, {
          method: 'POST',
          body: { resolution },
        });
        onNotify(`Unklarer Auftrag als "${resolution}" bestätigt.`, 'success');
      }
      await loadJobs();
      await onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Aktion fehlgeschlagen.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const simulateAgent = async (simMode: 'success' | 'disconnect' | 'paper_error') => {
    setBusyId('sim');
    try {
      const res = await apiFetch<{ processed: boolean; message?: string; job?: CloudPrintJob }>(
        '/api/v1/agent/simulate-cycle',
        { method: 'POST', body: { mode: simMode } }
      );
      if (!res.processed) {
        onNotify(res.message || 'Keine wartenden Aufträge.', 'error');
      } else {
        onNotify(
          `Pi-Agent Zyklus abgeschlossen: ${res.job?.job_uid} → ${res.job?.status}`,
          res.job?.status === 'Erfolgreich' ? 'success' : 'error'
        );
      }
      await loadJobs();
      await onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Simulation fehlgeschlagen.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const statusColor = (st: JobStatus) => {
    if (st === 'Erfolgreich') return 'text-emerald-700';
    if (st === 'Fehlgeschlagen' || st === 'Abgebrochen') return 'text-red-700';
    if (st === 'Unklar') return 'text-amber-700';
    return 'text-zinc-800';
  };

  return (
    <div className="space-y-5">
      {mode === 'queue' && (
        <div className="bg-white border border-zinc-200 rounded-xl p-4 shadow-[0_1px_2px_rgba(24,24,27,0.04)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-zinc-900">
              Raspberry-Pi-Agent Abruf (Vorschau-Testzyklus)
            </div>
            <div className="text-xs text-zinc-500">
              Simuliert das ausgehende HTTPS-Polling Ihres Raspberry Pi inkl. Verbindungsabbruch
              (Status &quot;Unklar&quot;).
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => simulateAgent('success')}
              disabled={busyId !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Nächsten Auftrag drucken</span>
            </button>
            <button
              type="button"
              onClick={() => simulateAgent('disconnect')}
              disabled={busyId !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Verbindungsabbruch testen (Unklar)</span>
            </button>
          </div>
        </div>
      )}

      <div className="bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
        <div className="p-5 border-b border-zinc-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900">
              {mode === 'queue' ? 'Druckwarteschlange' : 'Druckverlauf'}
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              {mode === 'queue'
                ? 'Prioritäten, Wiederholungsschutz bei unklarem Status und externe Referenz-IDs.'
                : 'Historie aller ausgeführten und abgebrochenen Druckaufträge.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Job-ID, Titel, Ref..."
                className="pl-9 pr-3 py-1.5 rounded-lg border border-zinc-200 text-xs w-52"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 text-xs bg-white"
            >
              <option value="all">Alle Status</option>
              {QUEUE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-zinc-500">Wird geladen...</div>
        ) : jobs.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500">
            Keine Druckaufträge für diesen Filter gefunden.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs font-semibold text-zinc-500 bg-zinc-50/70">
                  <th className="text-left py-2.5 px-5">Job-ID / Zeit</th>
                  <th className="text-left py-2.5 px-4">Dokument &amp; Referenz</th>
                  <th className="text-left py-2.5 px-3">Prio</th>
                  <th className="text-left py-2.5 px-3">Status</th>
                  <th className="text-right py-2.5 px-3">Kopien</th>
                  <th className="text-right py-2.5 px-5">Aktionen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-zinc-50/60">
                    <td className="py-3 px-5 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-zinc-900">
                        {job.job_uid}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-500">{job.created_at}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-zinc-900">{job.title}</div>
                      <div className="font-mono text-[11px] text-zinc-500">
                        {job.source.toUpperCase()} · {job.job_type}
                        {job.external_reference_id ? ` · Ref: ${job.external_reference_id}` : ''}
                      </div>
                      {job.error_message && (
                        <div className="text-xs text-red-600 mt-0.5">{job.error_message}</div>
                      )}
                      {job.unclear_reason && (
                        <div className="text-xs text-amber-700 mt-0.5">{job.unclear_reason}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs tabular-nums text-zinc-700">
                      P{job.priority}
                    </td>
                    <td className={`py-3 px-3 text-xs font-semibold whitespace-nowrap ${statusColor(job.status)}`}>
                      {job.status}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-700">
                      {job.copies}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap space-x-1.5">
                      {(job.status === 'Wartend' || job.status === 'Wird verarbeitet') && (
                        <button
                          type="button"
                          onClick={() => handleAction(job.job_uid, 'cancel')}
                          disabled={busyId === job.job_uid}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Abbrechen</span>
                        </button>
                      )}
                      {job.status === 'Unklar' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleAction(job.job_uid, 'resolve_ok')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-800 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Wurde gedruckt</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAction(job.job_uid, 'resolve_fail')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 bg-red-50 text-xs font-semibold text-red-800 cursor-pointer"
                          >
                            <span>Nicht gedruckt</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAction(job.job_uid, 'retry')}
                          disabled={busyId === job.job_uid}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Erneut drucken</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

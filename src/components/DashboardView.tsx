import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  Printer,
  RefreshCw,
  Server,
  WifiOff,
} from 'lucide-react';
import type {
  AuditLogRecord,
  CloudPrintJob,
  DeviceRecord,
  NavSection,
  PrinterRecord,
} from '../types';

interface DashboardViewProps {
  devices: DeviceRecord[];
  printers: PrinterRecord[];
  stats: {
    active_count: number;
    success_count: number;
    failed_count: number;
    unclear_count: number;
    total_count: number;
  };
  recentJobs: CloudPrintJob[];
  recentActivities: AuditLogRecord[];
  onNavigate: (section: NavSection) => void;
  onRefresh: () => Promise<void>;
  onQuickTestPrint: () => Promise<void>;
  busy: boolean;
}

export function DashboardView({
  devices,
  printers,
  stats,
  recentJobs,
  recentActivities,
  onNavigate,
  onRefresh,
  onQuickTestPrint,
  busy,
}: DashboardViewProps) {
  const primaryDevice = devices[0];
  const primaryPrinter = printers[0];

  const printerOnline = primaryPrinter?.status === 'Online';
  const piOnline = primaryDevice?.status === 'Online';

  const systemMessages: Array<{ level: 'info' | 'warn' | 'err'; text: string }> = [];
  if (!primaryDevice) {
    systemMessages.push({
      level: 'warn',
      text: 'Noch kein Raspberry Pi gekoppelt. Legen Sie unter Geräte einen Kopplungscode an.',
    });
  } else if (!piOnline) {
    systemMessages.push({
      level: 'warn',
      text: `Raspberry Pi "${primaryDevice.name}" meldet aktuell keinen aktiven Heartbeat.`,
    });
  }
  if (primaryPrinter && !printerOnline) {
    systemMessages.push({
      level: 'err',
      text: `Drucker "${primaryPrinter.name}": ${primaryPrinter.status} — ${primaryPrinter.status_detail}`,
    });
  }
  if (stats.unclear_count > 0) {
    systemMessages.push({
      level: 'warn',
      text: `${stats.unclear_count} Druckauftrag/-aufträge haben den Status "Unklar" und erfordern eine Prüfung am Drucker.`,
    });
  }
  if (systemMessages.length === 0) {
    systemMessages.push({
      level: 'info',
      text: 'Alle Drucksysteme, Warteschlangen und ausgehenden Verbindungen arbeiten regulär.',
    });
  }

  return (
    <div className="space-y-6">
      {/* 4-Spalten Echtzeit-Status */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <div className="text-xs font-medium text-zinc-500 mb-2">Druckerstatus</div>
          <div
            className={`flex items-center gap-2 text-2xl font-bold font-display ${
              printerOnline ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {printerOnline ? (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0" />
            )}
            <span>{primaryPrinter?.status ?? 'Nicht konfiguriert'}</span>
          </div>
          <p className="text-xs text-zinc-600 mt-2 truncate">
            {primaryPrinter
              ? `${primaryPrinter.model} · ${primaryPrinter.paper_width_mm} mm`
              : 'Kein Drucker verknüpft'}
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <div className="text-xs font-medium text-zinc-500 mb-2">Raspberry-Pi-Verbindung</div>
          <div
            className={`flex items-center gap-2 text-2xl font-bold font-display ${
              piOnline ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {piOnline ? <Server className="w-5 h-5 shrink-0" /> : <WifiOff className="w-5 h-5 shrink-0" />}
            <span>{primaryDevice?.status ?? 'Offline'}</span>
          </div>
          <p className="text-xs text-zinc-600 mt-2 font-mono truncate">
            Letzter Kontakt: {primaryDevice?.last_seen_at ?? 'Ausstehend'}
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <div className="text-xs font-medium text-zinc-500 mb-2">Aktive Druckwarteschlange</div>
          <div className="text-2xl font-bold font-display text-zinc-900 tabular-nums">
            {stats.active_count}
          </div>
          <p className="text-xs text-zinc-600 mt-2 tabular-nums">
            {stats.unclear_count} Unklar · {stats.total_count} Aufträge gesamt
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <div className="text-xs font-medium text-zinc-500 mb-2">Ergebnis-Statistik</div>
          <div className="text-xl font-bold font-display text-zinc-900 tabular-nums">
            {stats.success_count} OK · {stats.failed_count} Fehler
          </div>
          <p className="text-xs text-zinc-600 mt-2">
            Erfolgsquote:{' '}
            <span className="font-mono tabular-nums">
              {stats.total_count > 0
                ? `${Math.round((stats.success_count / stats.total_count) * 100)}%`
                : '—'}
            </span>
          </p>
        </div>
      </div>

      {/* Systemmeldungen & Aktionen */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Systemmeldungen
            </h2>
            <button
              type="button"
              onClick={onRefresh}
              disabled={busy}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Aktualisieren</span>
            </button>
          </div>
          <div className="divide-y divide-zinc-100">
            {systemMessages.map((msg, i) => (
              <div key={i} className="py-2.5 flex items-start gap-2.5 text-sm">
                <span
                  className={`text-xs font-semibold mt-0.5 shrink-0 ${
                    msg.level === 'err'
                      ? 'text-red-700'
                      : msg.level === 'warn'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {msg.level === 'err' ? 'Fehler' : msg.level === 'warn' ? 'Hinweis' : 'Status'}
                </span>
                <span className="text-zinc-700">{msg.text}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(24,24,27,0.04)] flex flex-col justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900 mb-1.5">
              Schnellaktionen
            </h2>
            <p className="text-xs text-zinc-600 mb-4 leading-relaxed">
              Aufträge werden sicher in der Warteschlange abgelegt und vom Raspberry Pi per
              ausgehendem HTTPS abgeholt.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onQuickTestPrint}
              disabled={busy}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Testdruck einreihen</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-zinc-500" />
              <span>Warteschlange öffnen</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('designer')}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer whitespace-nowrap"
            >
              <span>Beleg-Designer</span>
            </button>
          </div>
        </div>
      </div>

      {/* Aktuelle Aufträge & Letzte Aktivitäten */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Aktuelle Druckaufträge
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="text-xs font-semibold text-red-600 hover:text-red-700 cursor-pointer"
            >
              Alle anzeigen
            </button>
          </div>
          {recentJobs.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Noch keine Aufträge vorhanden.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-xs font-semibold text-zinc-500 bg-zinc-50/70">
                    <th className="text-left py-2.5 px-4">Titel</th>
                    <th className="text-left py-2.5 px-3">Quelle</th>
                    <th className="text-left py-2.5 px-3">Status</th>
                    <th className="text-right py-2.5 px-4">Zeit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {recentJobs.slice(0, 6).map((j) => (
                    <tr key={j.id} className="hover:bg-zinc-50/60">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-zinc-900">{j.title}</div>
                        <div className="font-mono text-[11px] text-zinc-500">
                          {j.job_uid}
                          {j.external_reference_id ? ` · Ref: ${j.external_reference_id}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-zinc-600">{j.source.toUpperCase()}</td>
                      <td className="py-2.5 px-3 text-xs font-semibold">
                        <span
                          className={
                            j.status === 'Erfolgreich'
                              ? 'text-emerald-700'
                              : j.status === 'Fehlgeschlagen' || j.status === 'Abgebrochen'
                                ? 'text-red-700'
                                : j.status === 'Unklar'
                                  ? 'text-amber-700'
                                  : 'text-zinc-700'
                          }
                        >
                          {j.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-zinc-500 whitespace-nowrap">
                        {j.created_at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Letzte Aktivitäten
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="text-xs font-semibold text-red-600 hover:text-red-700 cursor-pointer"
            >
              Audit-Log
            </button>
          </div>
          {recentActivities.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Keine Aktivitäten protokolliert.</div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {recentActivities.slice(0, 6).map((act) => (
                <div key={act.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900 truncate">{act.action}</div>
                    <div className="text-zinc-500 font-mono truncate">
                      {act.actor_type} #{act.actor_id} · {act.target_type} {act.target_id}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-zinc-400 font-mono shrink-0">
                    <Clock className="w-3 h-3" />
                    <span>{act.created_at.slice(11, 19)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

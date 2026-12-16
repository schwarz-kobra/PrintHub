import { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  Files,
  History,
  KeyRound,
  LayoutDashboard,
  Layers,
  LayoutTemplate,
  LogOut,
  Menu,
  Printer,
  Receipt,
  Server,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { apiFetch, clearSessionTokens, hasSessionToken } from './api';
import { ApiIntegrationView } from './components/ApiIntegrationView';
import { AuthView } from './components/AuthView';
import { DashboardView } from './components/DashboardView';
import { DevicesView } from './components/DevicesView';
import { DocumentsView } from './components/DocumentsView';
import { QueueHistoryView } from './components/QueueHistoryView';
import { ReceiptDesignerView } from './components/ReceiptDesignerView';
import { SecurityView } from './components/SecurityView';
import { SettingsView } from './components/SettingsView';
import { TemplatesView } from './components/TemplatesView';
import { UniversalPrintView } from './components/UniversalPrintView';
import type {
  AuditLogRecord,
  AuthUser,
  CloudPrintJob,
  DeviceRecord,
  NavSection,
  PrinterRecord,
  TemplateRecord,
} from './types';

interface DashboardState {
  devices: DeviceRecord[];
  printers: PrinterRecord[];
  stats: {
    active_count: number;
    success_count: number;
    failed_count: number;
    unclear_count: number;
    total_count: number;
  };
  recent_jobs: CloudPrintJob[];
  recent_activities: AuditLogRecord[];
  settings: Record<string, string>;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'print', label: 'Drucken', icon: FileText },
  { id: 'documents', label: 'Dokumente', icon: Files },
  { id: 'designer', label: 'Beleg-Designer', icon: Receipt },
  { id: 'queue', label: 'Druckwarteschlange', icon: Layers },
  { id: 'history', label: 'Druckverlauf', icon: History },
  { id: 'templates', label: 'Vorlagen', icon: LayoutTemplate },
  { id: 'api', label: 'API & Integrationen', icon: KeyRound },
  { id: 'devices', label: 'Geräte', icon: Server },
  { id: 'settings', label: 'Einstellungen', icon: Settings },
  { id: 'security', label: 'Sicherheit', icon: Shield },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<TemplateRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const notify = useCallback((text: string, type: 'success' | 'error') => {
    setBanner({ text, type });
  }, []);

  const checkAuth = useCallback(async () => {
    try {
      const res = await apiFetch<{
        configured: boolean;
        authenticated: boolean;
        user: AuthUser | null;
      }>('/api/auth/status');
      setAdminConfigured(res.configured);
      if (!hasSessionToken()) {
        setUser(null);
      } else if (res.user) {
        setUser(res.user);
      }
    } catch {
      setUser(null);
    } finally {
      setAuthReady(true);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!hasSessionToken()) return;
    setBusy(true);
    try {
      const data = await apiFetch<DashboardState>('/api/v1/dashboard');
      setDashboard(data);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status konnte nicht geladen werden.', 'error');
    } finally {
      setBusy(false);
    }
  }, [notify]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (user) {
      loadDashboard();
    }
  }, [user, loadDashboard]);

  const handleQuickTestPrint = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ job: CloudPrintJob }>('/api/v1/print/jobs', {
        method: 'POST',
        body: {
          job_type: 'test',
          title: 'Epson TM-T20II Testseite',
          printer_id: dashboard?.printers[0]?.id,
          priority: 9,
          copies: 1,
          payload: {},
        },
      });
      await loadDashboard();
      notify(`Testauftrag ${res.job.job_uid} in die Druckwarteschlange eingereiht.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Testdruck fehlgeschlagen.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: {} });
    } catch {
      // Ignore network errors
    }
    clearSessionTokens();
    setUser(null);
    setDashboard(null);
    setBanner(null);
    await checkAuth();
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F6F7] flex items-center justify-center text-sm text-zinc-500">
        PrintHub wird geladen...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        configured={adminConfigured}
        onAuthenticated={(u) => {
          setAdminConfigured(true);
          setUser(u);
        }}
      />
    );
  }

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === section)?.label ?? 'Dashboard';
  const primaryPrinter = dashboard?.printers[0];

  return (
    <div className="min-h-screen bg-[#F6F6F7] text-zinc-900 flex">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-zinc-950/30 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 z-50 w-64 bg-white border-r border-zinc-200 flex flex-col justify-between p-4 transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="overflow-y-auto">
          <div className="flex items-center justify-between px-2.5 pt-1 pb-5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
                <Printer className="w-4 h-4" />
              </div>
              <span className="font-display text-lg font-bold tracking-tight text-zinc-900 whitespace-nowrap">
                PrintHub
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="space-y-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-red-50 text-red-700 font-semibold'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-red-600' : 'text-zinc-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-zinc-200 space-y-3">
          <div className="px-2.5 text-xs text-zinc-500">
            <div className="font-semibold text-zinc-800 truncate">{user.display_name}</div>
            <div className="truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Abmelden</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-zinc-200 px-4 sm:px-7 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 rounded-lg border border-zinc-200 text-zinc-700 cursor-pointer"
              aria-label="Menü öffnen"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-zinc-400 hidden sm:inline">PrintHub</span>
              <span className="text-zinc-300 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-zinc-900 truncate">
                {currentNavLabel}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={handleQuickTestPrint}
            disabled={busy}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Testdruck einreihen</span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-7 max-w-[1320px] w-full mx-auto">
          {banner && (
            <div
              role="status"
              className={`mb-5 px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-4 ${
                banner.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="text-xs font-semibold opacity-75 hover:opacity-100 cursor-pointer"
              >
                Schließen
              </button>
            </div>
          )}

          {!dashboard ? (
            <div className="bg-white border border-zinc-200 rounded-xl p-8 text-sm text-zinc-500">
              Systemdaten werden geladen...
            </div>
          ) : (
            <>
              {section === 'dashboard' && (
                <DashboardView
                  devices={dashboard.devices}
                  printers={dashboard.printers}
                  stats={dashboard.stats}
                  recentJobs={dashboard.recent_jobs}
                  recentActivities={dashboard.recent_activities}
                  onNavigate={setSection}
                  onRefresh={loadDashboard}
                  onQuickTestPrint={handleQuickTestPrint}
                  busy={busy}
                />
              )}
              {section === 'print' && (
                <UniversalPrintView
                  printer={primaryPrinter}
                  onQueued={loadDashboard}
                  onNotify={notify}
                />
              )}
              {section === 'documents' && (
                <DocumentsView
                  printer={primaryPrinter}
                  onQueued={loadDashboard}
                  onNotify={notify}
                />
              )}
              {section === 'designer' && (
                <ReceiptDesignerView
                  printer={primaryPrinter}
                  editingTemplate={editingTemplate}
                  onClearEditingTemplate={() => setEditingTemplate(null)}
                  onQueued={loadDashboard}
                  onTemplateSaved={loadDashboard}
                  onNotify={notify}
                />
              )}
              {section === 'queue' && (
                <QueueHistoryView mode="queue" onChanged={loadDashboard} onNotify={notify} />
              )}
              {section === 'history' && (
                <QueueHistoryView mode="history" onChanged={loadDashboard} onNotify={notify} />
              )}
              {section === 'templates' && (
                <TemplatesView
                  printer={primaryPrinter}
                  onEditTemplate={(tpl) => {
                    setEditingTemplate(tpl);
                    setSection('designer');
                  }}
                  onQueued={loadDashboard}
                  onNotify={notify}
                />
              )}
              {section === 'api' && (
                <ApiIntegrationView onQueued={loadDashboard} onNotify={notify} />
              )}
              {section === 'devices' && (
                <DevicesView onUpdated={loadDashboard} onNotify={notify} />
              )}
              {section === 'settings' && (
                <SettingsView
                  printer={primaryPrinter}
                  sysSettings={dashboard.settings}
                  onUpdated={loadDashboard}
                  onNotify={notify}
                />
              )}
              {section === 'security' && (
                <SecurityView
                  user={user}
                  onUserUpdated={checkAuth}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

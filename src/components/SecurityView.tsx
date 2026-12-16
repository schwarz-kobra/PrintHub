import { FormEvent, useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { apiFetch } from '../api';
import type { AuditLogRecord, AuthUser } from '../types';

interface SecurityViewProps {
  user: AuthUser;
  onUserUpdated: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error') => void;
}

export function SecurityView({ user, onUserUpdated, onNotify }: SecurityViewProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [totpSetup, setTotpSetup] = useState<{ secret: string; qrUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [audits, setAudits] = useState<AuditLogRecord[]>([]);
  const [sessions, setSessions] = useState<
    Array<{
      id_prefix: string;
      is_current: boolean;
      ip_address: string;
      user_agent: string;
      revoked: boolean;
      created_at: string;
    }>
  >([]);

  const loadSecurityData = useCallback(async () => {
    try {
      const [auditRes, sessRes] = await Promise.all([
        apiFetch<{ logs: AuditLogRecord[] }>('/api/v1/audit'),
        apiFetch<{
          sessions: Array<{
            id_prefix: string;
            is_current: boolean;
            ip_address: string;
            user_agent: string;
            revoked: boolean;
            created_at: string;
          }>;
        }>('/api/auth/sessions'),
      ]);
      setAudits(auditRes.logs);
      setSessions(sessRes.sessions);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    loadSecurityData();
  }, [loadSecurityData]);

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/password', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      await loadSecurityData();
      onNotify('Passwort erfolgreich aktualisiert.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Passwortänderung fehlgeschlagen.', 'error');
    }
  };

  const handleStart2FA = async () => {
    try {
      const res = await apiFetch<{ secret: string; otpauth_uri: string }>('/api/auth/2fa/setup', {
        method: 'POST',
        body: {},
      });
      const qrUrl = await QRCode.toDataURL(res.otpauth_uri, { width: 160, margin: 1 });
      setTotpSetup({ secret: res.secret, qrUrl });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '2FA-Setup fehlgeschlagen.', 'error');
    }
  };

  const handleVerify2FA = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/2fa/enable', {
        method: 'POST',
        body: { code: totpCode },
      });
      setTotpSetup(null);
      setTotpCode('');
      await onUserUpdated();
      await loadSecurityData();
      onNotify('Zwei-Faktor-Authentifizierung aktiviert.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ungültiger 2FA-Code.', 'error');
    }
  };

  const handleDisable2FA = async () => {
    try {
      await apiFetch('/api/auth/2fa/disable', { method: 'POST', body: {} });
      await onUserUpdated();
      await loadSecurityData();
      onNotify('Zwei-Faktor-Authentifizierung deaktiviert.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Deaktivierung fehlgeschlagen.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <h2 className="font-display text-base font-semibold text-zinc-900 mb-3">
            Passwort ändern
          </h2>
          <form onSubmit={handlePasswordChange} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Aktuelles Passwort
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Neues Passwort (mind. 8 Zeichen)
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={8}
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 text-sm"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Passwort speichern</span>
            </button>
          </form>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-zinc-900">
                Zwei-Faktor-Authentifizierung (TOTP)
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Status:{' '}
                <span
                  className={`font-semibold ${
                    user.totp_enabled ? 'text-emerald-700' : 'text-zinc-700'
                  }`}
                >
                  {user.totp_enabled ? 'Aktiviert' : 'Nicht aktiviert'}
                </span>
              </p>
            </div>
            {user.totp_enabled ? (
              <button
                type="button"
                onClick={handleDisable2FA}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700 cursor-pointer"
              >
                <ShieldOff className="w-3.5 h-3.5" />
                <span>2FA deaktivieren</span>
              </button>
            ) : (
              !totpSetup && (
                <button
                  type="button"
                  onClick={handleStart2FA}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-semibold cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>2FA einrichten</span>
                </button>
              )
            )}
          </div>

          {totpSetup && (
            <form onSubmit={handleVerify2FA} className="space-y-3 pt-2 border-t border-zinc-100">
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <img
                  src={totpSetup.qrUrl}
                  alt="2FA QR Code"
                  className="w-32 h-32 border border-zinc-200 rounded-lg"
                />
                <div className="text-xs text-zinc-600 space-y-1.5">
                  <div>Scannen Sie den QR-Code mit Ihrer Authenticator-App.</div>
                  <div className="font-mono text-zinc-900 break-all">
                    Secret: {totpSetup.secret}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="6-stelliger Code"
                  required
                  className="flex-1 px-3 py-2 rounded-lg border border-zinc-200 font-mono text-sm"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Bestätigen
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Aktive Sitzungen */}
      <div className="bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200">
          <h2 className="font-display text-base font-semibold text-zinc-900">Sitzungen</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-200 text-zinc-500 bg-zinc-50/70">
                <th className="text-left py-2.5 px-5">Session</th>
                <th className="text-left py-2.5 px-4">IP-Adresse</th>
                <th className="text-left py-2.5 px-4">Status</th>
                <th className="text-right py-2.5 px-5">Erstellt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {sessions.map((s, idx) => (
                <tr key={idx}>
                  <td className="py-2.5 px-5 font-mono text-zinc-800">
                    {s.id_prefix}… {s.is_current ? '(Aktuell)' : ''}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-zinc-600">{s.ip_address}</td>
                  <td className="py-2.5 px-4">
                    <span className={s.revoked ? 'text-red-700' : 'text-emerald-700 font-semibold'}>
                      {s.revoked ? 'Widerrufen' : 'Aktiv'}
                    </span>
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono text-zinc-500">{s.created_at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white border border-zinc-200 rounded-xl shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200">
          <h2 className="font-display text-base font-semibold text-zinc-900">
            Sicherheits- &amp; Audit-Log
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-200 text-zinc-500 bg-zinc-50/70">
                <th className="text-left py-2.5 px-5">Zeit</th>
                <th className="text-left py-2.5 px-4">Akteur</th>
                <th className="text-left py-2.5 px-4">Aktion</th>
                <th className="text-left py-2.5 px-4">Ziel</th>
                <th className="text-right py-2.5 px-5">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {audits.map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 px-5 font-mono text-zinc-500 whitespace-nowrap">
                    {a.created_at}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-zinc-700">
                    {a.actor_type} #{a.actor_id}
                  </td>
                  <td className="py-2.5 px-4 font-semibold text-zinc-900">{a.action}</td>
                  <td className="py-2.5 px-4 font-mono text-zinc-600">
                    {a.target_type} {a.target_id}
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono text-zinc-500">{a.ip_address}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

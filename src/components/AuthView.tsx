import { FormEvent, useState } from 'react';
import { Lock, Printer, ShieldCheck } from 'lucide-react';
import { apiFetch, setSessionTokens } from '../api';
import type { AuthUser } from '../types';

interface AuthViewProps {
  configured: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthView({ configured, onAuthenticated }: AuthViewProps) {
  const [email, setEmail] = useState('admin@printhub.local');
  const [displayName, setDisplayName] = useState('Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!configured && password.length < 8) {
      setError('Das Passwort muss mindestens 8 Zeichen lang sein.');
      return;
    }
    if (!configured && password !== confirmPassword) {
      setError('Die Passwörter stimmen nicht überein.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = configured ? '/api/auth/login' : '/api/auth/setup';
      const body = configured
        ? { email, password, totp_code: totpCode }
        : { email, display_name: displayName, password };
      const res = await apiFetch<{ token: string; csrfToken: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body,
      });
      setSessionTokens(res.token, res.csrfToken);
      onAuthenticated(res.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.';
      if (msg.toLowerCase().includes('2fa')) setNeedsTotp(true);
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F6F7] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[430px] bg-white border border-zinc-200 rounded-xl shadow-[0_1px_3px_rgba(24,24,27,0.05)] p-7 sm:p-8">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-8 h-8 rounded-lg bg-red-600 text-white flex items-center justify-center">
            <Printer className="w-4 h-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-zinc-900">
            PrintHub
          </span>
        </div>

        <h1 className="font-display text-xl font-bold text-zinc-900 mb-1.5">
          {configured ? 'Anmeldung' : 'Administrator-Konto einrichten'}
        </h1>
        <p className="text-sm text-zinc-600 mb-6 leading-relaxed">
          {configured
            ? 'Zentraler Cloud-Druckdienst für Raspberry Pi 4B, Epson TM-T20II und REST-API-Integration.'
            : 'Ersteinrichtung: Legen Sie Ihren Administrator-Zugang fest. Passwörter werden sicher gehasht gespeichert.'}
        </p>

        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-email" className="block text-xs font-semibold text-zinc-700 mb-1.5">
              E-Mail-Adresse
            </label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
            />
          </div>

          {!configured && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Anzeigename
              </label>
              <input
                id="auth-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-pw" className="block text-xs font-semibold text-zinc-700 mb-1.5">
              Passwort
            </label>
            <input
              id="auth-pw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={configured ? 1 : 8}
              autoFocus
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
            />
          </div>

          {!configured && (
            <div>
              <label htmlFor="auth-pw2" className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Passwort bestätigen
              </label>
              <input
                id="auth-pw2"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
              />
            </div>
          )}

          {configured && needsTotp && (
            <div>
              <label htmlFor="auth-totp" className="block text-xs font-semibold text-zinc-700 mb-1.5">
                2FA Authenticator-Code (6-stellig)
              </label>
              <input
                id="auth-totp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 font-mono text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
          >
            {configured ? <Lock className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
            <span>{loading ? 'Prüfe...' : configured ? 'Anmelden' : 'Konto erstellen & starten'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { AuthUser } from '../../shared/types';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

type AuthMode = 'login' | 'signup' | 'claim-admin';

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canClaimAdmin, setCanClaimAdmin] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    api
      .getBootstrapStatus()
      .then((res) => setCanClaimAdmin(!res.adminConfigured))
      .catch(() => setCanClaimAdmin(false));

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login({ email, password })
          : mode === 'claim-admin'
            ? await api.claimAdmin({ email, password, name: name || 'Match Admin' })
            : await api.signup({ email, password, name });

      onAuthenticated(res.token, res.user);
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0D1E25] p-6 shadow-2xl border border-white/15 text-white">
        <div className="flex items-center justify-between gap-4">
          <h2 id="auth-modal-title" className="font-display text-2xl font-bold text-white">
            {mode === 'login'
              ? 'Sign In to Krikbuzz Live'
              : mode === 'claim-admin'
                ? 'First-Run Admin Setup'
                : 'Create Fan Account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div
          className="mt-4 flex items-center gap-1 p-1 rounded-xl bg-[#09151B] border border-white/10"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
              mode === 'login' ? 'bg-[#10B981] text-[#042318]' : 'text-slate-300'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
              mode === 'signup' ? 'bg-[#10B981] text-[#042318]' : 'text-slate-300'
            }`}
          >
            Fan Sign Up
          </button>
          {canClaimAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'claim-admin'}
              onClick={() => {
                setMode('claim-admin');
                setError(null);
              }}
              className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                mode === 'claim-admin' ? 'bg-[#10B981] text-[#042318]' : 'text-slate-300'
              }`}
            >
              Claim Admin
            </button>
          )}
        </div>

        {mode === 'claim-admin' && (
          <div className="mt-4 p-3 rounded-xl bg-emerald-950/50 border border-emerald-500/35 text-xs text-emerald-100 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              No server admin is configured yet. Create the initial Match Director admin account
              here — this one-time setup locks immediately once claimed.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {mode !== 'login' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-300 mb-1">
                Display Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={mode === 'claim-admin' ? 'Match Director' : 'Aarav Sharma'}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-white/15 bg-[#09151B] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#10B981]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-300 mb-1">
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-white/15 bg-[#09151B] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === 'claim-admin' ? 8 : 6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'claim-admin' ? 'At least 8 characters' : 'At least 6 characters'}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-white/15 bg-[#09151B] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#10B981]"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] rounded-xl bg-[#10B981] text-[#042318] text-sm font-bold hover:bg-[#34D399] disabled:opacity-50 transition-colors"
          >
            {loading
              ? 'Please wait...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'claim-admin'
                  ? 'Initialize Admin Account'
                  : 'Create Fan Account'}
          </button>
        </form>
      </div>
    </div>
  );
};

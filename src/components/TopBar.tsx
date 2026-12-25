import React from 'react';
import { LogOut, ShieldCheck, User } from 'lucide-react';
import type { AuthUser } from '../../shared/types';

export type NavTab = 'feed' | 'scorecard' | 'predictions' | 'chat' | 'ask' | 'admin';

interface TopBarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onFocusStadium: () => void;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onFocusStadium,
  user,
  onOpenAuth,
  onLogout,
}) => {
  const navItems: Array<{ id: NavTab; label: string }> = [
    { id: 'feed', label: 'Live Feed' },
    { id: 'scorecard', label: 'Scorecard' },
    { id: 'predictions', label: 'Predictions' },
    { id: 'chat', label: 'Fan Chat' },
    { id: 'ask', label: 'Ask Match' },
  ];

  if (user?.role === 'admin') {
    navItems.push({ id: 'admin', label: 'Admin' });
  }

  return (
    <header className="sticky top-0 z-30 bg-[#08151B]/95 border-b border-white/10">
      <div className="max-w-7xl mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('feed');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="font-display text-2xl font-bold tracking-wide text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Krikbuzz <span className="text-[#10B981]">Live</span>
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300"
        >
          <button
            type="button"
            onClick={onFocusStadium}
            className="py-1.5 border-b-2 border-transparent text-[#34D399] hover:text-white font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            3D Stadium
          </button>
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                  isActive
                    ? 'border-[#10B981] text-white font-semibold'
                    : 'border-transparent hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary account action */}
        <div className="flex items-center gap-2 shrink-0">
          {user ? (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 whitespace-nowrap">
                {user.role === 'admin' ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
                ) : (
                  <User className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                )}
                <span className="max-w-[120px] truncate text-white">{user.name}</span>
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 text-xs font-medium text-white hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#10B981] text-[#042318] text-xs font-bold hover:bg-[#34D399] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

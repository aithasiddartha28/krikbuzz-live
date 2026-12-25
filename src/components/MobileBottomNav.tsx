import React from 'react';
import { BarChart3, MessageSquare, Radio, Sparkles, Trophy } from 'lucide-react';
import type { NavTab } from './TopBar';

interface MobileBottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ activeTab, onSelectTab }) => {
  const tabs: Array<{ id: NavTab; label: string; Icon: React.FC<{ className?: string }> }> = [
    { id: 'feed', label: 'Feed', Icon: Radio },
    { id: 'scorecard', label: 'Score', Icon: BarChart3 },
    { id: 'predictions', label: 'Predict', Icon: Trophy },
    { id: 'chat', label: 'Chat', Icon: MessageSquare },
    { id: 'ask', label: 'Ask AI', Icon: Sparkles },
  ];

  return (
    <nav
      aria-label="Mobile match centre navigation"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#08151B]/95 border-t border-white/10 pb-safe"
    >
      <div className="grid grid-cols-5 h-14">
        {tabs.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center min-h-[44px] transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-400 ${
                active ? 'text-[#10B981] font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span className="text-[10px] mt-0.5 leading-none">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

import {
  FileDown,
  FileText,
  Gauge,
  History,
  LayoutDashboard,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { ScreeningRecord } from '../../shared/types';

export type AppView =
  | 'dashboard'
  | 'upload'
  | 'ocr'
  | 'verification'
  | 'risk'
  | 'history'
  | 'reports';

interface NavItem {
  id: AppView;
  label: string;
  icon: ComponentType<{ className?: string }>;
  group: 'primary' | 'case' | 'records';
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'primary' },
  { id: 'upload', label: 'New Screening', icon: Upload, group: 'primary' },
  { id: 'ocr', label: 'OCR Results', icon: FileText, group: 'case' },
  { id: 'verification', label: 'Verification', icon: ShieldCheck, group: 'case' },
  { id: 'risk', label: 'Risk Assessment', icon: Gauge, group: 'case' },
  { id: 'history', label: 'Screening History', icon: History, group: 'records' },
  { id: 'reports', label: 'Reports', icon: FileDown, group: 'records' },
];

export const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Dashboard',
  upload: 'Document Upload',
  ocr: 'OCR Results',
  verification: 'Verification Results',
  risk: 'Risk Assessment',
  history: 'Screening History',
  reports: 'Report Generation',
};

function BrandMark() {
  return (
    <svg viewBox="0 0 28 28" className="w-6 h-6 shrink-0" aria-hidden="true">
      <path
        d="M14 2.5L4.5 6.4v6.7c0 6.1 4.1 11.4 9.5 12.9 5.4-1.5 9.5-6.8 9.5-12.9V6.4L14 2.5z"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M10.2 14.2l2.6 2.6 5.2-5.4"
        fill="none"
        stroke="#93C5FD"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Sidebar({
  activeView,
  activeRecord,
  mobileOpen,
  onSelectView,
  onCloseMobile,
}: {
  activeView: AppView;
  activeRecord: ScreeningRecord | null;
  mobileOpen: boolean;
  onSelectView: (view: AppView) => void;
  onCloseMobile: () => void;
}) {
  const renderNavGroup = (group: NavItem['group'], heading?: string) => {
    const items = NAV_ITEMS.filter((i) => i.group === group);
    return (
      <div className={heading ? 'mt-6' : ''}>
        {heading && (
          <p className="px-3 mb-1.5 text-xs font-medium text-slate-400 tracking-[0.01em]">
            {heading}
          </p>
        )}
        <ul className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    onCloseMobile();
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 ${
                    isActive
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-slate-200 hover:bg-[#132C4F] hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B1F3A] text-white select-none">
      {/* Brand header — single-line wordmark, zero badges or pulsing dots */}
      <div className="h-14 px-5 flex items-center justify-between border-b border-[#1A355B] shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectView('dashboard');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 rounded"
        >
          <BrandMark />
          <span className="font-display text-[15px] font-semibold tracking-[0.01em] text-white">
            Identity Shield AI
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-5">
        {renderNavGroup('primary')}
        {renderNavGroup('case', 'Active Screening')}
        {renderNavGroup('records', 'Records')}
      </nav>

      {/* Active case summary & privacy reminder (plain quiet text, zero fake telemetry) */}
      <div className="px-5 py-4 border-t border-[#1A355B] text-xs text-slate-300 space-y-1.5 shrink-0">
        {activeRecord ? (
          <>
            <p className="text-slate-400">Loaded case</p>
            <p className="font-mono font-tabular text-white font-medium truncate">
              {activeRecord.screening_id} · {activeRecord.risk_score}/100
            </p>
            <p className="text-slate-300 truncate">{activeRecord.document_type}</p>
          </>
        ) : (
          <p className="text-slate-400 leading-relaxed">
            Decision-support screening. Original images stay in memory and are not written to disk.
          </p>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 h-screen sticky top-0 border-r border-[#0B1F3A]">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[264px] max-w-[82vw] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}

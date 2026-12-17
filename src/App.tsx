import { Menu } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_SCREENING_CONFIG,
  type DashboardStats,
  type ScreeningConfig,
  type ScreeningRecord,
  type ScreeningSummaryRow,
  type SpecimenDefinition,
} from '../shared/types';
import {
  fetchDashboard,
  fetchScreeningById,
  fetchScreeningConfig,
} from './lib/api';
import { Sidebar, VIEW_TITLES, type AppView } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { UploadView } from './components/UploadView';
import { OcrView } from './components/OcrView';
import { VerificationView } from './components/VerificationView';
import { RiskView } from './components/RiskView';
import { HistoryView } from './components/HistoryView';
import { ReportsView } from './components/ReportsView';

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recent, setRecent] = useState<ScreeningSummaryRow[]>([]);
  const [dashboardLoading, setDashboardLoading] = useState(true);

  const [activeRecord, setActiveRecord] = useState<ScreeningRecord | null>(null);
  const [config, setConfig] = useState<ScreeningConfig>(DEFAULT_SCREENING_CONFIG);
  const [pendingSpecimenKey, setPendingSpecimenKey] =
    useState<SpecimenDefinition['key'] | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setDashboardLoading(true);
    try {
      const data = await fetchDashboard();
      setStats(data.stats);
      setRecent(data.recent);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to reach screening server.');
    } finally {
      setDashboardLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    fetchScreeningConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => {
        // retain defaults
      });
  }, [loadDashboard]);

  const openRecord = async (screeningId: string, targetView: AppView = 'ocr') => {
    setGlobalError(null);
    try {
      const full = await fetchScreeningById(screeningId);
      setActiveRecord(full);
      setActiveView(targetView);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load screening record.');
    }
  };

  const handleScreeningComplete = (record: ScreeningRecord) => {
    setActiveRecord(record);
    setActiveView('ocr');
    setRefreshToken((t) => t + 1);
    void loadDashboard();
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleRecordUpdated = (updated: ScreeningRecord) => {
    setActiveRecord(updated);
    setRefreshToken((t) => t + 1);
    void loadDashboard();
  };

  const handleRecordDeleted = (screeningId: string) => {
    if (activeRecord?.screening_id === screeningId) {
      setActiveRecord(null);
    }
    setRefreshToken((t) => t + 1);
    void loadDashboard();
  };

  const handleLaunchSpecimen = (key: SpecimenDefinition['key']) => {
    setPendingSpecimenKey(key);
    setActiveView('upload');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const navigate = (view: AppView) => {
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const hasHistory = (stats?.total_screened ?? recent.length) > 0;

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900">
      <Sidebar
        activeView={activeView}
        activeRecord={activeRecord}
        mobileOpen={mobileNavOpen}
        onSelectView={navigate}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar — compact 56px height (stays under 15% on mobile), breadcrumb left, 1 primary action right */}
        <header className="h-14 sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                Identity Shield AI
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 truncate">
                {VIEW_TITLES[activeView]}
              </span>
              {activeRecord &&
                (activeView === 'ocr' ||
                  activeView === 'verification' ||
                  activeView === 'risk' ||
                  activeView === 'reports') && (
                  <>
                    <span className="text-slate-300 hidden md:inline" aria-hidden="true">·</span>
                    <span className="font-mono font-tabular text-xs text-slate-500 hidden md:inline whitespace-nowrap">
                      {activeRecord.screening_id}
                    </span>
                  </>
                )}
            </nav>
          </div>

          <div className="shrink-0">
            {activeView !== 'upload' && activeView !== 'dashboard' && (
              <button
                type="button"
                onClick={() => navigate('upload')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#0B1F3A] hover:bg-[#132C4F] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                New Screening
              </button>
            )}
          </div>
        </header>

        {/* Main viewport */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {globalError && (
            <div
              role="alert"
              className="mb-5 bg-red-50 border border-red-200 rounded-md px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-3"
            >
              <span>{globalError}</span>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                className="text-xs font-medium text-red-700 hover:text-red-900 cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeView === 'dashboard' && (
            <DashboardView
              stats={stats}
              recent={recent}
              loading={dashboardLoading}
              onStartNew={() => navigate('upload')}
              onLaunchSpecimen={handleLaunchSpecimen}
              onOpenRecord={(id) => void openRecord(id, 'risk')}
              onOpenHistory={() => navigate('history')}
            />
          )}

          {activeView === 'upload' && (
            <UploadView
              pendingSpecimenKey={pendingSpecimenKey}
              onClearPendingSpecimen={() => setPendingSpecimenKey(null)}
              onScreeningComplete={handleScreeningComplete}
            />
          )}

          {activeView === 'ocr' && (
            <OcrView
              record={activeRecord}
              hasHistory={hasHistory}
              onRecordUpdated={handleRecordUpdated}
              onNext={() => navigate('verification')}
              onStartNew={() => navigate('upload')}
              onOpenHistory={() => navigate('history')}
            />
          )}

          {activeView === 'verification' && (
            <VerificationView
              record={activeRecord}
              config={config}
              hasHistory={hasHistory}
              onRecordUpdated={handleRecordUpdated}
              onNext={() => navigate('risk')}
              onStartNew={() => navigate('upload')}
              onOpenHistory={() => navigate('history')}
            />
          )}

          {activeView === 'risk' && (
            <RiskView
              record={activeRecord}
              config={config}
              hasHistory={hasHistory}
              onRecordUpdated={handleRecordUpdated}
              onConfigUpdated={(cfg) => setConfig(cfg)}
              onOpenReport={() => navigate('reports')}
              onStartNew={() => navigate('upload')}
              onOpenHistory={() => navigate('history')}
            />
          )}

          {activeView === 'history' && (
            <HistoryView
              refreshToken={refreshToken}
              onOpenRecord={(id) => void openRecord(id, 'verification')}
              onOpenReport={(id) => void openRecord(id, 'reports')}
              onRecordDeleted={handleRecordDeleted}
              onStartNew={() => navigate('upload')}
            />
          )}

          {activeView === 'reports' && (
            <ReportsView
              record={activeRecord}
              refreshToken={refreshToken}
              onSelectRecordId={(id) => void openRecord(id, 'reports')}
              onRecordUpdated={handleRecordUpdated}
              onStartNew={() => navigate('upload')}
              onOpenHistory={() => navigate('history')}
            />
          )}
        </main>
      </div>
    </div>
  );
}

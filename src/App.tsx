import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  BookDown,
  BookOpen,
  CalendarRange,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Target,
} from 'lucide-react';
import { EntryModal } from './components/EntryModal';
import { ExportCenterModal } from './components/ExportCenterModal';
import { HabitModal } from './components/HabitModal';
import { buildLogLookup } from './db/calculations';
import { bootstrapDatabase, clearAllDataForFreshStart } from './db/legacyImport';
import { db, type EntryType, type Habit, type JournalEntry } from './db/schema';
import { DailyView } from './features/daily/DailyView';
import { GoalsView } from './features/goals/GoalsView';
import { HabitsView } from './features/habits/HabitsView';
import { PlanView } from './features/plan/PlanView';
import { SettingsView } from './features/settings/SettingsView';
import { saveGitHubConfig, syncManager, type SyncStatusSnapshot } from './sync/syncManager';
import { THEME_STORAGE_KEY } from './utils/constants';
import { formatDateViLong, todayKey } from './utils/date';

type MainTab = 'daily' | 'plan' | 'goals' | 'habits' | 'settings';

const NAV_ITEMS: { id: MainTab; label: string; icon: typeof BookOpen }[] = [
  { id: 'daily', label: 'Daily', icon: BookOpen },
  { id: 'plan', label: 'Plan', icon: CalendarRange },
  { id: 'goals', label: 'Goals', icon: Target },
  { id: 'habits', label: 'Habits', icon: BarChart3 },
  { id: 'settings', label: 'Cài đặt', icon: Settings },
];

export function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('daily');
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey());
  const [showTimeline, setShowTimeline] = useState(true);
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Theme state
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  // Sync status
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>({
    phase: 'unconfigured',
    lastSyncedAt: null,
    pendingCount: 0,
    error: null,
    recentCommits: [],
  });

  // Modals
  const [entryModalState, setEntryModalState] = useState<{
    open: boolean;
    entry: JournalEntry | null;
    defaults?: {
      type?: EntryType;
      dateKey?: string | null;
      futureMonth?: string | null;
      startTime?: string | null;
      endTime?: string | null;
      goalKrId?: string | null;
    };
  }>({ open: false, entry: null });

  const [habitModalState, setHabitModalState] = useState<{
    open: boolean;
    habit: Habit | null;
  }>({ open: false, habit: null });

  const [exportModalOpen, setExportModalOpen] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // Apply theme attribute to document
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  // Bootstrap DB, check QR sync setup hash, and start SyncManager
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const bootResult = await bootstrapDatabase();
      if (mounted && bootResult === 'migrated_v1') {
        showToast('Đã tự động di trú 100% dữ liệu từ bản v1 sang BuJoHabit v2!');
      }

      // Parse optional QR quick-setup hash (#sync-setup=...)
      if (window.location.hash.startsWith('#sync-setup=')) {
        try {
          const raw = decodeURIComponent(window.location.hash.slice('#sync-setup='.length));
          const parsed = JSON.parse(raw) as {
            owner?: string;
            repo?: string;
            branch?: string;
            token?: string;
          };
          if (parsed.owner && parsed.repo && parsed.token) {
            saveGitHubConfig({
              owner: parsed.owner,
              repo: parsed.repo,
              branch: parsed.branch || 'main',
              token: parsed.token,
              autoSync: true,
            });
            showToast('Đã nạp cấu hình GitHub Sync từ mã QR!');
          }
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
          setActiveTab('settings');
        } catch {
          // ignore invalid hash
        }
      }

      syncManager.init();
      if (mounted) setReady(true);
    })();

    const unsub = syncManager.subscribe(setSyncStatus);
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  // Reactive live queries from Dexie IndexedDB
  const habits = useLiveQuery(() => db.habits.toArray(), [], []);
  const habitLogs = useLiveQuery(() => db.habitLogs.toArray(), [], []);
  const entries = useLiveQuery(() => db.entries.toArray(), [], []);
  const goals = useLiveQuery(() => db.goals.toArray(), [], []);
  const keyResults = useLiveQuery(() => db.keyResults.toArray(), [], []);
  const reviews = useLiveQuery(() => db.reviews.toArray(), [], []);
  const appSettings = useLiveQuery(() => db.settings.get('app'), [], undefined);

  const logLookup = useMemo(() => buildLogLookup(habitLogs), [habitLogs]);

  const headerInfo = useMemo(() => {
    switch (activeTab) {
      case 'daily':
        return {
          title: selectedDateKey === todayKey() ? 'Daily Log — Hôm nay' : 'Daily Log',
          subtitle: formatDateViLong(selectedDateKey),
        };
      case 'plan':
        return {
          title: 'Plan & Migration',
          subtitle: 'Weekly · Monthly · Future Log & Tổng kết định kỳ',
        };
      case 'goals':
        return {
          title: 'Goals & OKR',
          subtitle: 'Liên kết mục tiêu năm/quý xuống Thói quen & Công việc',
        };
      case 'habits':
        return {
          title: 'Habits & Heatmap',
          subtitle: 'Báo cáo chuỗi, biểu đồ 14 ngày & lưới nhiệt Tuần/Tháng/Năm',
        };
      case 'settings':
        return {
          title: 'Cài đặt & Đồng bộ',
          subtitle: 'GitHub Private Repo · Giao diện · Sao lưu dữ liệu',
        };
    }
  }, [activeTab, selectedDateKey]);

  const syncBadgeLabel =
    syncStatus.phase === 'synced'
      ? 'Đã đồng bộ'
      : syncStatus.phase === 'syncing'
        ? 'Đang sync...'
        : syncStatus.phase === 'error'
          ? 'Lỗi sync'
          : syncStatus.phase === 'idle'
            ? 'Chờ sync'
            : 'Chưa kết nối';

  return (
    <div className="app-layout">
      {/* Desktop Sidebar Navigation */}
      <aside className="desktop-sidebar" aria-label="Điều hướng chính">
        <div>
          <div className="sidebar-brand">
            <div className="brand-mark">•○</div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-serif)', fontWeight: 700, fontSize: 16 }}>
                BuJoHabit
              </div>
              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                Bullet Journal &amp; Habits
              </div>
            </div>
          </div>

          <nav className="sidebar-nav">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`sidebar-nav-btn ${activeTab === id ? 'active' : ''}`}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={17} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-sm"
            style={{ justifyContent: 'space-between' }}
            onClick={() =>
              syncStatus.phase === 'unconfigured'
                ? setActiveTab('settings')
                : void syncManager.syncNow('pull-and-push')
            }
          >
            <span className="row-gap">
              <span className={`sync-dot ${syncStatus.phase}`} />
              <span>{syncBadgeLabel}</span>
            </span>
            <RefreshCw size={13} />
          </button>

          <button
            type="button"
            className="btn btn-sm"
            style={{ justifyContent: 'space-between' }}
            onClick={() => setIsDark((d) => !d)}
          >
            <span>{isDark ? 'Chế độ Tối' : 'Chế độ Sáng'}</span>
            {isDark ? <Moon size={13} /> : <Sun size={13} />}
          </button>
        </div>
      </aside>

      {/* Main Paper Shell */}
      <div className="app-main-wrapper">
        {/* Demo Data Banner */}
        {appSettings?.isDemo && (
          <div className="demo-banner">
            <div className="row-gap" style={{ minWidth: 0 }}>
              <Sparkles size={14} color="var(--accent-ochre)" style={{ flexShrink: 0 }} />
              <span>
                Đang hiển thị <strong>dữ liệu mẫu Bullet Journal</strong> để bạn trải nghiệm đầy đủ các tab.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-terracotta"
              style={{ flexShrink: 0 }}
              onClick={async () => {
                await clearAllDataForFreshStart();
                showToast('Đã xóa dữ liệu mẫu — sẵn sàng cho sổ của bạn!');
              }}
            >
              Bắt đầu mới
            </button>
          </div>
        )}

        {/* Sticky Header */}
        <header className="app-header">
          <div className="header-title-group">
            <div className="brand-mark mobile-only">•○</div>
            <div style={{ minWidth: 0 }}>
              <h1 className="page-title">{headerInfo.title}</h1>
              <p className="page-subtitle">{headerInfo.subtitle}</p>
            </div>
          </div>

          <div className="header-actions">
            <button
              type="button"
              className="btn btn-icon mobile-only"
              onClick={() => setIsDark((d) => !d)}
              aria-label="Đổi giao diện Sáng/Tối"
            >
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              title="Xuất Excel & Sổ tay In PDF"
              aria-label="Xuất sổ"
              onClick={() => setExportModalOpen(true)}
            >
              <BookDown size={14} />
              <span className="desktop-only-inline">Xuất sổ</span>
            </button>

            <button
              type="button"
              className="btn btn-sm"
              title="Đồng bộ GitHub Private Repo"
              onClick={() =>
                syncStatus.phase === 'unconfigured'
                  ? setActiveTab('settings')
                  : void syncManager.syncNow('pull-and-push')
              }
            >
              <span className={`sync-dot ${syncStatus.phase}`} />
              <RefreshCw size={13} />
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() =>
                activeTab === 'habits'
                  ? setHabitModalState({ open: true, habit: null })
                  : setEntryModalState({
                      open: true,
                      entry: null,
                      defaults: { type: 'task', dateKey: selectedDateKey },
                    })
              }
            >
              <Plus size={14} />
              <span>{activeTab === 'habits' ? 'Thói quen' : 'Ghi nhanh'}</span>
            </button>
          </div>
        </header>

        {/* Active View */}
        <main className="app-content">
          {!ready ? (
            <div className="empty-state">Đang mở sổ Bullet Journal...</div>
          ) : (
            <>
              {activeTab === 'daily' && (
                <DailyView
                  selectedDateKey={selectedDateKey}
                  onSelectDateKey={setSelectedDateKey}
                  habits={habits}
                  logLookup={logLookup}
                  entries={entries}
                  keyResults={keyResults}
                  showTimeline={showTimeline}
                  onToggleTimeline={() => setShowTimeline((v) => !v)}
                  onOpenEntryModal={(entry, defaults) =>
                    setEntryModalState({ open: true, entry, defaults })
                  }
                  onOpenHabitModal={(habit) => setHabitModalState({ open: true, habit })}
                  onToast={showToast}
                />
              )}

              {activeTab === 'plan' && (
                <PlanView
                  habits={habits}
                  habitLogs={habitLogs}
                  logLookup={logLookup}
                  entries={entries}
                  goals={goals}
                  keyResults={keyResults}
                  reviews={reviews}
                  onJumpToDaily={(dateKey) => {
                    setSelectedDateKey(dateKey);
                    setActiveTab('daily');
                  }}
                  onOpenSettings={() => setActiveTab('settings')}
                  onOpenEntryModal={(entry, defaults) =>
                    setEntryModalState({ open: true, entry, defaults })
                  }
                  onToast={showToast}
                />
              )}

              {activeTab === 'goals' && (
                <GoalsView
                  goals={goals}
                  keyResults={keyResults}
                  habits={habits}
                  habitLogs={habitLogs}
                  entries={entries}
                  onOpenEntryModal={(entry, defaults) =>
                    setEntryModalState({ open: true, entry, defaults })
                  }
                  onToast={showToast}
                />
              )}

              {activeTab === 'habits' && (
                <HabitsView
                  habits={habits}
                  logLookup={logLookup}
                  goals={goals}
                  keyResults={keyResults}
                  isDark={isDark}
                  onOpenHabitModal={(habit) => setHabitModalState({ open: true, habit })}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  syncStatus={syncStatus}
                  isDark={isDark}
                  onToggleTheme={() => setIsDark((d) => !d)}
                  onOpenExportCenter={() => setExportModalOpen(true)}
                  onToast={showToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom 5-Tab Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Điều hướng di động">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`mobile-nav-btn ${activeTab === id ? 'active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Modals */}
      <EntryModal
        open={entryModalState.open}
        entry={entryModalState.entry}
        defaults={entryModalState.defaults}
        goals={goals}
        keyResults={keyResults}
        onClose={() => setEntryModalState({ open: false, entry: null })}
        onSaved={showToast}
      />

      <HabitModal
        open={habitModalState.open}
        habit={habitModalState.habit}
        goals={goals}
        keyResults={keyResults}
        onClose={() => setHabitModalState({ open: false, habit: null })}
        onSaved={showToast}
      />

      <ExportCenterModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        habits={habits}
        habitLogs={habitLogs}
        entries={entries}
        goals={goals}
        keyResults={keyResults}
        reviews={reviews}
        onToast={showToast}
      />

      {toast && (
        <div className="toast-bar" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
export default App;

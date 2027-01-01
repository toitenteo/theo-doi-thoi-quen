import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft,
  BarChart3,
  BookDown,
  BookHeart,
  BookOpen,
  CalendarRange,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { EntryModal } from './components/EntryModal';
import { ExportCenterModal } from './components/ExportCenterModal';
import { HabitModal } from './components/HabitModal';
import { buildLogLookup } from './db/calculations';
import { bootstrapDatabase, clearAllDataForFreshStart } from './db/legacyImport';
import { db, type EntryType, type Habit, type JournalEntry } from './db/schema';
import { DailyView } from './features/daily/DailyView';
import { DiaryEditorModal } from './features/diary/DiaryEditorModal';
import { DiaryView } from './features/diary/DiaryView';
import { HabitsView } from './features/habits/HabitsView';
import { PlanView } from './features/plan/PlanView';
import { SettingsView } from './features/settings/SettingsView';
import { saveGitHubConfig, syncManager, type SyncStatusSnapshot } from './sync/syncManager';
import { THEME_STORAGE_KEY } from './utils/constants';
import { formatDateViLong, todayKey } from './utils/date';

type MainTab = 'daily' | 'diary' | 'plan' | 'habits' | 'settings';

const NAV_ITEMS: { id: Exclude<MainTab, 'settings'>; label: string; icon: typeof BookOpen }[] = [
  { id: 'daily', label: 'Hôm nay', icon: BookOpen },
  { id: 'diary', label: 'Nhật ký', icon: BookHeart },
  { id: 'plan', label: 'Kế hoạch', icon: CalendarRange },
  { id: 'habits', label: 'Thói quen', icon: BarChart3 },
];

export function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('daily');
  const [prevTab, setPrevTab] = useState<Exclude<MainTab, 'settings'>>('daily');
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey());
  const [showTimeline, setShowTimeline] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : false
  );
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

  const [diaryEditorDateKey, setDiaryEditorDateKey] = useState<string | null>(null);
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
            syncMedia?: boolean;
          };
          if (parsed.owner && parsed.repo && parsed.token) {
            saveGitHubConfig({
              owner: parsed.owner,
              repo: parsed.repo,
              branch: parsed.branch || 'main',
              token: parsed.token,
              autoSync: true,
              syncMedia: parsed.syncMedia !== false,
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
  const diaryEntries = useLiveQuery(() => db.diaryEntries.toArray(), [], []);
  const mediaBlobs = useLiveQuery(() => db.mediaBlobs.toArray(), [], []);
  const appSettings = useLiveQuery(() => db.settings.get('app'), [], undefined);

  const logLookup = useMemo(() => buildLogLookup(habitLogs), [habitLogs]);

  const activeDiaryEditorEntry = useMemo(
    () =>
      diaryEditorDateKey
        ? diaryEntries.find((d) => !d.deletedAt && d.dateKey === diaryEditorDateKey) ?? null
        : null,
    [diaryEditorDateKey, diaryEntries]
  );

  const navigateTo = (tab: MainTab) => {
    if (tab === 'settings') {
      if (activeTab !== 'settings') {
        setPrevTab(activeTab);
      }
      setActiveTab('settings');
    } else {
      setPrevTab(tab);
      setActiveTab(tab);
    }
  };

  const headerInfo = useMemo(() => {
    switch (activeTab) {
      case 'daily':
        return {
          title: selectedDateKey === todayKey() ? 'Hôm nay' : 'Sổ ngày',
          subtitle: formatDateViLong(selectedDateKey),
        };
      case 'diary':
        return {
          title: 'Nhật ký',
          subtitle: 'Lịch cảm xúc, ảnh & ghi chép mỗi ngày',
        };
      case 'plan':
        return {
          title: 'Kế hoạch & Mục tiêu',
          subtitle: 'Tuần · Tháng · OKR & Tương lai · Tổng kết',
        };
      case 'habits':
        return {
          title: 'Thói quen',
          subtitle: 'Chuỗi ngày & lưới nhiệt Tuần / Tháng / Năm',
        };
      case 'settings':
        return {
          title: 'Cài đặt',
          subtitle: 'Đồng bộ GitHub · Giao diện · Xuất sổ & Sao lưu',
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

  const handlePrimaryAdd = () => {
    if (activeTab === 'habits') {
      setHabitModalState({ open: true, habit: null });
    } else if (activeTab === 'diary') {
      setDiaryEditorDateKey(selectedDateKey);
    } else {
      setEntryModalState({
        open: true,
        entry: null,
        defaults: { type: 'task', dateKey: selectedDateKey },
      });
    }
  };

  const primaryAddLabel =
    activeTab === 'habits' ? 'Thói quen' : activeTab === 'diary' ? 'Viết' : 'Ghi nhanh';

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
                Bullet Journal &amp; Nhật ký
              </div>
            </div>
          </div>

          <nav className="sidebar-nav">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`sidebar-nav-btn ${activeTab === id ? 'active' : ''}`}
                onClick={() => navigateTo(id)}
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
                ? navigateTo('settings')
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
            onClick={() => setExportModalOpen(true)}
          >
            <span>Xuất sổ</span>
            <BookDown size={13} />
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

          <button
            type="button"
            className={`sidebar-nav-btn sidebar-settings-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => navigateTo('settings')}
          >
            <Settings size={16} />
            <span>Cài đặt</span>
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
                Đang hiển thị <strong>dữ liệu mẫu</strong> để bạn trải nghiệm các tab.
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
            {activeTab === 'settings' ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Quay lại"
                onClick={() => setActiveTab(prevTab)}
              >
                <ArrowLeft size={18} />
              </button>
            ) : (
              <div className="brand-mark mobile-only">•○</div>
            )}
            <div style={{ minWidth: 0 }}>
              <h1 className="page-title">{headerInfo.title}</h1>
              <p className="page-subtitle">{headerInfo.subtitle}</p>
            </div>
          </div>

          <div className="header-actions">
            {/* Mobile-only Sync & Settings buttons (Desktop has these in sidebar footer) */}
            <button
              type="button"
              className="btn btn-icon mobile-only header-sync-btn"
              title="Đồng bộ GitHub Private Repo"
              aria-label="Đồng bộ"
              onClick={() =>
                syncStatus.phase === 'unconfigured'
                  ? navigateTo('settings')
                  : void syncManager.syncNow('pull-and-push')
              }
            >
              <span className={`sync-dot header-sync-dot ${syncStatus.phase}`} />
              <RefreshCw size={15} />
            </button>

            <button
              type="button"
              className={`btn btn-icon mobile-only ${activeTab === 'settings' ? 'btn-primary' : ''}`}
              title="Cài đặt, Giao diện & Xuất sổ"
              aria-label="Cài đặt"
              onClick={() =>
                activeTab === 'settings' ? setActiveTab(prevTab) : navigateTo('settings')
              }
            >
              <Settings size={16} />
            </button>

            {activeTab !== 'settings' && (
              <button
                type="button"
                className="btn btn-primary btn-sm header-add-btn"
                onClick={handlePrimaryAdd}
                aria-label={primaryAddLabel}
              >
                <Plus size={15} />
                <span className="desktop-only-inline">{primaryAddLabel}</span>
              </button>
            )}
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
                  diaryEntries={diaryEntries}
                  showTimeline={showTimeline}
                  onToggleTimeline={() => setShowTimeline((v) => !v)}
                  onOpenEntryModal={(entry, defaults) =>
                    setEntryModalState({ open: true, entry, defaults })
                  }
                  onOpenHabitModal={(habit) => setHabitModalState({ open: true, habit })}
                  onOpenDiaryEditor={(dk) => setDiaryEditorDateKey(dk)}
                  onToast={showToast}
                />
              )}

              {activeTab === 'diary' && (
                <DiaryView
                  diaryEntries={diaryEntries}
                  selectedDateKey={selectedDateKey}
                  onSelectDateKey={setSelectedDateKey}
                  onOpenEditor={(dk) => setDiaryEditorDateKey(dk)}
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
                    navigateTo('daily');
                  }}
                  onOpenSettings={() => navigateTo('settings')}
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

      {/* Mobile Bottom 4-Tab Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Điều hướng di động">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`mobile-nav-btn ${activeTab === id ? 'active' : ''}`}
            onClick={() => navigateTo(id)}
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

      <DiaryEditorModal
        open={Boolean(diaryEditorDateKey)}
        dateKey={diaryEditorDateKey ?? selectedDateKey}
        existingEntry={activeDiaryEditorEntry}
        onClose={() => setDiaryEditorDateKey(null)}
        onToast={showToast}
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
        diaryEntries={diaryEntries}
        mediaBlobs={mediaBlobs}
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

import { subscribeLocalChanges } from '../db/actions';
import {
  db,
  entryShardPath,
  habitLogShardPath,
  reviewShardPath,
  type GoalObjective,
  type Habit,
  type HabitLog,
  type JournalEntry,
  type KeyResult,
  type PeriodicReview,
} from '../db/schema';
import { SYNC_CONFIG_STORAGE_KEY } from '../utils/constants';
import { nowIso } from '../utils/date';
import { GitHubSyncProvider, type GitHubSyncConfig, type RemoteCommitSummary } from './githubProvider';
import {
  mergeRecordsLWW,
  type EntriesShardPayload,
  type GoalsShardPayload,
  type HabitsShardPayload,
  type LogsShardPayload,
  type ManifestPayload,
  type ReviewsShardPayload,
} from './mergeEngine';

export type SyncStatusPhase = 'unconfigured' | 'idle' | 'syncing' | 'synced' | 'error';

export interface SyncStatusSnapshot {
  phase: SyncStatusPhase;
  lastSyncedAt: string | null;
  pendingCount: number;
  error: string | null;
  recentCommits: RemoteCommitSummary[];
}

export function loadGitHubConfig(): GitHubSyncConfig | null {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GitHubSyncConfig>;
    if (!parsed.owner || !parsed.repo || !parsed.token) return null;
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      branch: parsed.branch || 'main',
      token: parsed.token,
      autoSync: parsed.autoSync !== false,
    };
  } catch {
    return null;
  }
}

export function saveGitHubConfig(cfg: GitHubSyncConfig | null): void {
  if (!cfg) {
    localStorage.removeItem(SYNC_CONFIG_STORAGE_KEY);
  } else {
    localStorage.setItem(SYNC_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  }
  syncManager.refreshConfig();
}

async function buildAllLocalShards(): Promise<Record<string, string>> {
  const [habits, logs, entries, goals, keyResults, reviews] = await Promise.all([
    db.habits.toArray(),
    db.habitLogs.toArray(),
    db.entries.toArray(),
    db.goals.toArray(),
    db.keyResults.toArray(),
    db.reviews.toArray(),
  ]);

  const shards: Record<string, string> = {};

  const habitsPayload: HabitsShardPayload = { schemaVersion: 2, habits };
  shards['meta/habits.json'] = JSON.stringify(habitsPayload, null, 2);

  const goalsPayload: GoalsShardPayload = { schemaVersion: 2, goals, keyResults };
  shards['meta/goals.json'] = JSON.stringify(goalsPayload, null, 2);

  // Group entries by shard path
  const entriesByShard = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    const path = entryShardPath(e);
    const list = entriesByShard.get(path) ?? [];
    list.push(e);
    entriesByShard.set(path, list);
  }
  for (const [path, list] of entriesByShard.entries()) {
    const payload: EntriesShardPayload = {
      schemaVersion: 2,
      shardKey: path,
      entries: list,
    };
    shards[path] = JSON.stringify(payload, null, 2);
  }

  // Group habit logs by month shard
  const logsByShard = new Map<string, HabitLog[]>();
  for (const l of logs) {
    const path = habitLogShardPath(l.dateKey);
    const list = logsByShard.get(path) ?? [];
    list.push(l);
    logsByShard.set(path, list);
  }
  for (const [path, list] of logsByShard.entries()) {
    const payload: LogsShardPayload = {
      schemaVersion: 2,
      monthKey: path.replace('logs/', '').replace('.json', ''),
      logs: list,
    };
    shards[path] = JSON.stringify(payload, null, 2);
  }

  // Group reviews by year shard
  const reviewsByShard = new Map<string, PeriodicReview[]>();
  for (const r of reviews) {
    const path = reviewShardPath(r.yearKey);
    const list = reviewsByShard.get(path) ?? [];
    list.push(r);
    reviewsByShard.set(path, list);
  }
  for (const [path, list] of reviewsByShard.entries()) {
    const payload: ReviewsShardPayload = {
      schemaVersion: 2,
      yearKey: path.replace('plans/reviews-', '').replace('.json', ''),
      reviews: list,
    };
    shards[path] = JSON.stringify(payload, null, 2);
  }

  return shards;
}

class SyncManager {
  private status: SyncStatusSnapshot = {
    phase: 'unconfigured',
    lastSyncedAt: null,
    pendingCount: 0,
    error: null,
    recentCommits: [],
  };

  private subscribers = new Set<(s: SyncStatusSnapshot) => void>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private isRunning = false;
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.refreshConfig();

    subscribeLocalChanges(() => {
      void this.onLocalDataChanged();
    });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          const cfg = loadGitHubConfig();
          if (cfg?.autoSync && navigator.onLine) {
            void this.syncNow('pull-and-push');
          }
        }
      });
    }
  }

  subscribe(fn: (s: SyncStatusSnapshot) => void): () => void {
    this.subscribers.add(fn);
    fn(this.status);
    return () => this.subscribers.delete(fn);
  }

  private emit(patch: Partial<SyncStatusSnapshot>): void {
    this.status = { ...this.status, ...patch };
    this.subscribers.forEach((fn) => fn(this.status));
  }

  refreshConfig(): void {
    const cfg = loadGitHubConfig();
    if (!cfg) {
      this.emit({ phase: 'unconfigured', error: null });
      return;
    }
    void db.syncState.get('github').then((st) => {
      this.emit({
        phase: st?.lastSyncedAt ? 'synced' : 'idle',
        lastSyncedAt: st?.lastSyncedAt ?? null,
        pendingCount: st?.dirtyFiles?.length ?? 0,
        error: st?.lastError ?? null,
      });
    });
  }

  private async onLocalDataChanged(): Promise<void> {
    const st = await db.syncState.get('github');
    const pendingCount = st?.dirtyFiles?.length ?? 0;
    const cfg = loadGitHubConfig();
    if (!cfg) {
      this.emit({ phase: 'unconfigured', pendingCount });
      return;
    }
    this.emit({ pendingCount });
    if (!cfg.autoSync) return;

    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      if (navigator.onLine) {
        void this.syncNow('pull-and-push');
      }
    }, 8000);
  }

  async syncNow(mode: 'pull-and-push' | 'force-push' = 'pull-and-push'): Promise<boolean> {
    if (this.isRunning) return false;
    const cfg = loadGitHubConfig();
    if (!cfg) {
      this.emit({ phase: 'unconfigured', error: null });
      return false;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.emit({ phase: 'error', error: 'Đang ngoại tuyến — thay đổi đã được lưu an toàn trên máy.' });
      return false;
    }

    this.isRunning = true;
    this.emit({ phase: 'syncing', error: null });

    try {
      const provider = new GitHubSyncProvider(cfg);
      const syncState = (await db.syncState.get('github')) ?? {
        id: 'github' as const,
        lastSyncedAt: null,
        lastCommitSha: null,
        fileShas: {},
        dirtyFiles: [],
        lastError: null,
      };

      const remoteTree = await provider.getRemoteTree();
      const knownShas = syncState.fileShas ?? {};
      const nextFileShas: Record<string, string> = { ...remoteTree.files };
      const filesToPush: Record<string, string> = {};

      // 1) Pull & Merge any remote shard whose SHA changed since our last sync
      const remoteChangedPaths = Object.entries(remoteTree.files)
        .filter(([path, sha]) => path !== 'manifest.json' && path.endsWith('.json') && knownShas[path] !== sha)
        .map(([path]) => path);

      if (mode === 'pull-and-push' && remoteChangedPaths.length > 0) {
        for (const path of remoteChangedPaths) {
          const text = await provider.readBlobText(remoteTree.files[path]);
          const parsed = JSON.parse(text) as Record<string, unknown>;
          await this.mergeRemoteShardIntoDb(path, parsed, filesToPush);
        }
      }

      // 2) Gather all local dirty shards (or every shard if repo is brand new / force-push)
      const localShards = await buildAllLocalShards();
      const dirtySet = new Set(syncState.dirtyFiles ?? []);

      const isInitialRemote = !remoteTree.commitSha || Object.keys(remoteTree.files).length === 0;
      for (const [path, content] of Object.entries(localShards)) {
        const remoteMissing = !remoteTree.files[path];
        if (isInitialRemote || mode === 'force-push' || dirtySet.has(path) || remoteMissing || filesToPush[path]) {
          filesToPush[path] = content;
        }
      }

      let finalCommitSha = remoteTree.commitSha;
      const pushKeys = Object.keys(filesToPush);

      if (pushKeys.length > 0) {
        const manifest: ManifestPayload = {
          schemaVersion: 2,
          app: 'BuJoHabit',
          updatedAt: nowIso(),
          shards: Array.from(new Set([...Object.keys(remoteTree.files), ...Object.keys(localShards)])).filter(
            (p) => p !== 'manifest.json'
          ),
        };
        filesToPush['manifest.json'] = JSON.stringify(manifest, null, 2);

        const commitMsg = `sync: update ${pushKeys.length} shard${pushKeys.length > 1 ? 's' : ''} (${new Date().toLocaleString('vi-VN')})`;
        const committed = await provider.commitFiles(
          remoteTree.commitSha,
          remoteTree.treeSha,
          filesToPush,
          commitMsg
        );
        finalCommitSha = committed.commitSha;
        Object.assign(nextFileShas, committed.fileShas);
      }

      const syncedAt = nowIso();
      await db.syncState.put({
        id: 'github',
        lastSyncedAt: syncedAt,
        lastCommitSha: finalCommitSha,
        fileShas: nextFileShas,
        dirtyFiles: [],
        lastError: null,
      });

      const recentCommits = await provider.getRecentCommits(5);
      this.emit({
        phase: 'synced',
        lastSyncedAt: syncedAt,
        pendingCount: 0,
        error: null,
        recentCommits,
      });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Đồng bộ thất bại';
      const prev = await db.syncState.get('github');
      await db.syncState.put({
        id: 'github',
        lastSyncedAt: prev?.lastSyncedAt ?? null,
        lastCommitSha: prev?.lastCommitSha ?? null,
        fileShas: prev?.fileShas ?? {},
        dirtyFiles: prev?.dirtyFiles ?? [],
        lastError: message,
      });
      this.emit({ phase: 'error', error: message });
      return false;
    } finally {
      this.isRunning = false;
    }
  }

  private async mergeRemoteShardIntoDb(
    path: string,
    parsed: Record<string, unknown>,
    filesToPush: Record<string, string>
  ): Promise<void> {
    if (path === 'meta/habits.json' && Array.isArray(parsed.habits)) {
      const local = await db.habits.toArray();
      const { merged, changedLocally, changedRemotely } = mergeRecordsLWW(
        local,
        parsed.habits as Habit[]
      );
      if (changedLocally) await db.habits.bulkPut(merged);
      if (changedRemotely) {
        filesToPush[path] = JSON.stringify({ schemaVersion: 2, habits: merged }, null, 2);
      }
      return;
    }

    if (path === 'meta/goals.json') {
      const remoteGoals = Array.isArray(parsed.goals) ? (parsed.goals as GoalObjective[]) : [];
      const remoteKrs = Array.isArray(parsed.keyResults) ? (parsed.keyResults as KeyResult[]) : [];
      const [localGoals, localKrs] = await Promise.all([db.goals.toArray(), db.keyResults.toArray()]);
      const gRes = mergeRecordsLWW(localGoals, remoteGoals);
      const kRes = mergeRecordsLWW(localKrs, remoteKrs);
      if (gRes.changedLocally) await db.goals.bulkPut(gRes.merged);
      if (kRes.changedLocally) await db.keyResults.bulkPut(kRes.merged);
      if (gRes.changedRemotely || kRes.changedRemotely) {
        filesToPush[path] = JSON.stringify(
          { schemaVersion: 2, goals: gRes.merged, keyResults: kRes.merged },
          null,
          2
        );
      }
      return;
    }

    if ((path.startsWith('entries/') || path.startsWith('plans/future-')) && Array.isArray(parsed.entries)) {
      const remoteEntries = parsed.entries as JournalEntry[];
      const allLocal = await db.entries.toArray();
      const localShardEntries = allLocal.filter((e) => entryShardPath(e) === path);
      const res = mergeRecordsLWW(localShardEntries, remoteEntries);
      if (res.changedLocally) await db.entries.bulkPut(res.merged);
      if (res.changedRemotely) {
        filesToPush[path] = JSON.stringify(
          { schemaVersion: 2, shardKey: path, entries: res.merged },
          null,
          2
        );
      }
      return;
    }

    if (path.startsWith('logs/') && Array.isArray(parsed.logs)) {
      const monthKey = path.replace('logs/', '').replace('.json', '');
      const localMonthLogs = await db.habitLogs.where('monthKey').equals(monthKey).toArray();
      const res = mergeRecordsLWW(localMonthLogs, parsed.logs as HabitLog[]);
      if (res.changedLocally) await db.habitLogs.bulkPut(res.merged);
      if (res.changedRemotely) {
        filesToPush[path] = JSON.stringify(
          { schemaVersion: 2, monthKey, logs: res.merged },
          null,
          2
        );
      }
      return;
    }

    if (path.startsWith('plans/reviews-') && Array.isArray(parsed.reviews)) {
      const yearKey = path.replace('plans/reviews-', '').replace('.json', '');
      const localReviews = await db.reviews.where('yearKey').equals(yearKey).toArray();
      const res = mergeRecordsLWW(localReviews, parsed.reviews as PeriodicReview[]);
      if (res.changedLocally) await db.reviews.bulkPut(res.merged);
      if (res.changedRemotely) {
        filesToPush[path] = JSON.stringify(
          { schemaVersion: 2, yearKey, reviews: res.merged },
          null,
          2
        );
      }
    }
  }
}

export const syncManager = new SyncManager();

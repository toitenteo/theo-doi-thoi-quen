import type {
  DiaryEntry,
  GoalObjective,
  Habit,
  HabitLog,
  JournalEntry,
  KeyResult,
  PeriodicReview,
} from '../db/schema';

export interface SyncableRecord {
  id: string;
  updatedAt: string;
  deletedAt?: string | null;
}

/**
 * Record-level Last-Write-Wins (LWW) merge with tombstone support.
 * If two devices edit different records inside the same monthly shard file,
 * both edits are preserved cleanly. If both edit the exact same record ID,
 * the newer `updatedAt` timestamp wins.
 */
export function mergeRecordsLWW<T extends SyncableRecord>(
  localItems: T[],
  remoteItems: T[]
): { merged: T[]; changedLocally: boolean; changedRemotely: boolean } {
  const localMap = new Map(localItems.map((item) => [item.id, item]));
  const remoteMap = new Map(remoteItems.map((item) => [item.id, item]));
  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

  const merged: T[] = [];
  let changedLocally = false;
  let changedRemotely = false;

  for (const id of allIds) {
    const loc = localMap.get(id);
    const rem = remoteMap.get(id);

    if (loc && !rem) {
      merged.push(loc);
      changedRemotely = true;
    } else if (!loc && rem) {
      merged.push(rem);
      changedLocally = true;
    } else if (loc && rem) {
      const locTime = Date.parse(loc.updatedAt) || 0;
      const remTime = Date.parse(rem.updatedAt) || 0;
      if (remTime > locTime) {
        merged.push(rem);
        changedLocally = true;
      } else if (locTime > remTime) {
        merged.push(loc);
        changedRemotely = true;
      } else {
        // Identical timestamp: prefer local, check content parity
        merged.push(loc);
      }
    }
  }

  merged.sort((a, b) => a.id.localeCompare(b.id));
  return { merged, changedLocally, changedRemotely };
}

export interface GoalsShardPayload {
  schemaVersion: 2;
  goals: GoalObjective[];
  keyResults: KeyResult[];
}

export interface HabitsShardPayload {
  schemaVersion: 2;
  habits: Habit[];
}

export interface EntriesShardPayload {
  schemaVersion: 2;
  shardKey: string;
  entries: JournalEntry[];
}

export interface LogsShardPayload {
  schemaVersion: 2;
  monthKey: string;
  logs: HabitLog[];
}

export interface ReviewsShardPayload {
  schemaVersion: 2;
  yearKey: string;
  reviews: PeriodicReview[];
}

export interface DiaryShardPayload {
  schemaVersion: 2;
  monthKey: string;
  entries: DiaryEntry[];
}

export interface ManifestPayload {
  schemaVersion: 2;
  app: 'BuJoHabit';
  updatedAt: string;
  shards: string[];
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUtf8(base64: string): string {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

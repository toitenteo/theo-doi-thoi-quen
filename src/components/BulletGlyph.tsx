import type { EntryStatus, EntryType } from '../db/schema';

export function getBulletGlyph(type: EntryType, status: EntryStatus): string {
  if (type === 'note') return '—';
  if (type === 'event') {
    if (status === 'cancelled') return '✕';
    if (status === 'done') return '●';
    return '○';
  }
  switch (status) {
    case 'done':
      return '×';
    case 'migrated':
      return '>';
    case 'scheduled':
      return '<';
    case 'cancelled':
      return '✕';
    default:
      return '•';
  }
}

export function getBulletColor(type: EntryType, status: EntryStatus): string {
  if (status === 'done') return 'var(--accent-sage)';
  if (status === 'migrated') return 'var(--accent-ochre)';
  if (status === 'scheduled') return 'var(--accent-terracotta)';
  if (status === 'cancelled') return 'var(--ink-muted)';
  if (type === 'event') return 'var(--accent-terracotta)';
  if (type === 'note') return 'var(--ink-muted)';
  return 'var(--ink-primary)';
}

export function getStatusLabelVi(status: EntryStatus): string {
  switch (status) {
    case 'done':
      return 'Hoàn thành';
    case 'migrated':
      return 'Đã dời (>)';
    case 'scheduled':
      return 'Future Log (<)';
    case 'cancelled':
      return 'Đã hủy (✕)';
    default:
      return 'Đang mở';
  }
}

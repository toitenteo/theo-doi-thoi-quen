export interface ColorPalette {
  name: string;
  hex: string;
  lightShades: [string, string, string, string, string, string];
  darkShades: [string, string, string, string, string, string];
}

// Preserves all 8 legacy v1 color keys ('sky', 'coral', 'teal', 'purple', 'amber', 'indigo', 'emerald', 'rose')
// with archival ink tones suited for both warm paper Light Mode and charcoal Dark Mode.
export const COLOR_PALETTES: Record<string, ColorPalette> = {
  sky: {
    name: 'Xanh mực',
    hex: '#3E82B5',
    lightShades: ['#EFECE6', '#CFE2F0', '#8FBCE0', '#3E82B5', '#27618D', '#183F5E'],
    darkShades: ['#262622', '#1C3142', '#264E6E', '#3E82B5', '#5EA0D2', '#8BC2EC'],
  },
  coral: {
    name: 'Đất nung',
    hex: '#C85D4B',
    lightShades: ['#EFECE6', '#F3D2CC', '#DF998C', '#C85D4B', '#A34131', '#6E261A'],
    darkShades: ['#262622', '#422420', '#6E362E', '#C85D4B', '#DE7D6C', '#F0A89B'],
  },
  teal: {
    name: 'Xanh rêu',
    hex: '#368F7D',
    lightShades: ['#EFECE6', '#C4E5DD', '#7EC4B5', '#368F7D', '#226C5D', '#14473D'],
    darkShades: ['#262622', '#1A342F', '#25554C', '#368F7D', '#58B2A0', '#8AD3C4'],
  },
  amber: {
    name: 'Vàng mật',
    hex: '#C98A2B',
    lightShades: ['#EFECE6', '#F6E2BE', '#E5BC74', '#C98A2B', '#9E6716', '#6B430B'],
    darkShades: ['#262622', '#3F2F17', '#694B1D', '#C98A2B', '#DFAA52', '#F0CB87'],
  },
  emerald: {
    name: 'Lá thông',
    hex: '#4F8A5B',
    lightShades: ['#EFECE6', '#CDE4D2', '#8EC099', '#4F8A5B', '#356940', '#204528'],
    darkShades: ['#262622', '#1D3322', '#2C5435', '#4F8A5B', '#72AE7E', '#9ED1A8'],
  },
  indigo: {
    name: 'Chàm cổ',
    hex: '#576BA8',
    lightShades: ['#EFECE6', '#D4DCF0', '#9AAAD6', '#576BA8', '#3D4F87', '#26335C'],
    darkShades: ['#262622', '#21293E', '#33426B', '#576BA8', '#7C90CA', '#A8B8E3'],
  },
  purple: {
    name: 'Mận nhạt',
    hex: '#84659E',
    lightShades: ['#EFECE6', '#E1D6EB', '#BA9FD1', '#84659E', '#62467A', '#412C54'],
    darkShades: ['#262622', '#2E2438', '#4E3B61', '#84659E', '#A588BD', '#C8B2DB'],
  },
  rose: {
    name: 'Hồng gạch',
    hex: '#B85C7A',
    lightShades: ['#EFECE6', '#EED3DC', '#D697AC', '#B85C7A', '#913E59', '#612539'],
    darkShades: ['#262622', '#3D222B', '#663546', '#B85C7A', '#D17E99', '#E6ABC0'],
  },
};

export const TIME_LABELS = {
  anytime: 'Cả ngày',
  morning: 'Buổi sáng',
  afternoon: 'Buổi chiều',
  evening: 'Buổi tối',
} as const;

export type TimeOfDay = keyof typeof TIME_LABELS;

export const ENTRY_TAGS: Record<string, { label: string; color: string }> = {
  work: { label: 'Công việc', color: '#3E82B5' },
  personal: { label: 'Cá nhân', color: '#6E6A63' },
  study: { label: 'Học tập', color: '#576BA8' },
  finance: { label: 'Tài chính', color: '#4F8A5B' },
  health: { label: 'Sức khỏe', color: '#368F7D' },
  other: { label: 'Khác', color: '#C98A2B' },
};

export const GOAL_AREAS: Record<string, { label: string; color: string }> = {
  health: { label: 'Sức khỏe', color: '#368F7D' },
  career: { label: 'Sự nghiệp', color: '#3E82B5' },
  learning: { label: 'Học tập', color: '#576BA8' },
  finance: { label: 'Tài chính', color: '#4F8A5B' },
  personal: { label: 'Cá nhân', color: '#C85D4B' },
};

export const PRIORITIES = {
  high: { label: 'Cao', rank: 1, color: '#C85D4B' },
  medium: { label: 'Vừa', rank: 2, color: '#C98A2B' },
  low: { label: 'Thấp', rank: 3, color: '#8A847A' },
} as const;

export type PriorityLevel = keyof typeof PRIORITIES;

export const LEGACY_STORAGE_KEY = 'habittrack_local_v1';
export const SYNC_CONFIG_STORAGE_KEY = 'bujohabit_github_sync_v2';
export const THEME_STORAGE_KEY = 'bujohabit_theme_v2';
export const AI_CONFIG_STORAGE_KEY = 'bujohabit_ai_config_v2';

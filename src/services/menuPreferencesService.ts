import type { FlPageId, MenuGroupDef, UserMenuPreferences } from '../types/domain';

export type AppColorPaletteId = 'clean-slate' | 'warm-ivory' | 'soft-sage';

export interface AppColorPaletteMeta {
  id: AppColorPaletteId;
  label: string;
  canvasHex: string;
  accentHex: string;
}

export const APP_COLOR_PALETTES: readonly AppColorPaletteMeta[] = [
  { id: 'clean-slate', label: '슬레이트', canvasHex: '#f3f5f8', accentHex: '#1d4ed8' },
  { id: 'warm-ivory', label: '아이보리', canvasHex: '#f5f2ea', accentHex: '#0f766e' },
  { id: 'soft-sage', label: '세이지', canvasHex: '#eef4f1', accentHex: '#047857' },
] as const;

function paletteStorageKeyFor(tenantId: string, userId: string): string {
  return `ebro_fl_palette_v1_${tenantId}_${userId}`;
}

export function loadLocalColorPalette(tenantId: string, userId: string): AppColorPaletteId {
  try {
    const val = localStorage.getItem(paletteStorageKeyFor(tenantId, userId));
    if (val === 'clean-slate' || val === 'warm-ivory' || val === 'soft-sage') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'clean-slate';
}

export function applyColorPaletteToDocument(palette: AppColorPaletteId): void {
  if (typeof document === 'undefined') return;
  if (palette === 'clean-slate') {
    document.documentElement.removeAttribute('data-palette');
  } else {
    document.documentElement.setAttribute('data-palette', palette);
  }
}

export function saveLocalColorPalette(
  tenantId: string,
  userId: string,
  palette: AppColorPaletteId
): AppColorPaletteId {
  try {
    localStorage.setItem(paletteStorageKeyFor(tenantId, userId), palette);
  } catch {
    // ignore storage errors
  }
  applyColorPaletteToDocument(palette);
  return palette;
}

export interface ColorPresetOption {
  label: string;
  hex: string;
}

export const SIDEBAR_BG_PRESETS: readonly ColorPresetOption[] = [
  { label: '기본 백색', hex: '#ffffff' },
  { label: '쿨 슬레이트', hex: '#f1f5f9' },
  { label: '웜 아이보리', hex: '#f7f5ef' },
  { label: '딥 네이비', hex: '#1e293b' },
  { label: '차콜 그레이', hex: '#1f2937' },
  { label: '포레스트 그린', hex: '#14532d' },
] as const;

export const SIDEBAR_ACCENT_PRESETS: readonly ColorPresetOption[] = [
  { label: '기본 블루', hex: '#1d4ed8' },
  { label: '인디고', hex: '#4338ca' },
  { label: '에메랄드', hex: '#047857' },
  { label: '앰버', hex: '#b45309' },
  { label: '로즈', hex: '#be123c' },
  { label: '슬레이트', hex: '#334155' },
] as const;

export const MENU_ITEM_COLOR_PRESETS: readonly ColorPresetOption[] = [
  { label: '기본', hex: '' },
  { label: '블루', hex: '#1d4ed8' },
  { label: '그린', hex: '#047857' },
  { label: '오렌지', hex: '#c2410c' },
  { label: '레드', hex: '#dc2626' },
  { label: '퍼플', hex: '#6d28d9' },
] as const;

export const DEFAULT_USER_MENU_PREFERENCES: Required<UserMenuPreferences> = {
  groupOrder: [],
  itemOrderByGroup: {},
  pinnedPages: [],
  hiddenPages: [],
  collapsedGroups: [],
  sidebarBgColor: '#ffffff',
  accentColor: '#1d4ed8',
  itemColors: {},
};

export function normalizeMenuPreferences(
  raw?: UserMenuPreferences | null
): Required<UserMenuPreferences> {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_USER_MENU_PREFERENCES,
      itemOrderByGroup: {},
      itemColors: {},
    };
  }
  return {
    groupOrder: Array.isArray(raw.groupOrder) ? raw.groupOrder.filter(Boolean) : [],
    itemOrderByGroup:
      raw.itemOrderByGroup && typeof raw.itemOrderByGroup === 'object'
        ? { ...raw.itemOrderByGroup }
        : {},
    pinnedPages: Array.isArray(raw.pinnedPages) ? raw.pinnedPages.filter(Boolean) : [],
    hiddenPages: Array.isArray(raw.hiddenPages) ? raw.hiddenPages.filter(Boolean) : [],
    collapsedGroups: Array.isArray(raw.collapsedGroups) ? raw.collapsedGroups.filter(Boolean) : [],
    sidebarBgColor:
      typeof raw.sidebarBgColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.sidebarBgColor)
        ? raw.sidebarBgColor
        : '#ffffff',
    accentColor:
      typeof raw.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accentColor)
        ? raw.accentColor
        : '#1d4ed8',
    itemColors:
      raw.itemColors && typeof raw.itemColors === 'object' ? { ...raw.itemColors } : {},
  };
}

export function isDarkHexColor(hex?: string): boolean {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

export function hexToRgba(hex: string, alpha: number): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return `rgba(29, 78, 216, ${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function storageKeyFor(tenantId: string, userId: string): string {
  return `ebro_fl_menu_prefs_v1_${tenantId}_${userId}`;
}

export function loadCachedMenuPreferences(
  tenantId: string,
  userId: string
): UserMenuPreferences | null {
  try {
    const raw = localStorage.getItem(storageKeyFor(tenantId, userId));
    if (!raw) return null;
    return JSON.parse(raw) as UserMenuPreferences;
  } catch {
    return null;
  }
}

export function cacheMenuPreferences(
  tenantId: string,
  userId: string,
  prefs: UserMenuPreferences
): void {
  try {
    localStorage.setItem(storageKeyFor(tenantId, userId), JSON.stringify(prefs));
  } catch {
    // ignore quota error
  }
}

export async function saveUserMenuPreferences(
  tenantId: string,
  userId: string,
  prefs: UserMenuPreferences
): Promise<Required<UserMenuPreferences>> {
  const normalized = normalizeMenuPreferences(prefs);
  cacheMenuPreferences(tenantId, userId, normalized);
  return normalized;
}

export function applyMenuPreferencesToGroups(
  baseGroups: MenuGroupDef[],
  prefs: Required<UserMenuPreferences>,
  options?: { includeHidden?: boolean }
): {
  groups: MenuGroupDef[];
  pinnedItems: { pageId: FlPageId; label: string; shortDesc: string }[];
} {
  const hiddenSet = new Set<FlPageId>(options?.includeHidden ? [] : prefs.hiddenPages);
  const groupOrderIdx = new Map(prefs.groupOrder.map((gid, idx) => [gid, idx]));

  const sortedGroups = [...baseGroups].sort((a, b) => {
    const ia = groupOrderIdx.has(a.groupId) ? groupOrderIdx.get(a.groupId)! : 999;
    const ib = groupOrderIdx.has(b.groupId) ? groupOrderIdx.get(b.groupId)! : 999;
    return ia - ib;
  });

  const itemLookup = new Map<FlPageId, { pageId: FlPageId; label: string; shortDesc: string }>();
  const groups: MenuGroupDef[] = [];

  for (const grp of sortedGroups) {
    const orderArr = prefs.itemOrderByGroup[grp.groupId] || [];
    const orderIdx = new Map(orderArr.map((pid, idx) => [pid, idx]));
    const sortedItems = [...grp.items]
      .sort((a, b) => {
        const ia = orderIdx.has(a.pageId) ? orderIdx.get(a.pageId)! : 999;
        const ib = orderIdx.has(b.pageId) ? orderIdx.get(b.pageId)! : 999;
        return ia - ib;
      })
      .filter((it) => {
        itemLookup.set(it.pageId, it);
        return !hiddenSet.has(it.pageId);
      });

    if (sortedItems.length > 0 || options?.includeHidden) {
      groups.push({ ...grp, items: sortedItems });
    }
  }

  const pinnedItems = prefs.pinnedPages
    .map((pid) => itemLookup.get(pid))
    .filter((it): it is { pageId: FlPageId; label: string; shortDesc: string } => Boolean(it));

  return { groups, pinnedItems };
}

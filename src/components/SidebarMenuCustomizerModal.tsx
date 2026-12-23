import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw, Star } from 'lucide-react';
import type { FlPageId, MenuGroupDef, UserMenuPreferences } from '../types/domain';
import {
  DEFAULT_USER_MENU_PREFERENCES,
  MENU_ITEM_COLOR_PRESETS,
  SIDEBAR_ACCENT_PRESETS,
  SIDEBAR_BG_PRESETS,
  applyMenuPreferencesToGroups,
  hexToRgba,
  isDarkHexColor,
  normalizeMenuPreferences,
} from '../services/menuPreferencesService';
import { ModalDialog, SegmentedTabs, actionBtnStyle } from './UiPrimitives';

interface SidebarMenuCustomizerModalProps {
  open: boolean;
  baseGroups: MenuGroupDef[];
  initialPrefs: Required<UserMenuPreferences>;
  saving: boolean;
  onClose: () => void;
  onSave: (nextPrefs: Required<UserMenuPreferences>) => Promise<void>;
}

function moveInArray<T>(arr: T[], fromIdx: number, toIdx: number): T[] {
  if (toIdx < 0 || toIdx >= arr.length || fromIdx === toIdx) return arr;
  const copy = [...arr];
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, moved);
  return copy;
}

export const SidebarMenuCustomizerModal: React.FC<SidebarMenuCustomizerModalProps> = ({
  open,
  baseGroups,
  initialPrefs,
  saving,
  onClose,
  onSave,
}) => {
  const [tab, setTab] = useState<'ORDER' | 'THEME'>('ORDER');
  const [draft, setDraft] = useState<Required<UserMenuPreferences>>(initialPrefs);

  useEffect(() => {
    if (open) {
      setDraft(normalizeMenuPreferences(initialPrefs));
      setTab('ORDER');
    }
  }, [open, initialPrefs]);

  const orderedAll = useMemo(
    () => applyMenuPreferencesToGroups(baseGroups, draft, { includeHidden: true }),
    [baseGroups, draft]
  );

  const pinnedSet = useMemo(() => new Set(draft.pinnedPages), [draft.pinnedPages]);
  const hiddenSet = useMemo(() => new Set(draft.hiddenPages), [draft.hiddenPages]);

  const moveGroup = (groupIdx: number, delta: -1 | 1) => {
    const currentIds = orderedAll.groups.map((g) => g.groupId);
    const nextIds = moveInArray(currentIds, groupIdx, groupIdx + delta);
    setDraft((prev) => ({ ...prev, groupOrder: nextIds }));
  };

  const moveItem = (groupId: string, itemIdx: number, delta: -1 | 1) => {
    const grp = orderedAll.groups.find((g) => g.groupId === groupId);
    if (!grp) return;
    const currentIds = grp.items.map((i) => i.pageId);
    const nextIds = moveInArray(currentIds, itemIdx, itemIdx + delta);
    setDraft((prev) => ({
      ...prev,
      itemOrderByGroup: {
        ...prev.itemOrderByGroup,
        [groupId]: nextIds,
      },
    }));
  };

  const togglePin = (pageId: FlPageId) => {
    setDraft((prev) => {
      const exists = prev.pinnedPages.includes(pageId);
      return {
        ...prev,
        pinnedPages: exists
          ? prev.pinnedPages.filter((p) => p !== pageId)
          : [...prev.pinnedPages, pageId],
      };
    });
  };

  const toggleHidden = (pageId: FlPageId) => {
    setDraft((prev) => {
      const exists = prev.hiddenPages.includes(pageId);
      return {
        ...prev,
        hiddenPages: exists
          ? prev.hiddenPages.filter((p) => p !== pageId)
          : [...prev.hiddenPages, pageId],
      };
    });
  };

  const setItemColor = (pageId: FlPageId, hex: string) => {
    setDraft((prev) => {
      const next = { ...prev.itemColors };
      if (!hex) delete next[pageId];
      else next[pageId] = hex;
      return { ...prev, itemColors: next };
    });
  };

  const handleReset = () => {
    setDraft({
      ...DEFAULT_USER_MENU_PREFERENCES,
      itemOrderByGroup: {},
      itemColors: {},
    });
  };

  const previewDark = isDarkHexColor(draft.sidebarBgColor);
  const previewText = previewDark ? '#f8fafc' : '#111827';
  const previewSubText = previewDark ? '#cbd5e1' : '#374151';
  const previewBorder = previewDark ? 'rgba(255,255,255,0.14)' : '#dde3ea';
  const previewActiveBg = previewDark
    ? hexToRgba(draft.accentColor, 0.28)
    : hexToRgba(draft.accentColor, 0.12);

  return (
    <ModalDialog open={open} title="좌측 메뉴 개인화 설정" onClose={onClose} width={780}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <SegmentedTabs
            tabs={[
              { id: 'ORDER', label: '표시 순서 · 즐겨찾기' },
              { id: 'THEME', label: '배경 · 강조 색상' },
            ]}
            activeId={tab}
            onChange={(id) => setTab(id as 'ORDER' | 'THEME')}
          />
          <button
            type="button"
            onClick={handleReset}
            style={actionBtnStyle('secondary', true)}
          >
            <RotateCcw size={13} />
            기본값 초기화
          </button>
        </div>

        {tab === 'ORDER' ? (
          <div
            style={{
              maxHeight: '56vh',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-inline-gap)',
              paddingRight: '4px',
            }}
          >
            {orderedAll.groups.map((grp, gIdx) => (
              <div
                key={grp.groupId}
                style={{
                  flexShrink: 0,
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-card)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '6px 10px',
                    backgroundColor: 'var(--bg-header)',
                    borderBottom: '1px solid var(--border-color)',
                  }}
                >
                  <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                    {grp.groupLabel}
                  </span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button
                      type="button"
                      disabled={gIdx === 0}
                      onClick={() => moveGroup(gIdx, -1)}
                      aria-label="그룹 위로"
                      style={{
                        ...actionBtnStyle('secondary', true),
                        height: '24px',
                        padding: '0 6px',
                        opacity: gIdx === 0 ? 0.4 : 1,
                      }}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={gIdx === orderedAll.groups.length - 1}
                      onClick={() => moveGroup(gIdx, 1)}
                      aria-label="그룹 아래로"
                      style={{
                        ...actionBtnStyle('secondary', true),
                        height: '24px',
                        padding: '0 6px',
                        opacity: gIdx === orderedAll.groups.length - 1 ? 0.4 : 1,
                      }}
                    >
                      <ArrowDown size={13} />
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {grp.items.map((item, iIdx) => {
                    const isPinned = pinnedSet.has(item.pageId);
                    const isHidden = hiddenSet.has(item.pageId);
                    const itemColor = draft.itemColors[item.pageId] || '';
                    return (
                      <div
                        key={item.pageId}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '5px 10px',
                          borderBottom:
                            iIdx < grp.items.length - 1 ? '1px solid var(--table-row-border)' : 'none',
                          opacity: isHidden ? 0.5 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          {itemColor && (
                            <span
                              style={{
                                width: '8px',
                                height: '8px',
                                borderRadius: '50%',
                                backgroundColor: itemColor,
                                flexShrink: 0,
                              }}
                            />
                          )}
                          <span
                            style={{
                              fontSize: '12.5px',
                              fontWeight: 600,
                              color: itemColor || 'var(--text-main)',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.label}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                            {MENU_ITEM_COLOR_PRESETS.map((cp) => {
                              const selected = itemColor === cp.hex;
                              return (
                                <button
                                  key={cp.label}
                                  type="button"
                                  title={cp.label}
                                  onClick={() => setItemColor(item.pageId, cp.hex)}
                                  style={{
                                    width: '16px',
                                    height: '16px',
                                    borderRadius: '50%',
                                    border: selected
                                      ? '2px solid var(--text-main)'
                                      : '1px solid var(--border-color)',
                                    backgroundColor: cp.hex || '#ffffff',
                                    cursor: 'pointer',
                                    padding: 0,
                                  }}
                                />
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            title="즐겨찾기 고정"
                            onClick={() => togglePin(item.pageId)}
                            style={{
                              ...actionBtnStyle(isPinned ? 'warning' : 'secondary', true),
                              height: '24px',
                              padding: '0 6px',
                            }}
                          >
                            <Star size={12} fill={isPinned ? '#ffffff' : 'none'} />
                          </button>

                          <button
                            type="button"
                            title={isHidden ? '표시로 전환' : '숨김으로 전환'}
                            onClick={() => toggleHidden(item.pageId)}
                            style={{
                              ...actionBtnStyle('secondary', true),
                              height: '24px',
                              padding: '0 6px',
                            }}
                          >
                            {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>

                          <button
                            type="button"
                            disabled={iIdx === 0}
                            onClick={() => moveItem(grp.groupId, iIdx, -1)}
                            aria-label="항목 위로"
                            style={{
                              ...actionBtnStyle('secondary', true),
                              height: '24px',
                              padding: '0 5px',
                              opacity: iIdx === 0 ? 0.35 : 1,
                            }}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            disabled={iIdx === grp.items.length - 1}
                            onClick={() => moveItem(grp.groupId, iIdx, 1)}
                            aria-label="항목 아래로"
                            style={{
                              ...actionBtnStyle('secondary', true),
                              height: '24px',
                              padding: '0 5px',
                              opacity: iIdx === grp.items.length - 1 ? 0.35 : 1,
                            }}
                          >
                            <ArrowDown size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 'var(--space-stack-gap)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
              <div
                style={{
                  padding: 'var(--space-subbox-pad-y) var(--space-subbox-pad-x)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-card)',
                }}
              >
                <div style={{ fontSize: '12.5px', fontWeight: 700, marginBottom: '8px' }}>
                  사이드바 배경색
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  {SIDEBAR_BG_PRESETS.map((p) => {
                    const active = draft.sidebarBgColor.toLowerCase() === p.hex.toLowerCase();
                    return (
                      <button
                        key={p.hex}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, sidebarBgColor: p.hex }))}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 10px',
                          borderRadius: '6px',
                          border: active ? '2px solid var(--primary)' : '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                          fontSize: '12px',
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          style={{
                            width: '14px',
                            height: '14px',
                            borderRadius: '4px',
                            backgroundColor: p.hex,
                            border: '1px solid #cbd5e1',
                          }}
                        />
                        {p.label}
                      </button>
                    );
                  })}
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="color"
                      value={draft.sidebarBgColor}
                      onChange={(e) => setDraft((prev) => ({ ...prev, sidebarBgColor: e.target.value }))}
                      style={{ width: '20px', height: '20px', border: 'none', padding: 0, background: 'none' }}
                    />
                    직접 선택
                  </label>
                </div>
              </div>

              <div
                style={{
                  padding: 'var(--space-subbox-pad-y) var(--space-subbox-pad-x)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-card)',
                }}
              >
                <div style={{ fontSize: '12.5px', fontWeight: 700, marginBottom: '8px' }}>
                  활성 메뉴 강조색
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  {SIDEBAR_ACCENT_PRESETS.map((p) => {
                    const active = draft.accentColor.toLowerCase() === p.hex.toLowerCase();
                    return (
                      <button
                        key={p.hex}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, accentColor: p.hex }))}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 10px',
                          borderRadius: '6px',
                          border: active ? '2px solid var(--primary)' : '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                          fontSize: '12px',
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          style={{
                            width: '14px',
                            height: '14px',
                            borderRadius: '4px',
                            backgroundColor: p.hex,
                          }}
                        />
                        {p.label}
                      </button>
                    );
                  })}
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="color"
                      value={draft.accentColor}
                      onChange={(e) => setDraft((prev) => ({ ...prev, accentColor: e.target.value }))}
                      style={{ width: '20px', height: '20px', border: 'none', padding: 0, background: 'none' }}
                    />
                    직접 선택
                  </label>
                </div>
              </div>
            </div>

            <div
              style={{
                border: `1px solid ${previewBorder}`,
                borderRadius: '8px',
                backgroundColor: draft.sidebarBgColor,
                padding: '12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: previewSubText }}>
                미리보기
              </div>
              <div
                style={{
                  fontSize: '13px',
                  fontWeight: 800,
                  color: previewText,
                  paddingBottom: '6px',
                  borderBottom: `1px solid ${previewBorder}`,
                }}
              >
                유통 관리
              </div>
              <div
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  borderLeft: `3px solid ${draft.accentColor}`,
                  backgroundColor: previewActiveBg,
                  color: previewDark ? '#ffffff' : draft.accentColor,
                  fontSize: '12.5px',
                  fontWeight: 700,
                }}
              >
                견적 관리
              </div>
              <div
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  borderLeft: '3px solid transparent',
                  color: previewSubText,
                  fontSize: '12.5px',
                  fontWeight: 500,
                }}
              >
                유통 계약 관리
              </div>
              <div
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  borderLeft: '3px solid transparent',
                  color: previewSubText,
                  fontSize: '12.5px',
                  fontWeight: 500,
                }}
              >
                유통 재고 조회
              </div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-inline-gap)' }}>
          <button type="button" onClick={onClose} style={actionBtnStyle('secondary')}>
            취소
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void onSave(draft)}
            style={actionBtnStyle('primary')}
          >
            {saving ? '저장 중' : '개인화 저장'}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};

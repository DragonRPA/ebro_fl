import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Smartphone,
  Star,
  UserCog,
} from 'lucide-react';
import { useAppShell } from '../core/AppShellContext';
import { useManual } from '../manual/ManualContext';
import { getPageTitleForTenant } from '../manual/manualPageTitles';
import {
  EMPLOYMENT_STATUS_LABELS,
  formatKoStatus,
  isApprovalRequestRentalRelated,
  type EmploymentStatus,
  type UserMenuPreferences,
} from '../types/domain';
import {
  APP_COLOR_PALETTES,
  DEFAULT_USER_MENU_PREFERENCES,
  applyColorPaletteToDocument,
  applyMenuPreferencesToGroups,
  cacheMenuPreferences,
  hexToRgba,
  isDarkHexColor,
  loadCachedMenuPreferences,
  loadLocalColorPalette,
  normalizeMenuPreferences,
  saveLocalColorPalette,
  saveUserMenuPreferences,
  type AppColorPaletteId,
} from '../services/menuPreferencesService';
import { isUserWebAppEnabled } from '../services/webappPermissionService';
import { SidebarMenuCustomizerModal } from './SidebarMenuCustomizerModal';
import { ModalDialog, StatusBadge, VerticalField, actionBtnStyle, controlInputStyle } from './UiPrimitives';
import { WeatherWidget } from './WeatherWidget';

export const ShellLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    currentUser,
    tenantProfile,
    isRentalEnabled,
    datasets,
    activePage,
    agentOnline,
    visibleMenuGroups,
    errorModalMessage,
    toasts,
    canGoBack,
    canGoForward,
    prevPageId,
    nextPageId,
    goBack,
    goForward,
    navigateTo,
    logout,
    refreshAll,
    notifyToast,
    closeErrorModal,
    tierLabel,
    changeOwnPassword,
    updateOwnContactInfo,
  } = useAppShell();

  const { overlayOpen, toggleOverlay, setSearchModalOpen, activeEntry } = useManual();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [menuCustomizerOpen, setMenuCustomizerOpen] = useState(false);
  const [menuPrefsSaving, setMenuPrefsSaving] = useState(false);
  const [menuPrefs, setMenuPrefs] = useState<Required<UserMenuPreferences>>(
    DEFAULT_USER_MENU_PREFERENCES
  );
  const [colorPalette, setColorPalette] = useState<AppColorPaletteId>('clean-slate');

  useEffect(() => {
    if (!currentUser) {
      setMenuPrefs(DEFAULT_USER_MENU_PREFERENCES);
      setColorPalette('clean-slate');
      applyColorPaletteToDocument('clean-slate');
      return;
    }
    const cached = loadCachedMenuPreferences(tenantProfile.id, currentUser.id);
    setMenuPrefs(normalizeMenuPreferences(cached));
    const savedPalette = loadLocalColorPalette(tenantProfile.id, currentUser.id);
    setColorPalette(savedPalette);
    applyColorPaletteToDocument(savedPalette);
  }, [currentUser, tenantProfile.id]);

  const handleSelectColorPalette = (nextPalette: AppColorPaletteId) => {
    setColorPalette(nextPalette);
    if (currentUser) {
      saveLocalColorPalette(tenantProfile.id, currentUser.id, nextPalette);
    } else {
      applyColorPaletteToDocument(nextPalette);
    }
  };

  const personalizedMenu = useMemo(
    () => applyMenuPreferencesToGroups(visibleMenuGroups, menuPrefs),
    [visibleMenuGroups, menuPrefs]
  );

  const sidebarDark = useMemo(() => isDarkHexColor(menuPrefs.sidebarBgColor), [menuPrefs.sidebarBgColor]);
  const sidebarTextMain = sidebarDark ? '#f8fafc' : 'var(--text-main)';
  const sidebarTextSub = sidebarDark ? '#cbd5e1' : 'var(--text-secondary)';
  const sidebarTextMuted = sidebarDark ? '#94a3b8' : 'var(--text-muted)';
  const sidebarBorder = sidebarDark ? 'rgba(255,255,255,0.14)' : 'var(--border-color)';
  const sidebarAccent = menuPrefs.accentColor || '#1d4ed8';
  const sidebarActiveBg = sidebarDark
    ? hexToRgba(sidebarAccent, 0.28)
    : hexToRgba(sidebarAccent, 0.12);
  const sidebarActiveText = sidebarDark ? '#ffffff' : sidebarAccent;

  const handleToggleGroupCollapse = (groupId: string) => {
    setMenuPrefs((prev) => {
      const exists = prev.collapsedGroups.includes(groupId);
      const next: Required<UserMenuPreferences> = {
        ...prev,
        collapsedGroups: exists
          ? prev.collapsedGroups.filter((g) => g !== groupId)
          : [...prev.collapsedGroups, groupId],
      };
      if (currentUser) {
        cacheMenuPreferences(tenantProfile.id, currentUser.id, next);
      }
      return next;
    });
  };

  const handleSaveMenuPrefs = async (nextPrefs: Required<UserMenuPreferences>) => {
    if (!currentUser) return;
    setMenuPrefsSaving(true);
    try {
      const saved = await saveUserMenuPreferences(tenantProfile.id, currentUser.id, nextPrefs);
      setMenuPrefs(saved);
      setMenuCustomizerOpen(false);
      notifyToast('좌측 메뉴 개인화 설정 저장 완료', 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '좌측 메뉴 개인화 저장 실패', 'error');
    } finally {
      setMenuPrefsSaving(false);
    }
  };

  const [myModalOpen, setMyModalOpen] = useState(false);
  const [myTab, setMyTab] = useState<'INFO' | 'PASSWORD'>('INFO');
  const [myPhone, setMyPhone] = useState('');
  const [myEmail, setMyEmail] = useState('');
  const [myAddress, setMyAddress] = useState('');
  const [myEmergency, setMyEmergency] = useState('');
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [myError, setMyError] = useState<string | null>(null);
  const [myBusy, setMyBusy] = useState(false);

  const prevPageTitle = prevPageId ? getPageTitleForTenant(prevPageId, isRentalEnabled) : '';
  const nextPageTitle = nextPageId ? getPageTitleForTenant(nextPageId, isRentalEnabled) : '';

  const rawCiUrl = (tenantProfile.ciUrl || tenantProfile.logoUrl || '').trim();
  const [ciFallbackStage, setCiFallbackStage] = useState<'PRIMARY' | 'HUB' | 'HIDDEN'>('PRIMARY');

  useEffect(() => {
    setCiFallbackStage('PRIMARY');
  }, [rawCiUrl]);

  const resolvedCiSrc = useMemo(() => {
    if (!rawCiUrl || ciFallbackStage === 'HIDDEN') return '';
    if (ciFallbackStage === 'HUB' && rawCiUrl.startsWith('/')) {
      return `https://ebro.run${rawCiUrl}`;
    }
    return rawCiUrl;
  }, [rawCiUrl, ciFallbackStage]);

  const handleCiImageError = () => {
    if (ciFallbackStage === 'PRIMARY' && rawCiUrl.startsWith('/')) {
      setCiFallbackStage('HUB');
    } else {
      setCiFallbackStage('HIDDEN');
    }
  };

  const openMyModal = (initialTab: 'INFO' | 'PASSWORD' = 'INFO') => {
    if (!currentUser) return;
    setMyTab(initialTab);
    setMyPhone(currentUser.phone || '');
    setMyEmail(currentUser.email || '');
    setMyAddress(currentUser.address || '');
    setMyEmergency(currentUser.emergencyContact || '');
    setCurPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setMyError(null);
    setMyModalOpen(true);
  };

  const handleSaveMyContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setMyBusy(true);
    setMyError(null);
    try {
      await updateOwnContactInfo({
        phone: myPhone,
        email: myEmail,
        address: myAddress,
        emergencyContact: myEmergency,
      });
      setMyModalOpen(false);
    } catch (err) {
      setMyError(err instanceof Error ? err.message : '개인 정보 저장에 실패했습니다.');
    } finally {
      setMyBusy(false);
    }
  };

  const handleSaveMyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMyError(null);
    if (!curPassword || !newPassword || !confirmPassword) {
      setMyError('현재 비밀번호와 새 비밀번호를 모두 입력하십시오.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setMyError('새 비밀번호와 비밀번호 확인이 일치하지 않습니다.');
      return;
    }
    setMyBusy(true);
    try {
      await changeOwnPassword(curPassword, newPassword);
      setCurPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMyModalOpen(false);
    } catch (err) {
      setMyError(err instanceof Error ? err.message : '비밀번호 변경에 실패했습니다.');
    } finally {
      setMyBusy(false);
    }
  };

  const pendingApprovals = useMemo(() => {
    if (!currentUser) return 0;
    return datasets.approvalRequests.filter(
      (r) =>
        r.status === 'PENDING' &&
        currentUser.tierLevel >= r.requiredTier &&
        (isRentalEnabled || !isApprovalRequestRentalRelated(r, datasets))
    ).length;
  }, [datasets, currentUser, isRentalEnabled]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        minHeight: '100vh',
        backgroundColor: 'var(--bg-app)',
        color: 'var(--text-main)',
      }}
    >
      {sidebarOpen && (
        <aside
          style={{
            width: '226px',
            flexShrink: 0,
            backgroundColor: menuPrefs.sidebarBgColor || 'var(--bg-sidebar)',
            borderRight: `1px solid ${sidebarBorder}`,
            display: 'flex',
            flexDirection: 'column',
            height: '100vh',
            position: 'sticky',
            top: 0,
          }}
        >
          <div
            style={{
              padding: 'var(--space-sidebar-head-pad-y) var(--space-sidebar-head-pad-x)',
              borderBottom: `1px solid ${sidebarBorder}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-inline-gap)',
            }}
          >
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: sidebarTextMuted,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {tenantProfile.corporateName}
              </div>
              <div
                style={{
                  fontSize: '15px',
                  fontWeight: 800,
                  color: sidebarTextMain,
                  marginTop: '2px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {tenantProfile.displayName || '이브로 지게차'}
              </div>
            </div>
            {resolvedCiSrc && (
              <img
                src={resolvedCiSrc}
                alt="회사 로고"
                onError={handleCiImageError}
                style={{
                  height: '34px',
                  width: 'auto',
                  maxWidth: '68px',
                  objectFit: 'contain',
                  objectPosition: 'right center',
                  flexShrink: 0,
                  display: 'block',
                }}
              />
            )}
          </div>

          <nav
            className="sidebar-nav"
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: 'var(--space-sidebar-nav-pad-y) var(--space-sidebar-nav-pad-x)',
            }}
          >
            {personalizedMenu.pinnedItems.length > 0 && (
              <div style={{ marginBottom: 'var(--space-sidebar-group-mb)' }}>
                <div
                  style={{
                    fontSize: '12.5px',
                    fontWeight: 800,
                    color: sidebarAccent,
                    padding: 'var(--space-sidebar-group-label-pad-y) var(--space-sidebar-group-label-pad-x)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Star size={12} fill={sidebarAccent} />
                  즐겨찾기
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  {personalizedMenu.pinnedItems.map((item) => {
                    const isActive = item.pageId === activePage;
                    const customColor = menuPrefs.itemColors[item.pageId];
                    const badgeCount = item.pageId === 'approval_inbox' ? pendingApprovals : 0;
                    return (
                      <button
                        key={`pin-${item.pageId}`}
                        type="button"
                        onClick={() => navigateTo(item.pageId)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 'var(--space-inline-gap)',
                          width: '100%',
                          textAlign: 'left',
                          padding: 'var(--space-sidebar-item-pad-y) var(--space-sidebar-item-pad-x) var(--space-sidebar-item-pad-y) 20px',
                          borderRadius: '6px',
                          border: 'none',
                          borderLeft: isActive
                            ? `3px solid ${sidebarAccent}`
                            : '3px solid transparent',
                          backgroundColor: isActive ? sidebarActiveBg : 'transparent',
                          color: isActive
                            ? sidebarActiveText
                            : customColor && !sidebarDark
                              ? customColor
                              : sidebarTextSub,
                          fontWeight: isActive ? 700 : 600,
                          fontSize: '12.5px',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          boxShadow: 'none',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                          {customColor && (
                            <span
                              style={{
                                width: '7px',
                                height: '7px',
                                borderRadius: '50%',
                                backgroundColor: customColor,
                                flexShrink: 0,
                              }}
                            />
                          )}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {item.label}
                          </span>
                        </span>
                        {badgeCount > 0 && (
                          <span
                            style={{
                              padding: '1px 6px',
                              borderRadius: '10px',
                              backgroundColor: 'var(--danger)',
                              color: '#ffffff',
                              fontSize: '11px',
                              fontWeight: 700,
                              flexShrink: 0,
                            }}
                          >
                            {badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {personalizedMenu.groups.map((grp) => {
              const isCollapsed = menuPrefs.collapsedGroups.includes(grp.groupId);
              return (
                <div key={grp.groupId} style={{ marginBottom: 'var(--space-sidebar-group-mb)' }}>
                  <button
                    type="button"
                    onClick={() => handleToggleGroupCollapse(grp.groupId)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '13.5px',
                      fontWeight: 800,
                      color: sidebarTextMain,
                      padding: 'var(--space-sidebar-group-label-pad-y) var(--space-sidebar-group-label-pad-x)',
                      backgroundColor: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span>{grp.groupLabel}</span>
                    {isCollapsed ? (
                      <ChevronRight size={13} color={sidebarTextMuted} />
                    ) : (
                      <ChevronDown size={13} color={sidebarTextMuted} />
                    )}
                  </button>
                  {!isCollapsed && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {grp.items.map((item) => {
                        const isActive = item.pageId === activePage;
                        const customColor = menuPrefs.itemColors[item.pageId];
                        const badgeCount = item.pageId === 'approval_inbox' ? pendingApprovals : 0;
                        return (
                          <button
                            key={item.pageId}
                            type="button"
                            onClick={() => navigateTo(item.pageId)}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 'var(--space-inline-gap)',
                              width: '100%',
                              textAlign: 'left',
                              padding: 'var(--space-sidebar-item-pad-y) var(--space-sidebar-item-pad-x) var(--space-sidebar-item-pad-y) 20px',
                              borderRadius: '6px',
                              border: 'none',
                              borderLeft: isActive
                                ? `3px solid ${sidebarAccent}`
                                : '3px solid transparent',
                              backgroundColor: isActive ? sidebarActiveBg : 'transparent',
                              color: isActive
                                ? sidebarActiveText
                                : customColor && !sidebarDark
                                  ? customColor
                                  : sidebarTextSub,
                              fontWeight: isActive ? 700 : 500,
                              fontSize: '12.5px',
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                              boxShadow: 'none',
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                              {customColor && (
                                <span
                                  style={{
                                    width: '7px',
                                    height: '7px',
                                    borderRadius: '50%',
                                    backgroundColor: customColor,
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {item.label}
                              </span>
                            </span>
                            {badgeCount > 0 && (
                              <span
                                style={{
                                  padding: '1px 6px',
                                  borderRadius: '10px',
                                  backgroundColor: 'var(--danger)',
                                  color: '#ffffff',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  flexShrink: 0,
                                }}
                              >
                                {badgeCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          <div
            style={{
              padding: 'var(--space-compact-pad-y) var(--space-sidebar-nav-pad-x)',
              borderTop: `1px solid ${sidebarBorder}`,
            }}
          >
            <button
              type="button"
              onClick={() => setMenuCustomizerOpen(true)}
              style={{
                width: '100%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                height: 'var(--space-control-h-sm)',
                borderRadius: '6px',
                border: `1px solid ${sidebarBorder}`,
                backgroundColor: sidebarDark ? 'rgba(255,255,255,0.08)' : 'var(--bg-header)',
                color: sidebarTextMain,
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              <SlidersHorizontal size={13} />
              메뉴 개인화
            </button>
          </div>
        </aside>
      )}

      <SidebarMenuCustomizerModal
        open={menuCustomizerOpen}
        baseGroups={visibleMenuGroups}
        initialPrefs={menuPrefs}
        saving={menuPrefsSaving}
        onClose={() => setMenuCustomizerOpen(false)}
        onSave={handleSaveMenuPrefs}
      />

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <header
          style={{
            height: 'var(--space-header-h)',
            backgroundColor: 'var(--bg-header)',
            borderBottom: '1px solid var(--border-color)',
            padding: '0 var(--space-header-pad-x)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-header-gap)',
            position: 'sticky',
            top: 0,
            zIndex: 50,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-field-grid-gap)', minWidth: 0 }}>
            <button
              type="button"
              onClick={() => setSidebarOpen((p) => !p)}
              aria-label="메뉴 전환"
              style={actionBtnStyle('secondary', true)}
            >
              <Menu size={14} />
            </button>
            <h2
              style={{
                margin: 0,
                fontSize: '15.5px',
                fontWeight: 800,
                color: 'var(--text-main)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {activeEntry.pageTitle}
            </h2>

            <WeatherWidget />

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <button
                type="button"
                data-testid="nav-back-btn"
                onClick={goBack}
                disabled={!canGoBack}
                aria-label="뒤로가기"
                title={canGoBack && prevPageTitle ? `뒤로가기 · ${prevPageTitle}` : '이전 화면 없음'}
                style={{
                  ...actionBtnStyle('secondary', true),
                  width: '28px',
                  padding: 0,
                  opacity: canGoBack ? 1 : 0.38,
                  cursor: canGoBack ? 'pointer' : 'not-allowed',
                }}
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                data-testid="nav-forward-btn"
                onClick={goForward}
                disabled={!canGoForward}
                aria-label="앞으로가기"
                title={canGoForward && nextPageTitle ? `앞으로가기 · ${nextPageTitle}` : '다음 화면 없음'}
                style={{
                  ...actionBtnStyle('secondary', true),
                  width: '28px',
                  padding: 0,
                  opacity: canGoForward ? 1 : 0.38,
                  cursor: canGoForward ? 'pointer' : 'not-allowed',
                }}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-inline-gap)',
              flexShrink: 0,
              overflowX: 'auto',
            }}
          >
            <div
              role="group"
              aria-label="컬러 팔레트 선택"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '2px',
                padding: '2px',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                flexShrink: 0,
              }}
            >
              {APP_COLOR_PALETTES.map((pal) => {
                const active = colorPalette === pal.id;
                return (
                  <button
                    key={pal.id}
                    type="button"
                    onClick={() => handleSelectColorPalette(pal.id)}
                    title={`색상 테마 · ${pal.label}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      height: '22px',
                      padding: '0 7px',
                      borderRadius: '4px',
                      border: 'none',
                      backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                      color: active ? 'var(--primary)' : 'var(--text-secondary)',
                      fontSize: '11.5px',
                      fontWeight: active ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span
                      style={{
                        width: '10px',
                        height: '10px',
                        borderRadius: '50%',
                        backgroundColor: pal.accentHex,
                        border: `2px solid ${pal.canvasHex}`,
                        boxSizing: 'border-box',
                        flexShrink: 0,
                      }}
                    />
                    {pal.label}
                  </button>
                );
              })}
            </div>

            <StatusBadge
              label={agentOnline ? '에이전트 연결' : '에이전트 미연결'}
              tone={agentOnline ? 'success' : 'neutral'}
            />

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              style={actionBtnStyle('secondary', true)}
            >
              <RefreshCw size={13} />
              새로고침
            </button>

            {isUserWebAppEnabled(currentUser) && (
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent('ebro-fl-switch-view-mode', { detail: 'webapp' }))
                }
                style={actionBtnStyle('secondary', true)}
              >
                <Smartphone size={13} />
                웹앱
              </button>
            )}

            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              style={actionBtnStyle('secondary', true)}
            >
              <Search size={13} />
              매뉴얼 검색
            </button>

            <button
              type="button"
              onClick={toggleOverlay}
              title="매뉴얼 전환 단축키"
              style={actionBtnStyle(overlayOpen ? 'primary' : 'secondary', true)}
            >
              <BookOpen size={13} />
              매뉴얼 오버레이
            </button>

            {currentUser && (
              <StatusBadge
                label={`${currentUser.name} · ${tierLabel(currentUser.tierLevel)}`}
                tone="primary"
              />
            )}

            {currentUser && (
              <button
                type="button"
                onClick={() => openMyModal('INFO')}
                style={{ ...actionBtnStyle('secondary', true), whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                <UserCog size={13} />
                내 정보 · 비밀번호
              </button>
            )}

            <button type="button" onClick={logout} style={actionBtnStyle('secondary', true)}>
              <LogOut size={13} />
              로그아웃
            </button>
          </div>
        </header>

        <main
          style={{
            flex: 1,
            padding: 'var(--space-main-pad-top) var(--space-main-pad-x) var(--space-main-pad-bottom)',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-page-gap)',
          }}
        >
          {currentUser?.mustChangePassword && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-panel-head-gap)',
                padding: 'var(--space-compact-pad-y) var(--space-btn-pad-x)',
                borderRadius: '6px',
                border: '1px solid var(--warning)',
                backgroundColor: 'var(--warning-light)',
                color: 'var(--text-main)',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              <span>초기 또는 임시 비밀번호 상태입니다. 보안을 위해 새 비밀번호로 변경하십시오.</span>
              <button
                type="button"
                onClick={() => openMyModal('PASSWORD')}
                style={{ ...actionBtnStyle('primary', true), whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                비밀번호 변경
              </button>
            </div>
          )}
          {children}
        </main>
      </div>

      <ModalDialog
        open={Boolean(errorModalMessage)}
        title="처리 오류 알림"
        onClose={closeErrorModal}
        width={460}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-page-gap)' }}>
          <div style={{ fontSize: '13.5px', lineHeight: 1.6, color: 'var(--danger)', fontWeight: 600 }}>
            {errorModalMessage}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" onClick={closeErrorModal} style={actionBtnStyle('primary')}>
              확인
            </button>
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={myModalOpen}
        title="내 정보 · 비밀번호 변경"
        width={620}
        onClose={() => setMyModalOpen(false)}
      >
        {currentUser && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-page-gap)' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                gap: 'var(--space-inline-gap)',
                padding: 'var(--space-subbox-pad-y) var(--space-subbox-pad-x)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-secondary)',
                fontSize: '12px',
              }}
            >
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>사번 · 아이디</div>
                <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {currentUser.employeeNo || '-'} · {currentUser.loginId}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>소속 · 직책</div>
                <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {currentUser.departmentName || '미배정'} · {currentUser.position || '-'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>티어 · 상태</div>
                <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {tierLabel(currentUser.tierLevel)} ·{' '}
                  {EMPLOYMENT_STATUS_LABELS[(currentUser.status as EmploymentStatus) || 'ACTIVE'] ||
                    formatKoStatus(currentUser.status)}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>연차 잔여 / 부여</div>
                <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {Math.max(0, Number(currentUser.annualLeaveGrant || 0) - Number(currentUser.annualLeaveUsed || 0)).toFixed(1)}일 /{' '}
                  {Number(currentUser.annualLeaveGrant || 0).toFixed(1)}일
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 'var(--space-inline-gap)', borderBottom: '1px solid var(--border-color)', paddingBottom: 'var(--space-inline-gap)' }}>
              <button
                type="button"
                onClick={() => {
                  setMyTab('INFO');
                  setMyError(null);
                }}
                style={actionBtnStyle(myTab === 'INFO' ? 'primary' : 'secondary', true)}
              >
                <UserCog size={13} />
                개인 연락처
              </button>
              <button
                type="button"
                onClick={() => {
                  setMyTab('PASSWORD');
                  setMyError(null);
                }}
                style={actionBtnStyle(myTab === 'PASSWORD' ? 'primary' : 'secondary', true)}
              >
                <KeyRound size={13} />
                비밀번호 변경
              </button>
            </div>

            {myTab === 'INFO' ? (
              <form onSubmit={handleSaveMyContact} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-stack-gap)' }}>
                  <VerticalField label="연락처">
                    <input
                      type="text"
                      value={myPhone}
                      onChange={(e) => setMyPhone(e.target.value)}
                      placeholder="010-0000-0000"
                      style={controlInputStyle}
                    />
                  </VerticalField>
                  <VerticalField label="이메일">
                    <input
                      type="email"
                      value={myEmail}
                      onChange={(e) => setMyEmail(e.target.value)}
                      placeholder="이메일 입력"
                      style={controlInputStyle}
                    />
                  </VerticalField>
                </div>
                <VerticalField label="주소">
                  <input
                    type="text"
                    value={myAddress}
                    onChange={(e) => setMyAddress(e.target.value)}
                    placeholder="거주지 주소 입력"
                    style={controlInputStyle}
                  />
                </VerticalField>
                <VerticalField label="비상연락처">
                  <input
                    type="text"
                    value={myEmergency}
                    onChange={(e) => setMyEmergency(e.target.value)}
                    placeholder="관계 및 연락처 입력"
                    style={controlInputStyle}
                  />
                </VerticalField>
                {myError && (
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--danger)' }}>
                    {myError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-inline-gap)', marginTop: '2px' }}>
                  <button type="button" onClick={() => setMyModalOpen(false)} style={actionBtnStyle('secondary')}>
                    취소
                  </button>
                  <button type="submit" disabled={myBusy} style={actionBtnStyle('primary')}>
                    {myBusy ? '저장 중' : '연락처 저장'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveMyPassword} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
                <VerticalField label="현재 비밀번호" required>
                  <input
                    type="password"
                    value={curPassword}
                    onChange={(e) => setCurPassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="현재 비밀번호 입력"
                    style={controlInputStyle}
                  />
                </VerticalField>
                <VerticalField label="새 비밀번호" required>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="4자 이상 입력"
                    style={controlInputStyle}
                  />
                </VerticalField>
                <VerticalField label="새 비밀번호 확인" required>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="새 비밀번호 재입력"
                    style={controlInputStyle}
                  />
                </VerticalField>
                {myError && (
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--danger)' }}>
                    {myError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-inline-gap)', marginTop: '2px' }}>
                  <button type="button" onClick={() => setMyModalOpen(false)} style={actionBtnStyle('secondary')}>
                    취소
                  </button>
                  <button type="submit" disabled={myBusy} style={actionBtnStyle('primary')}>
                    {myBusy ? '변경 중' : '비밀번호 변경'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </ModalDialog>

      {toasts.length > 0 && (
        <div
          style={{
            position: 'fixed',
            right: 'var(--space-modal-backdrop-pad)',
            bottom: 'var(--space-modal-backdrop-pad)',
            zIndex: 9500,
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-inline-gap)',
            maxWidth: '380px',
          }}
        >
          {toasts.map((t) => {
            const borderColor =
              t.kind === 'error'
                ? 'var(--danger)'
                : t.kind === 'success'
                  ? 'var(--success)'
                  : 'var(--primary)';
            const bgColor =
              t.kind === 'error'
                ? 'var(--danger-light)'
                : t.kind === 'success'
                  ? 'var(--success-light)'
                  : 'var(--bg-card)';
            return (
              <div
                key={t.id}
                style={{
                  padding: 'var(--space-subbox-pad-y) var(--space-btn-pad-x)',
                  borderRadius: '8px',
                  border: `1px solid ${borderColor}`,
                  backgroundColor: bgColor,
                  color: 'var(--text-main)',
                  fontSize: '13px',
                  fontWeight: 600,
                  boxShadow: 'none',
                }}
              >
                {t.message}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

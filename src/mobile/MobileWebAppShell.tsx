import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Building2,
  CalendarClock,
  CheckSquare,
  FileText,
  LogOut,
  Monitor,
  Package,
  Phone,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import { useAppShell } from '../core/AppShellContext';
import { useActionGateway } from '../core/actionGatewayEngine';
import { recordInternalConsumption } from '../services/domainFulfillmentEngine';
import { diffDaysInclusive, todayIso } from '../services/domainMath';
import {
  APP_COLOR_PALETTES,
  applyColorPaletteToDocument,
  loadLocalColorPalette,
  saveLocalColorPalette,
  type AppColorPaletteId,
} from '../services/menuPreferencesService';
import {
  getWebAppFeaturesForTenant,
  isUserWebAppEnabled,
  resolveUserWebAppPermission,
} from '../services/webappPermissionService';
import { matchesKoreanQuery } from '../utils/hangulSearch';
import {
  FULFILLMENT_STATUS_KO_LABELS,
  PURCHASE_STATUS_KO_LABELS,
  QUOTATION_STATUS_KO_LABELS,
  formatKoActionCode,
  formatKoStatus,
  isApprovalRequestRentalRelated,
  isEffectiveTradeUnitForTenant,
  koStatusTone,
  type FlInventoryUnit,
  type ItemCategory,
  type WebAppFeatureId,
} from '../types/domain';
import {
  CommaNumberInput,
  StatusBadge,
  actionBtnStyle,
  controlInputStyle,
} from '../components/UiPrimitives';

interface MobileWebAppShellProps {
  onSwitchToPc: () => void;
}

const ITEM_CATEGORIES: readonly ItemCategory[] = ['완제품', '부품', '소모품', '공구'] as const;

const TAB_ICONS: Record<WebAppFeatureId, React.ReactNode> = {
  mobile_inventory: <Package size={18} />,
  mobile_monthly_summary: <BarChart3 size={18} />,
  mobile_schedule: <CalendarClock size={18} />,
  mobile_approvals: <CheckSquare size={18} />,
  mobile_partners: <Building2 size={18} />,
  mobile_quotations: <FileText size={18} />,
  mobile_rental: <Wrench size={18} />,
};

const cardStyle: React.CSSProperties = {
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--border-color)',
  borderRadius: '8px',
  padding: '12px',
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
};

function computeStockDays(acquisitionDate: string | undefined | null, refDate: string): number {
  if (!acquisitionDate) return 0;
  const inclusive = diffDaysInclusive(acquisitionDate.slice(0, 10), refDate.slice(0, 10));
  if (!Number.isFinite(inclusive)) return 0;
  return Math.max(0, inclusive - 1);
}

function stockDaysTone(days: number): 'danger' | 'warning' | 'info' | 'primary' | 'neutral' {
  if (days >= 180) return 'danger';
  if (days >= 90) return 'warning';
  if (days >= 30) return 'info';
  return 'neutral';
}

export const MobileWebAppShell: React.FC<MobileWebAppShellProps> = ({ onSwitchToPc }) => {
  const {
    currentUser,
    tenantProfile,
    isRentalEnabled,
    datasets,
    formatMoney,
    refreshAll,
    notifyToast,
    logout,
    tierLabel,
  } = useAppShell();
  const { approveRequest, rejectRequest } = useActionGateway();

  const today = todayIso();
  const currentYear = today.slice(0, 4);

  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [colorPalette, setColorPalette] = useState<AppColorPaletteId>('clean-slate');

  useEffect(() => {
    if (!currentUser) return;
    const saved = loadLocalColorPalette(tenantProfile.id, currentUser.id);
    setColorPalette(saved);
    applyColorPaletteToDocument(saved);
  }, [currentUser, tenantProfile.id]);

  const handleCyclePalette = () => {
    const idx = APP_COLOR_PALETTES.findIndex((p) => p.id === colorPalette);
    const next = APP_COLOR_PALETTES[(idx + 1) % APP_COLOR_PALETTES.length];
    setColorPalette(next.id);
    if (currentUser) {
      saveLocalColorPalette(tenantProfile.id, currentUser.id, next.id);
    } else {
      applyColorPaletteToDocument(next.id);
    }
  };

  const allowedFeatures = useMemo(() => {
    const all = getWebAppFeaturesForTenant(isRentalEnabled);
    return all.filter(
      (f) => resolveUserWebAppPermission(currentUser, f.id, isRentalEnabled).canView
    );
  }, [currentUser, isRentalEnabled]);

  const [activeTab, setActiveTab] = useState<WebAppFeatureId>(
    allowedFeatures[0]?.id || 'mobile_inventory'
  );

  useEffect(() => {
    if (allowedFeatures.length > 0 && !allowedFeatures.some((f) => f.id === activeTab)) {
      setActiveTab(allowedFeatures[0].id);
    }
  }, [activeTab, allowedFeatures]);

  const [invCat, setInvCat] = useState<'ALL' | ItemCategory>('ALL');
  const [invQuery, setInvQuery] = useState('');
  const [useTargetUnit, setUseTargetUnit] = useState<FlInventoryUnit | null>(null);
  const [useQty, setUseQty] = useState(1);
  const [useReason, setUseReason] = useState('');

  const [summaryYear, setSummaryYear] = useState(currentYear);
  const [scheduleFilter, setScheduleFilter] = useState<'ALL' | 'INBOUND' | 'OUTBOUND'>('ALL');
  const [partnerQuery, setPartnerQuery] = useState('');
  const [quoteQuery, setQuoteQuery] = useState('');

  const pendingApprovals = useMemo(() => {
    if (!currentUser) return [];
    return datasets.approvalRequests
      .filter(
        (r) =>
          r.status === 'PENDING' &&
          currentUser.tierLevel >= r.requiredTier &&
          (isRentalEnabled || !isApprovalRequestRentalRelated(r, datasets))
      )
      .sort((a, b) => (b.requestedAt || '').localeCompare(a.requestedAt || ''));
  }, [currentUser, datasets, isRentalEnabled]);

  const allOnHandTradeUnits = useMemo(() => {
    return datasets.inventoryUnits
      .filter((u) =>
        isEffectiveTradeUnitForTenant(
          u,
          isRentalEnabled,
          datasets.stockMovements,
          datasets.purchases,
          datasets.purchaseLines
        )
      )
      .filter((u) => u.status === '보유중' && u.qtyOnHand > 0);
  }, [datasets, isRentalEnabled]);

  // 1) 재고 유형별 재고량 · 금액 · 평균/최대 재고일수 요약
  const inventoryCategorySummary = useMemo(() => {
    return ITEM_CATEGORIES.map((cat) => {
      const units = allOnHandTradeUnits.filter((u) => u.itemCategory === cat);
      const qtySum = units.reduce((s, u) => s + Number(u.qtyOnHand || 0), 0);
      const amountSum = units.reduce(
        (s, u) =>
          s +
          (u.bookValueKrw > 0
            ? Math.round(u.bookValueKrw)
            : Math.round(Number(u.unitCostKrw || 0) * Number(u.qtyOnHand || 0))),
        0
      );
      const daysSum = units.reduce((s, u) => s + computeStockDays(u.acquisitionDate, today), 0);
      const avgDays = units.length > 0 ? Math.round(daysSum / units.length) : 0;
      const maxDays = units.reduce(
        (mx, u) => Math.max(mx, computeStockDays(u.acquisitionDate, today)),
        0
      );
      return {
        category: cat,
        unitCount: units.length,
        qtySum,
        amountSum,
        avgDays,
        maxDays,
      };
    });
  }, [allOnHandTradeUnits, today]);

  const inventoryGrandTotal = useMemo(() => {
    const qtySum = inventoryCategorySummary.reduce((s, r) => s + r.qtySum, 0);
    const amountSum = inventoryCategorySummary.reduce((s, r) => s + r.amountSum, 0);
    const totalDays = allOnHandTradeUnits.reduce(
      (s, u) => s + computeStockDays(u.acquisitionDate, today),
      0
    );
    const avgDays =
      allOnHandTradeUnits.length > 0 ? Math.round(totalDays / allOnHandTradeUnits.length) : 0;
    return { qtySum, amountSum, avgDays };
  }, [allOnHandTradeUnits, inventoryCategorySummary, today]);

  const filteredTradeUnits = useMemo(() => {
    const kw = invQuery.trim();
    return allOnHandTradeUnits
      .filter((u) => (invCat === 'ALL' ? true : u.itemCategory === invCat))
      .filter((u) => {
        if (!kw) return true;
        return matchesKoreanQuery(
          `${u.unitCode} ${u.sku} ${u.itemName} ${u.serialNo || ''} ${u.lotNo || ''}`,
          kw
        );
      })
      .sort((a, b) => (a.acquisitionDate || '').localeCompare(b.acquisitionDate || ''))
      .slice(0, 80);
  }, [allOnHandTradeUnits, invCat, invQuery]);

  // 2) 월별 매입 · 매출액 집계
  const availableYears = useMemo(() => {
    const set = new Set<string>([currentYear]);
    for (const p of datasets.purchases) {
      if (p.effectiveDate) set.add(p.effectiveDate.slice(0, 4));
    }
    for (const b of datasets.billings) {
      if (b.billingYm) set.add(b.billingYm.slice(0, 4));
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [currentYear, datasets.billings, datasets.purchases]);

  const monthlySummaryRows = useMemo(() => {
    const purchaseByYm = new Map<string, number>();
    const salesByYm = new Map<string, number>();
    const ymSet = new Set<string>();

    for (const p of datasets.purchases) {
      if (p.status === 'CANCELLED') continue;
      if (!isRentalEnabled && p.targetDomain === 'RENTAL') continue;
      const ym = (p.effectiveDate || '').slice(0, 7);
      if (!ym.startsWith(`${summaryYear}-`)) continue;
      ymSet.add(ym);
      purchaseByYm.set(ym, (purchaseByYm.get(ym) || 0) + Math.round(Number(p.totalLandedCostKrw || 0)));
    }

    for (const b of datasets.billings) {
      if (b.status === 'CANCELLED') continue;
      if (!isRentalEnabled && b.billingDomain === 'RENTAL') continue;
      const ym = (b.billingYm || '').slice(0, 7);
      if (!ym.startsWith(`${summaryYear}-`)) continue;
      ymSet.add(ym);
      salesByYm.set(ym, (salesByYm.get(ym) || 0) + Math.round(Number(b.supplyAmountKrw || 0)));
    }

    const sortedYms = [...ymSet].sort((a, b) => b.localeCompare(a));
    return sortedYms.map((ym) => {
      const purchaseKrw = purchaseByYm.get(ym) || 0;
      const salesKrw = salesByYm.get(ym) || 0;
      return {
        ym,
        purchaseKrw,
        salesKrw,
        diffKrw: salesKrw - purchaseKrw,
      };
    });
  }, [datasets.billings, datasets.purchases, isRentalEnabled, summaryYear]);

  const annualTotals = useMemo(() => {
    const purchaseKrw = monthlySummaryRows.reduce((s, r) => s + r.purchaseKrw, 0);
    const salesKrw = monthlySummaryRows.reduce((s, r) => s + r.salesKrw, 0);
    return { purchaseKrw, salesKrw, diffKrw: salesKrw - purchaseKrw };
  }, [monthlySummaryRows]);

  // 3) 입고 예정일 · 출고 예정일 통합 일정
  const scheduleItems = useMemo(() => {
    const contractById = new Map(datasets.contracts.map((c) => [c.id, c]));
    const purchaseLinesByPurId = new Map<string, number>();
    for (const l of datasets.purchaseLines) {
      purchaseLinesByPurId.set(l.purchaseId, (purchaseLinesByPurId.get(l.purchaseId) || 0) + Number(l.quantity || 0));
    }

    const rows: {
      id: string;
      kind: 'INBOUND' | 'OUTBOUND';
      expectedDate: string;
      docNo: string;
      partnerName: string;
      qty: number;
      statusLabel: string;
      statusTone: 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
      isUpcoming: boolean;
    }[] = [];

    for (const p of datasets.purchases) {
      if (p.status === 'CANCELLED') continue;
      if (!isRentalEnabled && p.targetDomain === 'RENTAL') continue;
      const dt = (p.effectiveDate || '').slice(0, 10);
      rows.push({
        id: `IN-${p.id}`,
        kind: 'INBOUND',
        expectedDate: dt || '-',
        docNo: p.purchaseNo,
        partnerName: p.supplierName,
        qty: purchaseLinesByPurId.get(p.id) || 0,
        statusLabel: PURCHASE_STATUS_KO_LABELS[p.status] || formatKoStatus(p.status),
        statusTone: dt >= today ? 'warning' : koStatusTone(p.status),
        isUpcoming: dt >= today || p.status === 'DRAFT',
      });
    }

    for (const f of datasets.fulfillments) {
      if (f.status === 'CANCELLED') continue;
      if (!isRentalEnabled && f.fulfillmentDomain === 'RENTAL') continue;
      const ctr = contractById.get(f.contractId);
      const dt = (f.effectiveDate || ctr?.endDate || ctr?.startDate || '').slice(0, 10);
      rows.push({
        id: `OUT-${f.id}`,
        kind: 'OUTBOUND',
        expectedDate: dt || '-',
        docNo: f.fulfillmentNo,
        partnerName: f.partnerName,
        qty: Number(f.quantity || 0),
        statusLabel: FULFILLMENT_STATUS_KO_LABELS[f.status] || formatKoStatus(f.status),
        statusTone: f.status === 'REQUESTED' ? 'warning' : koStatusTone(f.status),
        isUpcoming: f.status === 'REQUESTED' || dt >= today,
      });
    }

    return rows
      .filter((r) => (scheduleFilter === 'ALL' ? true : r.kind === scheduleFilter))
      .sort((a, b) => {
        if (a.isUpcoming !== b.isUpcoming) return a.isUpcoming ? -1 : 1;
        return b.expectedDate.localeCompare(a.expectedDate);
      })
      .slice(0, 80);
  }, [datasets.contracts, datasets.fulfillments, datasets.purchaseLines, datasets.purchases, isRentalEnabled, scheduleFilter, today]);

  const filteredPartners = useMemo(() => {
    const kw = partnerQuery.trim();
    return datasets.partners
      .filter((p) => {
        if (!kw) return true;
        return matchesKoreanQuery(
          `${p.name} ${p.bizRegNo || ''} ${p.representative || ''} ${p.phone || ''} ${p.address || ''}`,
          kw
        );
      })
      .slice(0, 60);
  }, [datasets.partners, partnerQuery]);

  const filteredQuotes = useMemo(() => {
    const kw = quoteQuery.trim();
    return datasets.quotations
      .filter((q) => (isRentalEnabled ? true : q.quoteDomain !== 'RENTAL'))
      .filter((q) => {
        if (!kw) return true;
        return matchesKoreanQuery(`${q.quoteNo} ${q.partnerName} ${q.memo || ''}`, kw);
      })
      .sort((a, b) => b.quoteDate.localeCompare(a.quoteDate))
      .slice(0, 50);
  }, [datasets.quotations, isRentalEnabled, quoteQuery]);

  const rentalAssets = useMemo(
    () =>
      datasets.inventoryUnits
        .filter((u) => u.ownershipDomain === '렌탈자산' || u.ownershipDomain === '전대자산')
        .slice(0, 50),
    [datasets.inventoryUnits]
  );

  const openMaintenances = useMemo(
    () => datasets.rentalMaintenances.filter((m) => m.status === 'OPEN').slice(0, 30),
    [datasets.rentalMaintenances]
  );

  if (!currentUser || !isUserWebAppEnabled(currentUser) || allowedFeatures.length === 0) {
    return (
      <div
        style={{
          minHeight: '100vh',
          backgroundColor: 'var(--bg-app)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
        }}
      >
        <div style={{ ...cardStyle, maxWidth: '380px', width: '100%', textAlign: 'center', gap: '12px' }}>
          <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-main)' }}>
            웹앱 접속 권한 없음
          </div>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            관리자가 해당 계정의 웹앱 접속 또는 조회 권한을 제한했습니다. 권한 설정에서 웹앱 접속 허용을 요청해 주세요.
          </div>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', marginTop: '4px' }}>
            <button type="button" onClick={onSwitchToPc} style={actionBtnStyle('primary')}>
              데스크톱 전환
            </button>
            <button type="button" onClick={logout} style={actionBtnStyle('secondary')}>
              로그아웃
            </button>
          </div>
        </div>
      </div>
    );
  }

  const canExecApproval = resolveUserWebAppPermission(
    currentUser,
    'mobile_approvals',
    isRentalEnabled
  ).canExecute;
  const canExecInventory = resolveUserWebAppPermission(
    currentUser,
    'mobile_inventory',
    isRentalEnabled
  ).canExecute;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
      notifyToast('최신 데이터 동기화 완료', 'success');
    } finally {
      setRefreshing(false);
    }
  };

  const handleApprove = async (reqId: string) => {
    const req = pendingApprovals.find((r) => r.id === reqId);
    if (!req) return;
    setBusyId(reqId);
    try {
      await approveRequest(req);
      notifyToast('결재 승인 완료', 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '결재 승인 실패', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (reqId: string) => {
    const req = pendingApprovals.find((r) => r.id === reqId);
    if (!req) return;
    setBusyId(reqId);
    try {
      await rejectRequest(req, '웹앱 반려');
      notifyToast('결재 반려 완료', 'info');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '결재 반려 실패', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleInternalUse = async () => {
    if (!useTargetUnit || !currentUser) return;
    setBusyId(useTargetUnit.id);
    try {
      await recordInternalConsumption({
        unit: useTargetUnit,
        quantity: useQty,
        effectiveDate: today,
        actorId: currentUser.id,
        actorName: currentUser.name,
        memo: useReason,
      });
      await refreshAll();
      setUseTargetUnit(null);
      setUseQty(1);
      setUseReason('');
      notifyToast('현장 사용 차감 및 영업외비용 반영 완료', 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '사용 차감 실패', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: 'var(--bg-app)',
        color: 'var(--text-main)',
        display: 'flex',
        flexDirection: 'column',
        maxWidth: '720px',
        margin: '0 auto',
        borderLeft: '1px solid var(--border-color)',
        borderRight: '1px solid var(--border-color)',
      }}
    >
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 40,
          backgroundColor: 'var(--bg-card)',
          borderBottom: '1px solid var(--border-color)',
          padding: '10px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '14px', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {tenantProfile.displayName || '이브로 지게차'} · 웹앱
          </div>
          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {currentUser.name} · {tierLabel(currentUser.tierLevel)}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={handleCyclePalette}
            style={{ ...actionBtnStyle('secondary', true), padding: '0 8px' }}
          >
            {APP_COLOR_PALETTES.find((p) => p.id === colorPalette)?.label || '슬레이트'}
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            aria-label="새로고침"
            style={{ ...actionBtnStyle('secondary', true), padding: '0 8px' }}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            onClick={onSwitchToPc}
            style={{ ...actionBtnStyle('secondary', true), padding: '0 8px' }}
          >
            <Monitor size={13} />
            데스크톱
          </button>
          <button
            type="button"
            onClick={logout}
            aria-label="로그아웃"
            style={{ ...actionBtnStyle('secondary', true), padding: '0 8px' }}
          >
            <LogOut size={13} />
          </button>
        </div>
      </header>

      <main style={{ flex: 1, padding: '12px', paddingBottom: '78px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {activeTab === 'mobile_inventory' && (
          <>
            <div style={cardStyle}>
              <div style={{ fontSize: '13.5px', fontWeight: 800 }}>재고 유형별 현황</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-header)', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '6px', textAlign: 'left', whiteSpace: 'nowrap' }}>유형</th>
                    <th style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>재고량</th>
                    <th style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>재고금액</th>
                    <th style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>평균일수</th>
                  </tr>
                </thead>
                <tbody>
                  {inventoryCategorySummary.map((row) => (
                    <tr
                      key={row.category}
                      onClick={() => setInvCat(invCat === row.category ? 'ALL' : row.category)}
                      style={{
                        borderBottom: '1px solid var(--table-row-border)',
                        backgroundColor: invCat === row.category ? 'var(--primary-light)' : 'transparent',
                        cursor: 'pointer',
                      }}
                    >
                      <td style={{ padding: '6px', fontWeight: 700, whiteSpace: 'nowrap' }}>{row.category}</td>
                      <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {row.qtySum.toLocaleString('ko-KR')}
                      </td>
                      <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                        {formatMoney(row.amountSum)}
                      </td>
                      <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {row.avgDays}일
                      </td>
                    </tr>
                  ))}
                  <tr style={{ backgroundColor: 'var(--bg-header)', fontWeight: 800 }}>
                    <td style={{ padding: '6px', whiteSpace: 'nowrap' }}>합계</td>
                    <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {inventoryGrandTotal.qtySum.toLocaleString('ko-KR')}
                    </td>
                    <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                      {formatMoney(inventoryGrandTotal.amountSum)}
                    </td>
                    <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {inventoryGrandTotal.avgDays}일
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div style={cardStyle}>
              <input
                type="text"
                value={invQuery}
                onChange={(e) => setInvQuery(e.target.value)}
                placeholder="품명 · 품번 · 시리얼 · 로트 검색"
                style={{ ...controlInputStyle, height: '40px' }}
              />
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto' }}>
                {(['ALL', ...ITEM_CATEGORIES] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setInvCat(cat)}
                    style={actionBtnStyle(invCat === cat ? 'primary' : 'secondary', true)}
                  >
                    {cat === 'ALL' ? '전체' : cat}
                  </button>
                ))}
              </div>
            </div>

            {useTargetUnit && canExecInventory && (
              <div style={{ ...cardStyle, borderColor: 'var(--warning)' }}>
                <div style={{ fontSize: '13px', fontWeight: 800 }}>
                  현장 사용 차감 · {useTargetUnit.itemName}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  재고번호 {useTargetUnit.unitCode} · 가용 {useTargetUnit.qtyOnHand}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '96px 1fr', gap: '8px' }}>
                  <CommaNumberInput
                    min={1}
                    value={useQty}
                    onChange={(v) => setUseQty(Math.min(useTargetUnit.qtyOnHand, Math.max(1, v)))}
                  />
                  <input
                    type="text"
                    value={useReason}
                    onChange={(e) => setUseReason(e.target.value)}
                    placeholder="사용 사유 입력"
                    style={controlInputStyle}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setUseTargetUnit(null)}
                    style={{ ...actionBtnStyle('secondary'), height: '38px' }}
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={busyId === useTargetUnit.id}
                    onClick={handleInternalUse}
                    style={{ ...actionBtnStyle('warning'), height: '38px' }}
                  >
                    사용 차감 실행
                  </button>
                </div>
              </div>
            )}

            {filteredTradeUnits.map((u) => {
              const days = computeStockDays(u.acquisitionDate, today);
              const bookAmt =
                u.bookValueKrw > 0
                  ? Math.round(u.bookValueKrw)
                  : Math.round(Number(u.unitCostKrw || 0) * Number(u.qtyOnHand || 0));
              const canUse = canExecInventory && (u.itemCategory === '소모품' || u.itemCategory === '공구');
              return (
                <div key={u.id} style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <StatusBadge label={u.itemCategory} tone="info" />
                      <StatusBadge label={`재고 ${days}일`} tone={stockDaysTone(days)} />
                    </div>
                    <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--primary)' }}>
                      {formatMoney(bookAmt)}
                    </span>
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700 }}>{u.itemName}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-secondary)' }}>
                    <span>{u.sku} · {u.serialNo || u.lotNo || u.unitCode}</span>
                    <span style={{ fontWeight: 700 }}>수량 {u.qtyOnHand.toLocaleString('ko-KR')}</span>
                  </div>
                  {canUse && (
                    <button
                      type="button"
                      onClick={() => {
                        setUseTargetUnit(u);
                        setUseQty(1);
                        setUseReason('');
                      }}
                      style={{ ...actionBtnStyle('warning', true), height: '34px' }}
                    >
                      사용 차감
                    </button>
                  )}
                </div>
              );
            })}
          </>
        )}

        {activeTab === 'mobile_monthly_summary' && (
          <>
            <div style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '13.5px', fontWeight: 800 }}>월별 매입 · 매출액</span>
                <select
                  value={summaryYear}
                  onChange={(e) => setSummaryYear(e.target.value)}
                  style={{ ...controlInputStyle, width: '105px', height: '32px' }}
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}년
                    </option>
                  ))}
                </select>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-header)', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '6px', textAlign: 'left', whiteSpace: 'nowrap' }}>연월</th>
                    <th style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>매입액</th>
                    <th style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>매출액</th>
                    <th style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>차액</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlySummaryRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ padding: '14px', textAlign: 'center', color: 'var(--text-muted)' }}>
                        해당 연도의 매입 · 매출 내역이 없습니다.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {monthlySummaryRows.map((row) => (
                        <tr key={row.ym} style={{ borderBottom: '1px solid var(--table-row-border)' }}>
                          <td style={{ padding: '6px', fontWeight: 700, whiteSpace: 'nowrap' }}>{row.ym}</td>
                          <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {formatMoney(row.purchaseKrw)}
                          </td>
                          <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                            {formatMoney(row.salesKrw, { salesSensitive: true })}
                          </td>
                          <td
                            style={{
                              padding: '6px',
                              textAlign: 'right',
                              whiteSpace: 'nowrap',
                              fontWeight: 600,
                              color: row.diffKrw >= 0 ? 'var(--success)' : 'var(--danger)',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {formatMoney(row.diffKrw, { salesSensitive: true })}
                          </td>
                        </tr>
                      ))}
                      <tr style={{ backgroundColor: 'var(--bg-header)', fontWeight: 800 }}>
                        <td style={{ padding: '6px', whiteSpace: 'nowrap' }}>합계</td>
                        <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {formatMoney(annualTotals.purchaseKrw)}
                        </td>
                        <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                          {formatMoney(annualTotals.salesKrw, { salesSensitive: true })}
                        </td>
                        <td
                          style={{
                            padding: '6px',
                            textAlign: 'right',
                            whiteSpace: 'nowrap',
                            color: annualTotals.diffKrw >= 0 ? 'var(--success)' : 'var(--danger)',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {formatMoney(annualTotals.diffKrw, { salesSensitive: true })}
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {activeTab === 'mobile_schedule' && (
          <>
            <div style={{ display: 'flex', gap: '6px' }}>
              {(['ALL', 'INBOUND', 'OUTBOUND'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setScheduleFilter(k)}
                  style={actionBtnStyle(scheduleFilter === k ? 'primary' : 'secondary', true)}
                >
                  {k === 'ALL' ? '전체 일정' : k === 'INBOUND' ? '입고 예정일' : '출고 예정일'}
                </button>
              ))}
            </div>
            {scheduleItems.length === 0 ? (
              <div style={{ ...cardStyle, fontSize: '13px', color: 'var(--text-muted)' }}>
                등록된 입 · 출고 일정이 없습니다.
              </div>
            ) : (
              scheduleItems.map((item) => (
                <div key={item.id} style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <StatusBadge
                        label={item.kind === 'INBOUND' ? '입고 예정' : '출고 예정'}
                        tone={item.kind === 'INBOUND' ? 'info' : 'primary'}
                      />
                      <span style={{ fontSize: '13px', fontWeight: 800 }}>{item.expectedDate}</span>
                    </div>
                    <StatusBadge label={item.statusLabel} tone={item.statusTone} />
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700 }}>{item.partnerName}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-secondary)' }}>
                    <span>{item.docNo}</span>
                    <span>수량 {item.qty.toLocaleString('ko-KR')}</span>
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {activeTab === 'mobile_approvals' && (
          <>
            <div style={{ fontSize: '13.5px', fontWeight: 800 }}>
              결재 대기 · {pendingApprovals.length}건
            </div>
            {pendingApprovals.length === 0 ? (
              <div style={{ ...cardStyle, fontSize: '13px', color: 'var(--text-muted)' }}>
                처리 대기 중인 결재 건이 없습니다.
              </div>
            ) : (
              pendingApprovals.map((req) => (
                <div key={req.id} style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <StatusBadge
                      label={formatKoActionCode(req.actionCode, isRentalEnabled)}
                      tone="primary"
                    />
                    <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                      {req.requestedAt?.slice(0, 10) || '-'}
                    </span>
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700 }}>{req.title}</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    요청자: {req.requesterName}
                  </div>
                  {canExecApproval && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '4px' }}>
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => handleApprove(req.id)}
                        style={{ ...actionBtnStyle('primary'), height: '40px' }}
                      >
                        승인
                      </button>
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => handleReject(req.id)}
                        style={{ ...actionBtnStyle('danger'), height: '40px' }}
                      >
                        반려
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </>
        )}

        {activeTab === 'mobile_partners' && (
          <>
            <div style={cardStyle}>
              <input
                type="text"
                value={partnerQuery}
                onChange={(e) => setPartnerQuery(e.target.value)}
                placeholder="거래처명 · 초성 · 대표자 · 연락처 검색"
                style={{ ...controlInputStyle, height: '40px' }}
              />
            </div>
            {filteredPartners.map((p) => (
              <div key={p.id} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '13.5px', fontWeight: 800 }}>{p.name}</span>
                  {p.phone && (
                    <a
                      href={`tel:${p.phone}`}
                      style={{
                        ...actionBtnStyle('primary', true),
                        textDecoration: 'none',
                        height: '32px',
                      }}
                    >
                      <Phone size={12} />
                      전화
                    </a>
                  )}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  대표자 {p.representative || '-'} · {p.phone || '-'}
                </div>
                {p.address && (
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{p.address}</div>
                )}
              </div>
            ))}
          </>
        )}

        {activeTab === 'mobile_quotations' && (
          <>
            <div style={cardStyle}>
              <input
                type="text"
                value={quoteQuery}
                onChange={(e) => setQuoteQuery(e.target.value)}
                placeholder="견적번호 · 거래처 검색"
                style={{ ...controlInputStyle, height: '40px' }}
              />
            </div>
            {filteredQuotes.map((q) => (
              <div key={q.id} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '13px', fontWeight: 800 }}>{q.quoteNo}</span>
                  <StatusBadge
                    label={QUOTATION_STATUS_KO_LABELS[q.status] || formatKoStatus(q.status)}
                    tone={koStatusTone(q.status)}
                  />
                </div>
                <div style={{ fontSize: '13px', fontWeight: 600 }}>{q.partnerName}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-secondary)' }}>
                  <span>견적일 {q.quoteDate}</span>
                  <span style={{ fontWeight: 700, color: 'var(--primary)' }}>
                    {formatMoney(q.totalAmountKrw, { salesSensitive: true })}
                  </span>
                </div>
              </div>
            ))}
          </>
        )}

        {activeTab === 'mobile_rental' && isRentalEnabled && (
          <>
            <div style={{ fontSize: '13.5px', fontWeight: 800 }}>
              정비 접수 · {openMaintenances.length}건
            </div>
            {openMaintenances.map((m) => (
              <div key={m.id} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '13px', fontWeight: 700 }}>{m.maintNo}</span>
                  <StatusBadge label="정비접수" tone="warning" />
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {m.maintType} · {m.effectiveDate}
                </div>
              </div>
            ))}
            <div style={{ fontSize: '13.5px', fontWeight: 800, marginTop: '4px' }}>
              렌탈 자산 · {rentalAssets.length}대
            </div>
            {rentalAssets.map((a) => (
              <div key={a.id} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '13px', fontWeight: 700 }}>{a.itemName}</span>
                  <StatusBadge label={formatKoStatus(a.status)} tone={a.status === '대여중' ? 'primary' : 'success'} />
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {a.unitCode} · {a.serialNo || '-'}
                </div>
              </div>
            ))}
          </>
        )}
      </main>

      <nav
        style={{
          position: 'fixed',
          bottom: 0,
          left: '50%',
          transform: 'translateX(-50%)',
          width: '100%',
          maxWidth: '720px',
          backgroundColor: 'var(--bg-card)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          overflowX: 'auto',
          zIndex: 50,
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {allowedFeatures.map((f) => {
          const active = activeTab === f.id;
          const badge = f.id === 'mobile_approvals' ? pendingApprovals.length : 0;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setActiveTab(f.id)}
              style={{
                flex: '1 0 84px',
                minHeight: '56px',
                border: 'none',
                borderTop: active ? '2px solid var(--primary)' : '2px solid transparent',
                backgroundColor: active ? 'var(--primary-light)' : 'transparent',
                color: active ? 'var(--primary)' : 'var(--text-secondary)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                fontSize: '11px',
                fontWeight: active ? 800 : 600,
                cursor: 'pointer',
                position: 'relative',
                whiteSpace: 'nowrap',
              }}
            >
              {TAB_ICONS[f.id]}
              <span>{f.label}</span>
              {badge > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '4px',
                    right: '10px',
                    padding: '0 5px',
                    borderRadius: '10px',
                    backgroundColor: 'var(--danger)',
                    color: '#ffffff',
                    fontSize: '10px',
                    fontWeight: 700,
                  }}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckSquare,
  FileText,
  Home,
  LogOut,
  Monitor,
  Package,
  Phone,
  RefreshCw,
  Truck,
  Wrench,
} from 'lucide-react';
import { useAppShell } from '../core/AppShellContext';
import { useActionGateway } from '../core/actionGatewayEngine';
import { recordInternalConsumption } from '../services/domainFulfillmentEngine';
import { todayIso } from '../services/domainMath';
import {
  getWebAppFeaturesForTenant,
  isUserWebAppEnabled,
  resolveUserWebAppPermission,
} from '../services/webappPermissionService';
import { matchesKoreanQuery } from '../utils/hangulSearch';
import {
  FULFILLMENT_STATUS_KO_LABELS,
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

const TAB_ICONS: Record<WebAppFeatureId, React.ReactNode> = {
  mobile_home: <Home size={18} />,
  mobile_approvals: <CheckSquare size={18} />,
  mobile_inventory: <Package size={18} />,
  mobile_fulfillment: <Truck size={18} />,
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

  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const allowedFeatures = useMemo(() => {
    const all = getWebAppFeaturesForTenant(isRentalEnabled);
    return all.filter(
      (f) => resolveUserWebAppPermission(currentUser, f.id, isRentalEnabled).canView
    );
  }, [currentUser, isRentalEnabled]);

  const [activeTab, setActiveTab] = useState<WebAppFeatureId>(
    allowedFeatures[0]?.id || 'mobile_home'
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

  const [fulfillFilter, setFulfillFilter] = useState<'ALL' | 'REQUESTED' | 'COMPLETED'>('ALL');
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

  const tradeUnits = useMemo(() => {
    const kw = invQuery.trim();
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
      .filter((u) => u.status === '보유중' && u.qtyOnHand > 0)
      .filter((u) => (invCat === 'ALL' ? true : u.itemCategory === invCat))
      .filter((u) => {
        if (!kw) return true;
        return matchesKoreanQuery(
          `${u.unitCode} ${u.sku} ${u.itemName} ${u.serialNo || ''} ${u.lotNo || ''}`,
          kw
        );
      })
      .slice(0, 80);
  }, [datasets, invCat, invQuery, isRentalEnabled]);

  const tradeFulfillments = useMemo(() => {
    return datasets.fulfillments
      .filter((f) => f.fulfillmentDomain === 'TRADE')
      .filter((f) => (fulfillFilter === 'ALL' ? true : f.status === fulfillFilter))
      .sort((a, b) => (b.effectiveDate || b.recordedAt || '').localeCompare(a.effectiveDate || a.recordedAt || ''))
      .slice(0, 60);
  }, [datasets.fulfillments, fulfillFilter]);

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
        effectiveDate: todayIso(),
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
        {activeTab === 'mobile_home' && (
          <>
            <div style={cardStyle}>
              <div style={{ fontSize: '13.5px', fontWeight: 800 }}>현장 업무 현황</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {allowedFeatures.some((f) => f.id === 'mobile_approvals') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('mobile_approvals')}
                    style={{
                      ...actionBtnStyle('secondary'),
                      height: '44px',
                      justifyContent: 'space-between',
                      padding: '0 12px',
                    }}
                  >
                    <span>결재 대기</span>
                    <StatusBadge
                      label={`${pendingApprovals.length}건`}
                      tone={pendingApprovals.length > 0 ? 'danger' : 'neutral'}
                    />
                  </button>
                )}
                {allowedFeatures.some((f) => f.id === 'mobile_fulfillment') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('mobile_fulfillment')}
                    style={{
                      ...actionBtnStyle('secondary'),
                      height: '44px',
                      justifyContent: 'space-between',
                      padding: '0 12px',
                    }}
                  >
                    <span>유통 출고 대기</span>
                    <StatusBadge
                      label={`${datasets.fulfillments.filter((f) => f.fulfillmentDomain === 'TRADE' && f.status === 'REQUESTED').length}건`}
                      tone="warning"
                    />
                  </button>
                )}
                {allowedFeatures.some((f) => f.id === 'mobile_inventory') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('mobile_inventory')}
                    style={{
                      ...actionBtnStyle('secondary'),
                      height: '44px',
                      justifyContent: 'space-between',
                      padding: '0 12px',
                    }}
                  >
                    <span>보유 유통 재고</span>
                    <StatusBadge label={`${tradeUnits.length}건`} tone="primary" />
                  </button>
                )}
                {allowedFeatures.some((f) => f.id === 'mobile_quotations') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('mobile_quotations')}
                    style={{
                      ...actionBtnStyle('secondary'),
                      height: '44px',
                      justifyContent: 'space-between',
                      padding: '0 12px',
                    }}
                  >
                    <span>최근 견적서</span>
                    <StatusBadge label={`${filteredQuotes.length}건`} tone="info" />
                  </button>
                )}
              </div>
            </div>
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

        {activeTab === 'mobile_inventory' && (
          <>
            <div style={cardStyle}>
              <input
                type="text"
                value={invQuery}
                onChange={(e) => setInvQuery(e.target.value)}
                placeholder="품명 · 품번 · 시리얼 · 로트 검색"
                style={{ ...controlInputStyle, height: '40px' }}
              />
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto' }}>
                {(['ALL', '완제품', '부품', '소모품', '공구'] as const).map((cat) => (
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

            {tradeUnits.map((u) => {
              const canUse = canExecInventory && (u.itemCategory === '소모품' || u.itemCategory === '공구');
              return (
                <div key={u.id} style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <StatusBadge label={u.itemCategory} tone="info" />
                    <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)' }}>
                      가용 {u.qtyOnHand.toLocaleString('ko-KR')}
                    </span>
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700 }}>{u.itemName}</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    {u.sku} · {u.serialNo || u.lotNo || u.unitCode} · {u.warehouseLocation || '-'}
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

        {activeTab === 'mobile_fulfillment' && (
          <>
            <div style={{ display: 'flex', gap: '6px' }}>
              {(['ALL', 'REQUESTED', 'COMPLETED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFulfillFilter(st)}
                  style={actionBtnStyle(fulfillFilter === st ? 'primary' : 'secondary', true)}
                >
                  {st === 'ALL' ? '전체' : st === 'REQUESTED' ? '처리대기' : '실행완료'}
                </button>
              ))}
            </div>
            {tradeFulfillments.map((f) => (
              <div key={f.id} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '13px', fontWeight: 800 }}>{f.fulfillmentNo}</span>
                  <StatusBadge
                    label={FULFILLMENT_STATUS_KO_LABELS[f.status] || formatKoStatus(f.status)}
                    tone={koStatusTone(f.status)}
                  />
                </div>
                <div style={{ fontSize: '13px', fontWeight: 600 }}>{f.partnerName}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  수량 {f.quantity} · 기준일 {f.effectiveDate || '-'}
                </div>
              </div>
            ))}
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
                flex: '1 0 72px',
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
              <span>{f.label.split(' ')[0]}</span>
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

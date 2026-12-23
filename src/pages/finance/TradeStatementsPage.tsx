import React, { useEffect, useMemo, useState } from 'react';
import { useAppShell } from '../../core/AppShellContext';
import { DocumentActionBar } from '../../components/DocumentActionBar';
import { PopbillStatementIssueModal } from '../../components/PopbillStatementIssueModal';
import { PopbillTaxInvoiceModal } from '../../components/PopbillTaxInvoiceModal';
import { SearchableSelect } from '../../components/SearchableSelect';
import {
  DataGrid,
  SectionPanel,
  StatusBadge,
  VerticalField,
  actionBtnStyle,
  controlInputStyle,
} from '../../components/UiPrimitives';
import { generateTransactionStatementExcel } from '../../services/documentService';
import { todayIso } from '../../services/domainMath';
import {
  buildBillingDraftFromStatement,
  buildUnissuedOutboundTransactions,
  cancelPopbillTradeStatement,
  commitStatementTaxInvoiceLink,
  recordTradeStatementEmailSent,
  type UnissuedOutboundRow,
} from '../../services/popbillStatementService';
import {
  fetchPopbillLiveStatus,
  formatPopbillStatusLabel,
  openPopbillInvoicePopup,
  openPopbillPortal,
  type PopbillIssueDraft,
  type PopbillIssueResult,
  type PopbillLiveStatus,
} from '../../services/popbillTaxInvoiceService';
import {
  filterPartnersForTenant,
  selectCustomerPartners,
  type FlBilling,
  type FlTradeStatement,
} from '../../types/domain';

type StatementTab = 'UNISSUED' | 'ISSUED' | 'TAX_INVOICED';

function getOneMonthAgoIso(baseIso: string): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 2, d || 1);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export const TradeStatementsPage: React.FC = () => {
  const {
    currentUser,
    tenantProfile,
    isRentalEnabled,
    datasets,
    formatMoney,
    refreshAll,
    notifyToast,
    canEditPage,
    navigateTo,
    agentOnline,
  } = useAppShell();

  const canEdit = canEditPage('trade_statements');
  const defaultEndDate = useMemo(() => todayIso(), []);
  const defaultStartDate = useMemo(() => getOneMonthAgoIso(defaultEndDate), [defaultEndDate]);
  const [activeTab, setActiveTab] = useState<StatementTab>('UNISSUED');
  const [filterPartnerId, setFilterPartnerId] = useState('');
  const [filterStartDate, setFilterStartDate] = useState(defaultStartDate);
  const [filterEndDate, setFilterEndDate] = useState(defaultEndDate);
  const [filterKeyword, setFilterKeyword] = useState('');
  const [showCancelled, setShowCancelled] = useState(false);

  const [selectedFulfillmentIds, setSelectedFulfillmentIds] = useState<string[]>([]);
  const [selectedStatementId, setSelectedStatementId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [liveStatus, setLiveStatus] = useState<PopbillLiveStatus | null>(null);
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [taxModalState, setTaxModalState] = useState<{
    statement: FlTradeStatement;
    billingDraft: FlBilling;
  } | null>(null);

  const popbillEnabled = useMemo(() => {
    const explicit = tenantProfile.features?.popbillTaxInvoice;
    if (typeof explicit === 'boolean') return explicit;
    return true;
  }, [tenantProfile.features?.popbillTaxInvoice]);

  useEffect(() => {
    if (!popbillEnabled) return;
    let mounted = true;
    fetchPopbillLiveStatus(tenantProfile)
      .then((res) => {
        if (mounted) setLiveStatus(res);
      })
      .catch(() => {
        if (mounted) setLiveStatus(null);
      });
    return () => {
      mounted = false;
    };
  }, [popbillEnabled, tenantProfile]);

  const tenantPartners = useMemo(
    () => filterPartnersForTenant(datasets.partners, isRentalEnabled),
    [datasets.partners, isRentalEnabled]
  );

  const customers = useMemo(
    () => selectCustomerPartners(tenantPartners),
    [tenantPartners]
  );

  const partnerById = useMemo(
    () => new Map(tenantPartners.map((p) => [p.id, p])),
    [tenantPartners]
  );

  const billingById = useMemo(
    () => new Map(datasets.billings.map((b) => [b.id, b])),
    [datasets.billings]
  );

  const allUnissuedRows = useMemo(
    () =>
      buildUnissuedOutboundTransactions({
        fulfillments: datasets.fulfillments,
        contracts: datasets.contracts,
        contractLines: datasets.contractLines,
        itemMasters: datasets.itemMasters,
        tradeStatements: datasets.tradeStatements,
        isRentalEnabled,
      }),
    [
      datasets.contractLines,
      datasets.contracts,
      datasets.fulfillments,
      datasets.itemMasters,
      datasets.tradeStatements,
      isRentalEnabled,
    ]
  );

  const allIssuedStatements = useMemo(
    () =>
      datasets.tradeStatements.filter((s) =>
        showCancelled ? s.status === 'ISSUED' || s.status === 'CANCELLED' : s.status === 'ISSUED'
      ),
    [datasets.tradeStatements, showCancelled]
  );

  const allTaxInvoicedStatements = useMemo(
    () => datasets.tradeStatements.filter((s) => s.status === 'TAX_INVOICED'),
    [datasets.tradeStatements]
  );

  const partnerCountsMap = useMemo(() => {
    const map = new Map<string, { unissued: number; issued: number; tax: number }>();
    const bump = (pid: string, key: 'unissued' | 'issued' | 'tax') => {
      const cur = map.get(pid) || { unissued: 0, issued: 0, tax: 0 };
      cur[key] += 1;
      map.set(pid, cur);
    };
    for (const r of allUnissuedRows) bump(r.partnerId, 'unissued');
    for (const s of datasets.tradeStatements) {
      if (s.status === 'ISSUED') bump(s.partnerId, 'issued');
      else if (s.status === 'TAX_INVOICED') bump(s.partnerId, 'tax');
    }
    return map;
  }, [allUnissuedRows, datasets.tradeStatements]);

  const partnerFilterOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of customers) seen.set(c.id, c.name);
    for (const r of allUnissuedRows) {
      if (!seen.has(r.partnerId)) seen.set(r.partnerId, r.partnerName);
    }
    for (const s of datasets.tradeStatements) {
      if (!seen.has(s.partnerId)) seen.set(s.partnerId, s.partnerName);
    }
    const entries = [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ko'));
    return [
      { value: '', label: '전체 매출처' },
      ...entries.map(([id, name]) => {
        const cnt = partnerCountsMap.get(id);
        return {
          value: id,
          label: name,
          subLabel: cnt
            ? `미발송 ${cnt.unissued} · 발송 ${cnt.issued} · 계산서 ${cnt.tax}`
            : undefined,
        };
      }),
    ];
  }, [allUnissuedRows, customers, datasets.tradeStatements, partnerCountsMap]);

  const filteredUnissuedRows = useMemo(() => {
    const kw = filterKeyword.trim().toLowerCase();
    return allUnissuedRows.filter((r) => {
      if (filterPartnerId && r.partnerId !== filterPartnerId) return false;
      if (filterStartDate && r.effectiveDate < filterStartDate) return false;
      if (filterEndDate && r.effectiveDate > filterEndDate) return false;
      if (kw) {
        const text = `${r.fulfillmentNo} ${r.contractNo} ${r.partnerName} ${r.itemName} ${r.sku}`.toLowerCase();
        if (!text.includes(kw)) return false;
      }
      return true;
    });
  }, [allUnissuedRows, filterEndDate, filterKeyword, filterPartnerId, filterStartDate]);

  const filteredIssuedStatements = useMemo(() => {
    const kw = filterKeyword.trim().toLowerCase();
    return allIssuedStatements.filter((s) => {
      if (filterPartnerId && s.partnerId !== filterPartnerId) return false;
      if (filterStartDate && s.statementDate < filterStartDate) return false;
      if (filterEndDate && s.statementDate > filterEndDate) return false;
      if (kw) {
        const lineText = s.lines.map((l) => `${l.itemName} ${l.fulfillmentNo}`).join(' ');
        const text = `${s.statementNo} ${s.partnerName} ${s.popbillMgtKey || ''} ${lineText}`.toLowerCase();
        if (!text.includes(kw)) return false;
      }
      return true;
    });
  }, [allIssuedStatements, filterEndDate, filterKeyword, filterPartnerId, filterStartDate]);

  const filteredTaxInvoicedStatements = useMemo(() => {
    const kw = filterKeyword.trim().toLowerCase();
    return allTaxInvoicedStatements.filter((s) => {
      if (filterPartnerId && s.partnerId !== filterPartnerId) return false;
      if (filterStartDate && s.statementDate < filterStartDate) return false;
      if (filterEndDate && s.statementDate > filterEndDate) return false;
      if (kw) {
        const lineText = s.lines.map((l) => `${l.itemName} ${l.fulfillmentNo}`).join(' ');
        const text = `${s.statementNo} ${s.partnerName} ${s.taxInvoiceNo || ''} ${s.taxInvoiceMgtKey || ''} ${lineText}`.toLowerCase();
        if (!text.includes(kw)) return false;
      }
      return true;
    });
  }, [allTaxInvoicedStatements, filterEndDate, filterKeyword, filterPartnerId, filterStartDate]);

  const unissuedRowById = useMemo(
    () => new Map(filteredUnissuedRows.map((r) => [r.fulfillmentId, r])),
    [filteredUnissuedRows]
  );

  const selectedUnissuedRows = useMemo(
    () =>
      selectedFulfillmentIds
        .map((id) => unissuedRowById.get(id))
        .filter((r): r is UnissuedOutboundRow => Boolean(r)),
    [selectedFulfillmentIds, unissuedRowById]
  );

  const selectedPartnerIdLock = selectedUnissuedRows[0]?.partnerId || '';

  const toggleSelectFulfillment = (row: UnissuedOutboundRow) => {
    const exists = selectedFulfillmentIds.includes(row.fulfillmentId);
    if (exists) {
      setSelectedFulfillmentIds((prev) => prev.filter((id) => id !== row.fulfillmentId));
      return;
    }
    if (selectedPartnerIdLock && selectedPartnerIdLock !== row.partnerId) {
      notifyToast('동일 매출처의 출고내역만 하나의 거래명세서로 묶어 발행할 수 있습니다.', 'error');
      return;
    }
    setSelectedFulfillmentIds((prev) => [...prev, row.fulfillmentId]);
  };

  const handleSelectAllForVisiblePartner = () => {
    const targetPid = filterPartnerId || selectedPartnerIdLock || filteredUnissuedRows[0]?.partnerId;
    if (!targetPid) return;
    const samePartnerIds = filteredUnissuedRows
      .filter((r) => r.partnerId === targetPid)
      .map((r) => r.fulfillmentId);
    const allAlreadySelected =
      samePartnerIds.length > 0 && samePartnerIds.every((id) => selectedFulfillmentIds.includes(id));
    setSelectedFulfillmentIds(allAlreadySelected ? [] : samePartnerIds);
  };

  const selectedTotals = useMemo(() => {
    const supply = selectedUnissuedRows.reduce((s, r) => s + r.supplyAmountKrw, 0);
    const vat = selectedUnissuedRows.reduce((s, r) => s + r.vatAmountKrw, 0);
    return { supply, vat, total: supply + vat };
  }, [selectedUnissuedRows]);

  const currentStatementList =
    activeTab === 'ISSUED' ? filteredIssuedStatements : filteredTaxInvoicedStatements;

  const activeStatement = useMemo(() => {
    if (activeTab === 'UNISSUED') return null;
    return (
      currentStatementList.find((s) => s.id === selectedStatementId) ||
      currentStatementList[0] ||
      null
    );
  }, [activeTab, currentStatementList, selectedStatementId]);

  const handleCancelStatement = async (st: FlTradeStatement) => {
    if (busy) return;
    if (!window.confirm(`[${st.statementNo}] 거래명세서 발행을 취소하시겠습니까?\n취소 시 포함된 출고내역 ${st.fulfillmentIds.length}건이 미발송 거래내역으로 복귀합니다.`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await cancelPopbillTradeStatement({
        tenant: tenantProfile,
        statement: st,
        memo: '사용자 요청 거래명세서 발행 취소',
      });
      await refreshAll();
      notifyToast(res.message, 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '거래명세서 취소 실패', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenTaxInvoiceModal = (st: FlTradeStatement) => {
    if (st.status !== 'ISSUED') {
      notifyToast('발송완료 상태의 거래명세서만 세금계산서 발행으로 연동할 수 있습니다.', 'error');
      return;
    }
    const billingDraft = buildBillingDraftFromStatement(st);
    setTaxModalState({ statement: st, billingDraft });
  };

  const handleTaxInvoiceIssuedFromStatement = async (
    res: PopbillIssueResult,
    draft: PopbillIssueDraft
  ) => {
    if (!taxModalState) return;
    await commitStatementTaxInvoiceLink({
      statement: taxModalState.statement,
      billingDraft: taxModalState.billingDraft,
      issueResult: res,
      writeDate: draft.writeDate,
    });
    await refreshAll();
    setActiveTab('TAX_INVOICED');
    setSelectedStatementId(taxModalState.statement.id);
    notifyToast(res.message || '거래명세서 연동 세금계산서 발행 완료', 'success');
  };

  const handleOpenLinkedTaxInvoiceView = async (st: FlTradeStatement) => {
    const linkedBilling = st.billingId ? billingById.get(st.billingId) : undefined;
    const targetBilling: FlBilling = linkedBilling || {
      ...buildBillingDraftFromStatement(st),
      taxInvoiceMgtKey: st.taxInvoiceMgtKey,
      taxInvoiceNo: st.taxInvoiceNo,
    };
    try {
      await openPopbillInvoicePopup(tenantProfile, targetBilling, 'VIEW_URL');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '팝빌 세금계산서 보기 실패', 'error');
    }
  };

  const tabItems: Array<{ key: StatementTab; label: string; count: number }> = [
    { key: 'UNISSUED', label: '미발송 거래내역', count: filteredUnissuedRows.length },
    { key: 'ISSUED', label: '발송완료 거래내역', count: filteredIssuedStatements.length },
    { key: 'TAX_INVOICED', label: '세금계산서 발행 거래내역', count: filteredTaxInvoicedStatements.length },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-page-gap)' }}>
      <SectionPanel
        title="매출처별 거래명세서 관리"
        manualId="ts-scope"
        rightSlot={
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-gap)', flexWrap: 'wrap' }}>
            {liveStatus && (
              <>
                <StatusBadge
                  label={liveStatus.isTest ? '팝빌 테스트' : '팝빌 실운영'}
                  tone={liveStatus.isTest ? 'warning' : 'success'}
                />
                <StatusBadge
                  label={liveStatus.certRegistered ? '인증서 정상' : '인증서 미등록'}
                  tone={liveStatus.certRegistered ? 'success' : 'danger'}
                />
              </>
            )}
            <button
              type="button"
              onClick={() => {
                openPopbillPortal(tenantProfile, 'PORTAL_URL').catch((err) =>
                  notifyToast(err instanceof Error ? err.message : '팝빌 포털 열기 실패', 'error')
                );
              }}
              style={actionBtnStyle('secondary', true)}
            >
              팝빌 포털
            </button>
            {(filterStartDate || filterEndDate) && (
              <button
                type="button"
                onClick={() => {
                  setFilterStartDate('');
                  setFilterEndDate('');
                }}
                style={actionBtnStyle('secondary', true)}
              >
                전체 기간
              </button>
            )}
            {(filterPartnerId ||
              filterStartDate !== defaultStartDate ||
              filterEndDate !== defaultEndDate ||
              filterKeyword) && (
              <button
                type="button"
                onClick={() => {
                  setFilterPartnerId('');
                  setFilterStartDate(defaultStartDate);
                  setFilterEndDate(defaultEndDate);
                  setFilterKeyword('');
                }}
                style={actionBtnStyle('secondary', true)}
              >
                최근 1개월 초기화
              </button>
            )}
          </div>
        }
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 'var(--space-field-grid-gap)',
            alignItems: 'end',
          }}
        >
          <VerticalField label="매출처" minWidth={0}>
            <SearchableSelect
              value={filterPartnerId}
              options={partnerFilterOptions}
              onChange={(nextId) => {
                setFilterPartnerId(nextId);
                setSelectedFulfillmentIds([]);
              }}
              placeholder="전체 매출처"
              searchPlaceholder="매출처명 · 초성 검색"
              minDropdownWidth={320}
            />
          </VerticalField>
          <VerticalField label="조회 시작일" minWidth={0}>
            <input
              type="date"
              value={filterStartDate}
              onChange={(e) => setFilterStartDate(e.target.value)}
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="조회 종료일" minWidth={0}>
            <input
              type="date"
              value={filterEndDate}
              onChange={(e) => setFilterEndDate(e.target.value)}
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="검색" minWidth={0}>
            <input
              type="text"
              value={filterKeyword}
              onChange={(e) => setFilterKeyword(e.target.value)}
              placeholder="출고번호 · 명세서번호 · 품목명"
              style={controlInputStyle}
            />
          </VerticalField>
        </div>

        <div
          style={{
            marginTop: 'var(--space-stack-gap)',
            paddingTop: 'var(--space-stack-gap)',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-inline-gap)',
            flexWrap: 'wrap',
          }}
        >
          <div role="tablist" aria-label="거래명세서 상태 구분" style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
            {tabItems.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`statement-tab-${tab.key}`}
                  onClick={() => setActiveTab(tab.key)}
                  style={{
                    height: '32px',
                    padding: '0 12px',
                    borderRadius: '6px',
                    border: active ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                    backgroundColor: active ? 'var(--primary)' : 'var(--bg-card)',
                    color: active ? '#ffffff' : 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: active ? 700 : 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>{tab.label}</span>
                  <span style={{ fontSize: '11.5px', opacity: active ? 0.92 : 0.7 }}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {activeTab === 'ISSUED' && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              <input
                type="checkbox"
                checked={showCancelled}
                onChange={(e) => setShowCancelled(e.target.checked)}
              />
              <span>취소 이력 포함</span>
            </label>
          )}
        </div>
      </SectionPanel>

      {activeTab === 'UNISSUED' && (
        <SectionPanel
          title={`미발송 거래내역 · ${filteredUnissuedRows.length}건`}
          manualId="ts-unissued"
          rightSlot={
            canEdit ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-gap)' }}>
                <button
                  type="button"
                  disabled={filteredUnissuedRows.length === 0}
                  onClick={handleSelectAllForVisiblePartner}
                  style={actionBtnStyle('secondary', true)}
                >
                  동일 매출처 일괄 선택
                </button>
                {selectedUnissuedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedFulfillmentIds([])}
                    style={actionBtnStyle('secondary', true)}
                  >
                    선택 해제
                  </button>
                )}
              </div>
            ) : undefined
          }
        >
          <DataGrid
            columns={[
              {
                key: 'select',
                header: '선택',
                width: 54,
                align: 'center',
                render: (r) => {
                  const checked = selectedFulfillmentIds.includes(r.fulfillmentId);
                  const lockedOther = Boolean(selectedPartnerIdLock && selectedPartnerIdLock !== r.partnerId);
                  return (
                    <input
                      type="checkbox"
                      aria-label={`${r.fulfillmentNo} 선택`}
                      checked={checked}
                      disabled={lockedOther || !canEdit}
                      onChange={() => toggleSelectFulfillment(r)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  );
                },
              },
              {
                key: 'effectiveDate',
                header: '출고일',
                width: 102,
                sortable: true,
                sortValue: (r) => r.effectiveDate,
                render: (r) => r.effectiveDate,
              },
              {
                key: 'partnerName',
                header: '매출처',
                width: 165,
                sortable: true,
                sortValue: (r) => r.partnerName,
                render: (r) => <span style={{ fontWeight: 600 }}>{r.partnerName}</span>,
              },
              {
                key: 'fulfillmentNo',
                header: '출고번호',
                width: 120,
                sortable: true,
                sortValue: (r) => r.fulfillmentNo,
                render: (r) => <span style={{ fontWeight: 700 }}>{r.fulfillmentNo}</span>,
              },
              {
                key: 'contractNo',
                header: '계약번호',
                width: 115,
                sortable: true,
                sortValue: (r) => r.contractNo,
                render: (r) => r.contractNo,
              },
              {
                key: 'itemName',
                header: '품목명',
                sortable: true,
                sortValue: (r) => r.itemName,
                render: (r) => `${r.itemName} · ${r.sku}`,
              },
              {
                key: 'qty',
                header: '수량',
                width: 68,
                align: 'right',
                sortable: true,
                sortValue: (r) => r.qty,
                render: (r) => r.qty.toLocaleString('ko-KR'),
              },
              {
                key: 'supplyAmountKrw',
                header: '공급가액',
                width: 118,
                align: 'right',
                sortable: true,
                sortValue: (r) => r.supplyAmountKrw,
                render: (r) => formatMoney(r.supplyAmountKrw, { salesSensitive: true }),
              },
              {
                key: 'totalAmountKrw',
                header: '합계금액',
                width: 122,
                align: 'right',
                sortable: true,
                sortValue: (r) => r.totalAmountKrw,
                render: (r) => (
                  <span style={{ fontWeight: 700 }}>
                    {formatMoney(r.totalAmountKrw, { salesSensitive: true })}
                  </span>
                ),
              },
            ]}
            rows={filteredUnissuedRows}
            rowKey={(r) => r.fulfillmentId}
            onRowClick={(r) => {
              if (canEdit) toggleSelectFulfillment(r);
            }}
            emptyText="미발송 출고 거래내역이 없습니다."
            maxHeight="clamp(280px, calc(100vh - 430px), 600px)"
          />

          <div
            style={{
              marginTop: 'var(--space-stack-gap)',
              paddingTop: 'var(--space-stack-gap)',
              borderTop: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-inline-gap)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '13px', fontWeight: 700 }}>
              <span>
                선택 매출처: {selectedUnissuedRows[0]?.partnerName || '-'}
              </span>
              <span>선택 출고: {selectedUnissuedRows.length}건</span>
              <span>공급가액: {formatMoney(selectedTotals.supply, { salesSensitive: true })}</span>
              <span>부가세: {formatMoney(selectedTotals.vat, { salesSensitive: true })}</span>
              <span style={{ color: 'var(--primary)' }}>
                합계금액: {formatMoney(selectedTotals.total, { salesSensitive: true })}
              </span>
            </div>

            {canEdit && (
              <button
                type="button"
                disabled={selectedUnissuedRows.length === 0 || busy}
                data-testid="open-statement-issue-btn"
                onClick={() => setIssueModalOpen(true)}
                style={actionBtnStyle('primary', false)}
              >
                거래명세서 발행
              </button>
            )}
          </div>
        </SectionPanel>
      )}

      {activeTab !== 'UNISSUED' && (
        <>
          <SectionPanel
            title={
              activeTab === 'ISSUED'
                ? `발송완료 거래내역 · ${filteredIssuedStatements.length}건`
                : `세금계산서 발행 거래내역 · ${filteredTaxInvoicedStatements.length}건`
            }
            manualId="ts-issued"
          >
            <DataGrid
              columns={[
                {
                  key: 'statementNo',
                  header: '명세서번호',
                  width: 135,
                  sortable: true,
                  sortValue: (s) => s.statementNo,
                  render: (s) => <span style={{ fontWeight: 700 }}>{s.statementNo}</span>,
                },
                {
                  key: 'statementDate',
                  header: '발행일',
                  width: 102,
                  sortable: true,
                  sortValue: (s) => s.statementDate,
                  render: (s) => s.statementDate,
                },
                {
                  key: 'partnerName',
                  header: '매출처',
                  width: 170,
                  sortable: true,
                  sortValue: (s) => s.partnerName,
                  render: (s) => <span style={{ fontWeight: 600 }}>{s.partnerName}</span>,
                },
                {
                  key: 'bundleCount',
                  header: '출고건수',
                  width: 82,
                  align: 'right',
                  sortable: true,
                  sortValue: (s) => s.fulfillmentIds.length,
                  render: (s) => `${s.fulfillmentIds.length}건`,
                },
                {
                  key: 'summary',
                  header: '대표 품목',
                  render: (s) => {
                    const first = s.lines[0]?.itemName || '-';
                    return s.lines.length > 1 ? `${first} 외 ${s.lines.length - 1}건` : first;
                  },
                },
                {
                  key: 'supplyAmountKrw',
                  header: '공급가액',
                  width: 118,
                  align: 'right',
                  sortable: true,
                  sortValue: (s) => s.supplyAmountKrw,
                  render: (s) => formatMoney(s.supplyAmountKrw, { salesSensitive: true }),
                },
                {
                  key: 'totalAmountKrw',
                  header: '합계금액',
                  width: 122,
                  align: 'right',
                  sortable: true,
                  sortValue: (s) => s.totalAmountKrw,
                  render: (s) => (
                    <span style={{ fontWeight: 700 }}>
                      {formatMoney(s.totalAmountKrw, { salesSensitive: true })}
                    </span>
                  ),
                },
                ...(activeTab === 'TAX_INVOICED'
                  ? [
                      {
                        key: 'taxInvoiceNo',
                        header: '세금계산서 번호',
                        width: 175,
                        render: (s: FlTradeStatement) => s.taxInvoiceNo || s.taxInvoiceMgtKey || '-',
                      },
                    ]
                  : []),
                {
                  key: 'status',
                  header: '상태',
                  width: 115,
                  align: 'center',
                  render: (s) => {
                    if (s.status === 'CANCELLED') {
                      return <StatusBadge label="발행취소" tone="danger" />;
                    }
                    if (s.status === 'TAX_INVOICED') {
                      const st = formatPopbillStatusLabel(s.taxInvoiceStatus);
                      return <StatusBadge label={st.label} tone={st.tone} />;
                    }
                    return <StatusBadge label="발송완료" tone="info" />;
                  },
                },
              ]}
              rows={currentStatementList}
              rowKey={(s) => s.id}
              selectedRowId={activeStatement?.id || null}
              onRowClick={(s) => setSelectedStatementId(s.id)}
              emptyText={
                activeTab === 'ISSUED'
                  ? '발송완료된 거래명세서가 없습니다.'
                  : '세금계산서 발행 완료된 거래명세서가 없습니다.'
              }
              maxHeight="clamp(220px, calc(100vh - 500px), 440px)"
            />
          </SectionPanel>

          {activeStatement && (
            <SectionPanel
              title={`선택 거래명세서 · ${activeStatement.statementNo} · ${activeStatement.partnerName}`}
              rightSlot={
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-gap)', flexWrap: 'wrap' }}>
                  {activeStatement.status !== 'CANCELLED' && (
                    <DocumentActionBar
                      docLabel="거래명세서"
                      defaultEmail={
                        activeStatement.popbillReceiverEmail ||
                        partnerById.get(activeStatement.partnerId)?.taxEmail ||
                        partnerById.get(activeStatement.partnerId)?.email ||
                        ''
                      }
                      defaultSubject={`[${tenantProfile.corporateName}] ${activeStatement.statementNo} 거래명세서 송부`}
                      defaultBody={`${activeStatement.partnerName} 귀중\n\n출고 거래명세서(${activeStatement.statementNo}, ${activeStatement.fulfillmentIds.length}건 묶음)를 첨부하여 송부드립니다.\n총 합계금액: ${activeStatement.totalAmountKrw.toLocaleString('ko-KR')}원`}
                      onGenerate={() =>
                        generateTransactionStatementExcel({
                          billing: buildBillingDraftFromStatement(activeStatement),
                          partner: partnerById.get(activeStatement.partnerId),
                          tenant: tenantProfile,
                          templates: datasets.documentTemplates,
                        })
                      }
                      onEmailSent={async (toEmail) => {
                        await recordTradeStatementEmailSent(activeStatement.id, toEmail);
                        await refreshAll();
                      }}
                    />
                  )}
                  {canEdit && activeStatement.status === 'ISSUED' && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCancelStatement(activeStatement)}
                        style={actionBtnStyle('danger', true)}
                      >
                        발행 취소
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        data-testid="statement-to-taxinvoice-btn"
                        onClick={() => handleOpenTaxInvoiceModal(activeStatement)}
                        style={actionBtnStyle('primary', true)}
                      >
                        팝빌 세금계산서 발행
                      </button>
                    </>
                  )}
                  {activeStatement.status === 'TAX_INVOICED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleOpenLinkedTaxInvoiceView(activeStatement)}
                        style={actionBtnStyle('secondary', true)}
                      >
                        세금계산서 보기
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateTo('ar_billing_collection')}
                        style={actionBtnStyle('primary', true)}
                      >
                        청구 수납 이동
                      </button>
                    </>
                  )}
                </div>
              }
            >
              <div
                style={{
                  display: 'flex',
                  gap: '16px',
                  flexWrap: 'wrap',
                  fontSize: '12.5px',
                  marginBottom: 'var(--space-stack-gap)',
                }}
              >
                <span>발행일: {activeStatement.statementDate}</span>
                <span>발송 방식: 테넌트 양식 · 에이전트</span>
                <span>수신 이메일: {activeStatement.popbillReceiverEmail || '-'}</span>
                {activeStatement.taxInvoiceNo && (
                  <span style={{ fontWeight: 700, color: 'var(--primary)' }}>
                    세금계산서 번호: {activeStatement.taxInvoiceNo}
                  </span>
                )}
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-header)', borderBottom: '1px solid var(--border-color)' }}>
                      <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>출고일</th>
                      <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>출고번호</th>
                      <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>계약번호</th>
                      <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>품목명</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>수량</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>단가</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>공급가액</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>합계금액</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeStatement.lines.map((line) => (
                      <tr
                        key={line.fulfillmentId}
                        style={{ borderBottom: '1px solid var(--table-row-border)' }}
                      >
                        <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>{line.effectiveDate}</td>
                        <td style={{ padding: '5px 8px', whiteSpace: 'nowrap', fontWeight: 600 }}>
                          {line.fulfillmentNo}
                        </td>
                        <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>{line.contractNo}</td>
                        <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>
                          {line.itemName} · {line.sku}
                        </td>
                        <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {line.qty.toLocaleString('ko-KR')}
                        </td>
                        <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {formatMoney(line.unitPriceKrw, { salesSensitive: true })}
                        </td>
                        <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {formatMoney(line.supplyAmountKrw, { salesSensitive: true })}
                        </td>
                        <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {formatMoney(line.totalAmountKrw, { salesSensitive: true })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionPanel>
          )}
        </>
      )}

      <PopbillStatementIssueModal
        open={issueModalOpen}
        onClose={() => setIssueModalOpen(false)}
        selectedRows={selectedUnissuedRows}
        partner={selectedUnissuedRows[0] ? partnerById.get(selectedUnissuedRows[0].partnerId) : undefined}
        tenant={tenantProfile}
        templates={datasets.documentTemplates}
        agentOnline={agentOnline}
        actorName={currentUser?.name || '담당자'}
        onIssued={async (statement, openedAgent) => {
          setSelectedFulfillmentIds([]);
          await refreshAll();
          setActiveTab('ISSUED');
          setSelectedStatementId(statement.id);
          notifyToast(
            openedAgent
              ? `[${statement.statementNo}] 거래명세서 발행 및 에이전트 편집 열기 완료`
              : `[${statement.statementNo}] 거래명세서 발행 완료`,
            'success'
          );
        }}
      />

      <PopbillTaxInvoiceModal
        open={Boolean(taxModalState)}
        onClose={() => setTaxModalState(null)}
        billing={taxModalState?.billingDraft || null}
        partner={taxModalState ? partnerById.get(taxModalState.statement.partnerId) : undefined}
        tenant={tenantProfile}
        liveStatus={liveStatus}
        attachStatementMgtKey={taxModalState?.statement.popbillMgtKey || undefined}
        skipBillingUpdate
        onIssued={handleTaxInvoiceIssuedFromStatement}
      />
    </div>
  );
};

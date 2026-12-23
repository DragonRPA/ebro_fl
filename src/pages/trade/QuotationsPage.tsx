import React, { useMemo, useState } from 'react';
import { useAppShell } from '../../core/AppShellContext';
import { DEFAULT_TENANT_ID, camelToSnakeRow, execDbMutation, flSupabase, newId } from '../../core/supabase';
import { addDaysIso, todayIso } from '../../services/domainMath';
import { allocateNextContractNo } from '../../services/domainProcurementLeaseEngine';
import { generateQuotationExcel } from '../../services/documentService';
import { DocumentActionBar } from '../../components/DocumentActionBar';
import {
  SearchableSelect,
  toItemMasterSelectOptions,
  toPartnerSelectOptions,
} from '../../components/SearchableSelect';
import {
  CommaNumberInput,
  DataGrid,
  SectionPanel,
  StatusBadge,
  VerticalField,
  actionBtnStyle,
  controlInputStyle,
} from '../../components/UiPrimitives';
import {
  QUOTATION_STATUS_KO_LABELS,
  cycleToMonthOffset,
  filterItemMastersForTenant,
  filterPartnersForTenant,
  formatKoStatus,
  koStatusTone,
  resolvePartnerPaymentDefaults,
  selectCustomerPartners,
  type FlContract,
  type FlContractLine,
  type FlQuotation,
  type ItemCategory,
  type QuotationLine,
} from '../../types/domain';

const ITEM_CATEGORY_FILTER_TABS: Array<{ key: 'ALL' | ItemCategory; label: string }> = [
  { key: 'ALL', label: '전체' },
  { key: '완제품', label: '완제품' },
  { key: '부품', label: '부품' },
  { key: '소모품', label: '소모품' },
  { key: '공구', label: '공구' },
];

export const QuotationsPage: React.FC = () => {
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
  } = useAppShell();
  const canEdit = canEditPage('quotations');
  const today = todayIso();

  const tenantPartners = useMemo(
    () => filterPartnersForTenant(datasets.partners, isRentalEnabled),
    [datasets.partners, isRentalEnabled]
  );

  const customers = useMemo(
    () => selectCustomerPartners(tenantPartners),
    [tenantPartners]
  );

  const tenantItems = useMemo(
    () => filterItemMastersForTenant(datasets.itemMasters, isRentalEnabled),
    [datasets.itemMasters, isRentalEnabled]
  );

  const [quoteDomain, setQuoteDomain] = useState<'TRADE' | 'RENTAL'>('TRADE');
  const effectiveQuoteDomain: 'TRADE' | 'RENTAL' = isRentalEnabled ? quoteDomain : 'TRADE';
  const domainItems = useMemo(() => {
    const matched = tenantItems.filter(
      (it) => it.itemDomain === effectiveQuoteDomain || it.itemDomain === 'BOTH'
    );
    return matched.length > 0 ? matched : tenantItems;
  }, [effectiveQuoteDomain, tenantItems]);

  const [partnerId, setPartnerId] = useState(customers[0]?.id || '');
  const [quoteDate, setQuoteDate] = useState(today);
  const [validUntil, setValidUntil] = useState(addDaysIso(today, 30));
  const [rentalMonths, setRentalMonths] = useState(12);
  const [itemCategoryFilter, setItemCategoryFilter] = useState<'ALL' | ItemCategory>('ALL');
  const [itemId, setItemId] = useState(domainItems[0]?.id || '');
  const [qty, setQty] = useState(1);
  const [unitPriceKrw, setUnitPriceKrw] = useState<number>(
    domainItems[0]?.retailPriceKrw || 0
  );
  const [includeInstallLabor, setIncludeInstallLabor] = useState(false);
  const [memo, setMemo] = useState('');
  const [draftLines, setDraftLines] = useState<QuotationLine[]>([]);

  const categoryCounts = useMemo(() => {
    const counts: Record<'ALL' | ItemCategory, number> = {
      ALL: domainItems.length,
      완제품: 0,
      부품: 0,
      소모품: 0,
      공구: 0,
    };
    for (const it of domainItems) {
      if (it.itemCategory in counts) {
        counts[it.itemCategory] += 1;
      }
    }
    return counts;
  }, [domainItems]);

  const categoryFilteredItems = useMemo(
    () =>
      itemCategoryFilter === 'ALL'
        ? domainItems
        : domainItems.filter((it) => it.itemCategory === itemCategoryFilter),
    [domainItems, itemCategoryFilter]
  );

  const itemSelectOptions = useMemo(
    () => toItemMasterSelectOptions(categoryFilteredItems),
    [categoryFilteredItems]
  );

  const activeItemId = useMemo(() => {
    if (categoryFilteredItems.some((x) => x.id === itemId)) return itemId;
    return categoryFilteredItems[0]?.id || '';
  }, [categoryFilteredItems, itemId]);

  const selectedMasterItem = useMemo(
    () => categoryFilteredItems.find((x) => x.id === activeItemId) || null,
    [activeItemId, categoryFilteredItems]
  );

  const hasFinishedGoodsInDraft = useMemo(
    () => draftLines.some((l) => !l.isLaborLine && l.itemCategory === '완제품'),
    [draftLines]
  );

  const syncLaborLine = (nextLines: QuotationLine[]): QuotationLine[] => {
    const productLines = nextLines.filter((l) => !l.isLaborLine);
    const totalLabor = productLines.reduce((sum, l) => {
      if (!l.includeInstallLabor) return sum;
      return sum + Math.round(Number(l.laborUnitCostKrw || 0) * Math.max(1, Number(l.qty || 1)));
    }, 0);
    if (totalLabor <= 0) return productLines;
    const laborTargets = productLines
      .filter((l) => l.includeInstallLabor && Number(l.laborUnitCostKrw || 0) > 0)
      .map((l) => `${l.itemName} ${l.qty}건`)
      .join(', ');
    const laborLine: QuotationLine = {
      itemId: 'LABOR-INSTALL',
      sku: 'LABOR-INSTALL',
      itemName: '장착 공임',
      itemCategory: '부품',
      managementType: 'LOT',
      qty: 1,
      unitPriceKrw: totalLabor,
      supplyAmountKrw: totalLabor,
      optionSummary: laborTargets || '부품 장착 공임',
      isLaborLine: true,
    };
    return [...productLines, laborLine];
  };
  const visibleQuotations = useMemo(
    () =>
      isRentalEnabled
        ? datasets.quotations
        : datasets.quotations.filter((q) => q.quoteDomain !== 'RENTAL'),
    [datasets.quotations, isRentalEnabled]
  );
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(
    visibleQuotations[0]?.id || null
  );
  const [busy, setBusy] = useState(false);
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');
  const [filterDomain, setFilterDomain] = useState('');
  const [filterPartnerId, setFilterPartnerId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterKeyword, setFilterKeyword] = useState('');

  const effectiveFilterDomain = isRentalEnabled ? filterDomain : '';

  const quotePartnerFilterOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const q of visibleQuotations) {
      if (q.partnerId && !seen.has(q.partnerId)) {
        seen.set(q.partnerId, q.partnerName);
      }
    }
    return [
      { value: '', label: '전체 거래처' },
      ...[...seen.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], 'ko'))
        .map(([value, label]) => ({ value, label })),
    ];
  }, [visibleQuotations]);

  const filteredQuotations = useMemo(() => {
    const kw = filterKeyword.trim().toLowerCase();
    return visibleQuotations
      .filter((q) => {
        if (filterStartDate && q.quoteDate < filterStartDate) return false;
        if (filterEndDate && q.quoteDate > filterEndDate) return false;
        if (effectiveFilterDomain && q.quoteDomain !== effectiveFilterDomain) return false;
        if (filterPartnerId && q.partnerId !== filterPartnerId) return false;
        if (filterStatus && q.status !== filterStatus) return false;
        if (kw) {
          const text = `${q.quoteNo} ${q.partnerName} ${q.memo || ''}`.toLowerCase();
          if (!text.includes(kw)) return false;
        }
        return true;
      })
      .sort((a, b) => b.quoteDate.localeCompare(a.quoteDate));
  }, [
    effectiveFilterDomain,
    filterEndDate,
    filterKeyword,
    filterPartnerId,
    filterStartDate,
    filterStatus,
    visibleQuotations,
  ]);

  const handleSelectItem = (
    nextId: string,
    nextDomain: 'TRADE' | 'RENTAL' = effectiveQuoteDomain
  ) => {
    setItemId(nextId);
    const it = datasets.itemMasters.find((x) => x.id === nextId);
    if (it) {
      setUnitPriceKrw(
        nextDomain === 'RENTAL' ? it.standardMonthlyRentalKrw : it.retailPriceKrw
      );
      const isPartWithLabor = it.itemCategory === '부품' && Number(it.standardLaborCostKrw || 0) > 0;
      setIncludeInstallLabor(isPartWithLabor && hasFinishedGoodsInDraft);
    } else {
      setUnitPriceKrw(0);
      setIncludeInstallLabor(false);
    }
  };

  const handleSelectItemCategory = (nextCat: 'ALL' | ItemCategory) => {
    setItemCategoryFilter(nextCat);
    const nextPool =
      nextCat === 'ALL'
        ? domainItems
        : domainItems.filter((it) => it.itemCategory === nextCat);
    if (nextPool.some((it) => it.id === itemId)) return;
    handleSelectItem(nextPool[0]?.id || '');
  };

  const addLine = () => {
    const it = selectedMasterItem;
    if (!it) {
      notifyToast('추가할 품목을 선택해 주세요.', 'error');
      return;
    }
    const lineQty = Math.max(1, Number(qty || 1));
    const supply = Math.round(lineQty * Number(unitPriceKrw || 0));
    const laborUnit = it.itemCategory === '부품' ? Math.round(Number(it.standardLaborCostKrw || 0)) : 0;
    const applyLabor = it.itemCategory === '부품' && laborUnit > 0 && includeInstallLabor;
    setDraftLines((prev) =>
      syncLaborLine([
        ...prev,
        {
          itemId: it.id,
          sku: it.sku,
          itemName: it.name,
          itemCategory: it.itemCategory,
          managementType: it.managementType,
          qty: lineQty,
          unitPriceKrw: Math.round(Number(unitPriceKrw || 0)),
          supplyAmountKrw: supply,
          optionSummary: it.specSummary || undefined,
          includeInstallLabor: applyLabor,
          laborUnitCostKrw: laborUnit,
        },
      ])
    );
  };

  const toggleDraftLineLabor = (idx: number) => {
    setDraftLines((prev) =>
      syncLaborLine(
        prev.map((l, i) =>
          i === idx ? { ...l, includeInstallLabor: !l.includeInstallLabor } : l
        )
      )
    );
  };

  const updateLaborLineAmount = (nextAmount: number) => {
    const amt = Math.max(0, Math.round(Number(nextAmount || 0)));
    setDraftLines((prev) =>
      prev.map((l) =>
        l.isLaborLine ? { ...l, unitPriceKrw: amt, supplyAmountKrw: amt } : l
      )
    );
  };

  const removeDraftLine = (idx: number) => {
    setDraftLines((prev) => {
      const target = prev[idx];
      const next = prev.filter((_, i) => i !== idx);
      return target?.isLaborLine ? next : syncLaborLine(next);
    });
  };

  const handleSaveQuote = async () => {
    const partner = customers.find((c) => c.id === (partnerId || customers[0]?.id));
    if (!partner) {
      notifyToast('거래처를 선택해 주세요.', 'error');
      return;
    }
    const useLines =
      draftLines.length > 0
        ? draftLines
        : (() => {
            const it = selectedMasterItem;
            if (!it) return [];
            const lineQty = Math.max(1, qty);
            const supply = Math.round(lineQty * Number(unitPriceKrw || 0));
            const laborUnit =
              it.itemCategory === '부품' ? Math.round(Number(it.standardLaborCostKrw || 0)) : 0;
            const applyLabor = it.itemCategory === '부품' && laborUnit > 0 && includeInstallLabor;
            return syncLaborLine([
              {
                itemId: it.id,
                sku: it.sku,
                itemName: it.name,
                itemCategory: it.itemCategory,
                managementType: it.managementType,
                qty: lineQty,
                unitPriceKrw: Math.round(unitPriceKrw),
                supplyAmountKrw: supply,
                optionSummary: it.specSummary || undefined,
                includeInstallLabor: applyLabor,
                laborUnitCostKrw: laborUnit,
              },
            ]);
          })();
    if (useLines.length === 0) {
      notifyToast('품목을 추가해 주세요.', 'error');
      return;
    }

    const supply = useLines.reduce((s, l) => s + l.supplyAmountKrw, 0);
    const vat = Math.round(supply * 0.1);
    const id = newId('QT');
    const rec: FlQuotation = {
      id,
      tenantId: DEFAULT_TENANT_ID,
      quoteNo: id,
      quoteDomain: effectiveQuoteDomain,
      partnerId: partner.id,
      partnerName: partner.name,
      salespersonId: currentUser?.id || 'USR_ADMIN',
      salespersonName: currentUser?.name || '담당자',
      quoteDate,
      validUntil,
      rentalMonths: effectiveQuoteDomain === 'RENTAL' ? Math.max(1, rentalMonths) : 1,
      supplyAmountKrw: supply,
      vatAmountKrw: vat,
      totalAmountKrw: supply + vat,
      lines: useLines,
      status: 'DRAFT',
      memo: memo.trim() || null,
    };
    setBusy(true);
    try {
      await execDbMutation('견적 등록', () =>
        flSupabase.from('quotations').insert(camelToSnakeRow({ ...rec }))
      );
      setDraftLines([]);
      setSelectedQuoteId(id);
      await refreshAll();
      notifyToast('견적서 등록 완료', 'success');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '견적 저장 실패', 'error');
    } finally {
      setBusy(false);
    }
  };

  const selectedQuote = useMemo(
    () =>
      visibleQuotations.find((q) => q.id === selectedQuoteId) ||
      visibleQuotations[0] ||
      null,
    [selectedQuoteId, visibleQuotations]
  );

  const selectedPartner = useMemo(
    () =>
      selectedQuote
        ? datasets.partners.find((p) => p.id === selectedQuote.partnerId)
        : undefined,
    [datasets.partners, selectedQuote]
  );

  const handleConvertToContract = async (qt: FlQuotation) => {
    if (!isRentalEnabled && qt.quoteDomain === 'RENTAL') {
      notifyToast('렌탈 영업을 영위하지 않는 테넌트에서는 실행할 수 없는 작업입니다.', 'error');
      return;
    }
    if (qt.status === 'CONVERTED') {
      notifyToast('이미 계약으로 전환된 견적서입니다.', 'error');
      return;
    }
    const partner = datasets.partners.find((p) => p.id === qt.partnerId);
    const partnerDefaults = resolvePartnerPaymentDefaults(partner);
    setBusy(true);
    try {
      const ctrId = newId('CTR');
      const endDt =
        qt.quoteDomain === 'RENTAL'
          ? addDaysIso(today, Math.max(30, qt.rentalMonths * 30))
          : addDaysIso(today, 14);
      const monthly =
        qt.quoteDomain === 'RENTAL'
          ? qt.lines.reduce((s, l) => s + l.supplyAmountKrw, 0)
          : 0;

      const contractNo = await allocateNextContractNo(qt.quoteDomain, today);
      const ctr: FlContract = {
        id: ctrId,
        tenantId: DEFAULT_TENANT_ID,
        contractNo,
        contractDomain: qt.quoteDomain,
        quotationId: qt.id,
        partnerId: qt.partnerId,
        partnerName: qt.partnerName,
        salespersonId: qt.salespersonId,
        salespersonName: qt.salespersonName,
        contractDate: today,
        startDate: today,
        endDate: endDt,
        closingDay: partnerDefaults.closingDay,
        paymentCycle: partnerDefaults.paymentCycle,
        paymentDueDay: partnerDefaults.paymentDueDay,
        paymentMonthOffset: cycleToMonthOffset(partnerDefaults.paymentCycle),
        paymentMethod: partnerDefaults.paymentMethod,
        supplyAmountKrw: qt.supplyAmountKrw,
        vatAmountKrw: qt.vatAmountKrw,
        totalAmountKrw: qt.totalAmountKrw,
        monthlyRentalKrw: monthly,
        dailyRentalKrw: Math.round(monthly / 30),
        status: 'DRAFT',
        specialTerms: qt.memo || null,
      };
      await execDbMutation('계약 전환 생성', () =>
        flSupabase.from('contracts').insert(camelToSnakeRow({ ...ctr }))
      );

      let lineSeq = 1;
      for (let i = 0; i < qt.lines.length; i++) {
        const l = qt.lines[i];
        const isSplitRentalSerial =
          qt.quoteDomain === 'RENTAL' &&
          (l.managementType || 'SERIAL') === 'SERIAL' &&
          l.qty > 1;
        const unitCount = isSplitRentalSerial ? Math.max(1, Math.round(l.qty)) : 1;
        for (let k = 0; k < unitCount; k++) {
          const lineQty = isSplitRentalSerial ? 1 : l.qty;
          const lineSupply = isSplitRentalSerial ? Math.round(l.unitPriceKrw) : l.supplyAmountKrw;
          const vat = Math.round(lineSupply * 0.1);
          const lineRec: FlContractLine = {
            id: newId('CL'),
            tenantId: DEFAULT_TENANT_ID,
            contractId: ctrId,
            lineNo: lineSeq++,
            itemId: l.itemId,
            sku: l.sku,
            itemName: l.itemName,
            itemCategory: l.itemCategory || '완제품',
            managementType: l.managementType || 'SERIAL',
            quantity: lineQty,
            fulfilledQty: 0,
            unitPriceKrw: l.unitPriceKrw,
            supplyAmountKrw: lineSupply,
            vatAmountKrw: vat,
            totalAmountKrw: lineSupply + vat,
            optionSummary: l.optionSummary || null,
            lineStatus: 'ACTIVE',
            effectiveStartDate: today,
            effectiveEndDate: endDt,
          };
          await execDbMutation('계약 품목 생성', () =>
            flSupabase.from('contract_lines').insert(camelToSnakeRow({ ...lineRec }))
          );
        }
      }

      await execDbMutation('견적 전환상태 갱신', () =>
        flSupabase
          .from('quotations')
          .update(
            camelToSnakeRow({
              status: 'CONVERTED',
              convertedContractId: ctrId,
              updatedAt: new Date().toISOString(),
            })
          )
          .eq('id', qt.id)
      );

      await refreshAll();
      notifyToast('계약서 전환 완료', 'success');
      navigateTo(qt.quoteDomain === 'RENTAL' ? 'rental_contracts' : 'trade_contracts');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : '계약 전환 실패', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-page-gap)' }}>
      {canEdit && (
        <SectionPanel
          title="신규 견적 작성"
          manualId="qt-create"
          rightSlot={
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveQuote}
              style={actionBtnStyle('primary', true)}
            >
              견적 저장
            </button>
          }
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 'var(--space-field-grid-gap)' }}>
            {isRentalEnabled && (
              <VerticalField label="견적 구분" required>
                <select
                  value={effectiveQuoteDomain}
                  onChange={(e) => {
                    const next = e.target.value as 'TRADE' | 'RENTAL';
                    setQuoteDomain(next);
                    const nextItems = tenantItems.filter(
                      (it) => it.itemDomain === next || it.itemDomain === 'BOTH'
                    );
                    const nextDomainPool = nextItems.length > 0 ? nextItems : tenantItems;
                    const nextCategoryPool =
                      itemCategoryFilter === 'ALL'
                        ? nextDomainPool
                        : nextDomainPool.filter((it) => it.itemCategory === itemCategoryFilter);
                    const candidate =
                      nextCategoryPool.find((it) => it.id === itemId) || nextCategoryPool[0];
                    handleSelectItem(candidate?.id || '', next);
                  }}
                  style={controlInputStyle}
                >
                  <option value="TRADE">유통 판매</option>
                  <option value="RENTAL">렌탈 임대</option>
                </select>
              </VerticalField>
            )}
            <VerticalField label="거래처" required>
              <SearchableSelect
                value={partnerId || customers[0]?.id || ''}
                options={toPartnerSelectOptions(customers)}
                onChange={(nextId) => setPartnerId(nextId)}
                placeholder="거래처 선택"
                searchPlaceholder="거래처명 · 초성 · 사업자번호 검색"
                minDropdownWidth={280}
              />
            </VerticalField>
            <VerticalField label="견적일자" required>
              <input
                type="date"
                value={quoteDate}
                onChange={(e) => setQuoteDate(e.target.value)}
                style={controlInputStyle}
              />
            </VerticalField>
            <VerticalField label="유효기한" required>
              <input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                style={controlInputStyle}
              />
            </VerticalField>
            {isRentalEnabled && effectiveQuoteDomain === 'RENTAL' && (
              <VerticalField label="임대 개월수">
                <CommaNumberInput
                  min={1}
                  value={rentalMonths}
                  onChange={setRentalMonths}
                />
              </VerticalField>
            )}
            <VerticalField label="특이사항">
              <input
                type="text"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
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
              flexDirection: 'column',
              gap: 'var(--space-inline-gap)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                제품 유형
              </span>
              <div
                role="tablist"
                aria-label="제품 유형 구분"
                style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}
              >
                {ITEM_CATEGORY_FILTER_TABS.map((tab) => {
                  const active = itemCategoryFilter === tab.key;
                  const count = categoryCounts[tab.key];
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`quote-item-cat-${tab.key}`}
                      onClick={() => handleSelectItemCategory(tab.key)}
                      style={{
                        height: '28px',
                        padding: '0 10px',
                        borderRadius: '6px',
                        border: active
                          ? '1px solid var(--primary)'
                          : '1px solid var(--border-color)',
                        backgroundColor: active ? 'var(--primary)' : 'var(--bg-card)',
                        color: active ? '#ffffff' : 'var(--text-main)',
                        fontSize: '12px',
                        fontWeight: active ? 700 : 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      <span>{tab.label}</span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          opacity: active ? 0.9 : 0.65,
                        }}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-end',
                gap: 'var(--space-field-grid-gap)',
              }}
            >
              <div style={{ flex: '1 1 360px', minWidth: '260px' }}>
                <VerticalField
                  label={
                    itemCategoryFilter === 'ALL'
                      ? '품목'
                      : `품목 · ${itemCategoryFilter}`
                  }
                  minWidth={0}
                >
                  <SearchableSelect
                    value={activeItemId}
                    options={itemSelectOptions}
                    onChange={(nextId) => handleSelectItem(nextId)}
                    placeholder={
                      categoryFilteredItems.length > 0 ? '품목 선택' : '해당 유형 품목 없음'
                    }
                    searchPlaceholder="품명 · 초성 · 품번 · 규격 검색"
                    emptyText="해당 유형에 일치하는 품목이 없습니다."
                    disabled={categoryFilteredItems.length === 0}
                    dataTestId="quote-item-select"
                    minDropdownWidth={440}
                  />
                </VerticalField>
              </div>
              <div style={{ width: '96px', flexShrink: 0 }}>
                <VerticalField label="수량" minWidth={0}>
                  <CommaNumberInput min={1} value={qty} onChange={setQty} />
                </VerticalField>
              </div>
              <div style={{ width: '148px', flexShrink: 0 }}>
                <VerticalField
                  label={effectiveQuoteDomain === 'RENTAL' ? '월 임대단가' : '판매단가'}
                  minWidth={0}
                >
                  <CommaNumberInput
                    disabled={Boolean(currentUser?.maskSalesPrice)}
                    value={currentUser?.maskSalesPrice ? 0 : unitPriceKrw}
                    onChange={setUnitPriceKrw}
                  />
                </VerticalField>
              </div>
              {selectedMasterItem?.itemCategory === '부품' && (
                <div style={{ flexShrink: 0 }}>
                  <VerticalField label="장착 공임 포함" minWidth={145}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        height: 'var(--space-control-h)',
                        padding: '0 var(--space-control-pad-x)',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-card)',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        color: 'var(--text-main)',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={includeInstallLabor}
                        onChange={(e) => setIncludeInstallLabor(e.target.checked)}
                      />
                      <span>
                        공임 {formatMoney(Number(selectedMasterItem.standardLaborCostKrw || 0))}
                      </span>
                    </label>
                  </VerticalField>
                </div>
              )}
              <div style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  disabled={!selectedMasterItem}
                  onClick={addLine}
                  data-testid="quote-add-line-btn"
                  style={{
                    ...actionBtnStyle('secondary', false),
                    height: 'var(--space-control-h)',
                    padding: '0 14px',
                  }}
                >
                  품목 추가
                </button>
              </div>
            </div>
          </div>

          {draftLines.length > 0 && (
            <div style={{ marginTop: 'var(--space-stack-gap)', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-header)', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>구분</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>품목명</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>수량</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>단가</th>
                    <th style={{ padding: '6px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>장착 공임</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>공급가액</th>
                    <th style={{ padding: '6px 8px', textAlign: 'center', whiteSpace: 'nowrap', width: '64px' }}>삭제</th>
                  </tr>
                </thead>
                <tbody>
                  {draftLines.map((l, idx) => (
                    <tr
                      key={`${l.itemId}-${idx}`}
                      style={{
                        borderBottom: '1px solid var(--table-row-border)',
                        backgroundColor: l.isLaborLine ? 'var(--primary-light)' : 'transparent',
                      }}
                    >
                      <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>
                        <StatusBadge
                          label={l.isLaborLine ? '공임' : l.itemCategory || '품목'}
                          tone={l.isLaborLine ? 'primary' : 'neutral'}
                        />
                      </td>
                      <td style={{ padding: '5px 8px', whiteSpace: 'nowrap', fontWeight: l.isLaborLine ? 700 : 500 }}>
                        {l.itemName}
                        {l.isLaborLine && l.optionSummary ? ` · ${l.optionSummary}` : ''}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {l.qty.toLocaleString('ko-KR')}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {l.isLaborLine ? (
                          <div style={{ display: 'inline-block', width: '130px' }}>
                            <CommaNumberInput
                              min={0}
                              value={l.unitPriceKrw}
                              onChange={updateLaborLineAmount}
                            />
                          </div>
                        ) : (
                          formatMoney(l.unitPriceKrw)
                        )}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {!l.isLaborLine && l.itemCategory === '부품' && Number(l.laborUnitCostKrw || 0) > 0 ? (
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={Boolean(l.includeInstallLabor)}
                              onChange={() => toggleDraftLineLabor(idx)}
                            />
                            <span>{formatMoney(Number(l.laborUnitCostKrw || 0))}</span>
                          </label>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {formatMoney(l.supplyAmountKrw)}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          onClick={() => removeDraftLine(idx)}
                          style={actionBtnStyle('danger', true)}
                        >
                          삭제
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '16px',
                  marginTop: '6px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: 'var(--text-main)',
                }}
              >
                <span>
                  공급가액 {formatMoney(draftLines.reduce((s, l) => s + l.supplyAmountKrw, 0))}
                </span>
                <span>
                  부가세 {formatMoney(Math.round(draftLines.reduce((s, l) => s + l.supplyAmountKrw, 0) * 0.1))}
                </span>
                <span style={{ color: 'var(--primary)' }}>
                  합계금액{' '}
                  {formatMoney(
                    draftLines.reduce((s, l) => s + l.supplyAmountKrw, 0) +
                      Math.round(draftLines.reduce((s, l) => s + l.supplyAmountKrw, 0) * 0.1)
                  )}
                </span>
              </div>
            </div>
          )}
        </SectionPanel>
      )}

      {selectedQuote && (
        <SectionPanel
          title={`선택 견적 · ${selectedQuote.quoteNo} · ${selectedQuote.partnerName}`}
          rightSlot={
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-gap)', flexWrap: 'wrap' }}>
              <DocumentActionBar
                manualId="qt-docs"
                docLabel={
                  !isRentalEnabled
                    ? '유통 견적서'
                    : selectedQuote.quoteDomain === 'TRADE'
                      ? '유통 견적서'
                      : '렌탈 견적서'
                }
                defaultEmail={selectedPartner?.email || selectedPartner?.taxEmail || ''}
                defaultSubject={`[${tenantProfile.corporateName}] ${selectedQuote.quoteNo} 견적서 송부`}
                defaultBody={
                  isRentalEnabled
                    ? `${selectedQuote.partnerName} 귀중\n\n요청하신 ${selectedQuote.quoteDomain === 'TRADE' ? '유통' : '렌탈'} 견적서를 첨부하여 송부드립니다.\n총 합계금액: ${selectedQuote.totalAmountKrw.toLocaleString('ko-KR')}원`
                    : `${selectedQuote.partnerName} 귀중\n\n요청하신 유통 견적서를 첨부하여 송부드립니다.\n총 합계금액: ${selectedQuote.totalAmountKrw.toLocaleString('ko-KR')}원`
                }
                onGenerate={() =>
                  generateQuotationExcel({
                    quotation: selectedQuote,
                    partner: selectedPartner,
                    tenant: tenantProfile,
                    templates: datasets.documentTemplates,
                  })
                }
              />
              {canEdit && selectedQuote.status !== 'CONVERTED' && (
                <button
                  type="button"
                  data-manual-id="qt-convert"
                  disabled={busy}
                  onClick={() => handleConvertToContract(selectedQuote)}
                  style={actionBtnStyle('success', true)}
                >
                  계약 전환
                </button>
              )}
            </div>
          }
        >
          <div style={{ display: 'flex', gap: 'var(--space-conservation-gap)', flexWrap: 'wrap', fontSize: '13px' }}>
            {isRentalEnabled && <span>구분: {selectedQuote.quoteDomain === 'TRADE' ? '유통' : '렌탈'}</span>}
            <span>견적일자: {selectedQuote.quoteDate}</span>
            <span>공급가액: {formatMoney(selectedQuote.supplyAmountKrw, { salesSensitive: true })}</span>
            <span>합계금액: {formatMoney(selectedQuote.totalAmountKrw, { salesSensitive: true })}</span>
            <span>상태: {QUOTATION_STATUS_KO_LABELS[selectedQuote.status] || formatKoStatus(selectedQuote.status)}</span>
          </div>
        </SectionPanel>
      )}

      <SectionPanel
        title={`견적 원장 · ${filteredQuotations.length}건`}
        rightSlot={
          (filterStartDate || filterEndDate || filterDomain || filterPartnerId || filterStatus || filterKeyword) ? (
            <button
              type="button"
              onClick={() => {
                setFilterStartDate('');
                setFilterEndDate('');
                setFilterDomain('');
                setFilterPartnerId('');
                setFilterStatus('');
                setFilterKeyword('');
              }}
              style={actionBtnStyle('secondary', true)}
            >
              필터 초기화
            </button>
          ) : undefined
        }
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 'var(--space-field-grid-gap)',
            marginBottom: 'var(--space-stack-gap)',
            alignItems: 'end',
          }}
        >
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
          {isRentalEnabled && (
            <VerticalField label="견적 구분" minWidth={0}>
              <select
                value={filterDomain}
                onChange={(e) => setFilterDomain(e.target.value)}
                style={controlInputStyle}
              >
                <option value="">전체 구분</option>
                <option value="TRADE">유통</option>
                <option value="RENTAL">렌탈</option>
              </select>
            </VerticalField>
          )}
          <VerticalField label="거래처" minWidth={0}>
            <SearchableSelect
              value={filterPartnerId}
              onChange={setFilterPartnerId}
              options={quotePartnerFilterOptions}
              placeholder="전체 거래처"
              searchPlaceholder="거래처명 · 초성 검색"
            />
          </VerticalField>
          <VerticalField label="상태" minWidth={0}>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              style={controlInputStyle}
            >
              <option value="">전체 상태</option>
              <option value="DRAFT">작성중</option>
              <option value="SENT">발송완료</option>
              <option value="ACCEPTED">수주확정</option>
              <option value="CONVERTED">계약전환</option>
              <option value="CANCELLED">취소</option>
            </select>
          </VerticalField>
          <VerticalField label="견적번호 검색" minWidth={0}>
            <input
              type="text"
              value={filterKeyword}
              onChange={(e) => setFilterKeyword(e.target.value)}
              placeholder="견적번호, 비고"
              style={controlInputStyle}
            />
          </VerticalField>
        </div>

        <DataGrid
          columns={[
            {
              key: 'quoteNo',
              header: '견적번호',
              width: 140,
              sortable: true,
              sortValue: (r) => r.quoteNo,
              render: (r) => <span style={{ fontWeight: 700 }}>{r.quoteNo}</span>,
            },
            ...(isRentalEnabled
              ? [
                  {
                    key: 'domain',
                    header: '구분',
                    width: 85,
                    align: 'center' as const,
                    sortable: true,
                    sortValue: (r: FlQuotation) => (r.quoteDomain === 'RENTAL' ? '렌탈' : '유통'),
                    render: (r: FlQuotation) => (
                      <StatusBadge label={r.quoteDomain === 'RENTAL' ? '렌탈' : '유통'} tone="info" />
                    ),
                  },
                ]
              : []),
            {
              key: 'partnerName',
              header: '거래처',
              sortable: true,
              sortValue: (r) => r.partnerName,
              render: (r) => r.partnerName,
            },
            {
              key: 'quoteDate',
              header: '견적일',
              width: 105,
              sortable: true,
              sortValue: (r) => r.quoteDate,
              render: (r) => r.quoteDate,
            },
            {
              key: 'total',
              header: '합계금액',
              width: 130,
              align: 'right',
              sortable: true,
              sortValue: (r) => Number(r.totalAmountKrw || 0),
              render: (r) => formatMoney(r.totalAmountKrw, { salesSensitive: true }),
            },
            {
              key: 'status',
              header: '상태',
              width: 95,
              align: 'center',
              sortable: true,
              sortValue: (r) => QUOTATION_STATUS_KO_LABELS[r.status] || formatKoStatus(r.status),
              render: (r) => (
                <StatusBadge
                  label={QUOTATION_STATUS_KO_LABELS[r.status] || formatKoStatus(r.status)}
                  tone={koStatusTone(r.status)}
                />
              ),
            },
          ]}
          rows={filteredQuotations}
          rowKey={(r) => r.id}
          selectedRowId={selectedQuote?.id || null}
          onRowClick={(r) => setSelectedQuoteId(r.id)}
          maxHeight="clamp(280px, calc(100vh - 420px), 680px)"
        />
      </SectionPanel>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import {
  POPBILL_TEST_DEVELOPER_EMAIL,
  type PopbillLiveStatus,
} from '../services/popbillTaxInvoiceService';
import {
  buildDefaultStatementDraft,
  issuePopbillTradeStatement,
  type PopbillStatementIssueDraft,
  type PopbillStatementIssueResult,
  type UnissuedOutboundRow,
} from '../services/popbillStatementService';
import type { FlPartner, TenantProfile } from '../types/domain';
import {
  ModalDialog,
  StatusBadge,
  VerticalField,
  actionBtnStyle,
  controlInputStyle,
} from './UiPrimitives';

export const PopbillStatementIssueModal: React.FC<{
  open: boolean;
  onClose: () => void;
  selectedRows: UnissuedOutboundRow[];
  partner?: FlPartner;
  tenant: TenantProfile;
  liveStatus: PopbillLiveStatus | null;
  actorName: string;
  onIssued: (res: PopbillStatementIssueResult) => Promise<void> | void;
}> = ({ open, onClose, selectedRows, partner, tenant, liveStatus, actorName, onIssued }) => {
  const [draft, setDraft] = useState<PopbillStatementIssueDraft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && selectedRows.length > 0) {
      setDraft(
        buildDefaultStatementDraft({
          partner,
          partnerName: selectedRows[0].partnerName,
          tenant,
          lineCount: selectedRows.length,
        })
      );
      setErrorMsg(null);
    }
  }, [open, partner, selectedRows, tenant]);

  if (!open || selectedRows.length === 0 || !draft) return null;

  const isClosedBiz = partner?.ntsStatus === '폐업';
  const cleanBuyerBiz = draft.customerBizNo.replace(/[^0-9]/g, '');
  const isBuyerBizValid =
    cleanBuyerBiz.length === 10 &&
    cleanBuyerBiz !== '0000000000' &&
    cleanBuyerBiz !== '1000000000';
  const isTestMode =
    liveStatus?.isTest ?? tenant.features?.popbillConfig?.isTest ?? false;

  const supplyTotal = selectedRows.reduce((s, r) => s + r.supplyAmountKrw, 0);
  const vatTotal = selectedRows.reduce((s, r) => s + r.vatAmountKrw, 0);
  const totalAmount = supplyTotal + vatTotal;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const effectiveDraft: PopbillStatementIssueDraft = isTestMode
        ? { ...draft, customerEmail: POPBILL_TEST_DEVELOPER_EMAIL }
        : draft;
      const res = await issuePopbillTradeStatement({
        tenant,
        partner,
        selectedRows,
        draft: effectiveDraft,
        actorName,
      });
      await onIssued(res);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '팝빌 전자거래명세서 발행 실패');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`팝빌 전자거래명세서 묶음 발행 · ${selectedRows[0].partnerName} (${selectedRows.length}건)`}
      width={780}
    >
      <form
        onSubmit={handleSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-inline-gap)',
            padding: '10px 14px',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-secondary)',
            fontSize: '12.5px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
              공급자: {tenant.corporateName}
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>
              사업자번호 {liveStatus?.corpNum || tenant.businessNumber}
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>
              대표자 {tenant.representativeName}
            </span>
          </div>
          <StatusBadge
            label={isTestMode ? '테스트 연동' : '실운영 연동'}
            tone={isTestMode ? 'warning' : 'success'}
          />
        </div>

        {(isClosedBiz || !isBuyerBizValid || isTestMode) && (
          <div
            role="alert"
            style={{
              padding: '9px 12px',
              borderRadius: '6px',
              border: '1px solid var(--warning)',
              backgroundColor: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '12px',
              fontWeight: 600,
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
            }}
          >
            {isTestMode && (
              <span>테스트 연동 시 거래명세서 수신 이메일은 개발자 주소로 고정 발송됩니다.</span>
            )}
            {isClosedBiz && <span>거래처가 폐업 상태로 확인되어 발행이 제한됩니다.</span>}
            {!isBuyerBizValid && (
              <span>공급받는자 사업자등록번호 10자리를 정확히 입력해 주세요.</span>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-field-grid-gap)' }}>
          <VerticalField label="공급받는자 상호" required flex={1} minWidth={190}>
            <input
              type="text"
              value={draft.customerName}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, customerName: e.target.value } : prev))
              }
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="사업자등록번호" required width={160}>
            <input
              type="text"
              value={draft.customerBizNo}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, customerBizNo: e.target.value } : prev))
              }
              placeholder="10자리 숫자"
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="대표자명" width={120}>
            <input
              type="text"
              value={draft.customerCeoName}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, customerCeoName: e.target.value } : prev))
              }
              style={controlInputStyle}
            />
          </VerticalField>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-field-grid-gap)' }}>
          <VerticalField label="작성일자" required width={145}>
            <input
              type="date"
              value={draft.writeDate}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, writeDate: e.target.value } : prev))
              }
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="영수 · 청구" width={120}>
            <select
              value={draft.purposeType}
              onChange={(e) =>
                setDraft((prev) =>
                  prev
                    ? { ...prev, purposeType: e.target.value === '영수' ? '영수' : '청구' }
                    : prev
                )
              }
              style={controlInputStyle}
            >
              <option value="청구">청구</option>
              <option value="영수">영수</option>
            </select>
          </VerticalField>
          <VerticalField label="수신 이메일" flex={1} minWidth={200}>
            <input
              type="email"
              disabled={isTestMode}
              value={isTestMode ? POPBILL_TEST_DEVELOPER_EMAIL : draft.customerEmail}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, customerEmail: e.target.value } : prev))
              }
              placeholder="담당자 이메일"
              style={controlInputStyle}
            />
          </VerticalField>
        </div>

        <VerticalField label="비고" minWidth={0}>
          <input
            type="text"
            value={draft.memo}
            onChange={(e) => setDraft((prev) => (prev ? { ...prev, memo: e.target.value } : prev))}
            style={controlInputStyle}
          />
        </VerticalField>

        <div style={{ border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden' }}>
          <div style={{ maxHeight: '220px', overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr
                  style={{
                    backgroundColor: 'var(--bg-header)',
                    borderBottom: '1px solid var(--border-color)',
                  }}
                >
                  <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>출고일</th>
                  <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>출고번호</th>
                  <th style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>품목명</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>수량</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>공급가액</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>부가세</th>
                </tr>
              </thead>
              <tbody>
                {selectedRows.map((row) => (
                  <tr
                    key={row.fulfillmentId}
                    style={{ borderBottom: '1px solid var(--table-row-border)' }}
                  >
                    <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>{row.effectiveDate}</td>
                    <td style={{ padding: '5px 8px', whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {row.fulfillmentNo}
                    </td>
                    <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>{row.itemName}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {row.qty.toLocaleString('ko-KR')}
                    </td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      ₩{row.supplyAmountKrw.toLocaleString('ko-KR')}
                    </td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      ₩{row.vatAmountKrw.toLocaleString('ko-KR')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '16px',
              padding: '8px 12px',
              backgroundColor: 'var(--bg-secondary)',
              borderTop: '1px solid var(--border-color)',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <span>공급가액 ₩{supplyTotal.toLocaleString('ko-KR')}</span>
            <span>부가세 ₩{vatTotal.toLocaleString('ko-KR')}</span>
            <span style={{ color: 'var(--primary)' }}>
              합계금액 ₩{totalAmount.toLocaleString('ko-KR')}
            </span>
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            style={{
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid var(--danger)',
              color: 'var(--danger)',
              fontSize: '12.5px',
              fontWeight: 600,
            }}
          >
            {errorMsg}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            style={actionBtnStyle('secondary', false)}
          >
            취소
          </button>
          <button
            type="submit"
            disabled={submitting || isClosedBiz || !isBuyerBizValid}
            style={actionBtnStyle('primary', false)}
          >
            {submitting ? '발행 처리중' : '팝빌 거래명세서 발행'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
};

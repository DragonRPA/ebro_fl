import React, { useEffect, useState } from 'react';
import {
  buildBillingDraftFromStatement,
  createTradeStatementBundle,
  type UnissuedOutboundRow,
} from '../services/popbillStatementService';
import {
  generateTransactionStatementExcel,
  openExcelInAgent,
} from '../services/documentService';
import { todayIso } from '../services/domainMath';
import type {
  FlDocumentTemplate,
  FlPartner,
  FlTradeStatement,
  TenantProfile,
} from '../types/domain';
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
  templates: FlDocumentTemplate[];
  agentOnline: boolean;
  actorName: string;
  onIssued: (statement: FlTradeStatement, openedAgent: boolean) => Promise<void> | void;
}> = ({
  open,
  onClose,
  selectedRows,
  partner,
  tenant,
  templates,
  agentOnline,
  actorName,
  onIssued,
}) => {
  const [writeDate, setWriteDate] = useState(todayIso());
  const [receiverEmail, setReceiverEmail] = useState('');
  const [memo, setMemo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && selectedRows.length > 0) {
      setWriteDate(todayIso());
      setReceiverEmail((partner?.taxEmail || partner?.email || '').trim());
      setMemo(`출고 거래명세서 (${selectedRows.length}건 묶음)`);
      setErrorMsg(null);
    }
  }, [open, partner, selectedRows]);

  if (!open || selectedRows.length === 0) return null;

  const supplyTotal = selectedRows.reduce((s, r) => s + r.supplyAmountKrw, 0);
  const vatTotal = selectedRows.reduce((s, r) => s + r.vatAmountKrw, 0);
  const totalAmount = supplyTotal + vatTotal;
  const hasCustomTemplate = templates.some(
    (t) => t.docType === '거래명세서' && Boolean(t.templateBase64 || t.templatePath)
  );

  const handleIssue = async (openAgentAfter: boolean) => {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const statement = await createTradeStatementBundle({
        selectedRows,
        writeDate,
        receiverEmail,
        memo,
        actorName,
      });

      let openedAgent = false;
      if (openAgentAfter) {
        const billingLike = buildBillingDraftFromStatement(statement);
        const excel = await generateTransactionStatementExcel({
          billing: billingLike,
          partner,
          tenant,
          templates,
        });
        await openExcelInAgent(excel.fileName, excel.base64);
        openedAgent = true;
      }

      await onIssued(statement, openedAgent);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '거래명세서 발행 실패');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`거래명세서 묶음 발행 · ${selectedRows[0].partnerName} (${selectedRows.length}건)`}
      width={780}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-gap)' }}>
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
              사업자번호 {tenant.businessNumber}
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>
              매출처: {selectedRows[0].partnerName}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <StatusBadge
              label={hasCustomTemplate ? '테넌트 전용 양식' : '표준 엑셀 양식'}
              tone={hasCustomTemplate ? 'success' : 'info'}
            />
            <StatusBadge
              label={agentOnline ? '에이전트 연결' : '에이전트 미연결'}
              tone={agentOnline ? 'success' : 'warning'}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-field-grid-gap)' }}>
          <VerticalField label="작성일자" required width={150}>
            <input
              type="date"
              value={writeDate}
              onChange={(e) => setWriteDate(e.target.value)}
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="수신 이메일" flex={1} minWidth={220}>
            <input
              type="email"
              value={receiverEmail}
              onChange={(e) => setReceiverEmail(e.target.value)}
              placeholder="거래처 담당자 이메일"
              style={controlInputStyle}
            />
          </VerticalField>
          <VerticalField label="비고" flex={1} minWidth={200}>
            <input
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              style={controlInputStyle}
            />
          </VerticalField>
        </div>

        <div style={{ border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden' }}>
          <div style={{ maxHeight: '240px', overflowY: 'auto' }}>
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

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            style={actionBtnStyle('secondary', false)}
          >
            취소
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleIssue(false)}
            style={actionBtnStyle('secondary', false)}
          >
            {submitting ? '처리중' : '거래명세서 발행'}
          </button>
          <button
            type="button"
            disabled={submitting || !agentOnline}
            onClick={() => handleIssue(true)}
            style={actionBtnStyle('primary', false)}
          >
            {submitting ? '처리중' : '발행 후 에이전트 편집'}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};

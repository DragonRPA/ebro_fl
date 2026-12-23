import {
  DEFAULT_TENANT_ID,
  camelToSnakeRow,
  execDbMutation,
  flSupabase,
  newId,
} from '../core/supabase';
import { addDaysIso, todayIso } from './domainMath';
import {
  POPBILL_TEST_DEVELOPER_EMAIL,
  type PopbillIssueResult,
} from './popbillTaxInvoiceService';
import type {
  FlBilling,
  FlContract,
  FlContractLine,
  FlFulfillment,
  FlItemMaster,
  FlPartner,
  FlTradeStatement,
  FlTradeStatementLine,
  TenantProfile,
} from '../types/domain';

export interface UnissuedOutboundRow extends FlTradeStatementLine {
  partnerId: string;
  partnerName: string;
  actionType: FlFulfillment['actionType'];
  fulfillmentDomain: FlFulfillment['fulfillmentDomain'];
}

export interface PopbillStatementIssueDraft {
  writeDate: string;
  purposeType: '청구' | '영수';
  customerName: string;
  customerBizNo: string;
  customerCeoName: string;
  customerAddr: string;
  customerBizType: string;
  customerBizClass: string;
  customerEmail: string;
  memo: string;
}

export interface PopbillStatementIssueResult {
  success: boolean;
  isLiveProduction: boolean;
  isTest: boolean;
  itemCode: number;
  mgtKey: string;
  status: string;
  receiverEmail: string;
  popupUrl: string;
  message: string;
  statement: FlTradeStatement;
}

async function callPopbillStatementApi<T extends { success?: boolean; error?: string }>(
  payload: Record<string, unknown>
): Promise<T> {
  const resp = await fetch('/api/popbill-taxinvoice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as T;
  if (!resp.ok || data.success === false) {
    throw new Error(data.error || `팝빌 거래명세서 연동 요청 실패 (${resp.status})`);
  }
  return data;
}

export function buildUnissuedOutboundTransactions(params: {
  fulfillments: FlFulfillment[];
  contracts: FlContract[];
  contractLines: FlContractLine[];
  itemMasters: FlItemMaster[];
  tradeStatements: FlTradeStatement[];
  isRentalEnabled: boolean;
}): UnissuedOutboundRow[] {
  const {
    fulfillments,
    contracts,
    contractLines,
    itemMasters,
    tradeStatements,
    isRentalEnabled,
  } = params;

  const issuedFulfillmentIds = new Set<string>();
  for (const st of tradeStatements) {
    if (st.status === 'CANCELLED') continue;
    for (const fid of st.fulfillmentIds || []) {
      issuedFulfillmentIds.add(fid);
    }
  }

  const contractById = new Map(contracts.map((c) => [c.id, c]));
  const lineById = new Map(contractLines.map((l) => [l.id, l]));
  const itemById = new Map(itemMasters.map((i) => [i.id, i]));

  const rows: UnissuedOutboundRow[] = [];
  for (const f of fulfillments) {
    if (f.status !== 'COMPLETED') continue;
    if (f.actionType !== '유통출고' && f.actionType !== '렌탈출고') continue;
    if (!isRentalEnabled && f.fulfillmentDomain === 'RENTAL') continue;
    if (issuedFulfillmentIds.has(f.id)) continue;

    const ctr = contractById.get(f.contractId);
    const cl = lineById.get(f.contractLineId);
    const item = itemById.get(f.itemId);
    const qty = Math.max(1, Number(f.quantity || 1));

    const unitPriceKrw = cl
      ? Math.round(Number(cl.unitPriceKrw || 0))
      : Math.round(Number(item?.retailPriceKrw || 0));

    const supplyAmountKrw =
      cl && Number(cl.quantity || 0) === qty && Number(cl.supplyAmountKrw || 0) > 0
        ? Math.round(Number(cl.supplyAmountKrw))
        : Math.round(unitPriceKrw * qty);
    const vatAmountKrw = Math.round(supplyAmountKrw * 0.1);
    const totalAmountKrw = supplyAmountKrw + vatAmountKrw;

    rows.push({
      fulfillmentId: f.id,
      fulfillmentNo: f.fulfillmentNo,
      contractId: f.contractId,
      contractNo: ctr?.contractNo || f.contractId,
      contractLineId: f.contractLineId,
      partnerId: f.partnerId,
      partnerName: f.partnerName,
      itemId: f.itemId,
      sku: cl?.sku || item?.sku || '-',
      itemName: cl?.itemName || item?.name || '출고 품목',
      itemCategory: cl?.itemCategory || item?.itemCategory,
      effectiveDate: (f.effectiveDate || f.recordedAt || todayIso()).slice(0, 10),
      qty,
      unitPriceKrw,
      supplyAmountKrw,
      vatAmountKrw,
      totalAmountKrw,
      actionType: f.actionType,
      fulfillmentDomain: f.fulfillmentDomain,
      memo: f.memo || undefined,
    });
  }

  return rows.sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
}

export function buildDefaultStatementDraft(params: {
  partner?: FlPartner;
  partnerName: string;
  tenant: TenantProfile;
  lineCount: number;
}): PopbillStatementIssueDraft {
  const { partner, partnerName, tenant, lineCount } = params;
  const isTestMode = Boolean(tenant.features?.popbillConfig?.isTest);
  const defaultPurpose: '청구' | '영수' =
    tenant.features?.popbillConfig?.defaultPurposeType === '영수' ? '영수' : '청구';

  return {
    writeDate: todayIso(),
    purposeType: defaultPurpose,
    customerName: (partner?.name || partnerName || '').trim(),
    customerBizNo: (partner?.bizRegNo || '').trim(),
    customerCeoName: (partner?.representative || '대표자').trim(),
    customerAddr: (partner?.address || '').trim(),
    customerBizType: (partner?.bizType || '').trim(),
    customerBizClass: (partner?.bizItem || '').trim(),
    customerEmail: isTestMode
      ? POPBILL_TEST_DEVELOPER_EMAIL
      : (partner?.taxEmail || partner?.email || '').trim(),
    memo: `출고 거래명세서 (${lineCount}건 묶음)`,
  };
}

function generateStatementNo(): string {
  const ym = todayIso().slice(2, 7).replace('-', '');
  const suffix = Date.now().toString(36).toUpperCase().slice(-5);
  return `TS-${ym}-${suffix}`;
}

function generateStatementMgtKey(statementNo: string): string {
  const clean = statementNo.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `${clean}_${rand}`.slice(0, 24);
}

export async function createTradeStatementBundle(params: {
  selectedRows: UnissuedOutboundRow[];
  writeDate: string;
  receiverEmail: string;
  memo: string;
  actorName: string;
}): Promise<FlTradeStatement> {
  const { selectedRows, writeDate, receiverEmail, memo, actorName } = params;
  if (selectedRows.length === 0) {
    throw new Error('거래명세서로 묶을 출고내역을 1건 이상 선택해 주세요.');
  }

  const partnerIds = new Set(selectedRows.map((r) => r.partnerId));
  if (partnerIds.size > 1) {
    throw new Error('동일 매출처의 출고내역만 하나의 거래명세서로 묶어 발행할 수 있습니다.');
  }

  const first = selectedRows[0];
  const statementId = newId('TS');
  const statementNo = generateStatementNo();
  const supplyTotal = selectedRows.reduce((s, r) => s + r.supplyAmountKrw, 0);
  const vatTotal = selectedRows.reduce((s, r) => s + r.vatAmountKrw, 0);
  const totalAmount = supplyTotal + vatTotal;
  const nowIso = new Date().toISOString();

  const lines: FlTradeStatementLine[] = selectedRows.map((r) => ({
    fulfillmentId: r.fulfillmentId,
    fulfillmentNo: r.fulfillmentNo,
    contractId: r.contractId,
    contractNo: r.contractNo,
    contractLineId: r.contractLineId,
    itemId: r.itemId,
    sku: r.sku,
    itemName: r.itemName,
    itemCategory: r.itemCategory,
    effectiveDate: r.effectiveDate,
    qty: r.qty,
    unitPriceKrw: r.unitPriceKrw,
    supplyAmountKrw: r.supplyAmountKrw,
    vatAmountKrw: r.vatAmountKrw,
    totalAmountKrw: r.totalAmountKrw,
    memo: r.memo,
  }));

  const statement: FlTradeStatement = {
    id: statementId,
    tenantId: DEFAULT_TENANT_ID,
    statementNo,
    partnerId: first.partnerId,
    partnerName: first.partnerName,
    statementDate: (writeDate || todayIso()).slice(0, 10),
    supplyAmountKrw: supplyTotal,
    vatAmountKrw: vatTotal,
    totalAmountKrw: totalAmount,
    fulfillmentIds: selectedRows.map((r) => r.fulfillmentId),
    lines,
    status: 'ISSUED',
    popbillItemCode: 'AGENT_EXCEL',
    popbillMgtKey: null,
    popbillStatus: 'AGENT_EXCEL',
    popbillReceiverEmail: receiverEmail.trim() || null,
    popbillIssuedAt: nowIso,
    popbillCancelledAt: null,
    billingId: null,
    taxInvoiceMgtKey: null,
    taxInvoiceNo: null,
    taxInvoiceStatus: null,
    taxInvoiceIssuedAt: null,
    issuedBy: actorName,
    memo: memo.trim() || null,
  };

  await execDbMutation('거래명세서 발행 원장 저장', () =>
    flSupabase.from('trade_statements').insert(camelToSnakeRow({ ...statement }))
  );

  return statement;
}

export async function recordTradeStatementEmailSent(
  statementId: string,
  receiverEmail: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  await execDbMutation('거래명세서 이메일 발송 이력 기록', () =>
    flSupabase
      .from('trade_statements')
      .update(
        camelToSnakeRow({
          popbillReceiverEmail: receiverEmail.trim() || null,
          popbillIssuedAt: nowIso,
          updatedAt: nowIso,
        })
      )
      .eq('id', statementId)
  );
}

export async function issuePopbillTradeStatement(params: {
  tenant: TenantProfile;
  partner?: FlPartner;
  selectedRows: UnissuedOutboundRow[];
  draft: PopbillStatementIssueDraft;
  actorName: string;
}): Promise<PopbillStatementIssueResult> {
  const { tenant, partner, selectedRows, draft, actorName } = params;
  if (selectedRows.length === 0) {
    throw new Error('거래명세서로 묶을 출고내역을 1건 이상 선택해 주세요.');
  }

  const partnerIds = new Set(selectedRows.map((r) => r.partnerId));
  if (partnerIds.size > 1) {
    throw new Error('동일 매출처의 출고내역만 하나의 거래명세서로 묶어 발행할 수 있습니다.');
  }

  if (partner?.ntsStatus === '폐업') {
    throw new Error(`[${partner.name}] 폐업 거래처에는 거래명세서를 발행할 수 없습니다.`);
  }

  const cleanBiz = draft.customerBizNo.replace(/[^0-9]/g, '');
  if (cleanBiz.length !== 10 || cleanBiz === '0000000000' || cleanBiz === '1000000000') {
    throw new Error(
      `거래처 사업자등록번호(${draft.customerBizNo || '미입력'})가 10자리가 아닙니다. 거래처 관리에서 사업자등록번호를 확인해 주세요.`
    );
  }

  const first = selectedRows[0];
  const statementId = newId('TS');
  const statementNo = generateStatementNo();
  const mgtKey = generateStatementMgtKey(statementNo);

  const supplyTotal = selectedRows.reduce((s, r) => s + r.supplyAmountKrw, 0);
  const vatTotal = selectedRows.reduce((s, r) => s + r.vatAmountKrw, 0);
  const totalAmount = supplyTotal + vatTotal;

  const apiRes = await callPopbillStatementApi<{
    success: boolean;
    isLiveProduction: boolean;
    isTest: boolean;
    itemCode: number;
    mgtKey: string;
    status: string;
    receiverEmail: string;
    popupUrl: string;
    message: string;
    error?: string;
  }>({
    action: 'STATEMENT_REGIST_ISSUE',
    tenantId: tenant.id,
    tenantCode: tenant.tenantCode,
    memo: draft.memo,
    statement: {
      mgtKey,
      writeDate: draft.writeDate,
      purposeType: draft.purposeType,
      customerName: draft.customerName,
      customerBizNo: draft.customerBizNo,
      customerCeoName: draft.customerCeoName || '대표자',
      customerAddr: draft.customerAddr,
      customerBizType: draft.customerBizType,
      customerBizClass: draft.customerBizClass,
      customerEmail: draft.customerEmail,
      supplyAmount: supplyTotal,
      vatAmount: vatTotal,
      totalAmount,
      memo: draft.memo,
      items: selectedRows.map((r) => ({
        purchaseDT: r.effectiveDate,
        itemName: r.itemName,
        spec: r.sku,
        qty: r.qty,
        unitPrice: r.unitPriceKrw,
        supplyAmount: r.supplyAmountKrw,
        vatAmount: r.vatAmountKrw,
        remark: r.fulfillmentNo,
      })),
    },
  });

  const nowIso = new Date().toISOString();
  const lines: FlTradeStatementLine[] = selectedRows.map((r) => ({
    fulfillmentId: r.fulfillmentId,
    fulfillmentNo: r.fulfillmentNo,
    contractId: r.contractId,
    contractNo: r.contractNo,
    contractLineId: r.contractLineId,
    itemId: r.itemId,
    sku: r.sku,
    itemName: r.itemName,
    itemCategory: r.itemCategory,
    effectiveDate: r.effectiveDate,
    qty: r.qty,
    unitPriceKrw: r.unitPriceKrw,
    supplyAmountKrw: r.supplyAmountKrw,
    vatAmountKrw: r.vatAmountKrw,
    totalAmountKrw: r.totalAmountKrw,
    memo: r.memo,
  }));

  const statement: FlTradeStatement = {
    id: statementId,
    tenantId: DEFAULT_TENANT_ID,
    statementNo,
    partnerId: first.partnerId,
    partnerName: first.partnerName,
    statementDate: draft.writeDate.slice(0, 10),
    supplyAmountKrw: supplyTotal,
    vatAmountKrw: vatTotal,
    totalAmountKrw: totalAmount,
    fulfillmentIds: selectedRows.map((r) => r.fulfillmentId),
    lines,
    status: 'ISSUED',
    popbillItemCode: '121',
    popbillMgtKey: apiRes.mgtKey || mgtKey,
    popbillStatus: apiRes.status || 'ISSUED',
    popbillReceiverEmail: apiRes.receiverEmail || draft.customerEmail || null,
    popbillIssuedAt: nowIso,
    popbillCancelledAt: null,
    billingId: null,
    taxInvoiceMgtKey: null,
    taxInvoiceNo: null,
    taxInvoiceStatus: null,
    taxInvoiceIssuedAt: null,
    issuedBy: actorName,
    memo: draft.memo.trim() || null,
  };

  await execDbMutation('거래명세서 발행 원장 저장', () =>
    flSupabase.from('trade_statements').insert(camelToSnakeRow({ ...statement }))
  );

  return {
    ...apiRes,
    statement,
  };
}

export async function cancelPopbillTradeStatement(params: {
  tenant: TenantProfile;
  statement: FlTradeStatement;
  memo?: string;
}): Promise<{ message: string }> {
  const { tenant, statement, memo } = params;
  if (statement.status === 'TAX_INVOICED') {
    throw new Error('이미 세금계산서가 발행된 거래명세서는 취소할 수 없습니다.');
  }
  if (statement.status === 'CANCELLED') {
    throw new Error('이미 취소된 거래명세서입니다.');
  }

  let message = `[${statement.statementNo}] 거래명세서 발행 취소 완료`;
  if (statement.popbillMgtKey) {
    const res = await callPopbillStatementApi<{
      success: boolean;
      message: string;
      error?: string;
    }>({
      action: 'STATEMENT_CANCEL',
      tenantId: tenant.id,
      tenantCode: tenant.tenantCode,
      mgtKey: statement.popbillMgtKey,
      memo: memo || '거래명세서 발행 취소',
    });
    if (res.message) message = res.message;
  }

  const nowIso = new Date().toISOString();
  await execDbMutation('거래명세서 발행 취소 반영', () =>
    flSupabase
      .from('trade_statements')
      .update(
        camelToSnakeRow({
          status: 'CANCELLED',
          popbillStatus: 'CANCELLED',
          popbillCancelledAt: nowIso,
          updatedAt: nowIso,
        })
      )
      .eq('id', statement.id)
  );

  return { message };
}

export async function openPopbillStatementUrl(
  tenant: TenantProfile,
  statement: FlTradeStatement,
  mode: 'VIEW' | 'PRINT' = 'VIEW'
): Promise<void> {
  if (!statement.popbillMgtKey) {
    throw new Error('팝빌 거래명세서 관리번호가 없습니다.');
  }
  const res = await callPopbillStatementApi<{
    success: boolean;
    url: string;
    error?: string;
  }>({
    action: mode === 'PRINT' ? 'STATEMENT_PRINT_URL' : 'STATEMENT_VIEW_URL',
    tenantId: tenant.id,
    tenantCode: tenant.tenantCode,
    mgtKey: statement.popbillMgtKey,
  });
  if (!res.url) throw new Error('팝빌 거래명세서 뷰어 주소를 수신하지 못했습니다.');
  window.open(res.url, '_blank', 'noopener,noreferrer,width=1020,height=860');
}

export async function resendPopbillStatementEmail(
  tenant: TenantProfile,
  statement: FlTradeStatement,
  receiverEmail: string
): Promise<{ message: string }> {
  if (!statement.popbillMgtKey) {
    throw new Error('팝빌 거래명세서 관리번호가 없습니다.');
  }
  const res = await callPopbillStatementApi<{
    success: boolean;
    message: string;
    error?: string;
  }>({
    action: 'STATEMENT_SEND_EMAIL',
    tenantId: tenant.id,
    tenantCode: tenant.tenantCode,
    mgtKey: statement.popbillMgtKey,
    receiverEmail,
  });
  return { message: res.message || '거래명세서 안내 이메일 재전송 완료' };
}

export function buildBillingDraftFromStatement(statement: FlTradeStatement): FlBilling {
  const billingId = statement.billingId || newId('BIL');
  const billingDate = statement.statementDate || todayIso();
  const billingYm = billingDate.slice(0, 7);
  const firstContractId = statement.lines[0]?.contractId || statement.id;

  return {
    id: billingId,
    tenantId: DEFAULT_TENANT_ID,
    billingNo: `BIL-${statement.statementNo}`,
    billingYm,
    billingDomain: 'TRADE',
    contractId: firstContractId,
    partnerId: statement.partnerId,
    partnerName: statement.partnerName,
    billingDate,
    dueDate: addDaysIso(billingDate, 30),
    supplyAmountKrw: statement.supplyAmountKrw,
    vatAmountKrw: statement.vatAmountKrw,
    totalAmountKrw: statement.totalAmountKrw,
    paidAmountKrw: 0,
    unpaidBalanceKrw: statement.totalAmountKrw,
    taxInvoiceIssued: false,
    taxInvoiceNo: null,
    taxInvoiceIssuedAt: null,
    taxInvoiceMgtKey: null,
    taxInvoiceStatus: null,
    taxInvoiceChannel: 'POPBILL',
    taxInvoicePurpose: null,
    taxInvoiceEmail: statement.popbillReceiverEmail || null,
    taxInvoiceNtsSentAt: null,
    statementSentAt: statement.popbillIssuedAt || new Date().toISOString(),
    lines: statement.lines.map((l) => ({
      description: `${l.itemName} (${l.sku})`,
      qty: l.qty,
      supplyAmountKrw: l.supplyAmountKrw,
      vatAmountKrw: l.vatAmountKrw,
      contractLineId: l.contractLineId,
      fulfillmentId: l.fulfillmentId,
      billingYmTag: billingYm,
    })),
    status: 'UNPAID',
    memo: `거래명세서 ${statement.statementNo} 연동 세금계산서 청구`,
  };
}

export async function commitStatementTaxInvoiceLink(params: {
  statement: FlTradeStatement;
  billingDraft: FlBilling;
  issueResult: PopbillIssueResult;
  writeDate: string;
}): Promise<void> {
  const { statement, billingDraft, issueResult, writeDate } = params;
  const nowIso = new Date().toISOString();
  const issuedFlag = issueResult.status !== 'TEMP_SAVED' && issueResult.status !== 'CANCELLED';
  const taxNo = issueResult.ntsConfirmNo || issueResult.mgtKey;

  const billingRecord: FlBilling = {
    ...billingDraft,
    taxInvoiceIssued: issuedFlag,
    taxInvoiceNo: taxNo,
    taxInvoiceIssuedAt: issuedFlag ? writeDate.slice(0, 10) : null,
    taxInvoiceMgtKey: issueResult.mgtKey,
    taxInvoiceStatus: issueResult.status,
    taxInvoiceChannel: 'POPBILL',
    taxInvoicePurpose: issueResult.purposeType || '청구',
    taxInvoiceEmail: issueResult.receiverEmail || billingDraft.taxInvoiceEmail || null,
    taxInvoiceNtsSentAt: issueResult.status === 'SENT_NTS' ? nowIso : null,
  };

  await execDbMutation('거래명세서 연동 청구 원장 등록', () =>
    flSupabase.from('billings').insert(camelToSnakeRow({ ...billingRecord }))
  );

  await execDbMutation('거래명세서 세금계산서 발행 상태 갱신', () =>
    flSupabase
      .from('trade_statements')
      .update(
        camelToSnakeRow({
          status: 'TAX_INVOICED',
          billingId: billingRecord.id,
          taxInvoiceMgtKey: issueResult.mgtKey,
          taxInvoiceNo: taxNo,
          taxInvoiceStatus: issueResult.status,
          taxInvoiceIssuedAt: nowIso,
          updatedAt: nowIso,
        })
      )
      .eq('id', statement.id)
  );
}

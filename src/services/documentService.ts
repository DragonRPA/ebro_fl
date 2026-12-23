import type ExcelJS from 'exceljs';

export async function loadExcelJs() {
  const mod: any = await import('exceljs');
  return (mod?.Workbook ? mod : mod?.default || mod) as typeof import('exceljs');
}
import { fetchWithAgentFallback, getActiveAgentTenantCode, notifyAgentRequired } from './agentService';
import { decryptSecret } from '../utils/cryptoVault';
import type {
  DocumentTemplateType,
  FlBilling,
  FlContract,
  FlContractLine,
  FlDocumentTemplate,
  FlPartner,
  FlQuotation,
  TenantProfile,
} from '../types/domain';

function bufferToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.split(',')[1] : b64;
  const raw = atob(clean);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    arr[i] = raw.charCodeAt(i);
  }
  return arr;
}

function detectImageExtFromHeader(
  b0: number,
  b1: number,
  b2: number,
  b3: number,
  len: number
): 'png' | 'jpeg' | null {
  if (len >= 8 && b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) {
    return 'png';
  }
  if (len >= 3 && b0 === 0xff && b1 === 0xd8 && b2 === 0xff) {
    return 'jpeg';
  }
  return null;
}

function parseValidatedStampBase64(
  raw?: string | null
): { base64: string; ext: 'png' | 'jpeg' } | null {
  if (!raw) return null;
  const stripped = raw.includes(',') ? raw.split(',')[1] || '' : raw;
  const cleaned = stripped.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return null;
  }
  try {
    const decoded = atob(cleaned);
    const ext = detectImageExtFromHeader(
      decoded.charCodeAt(0),
      decoded.charCodeAt(1),
      decoded.charCodeAt(2),
      decoded.charCodeAt(3),
      decoded.length
    );
    if (!ext) return null;
    return { base64: cleaned, ext };
  } catch {
    return null;
  }
}

async function resolveStampBytes(
  tenant: TenantProfile
): Promise<{ base64: string; ext: 'png' | 'jpeg' } | null> {
  const fromBase64 = parseValidatedStampBase64(tenant.stampBase64);
  if (fromBase64) return fromBase64;

  if (tenant.stampImageUrl) {
    if (tenant.stampImageUrl.trim().startsWith('data:')) {
      return parseValidatedStampBase64(tenant.stampImageUrl);
    }
    const ctrl = new AbortController();
    const tid = window.setTimeout(() => ctrl.abort(), 3000);
    try {
      const resp = await fetch(tenant.stampImageUrl, { signal: ctrl.signal });
      if (resp.ok) {
        const bytes = new Uint8Array(await resp.arrayBuffer());
        const ext = detectImageExtFromHeader(
          bytes[0],
          bytes[1],
          bytes[2],
          bytes[3],
          bytes.length
        );
        if (!ext) return null;
        return { base64: bufferToBase64(bytes), ext };
      }
    } catch {
      return null;
    } finally {
      window.clearTimeout(tid);
    }
  }
  return null;
}

function applyTokenReplacements(ws: ExcelJS.Worksheet, tokens: Record<string, string>) {
  ws.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (typeof cell.value === 'string') {
        let next = cell.value;
        for (const [k, v] of Object.entries(tokens)) {
          if (next.includes(k)) {
            next = next.split(k).join(v);
          }
        }
        cell.value = next;
      }
    });
  });
}

function renderStampFallbackCell(ws: ExcelJS.Worksheet, col: number, row: number) {
  const cell = ws.getCell(Math.floor(row) + 1, Math.floor(col) + 1);
  cell.value = '도장이미지';
  cell.font = { size: 10, bold: true, color: { argb: 'FFDC2626' } };
  cell.alignment = { horizontal: 'center', vertical: 'middle' };
  cell.border = {
    top: { style: 'thin', color: { argb: 'FFDC2626' } },
    left: { style: 'thin', color: { argb: 'FFDC2626' } },
    bottom: { style: 'thin', color: { argb: 'FFDC2626' } },
    right: { style: 'thin', color: { argb: 'FFDC2626' } },
  };
}

async function embedCorporateStamp(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, tenant: TenantProfile, col = 8, row = 4) {
  const stamp = await resolveStampBytes(tenant);
  if (!stamp) {
    renderStampFallbackCell(ws, col, row);
    return;
  }
  try {
    const imgId = wb.addImage({
      base64: stamp.base64,
      extension: stamp.ext,
    });
    ws.addImage(imgId, {
      tl: { col, row },
      ext: { width: 64, height: 64 },
    });
  } catch {
    renderStampFallbackCell(ws, col, row);
  }
}

async function loadBaseTemplateWorkbook(
  docType: DocumentTemplateType,
  templates: FlDocumentTemplate[]
): Promise<ExcelJS.Workbook | null> {
  const custom = templates.find((t) => t.docType === docType);
  if (custom?.templateBase64) {
    try {
      const ExcelJS = await loadExcelJs();
      const wb = new ExcelJS.Workbook();
      const bytes = base64ToUint8Array(custom.templateBase64);
      await wb.xlsx.load(bytes.buffer as ArrayBuffer);
      return wb;
    } catch {
      // Fall through to public static template
    }
  }
  const publicUrl = docType === '거래명세서' ? '/거래명세서양식.xlsx' : custom?.templatePath || null;
  if (publicUrl && typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(encodeURI(publicUrl));
      if (resp.ok) {
        const ab = await resp.arrayBuffer();
        const ExcelJS = await loadExcelJs();
      const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(ab);
        return wb;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function generateQuotationExcel(params: {
  quotation: FlQuotation;
  partner?: FlPartner;
  tenant: TenantProfile;
  templates: FlDocumentTemplate[];
}): Promise<{ fileName: string; base64: string; bytes: Uint8Array }> {
  const { quotation, partner, tenant, templates } = params;
  const docType: DocumentTemplateType = quotation.quoteDomain === 'TRADE' ? '견적서_유통' : '견적서_렌탈';
  const tplInfo = templates.find((t) => t.docType === docType);

  let wb = await loadBaseTemplateWorkbook(docType, templates);

  if (wb && wb.worksheets[0]) {
    const ws = wb.worksheets[0];
    const headerNoteText = tplInfo?.headerNote || '';
    const footerNoteText = tplInfo?.footerNote || '';
    const memoText = quotation.memo || '';

    const tokens: Record<string, string> = {
      '{Today}': quotation.quoteDate,
      '{작성일자}': quotation.quoteDate,
      '{견적번호}': quotation.quoteNo,
      '{견적일자}': quotation.quoteDate,
      '{유효기한}': quotation.validUntil,
      '{거래처명}': quotation.partnerName,
      '{고객상호}': quotation.partnerName,
      '{고객명}': quotation.partnerName,
      '{사업자등록번호}': partner?.bizRegNo || '',
      '{고객사업자등록번호}': partner?.bizRegNo || '',
      '{대표자}': partner?.representative || '',
      '{고객대표}': partner?.representative || '',
      '{고객주소}': partner?.address || '',
      '{고객전화}': partner?.phone || '',
      '{테넌트상호}': tenant.corporateName,
      '{테넌트사업자등록번호}': tenant.businessNumber,
      '{테넌트대표}': tenant.representativeName,
      '{테넌트주소}': tenant.businessAddress,
      '{테넌트업태}': tenant.businessCategory,
      '{테넌트종목}': tenant.businessItem,
      '{테넌트전화}': tenant.tel,
      '{테넌트팩스}': tenant.fax,
      '{테넌트이메일}': tenant.taxEmail,
      '{영업담당자}': quotation.salespersonName || tenant.representativeName,
      '{영업담당자연락처}': tenant.tel,
      '{임대개월수}': String(quotation.rentalMonths || 1),
      '{공급가액}': quotation.supplyAmountKrw.toLocaleString('ko-KR'),
      '{부가세}': quotation.vatAmountKrw.toLocaleString('ko-KR'),
      '{합계금액}': quotation.totalAmountKrw.toLocaleString('ko-KR'),
      '{특약}': `${headerNoteText} ${memoText}`.trim(),
      '{비고}': memoText,
      '{머리글}': headerNoteText,
      '{바닥글}': footerNoteText,
      '주식회사 기연리프트': tenant.corporateName,
      기연리프트: tenant.displayName,
    };

    // 번호 기반 품목 토큰({품명1}~{품명20} 등) 치환 지원
    for (let i = 0; i < 20; i++) {
      const idx = i + 1;
      const line = quotation.lines[i];
      tokens[`{순번${idx}}`] = line ? String(idx) : '';
      tokens[`{품명${idx}}`] = line ? line.itemName : '';
      tokens[`{규격${idx}}`] = line ? line.optionSummary || line.sku : '';
      tokens[`{수량${idx}}`] = line ? line.qty.toLocaleString('ko-KR') : '';
      tokens[`{단가${idx}}`] = line ? line.unitPriceKrw.toLocaleString('ko-KR') : '';
      tokens[`{공급가액${idx}}`] = line ? line.supplyAmountKrw.toLocaleString('ko-KR') : '';
    }

    // 반복 품목 마커({품명})가 있는 경우 해당 행부터 품목 목록 자동 채우기
    let markerRowIdx = -1;
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (markerRowIdx !== -1) return;
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (typeof cell.value === 'string' && cell.value.includes('{품명}')) {
          markerRowIdx = rowNumber;
        }
      });
    });

    if (markerRowIdx !== -1) {
      const templateRow = ws.getRow(markerRowIdx);
      const colTemplates: { col: number; text: string }[] = [];
      templateRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (typeof cell.value === 'string') {
          colTemplates.push({ col: colNumber, text: cell.value });
        }
      });
      quotation.lines.forEach((line, idx) => {
        const targetRow = ws.getRow(markerRowIdx + idx);
        const lineTokens: Record<string, string> = {
          '{순번}': String(idx + 1),
          '{품명}': line.itemName,
          '{규격}': line.optionSummary || line.sku,
          '{옵션}': line.optionSummary || '',
          '{수량}': line.qty.toLocaleString('ko-KR'),
          '{단가}': line.unitPriceKrw.toLocaleString('ko-KR'),
          '{행공급가액}': line.supplyAmountKrw.toLocaleString('ko-KR'),
        };
        for (const ct of colTemplates) {
          let val = ct.text;
          for (const [k, v] of Object.entries(lineTokens)) {
            if (val.includes(k)) val = val.split(k).join(v);
          }
          targetRow.getCell(ct.col).value = val;
        }
      });
    }

    applyTokenReplacements(ws, tokens);
    await embedCorporateStamp(wb, ws, tenant, 5.2, 3.2);
  } else {
    const ExcelJS = await loadExcelJs();
    wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(quotation.quoteDomain === 'TRADE' ? '유통견적서' : '렌탈견적서');
    ws.columns = [
      { width: 8 },
      { width: 28 },
      { width: 20 },
      { width: 10 },
      { width: 16 },
      { width: 16 },
      { width: 20 },
    ];

    ws.mergeCells('A1:G1');
    ws.getCell('A1').value = quotation.quoteDomain === 'TRADE' ? '지 게 차  유 통  견 적 서' : '지 게 차  렌 탈  견 적 서';
    ws.getCell('A1').font = { size: 16, bold: true };
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 32;

    ws.getCell('A3').value = '견적번호';
    ws.getCell('B3').value = quotation.quoteNo;
    ws.getCell('D3').value = '공급자 상호';
    ws.getCell('E3').value = tenant.corporateName;

    ws.getCell('A4').value = '수신 거래처';
    ws.getCell('B4').value = quotation.partnerName;
    ws.getCell('D4').value = '사업자번호';
    ws.getCell('E4').value = tenant.businessNumber;

    ws.getCell('A5').value = '견적일자';
    ws.getCell('B5').value = quotation.quoteDate;
    ws.getCell('D5').value = '대표자';
    ws.getCell('E5').value = `${tenant.representativeName} (인)`;

    ws.getCell('A6').value = '유효기한';
    ws.getCell('B6').value = quotation.validUntil;
    ws.getCell('D6').value = '수신처 사업자';
    ws.getCell('E6').value = partner?.bizRegNo || '-';

    const headerRow = ws.getRow(8);
    headerRow.values = ['순번', '품명', '규격·옵션', '수량', '단가', '공급가액', '비고'];
    headerRow.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F4F8' } };
      cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });

    quotation.lines.forEach((line, idx) => {
      const r = ws.getRow(9 + idx);
      r.values = [
        idx + 1,
        line.itemName,
        line.optionSummary || line.sku,
        line.qty,
        line.unitPriceKrw,
        line.supplyAmountKrw,
        quotation.quoteDomain === 'RENTAL' ? `${quotation.rentalMonths}개월 월임대료` : '납품조건',
      ];
      r.getCell(5).numFmt = '#,##0';
      r.getCell(6).numFmt = '#,##0';
      r.eachCell((c) => {
        c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      });
    });

    const sumRowIdx = 10 + quotation.lines.length;
    ws.getCell(`D${sumRowIdx}`).value = '공급가액';
    ws.getCell(`E${sumRowIdx}`).value = quotation.supplyAmountKrw;
    ws.getCell(`E${sumRowIdx}`).numFmt = '#,##0';
    ws.getCell(`D${sumRowIdx + 1}`).value = '부가세';
    ws.getCell(`E${sumRowIdx + 1}`).value = quotation.vatAmountKrw;
    ws.getCell(`E${sumRowIdx + 1}`).numFmt = '#,##0';
    ws.getCell(`D${sumRowIdx + 2}`).value = '합계금액';
    ws.getCell(`E${sumRowIdx + 2}`).value = quotation.totalAmountKrw;
    ws.getCell(`E${sumRowIdx + 2}`).numFmt = '#,##0';

    if (tplInfo?.headerNote || quotation.memo) {
      ws.getCell(`A${sumRowIdx + 4}`).value = `특약·비고: ${tplInfo?.headerNote || ''} ${quotation.memo || ''}`.trim();
    }
    if (tplInfo?.footerNote) {
      ws.getCell(`A${sumRowIdx + 5}`).value = tplInfo.footerNote;
    }

    await embedCorporateStamp(wb, ws, tenant, 5.2, 3.2);
  }

  const ab = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const bytes = new Uint8Array(ab);
  return {
    fileName: `${docType}_${quotation.quoteNo}_${quotation.partnerName}.xlsx`,
    base64: bufferToBase64(bytes),
    bytes,
  };
}

export async function generateContractExcel(params: {
  contract: FlContract;
  lines: FlContractLine[];
  partner?: FlPartner;
  tenant: TenantProfile;
  templates: FlDocumentTemplate[];
}): Promise<{ fileName: string; base64: string; bytes: Uint8Array }> {
  const { contract, lines, partner, tenant, templates } = params;
  const isTrade = contract.contractDomain === 'TRADE';
  const docType: DocumentTemplateType = isTrade ? '계약서_유통' : '계약서_렌탈';
  const customTpl = templates.find((t) => t.docType === docType);

  let wb = await loadBaseTemplateWorkbook(docType, templates);
  if (!wb) {
    const ExcelJS = await loadExcelJs();
    wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(isTrade ? '물품공급계약서' : '장비임대차계약서');
    ws.columns = [
      { width: 10 },
      { width: 28 },
      { width: 20 },
      { width: 10 },
      { width: 16 },
      { width: 16 },
      { width: 18 },
    ];

    ws.mergeCells('A1:G1');
    ws.getCell('A1').value = isTrade
      ? '지 게 차  물 품 공 급  표 준 계 약 서'
      : '지 게 차  임 대 차  표 준 계 약 서';
    ws.getCell('A1').font = { size: 15, bold: true };
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 30;

    ws.getCell('A3').value = '계약번호';
    ws.getCell('B3').value = contract.contractNo;
    ws.getCell('D3').value = '계약일자';
    ws.getCell('E3').value = contract.contractDate;

    ws.getCell('A4').value = isTrade ? '매수인(갑)' : '임차인(갑)';
    ws.getCell('B4').value = contract.partnerName;
    ws.getCell('D4').value = '사업자번호';
    ws.getCell('E4').value = partner?.bizRegNo || '-';

    ws.getCell('A5').value = '현장·인도지';
    ws.getCell('B5').value = contract.siteName || contract.siteAddress || '-';
    ws.getCell('D5').value = '계약기간';
    ws.getCell('E5').value = `${contract.startDate} ~ ${contract.endDate}`;

    ws.getCell('A6').value = isTrade ? '매도인(을)' : '임대인(을)';
    ws.getCell('B6').value = tenant.corporateName;
    ws.getCell('D6').value = '을 대표자';
    ws.getCell('E6').value = `${tenant.representativeName} (인)`;

    const hRow = ws.getRow(8);
    hRow.values = ['번호', '품목명', '시리얼·옵션', '수량', '계약단가', '공급가액', '비고'];
    hRow.eachCell((c) => {
      c.font = { bold: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F4F8' } };
      c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });

    lines.forEach((l, i) => {
      const r = ws.getRow(9 + i);
      r.values = [
        i + 1,
        l.itemName,
        l.assignedSerialNo || l.optionSummary || l.sku,
        l.quantity,
        l.unitPriceKrw,
        l.supplyAmountKrw,
        isTrade ? '인도조건' : '월 임대료',
      ];
      r.getCell(5).numFmt = '#,##0';
      r.getCell(6).numFmt = '#,##0';
      r.eachCell((c) => {
        c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      });
    });

    const clauseStart = 11 + lines.length;
    const clauses = isTrade
      ? [
          '제1조 목적: 매도인(을)은 상기 지게차 및 부속품을 계약 조건에 따라 매수인(갑)에게 공급한다.',
          '제2조 대금결제: 공급가액 부가세 별도이며 약정 마감일 및 지급기일에 계좌입금한다.',
          '제3조 하자담보: 제조사 및 공급사 보증기간 내 발생 결함은 공급사 정비중개 또는 반품기준에 따른다.',
          `특약사항: ${contract.specialTerms || customTpl?.headerNote || '없음'}`,
        ]
      : [
          '제1조 목적: 임대인(을)은 상기 지게차를 임차인(갑)에게 임대하고 임차인은 약정 임대료를 지급한다.',
          '제2조 일할정산: 월 중 출고·반납 또는 교환 발생 시 실가동일수 기준으로 일할 정산한다.',
          '제3조 정비책임: 정상 운용 중 소모품 및 정기 순회점검은 임대인이 지원하며 임의 훼손은 임차인이 부담한다.',
          `특약사항: ${contract.specialTerms || customTpl?.headerNote || '없음'}`,
        ];
    clauses.forEach((txt, idx) => {
      ws.getCell(`A${clauseStart + idx}`).value = txt;
    });

    await embedCorporateStamp(wb, ws, tenant, 5.2, 4.8);
  } else {
    const ws = wb.worksheets[0];
    if (ws) {
      applyTokenReplacements(ws, {
        '{Today}': contract.contractDate,
        '{계약번호}': contract.contractNo,
        '{계약일자}': contract.contractDate,
        '{거래처명}': contract.partnerName,
        '{고객상호}': contract.partnerName,
        '{고객명}': contract.partnerName,
        '{사업자등록번호}': partner?.bizRegNo || '',
        '{고객사업자등록번호}': partner?.bizRegNo || '',
        '{대표자}': partner?.representative || '',
        '{현장명}': contract.siteName || '',
        '{현장주소}': contract.siteAddress || partner?.address || '',
        '{테넌트상호}': tenant.corporateName,
        '{테넌트사업자등록번호}': tenant.businessNumber,
        '{테넌트대표}': tenant.representativeName,
        '{테넌트주소}': tenant.businessAddress,
        '{테넌트전화}': tenant.tel,
        '{테넌트팩스}': tenant.fax,
        '{영업담당자}': tenant.representativeName,
        '{영업담당자연락처}': tenant.tel,
        '{시작일}': contract.startDate,
        '{종료일}': contract.endDate,
        '{공급가액}': contract.supplyAmountKrw.toLocaleString('ko-KR'),
        '{합계금액}': contract.totalAmountKrw.toLocaleString('ko-KR'),
        '주식회사 기연리프트': tenant.corporateName,
        기연리프트: tenant.displayName,
      });
      await embedCorporateStamp(wb, ws, tenant, 5.2, 5.0);
    }
  }

  const ab = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const bytes = new Uint8Array(ab);
  return {
    fileName: `${docType}_${contract.contractNo}_${contract.partnerName}.xlsx`,
    base64: bufferToBase64(bytes),
    bytes,
  };
}

export async function generateTransactionStatementExcel(params: {
  billing: FlBilling;
  partner?: FlPartner;
  tenant: TenantProfile;
  templates: FlDocumentTemplate[];
}): Promise<{ fileName: string; base64: string; bytes: Uint8Array }> {
  const { billing, partner, tenant, templates } = params;
  const docType: DocumentTemplateType = '거래명세서';

  let wb = await loadBaseTemplateWorkbook(docType, templates);
  if (wb && wb.worksheets[0]) {
    const ws = wb.worksheets[0];
    applyTokenReplacements(ws, {
      '{테넌트사업자등록번호}': tenant.businessNumber,
      '{테넌트상호}': tenant.corporateName,
      '{테넌트대표}': tenant.representativeName,
      '{테넌트주소}': tenant.businessAddress,
      '{테넌트업태}': tenant.businessCategory,
      '{테넌트종목}': tenant.businessItem,
      '{영업담당자}': tenant.representativeName,
      '{영업담당자연락처}': tenant.tel,
      '{테넌트계산서담당자}': '회계담당',
      '{테넌트전화}': tenant.tel,
      '{테넌트세금계산서메일}': tenant.taxEmail,
      '{작성일자}': billing.billingDate,
      '{테넌트계좌}': `${partner?.bankName || ''} ${partner?.bankAccount || ''}`.trim(),
      '{고객사업자등록증번호}': partner?.bizRegNo || '',
      '{고객상호}': billing.partnerName,
      '{고객대표}': partner?.representative || '',
      '{고객주소}': partner?.address || '',
      '{고객업태}': partner?.bizType || '',
      '{고객종목}': partner?.bizItem || '',
      '{현장담당자}': partner?.representative || billing.partnerName,
      '{현장담당자연락처}': partner?.phone || '',
      '{계산서담당자}': partner?.representative || '',
      '{계산서메일}': partner?.taxEmail || partner?.email || '',
      '{현장명}': billing.billingNo,
    });

    billing.lines.slice(0, 13).forEach((l, idx) => {
      const r = 16 + idx;
      ws.getCell(`B${r}`).value = idx + 1;
      ws.getCell(`E${r}`).value = l.description;
      ws.getCell(`Q${r}`).value = l.qty;
      ws.getCell(`R${r}`).value = Math.round(l.supplyAmountKrw / Math.max(1, l.qty));
      ws.getCell(`T${r}`).value = l.supplyAmountKrw;
      ws.getCell(`W${r}`).value = l.vatAmountKrw;
      ws.getCell(`Y${r}`).value = l.supplyAmountKrw + l.vatAmountKrw;
    });
    await embedCorporateStamp(wb, ws, tenant, 11.2, 5.2);
  } else {
    const ExcelJS = await loadExcelJs();
    wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('거래명세서');
    ws.mergeCells('A1:G1');
    ws.getCell('A1').value = '거 래 명 세 서';
    ws.getCell('A1').font = { size: 16, bold: true };
    ws.getCell('A3').value = '청구번호';
    ws.getCell('B3').value = billing.billingNo;
    ws.getCell('D3').value = '공급자';
    ws.getCell('E3').value = `${tenant.corporateName} (${tenant.businessNumber})`;
    ws.getCell('A4').value = '거래처';
    ws.getCell('B4').value = `${billing.partnerName} (${partner?.bizRegNo || '-'})`;
    ws.getCell('D4').value = '작성일자';
    ws.getCell('E4').value = billing.billingDate;

    ws.getRow(6).values = ['순번', '품명·내역', '수량', '공급가액', '부가세', '합계'];
    billing.lines.forEach((l, i) => {
      ws.getRow(7 + i).values = [
        i + 1,
        l.description,
        l.qty,
        l.supplyAmountKrw,
        l.vatAmountKrw,
        l.supplyAmountKrw + l.vatAmountKrw,
      ];
    });
    await embedCorporateStamp(wb, ws, tenant, 5.0, 2.8);
  }

  const ab = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const bytes = new Uint8Array(ab);
  return {
    fileName: `거래명세서_${billing.billingNo}_${billing.partnerName}.xlsx`,
    base64: bufferToBase64(bytes),
    bytes,
  };
}

export function downloadExcelFile(fileName: string, bytes: Uint8Array): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function openExcelInAgent(fileName: string, base64Content: string): Promise<string> {
  const resp = await fetchWithAgentFallback('/api/open-excel-binary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantCode: getActiveAgentTenantCode(),
      fileName,
      fileContent: base64Content,
    }),
  });
  if (!resp.ok) {
    notifyAgentRequired('엑셀 문서 편집');
    throw new Error('로컬 에이전트 엑셀 열기 실패: eBro Agent 실행 상태를 확인해 주세요.');
  }
  const json = (await resp.json()) as { success?: boolean; filePath?: string; message?: string };
  if (!json.success || !json.filePath) {
    throw new Error(json.message || '로컬 에이전트 엑셀 파일 경로를 수신하지 못했습니다.');
  }
  return json.filePath;
}

export async function convertExcelToPdfViaAgent(params: {
  fileName: string;
  base64Content?: string;
  localEditedPath?: string | null;
}): Promise<{ fileName: string; base64: string; engine?: string }> {
  const resp = await fetchWithAgentFallback('/api/convert-excel-to-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeout: 45000,
    requireAgent: true,
    actionName: 'PDF 문서 변환',
    body: JSON.stringify({
      tenantCode: getActiveAgentTenantCode(),
      fileName: params.fileName,
      ...(params.localEditedPath
        ? { localPath: params.localEditedPath }
        : { fileContent: params.base64Content || '' }),
    }),
  });
  if (resp.status === 404) {
    throw new Error('로컬 에이전트 PDF 변환 모듈 업데이트가 필요합니다. 에이전트를 재시작한 뒤 다시 시도해 주세요.');
  }
  if (!resp.ok) {
    const raw = await resp.text().catch(() => '');
    let detail = raw || resp.statusText;
    try {
      const errJson = JSON.parse(raw) as { error?: string; message?: string };
      if (errJson.error || errJson.message) {
        detail = errJson.error || errJson.message || detail;
      }
    } catch {
      // 원문 텍스트 유지
    }
    throw new Error(`PDF 변환 실패: ${detail}`);
  }
  const json = (await resp.json()) as {
    success?: boolean;
    fileName?: string;
    pdfBase64?: string;
    engine?: string;
    error?: string;
    message?: string;
  };
  if (!json.success || !json.pdfBase64) {
    throw new Error(json.error || json.message || '로컬 에이전트 PDF 변환 결과를 수신하지 못했습니다.');
  }
  return {
    fileName: json.fileName || params.fileName.replace(/\.(xlsx|xls|xlsm)$/i, '.pdf'),
    base64: json.pdfBase64,
    engine: json.engine,
  };
}

export async function sendDocumentEmailViaAgent(params: {
  tenant: TenantProfile;
  to: string;
  cc?: string;
  subject: string;
  body: string;
  fileName: string;
  localEditedPath?: string | null;
  base64Content?: string;
}): Promise<void> {
  const mail = params.tenant.features?.officialMailConfig;
  if (!mail?.googleEmail || !mail?.gmailAppPassword) {
    throw new Error('테넌트 공식 이메일 계정 설정이 누락되어 있습니다. 시스템 설정 또는 테넌트 관리센터를 확인해 주세요.');
  }
  const contentType = params.fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : undefined;
  const attachments = params.localEditedPath
    ? [{ filename: params.fileName, localPath: params.localEditedPath, contentType }]
    : params.base64Content
      ? [{ filename: params.fileName, content: params.base64Content, contentType }]
      : [];

  const resolvedPassword = decryptSecret(mail.gmailAppPassword);

  const resp = await fetchWithAgentFallback('/api/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeout: 25000,
    requireAgent: true,
    actionName: '공식 이메일 발송',
    body: JSON.stringify({
      tenantCode: params.tenant.tenantCode || getActiveAgentTenantCode(),
      to: params.to,
      cc: params.cc,
      subject: params.subject,
      body: params.body,
      googleEmail: mail.googleEmail,
      gmailAppPassword: resolvedPassword,
      smtpProvider: mail.smtpProvider || 'GMAIL',
      smtpHost: mail.smtpHost || 'smtp.gmail.com',
      smtpPort: mail.smtpPort || 465,
      fromName: mail.senderName || params.tenant.corporateName,
      attachments,
      convertExcelToPdf: false,
      asyncQueue: false,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`공식 이메일 발송 실패: ${text || resp.statusText}`);
  }
}


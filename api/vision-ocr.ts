import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'crypto';

export type VisionTaskType =
  | 'ODOMETER'
  | 'FUEL_RECEIPT'
  | 'BUSINESS_LICENSE'
  | 'BANKBOOK'
  | 'CONTACT_CARD'
  | 'ASSET_NO';

export type OcrEngineType = 'GROQ' | 'GEMINI' | 'OPENAI' | 'UPSTAGE' | 'CLOVA';

const VAULT_PREFIX = '__EBRO_ENC__v1__';
const VAULT_CIPHER_KEY = 0x4f;

const HUB_SUPABASE_URL = 'https://lkohpffieaanwhohttbu.supabase.co';
const HUB_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxrb2hwZmZpZWFhbndob2h0dGJ1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI5ODkxOTQsImV4cCI6MjEwODU2NTE5NH0.lOXz6JWfLNcfH4ApH74F7qtlPky8lVwGiAqY_ybSZ6E';
const RETIRED_PROJECT_REFS = [
  'nyfashwbdcepncpdwpdb',
  'idfecoovqkjopgbezcpo',
  'uvmhqwpkmzxrrlkeguul',
  'mluhhrbcogvsalkchrdp',
];

function resolveCentralSupabaseConfig(): { url: string; anonKey: string } {
  const rawUrl = String(process.env.VITE_CENTRAL_SUPABASE_URL || '').trim();
  const rawKey = String(process.env.VITE_CENTRAL_SUPABASE_ANON_KEY || '').trim();
  if (!rawUrl || !rawKey || RETIRED_PROJECT_REFS.some((ref) => rawUrl.includes(ref))) {
    return { url: HUB_SUPABASE_URL, anonKey: HUB_SUPABASE_ANON_KEY };
  }
  return { url: rawUrl, anonKey: rawKey };
}

function decryptVaultSecret(cipherText: string): string {
  const rawInput = String(cipherText || '').trim();
  if (!rawInput || !rawInput.startsWith(VAULT_PREFIX)) {
    return rawInput;
  }
  try {
    const raw = rawInput.slice(VAULT_PREFIX.length);
    const sepIdx = raw.indexOf('__');
    if (sepIdx === -1) return '';
    const checksum = raw.slice(0, sepIdx);
    const b64 = raw.slice(sepIdx + 2);
    const buf = Buffer.from(b64, 'base64');
    const out = Buffer.allocUnsafe(buf.length);
    for (let i = 0; i < buf.length; i++) {
      out[i] = buf[i] ^ (VAULT_CIPHER_KEY + (i % 7));
    }
    const plainText = out.toString('utf8');
    const digest = crypto.createHash('sha256').update(plainText, 'utf8').digest('hex').slice(0, 8);
    return digest === checksum ? plainText : '';
  } catch {
    return '';
  }
}

interface TenantOcrConfigRow {
  tenant_id: string;
  tenant_code: string;
  engine: OcrEngineType;
  model_name?: string | null;
  api_key_encrypted?: string | null;
  api_endpoint?: string | null;
  engine_configs?: Record<
    string,
    { apiKeyEncrypted?: string; modelName?: string; apiEndpoint?: string }
  > | null;
  is_active: boolean;
}

interface ResolvedOcrRuntime {
  tenantId: string;
  tenantCode: string;
  engine: OcrEngineType;
  modelName: string;
  apiKey: string;
  apiEndpoint: string;
  isActive: boolean;
}

const ocrConfigCache = new Map<string, { expiresAt: number; row: TenantOcrConfigRow }>();

function defaultModelForEngine(engine: OcrEngineType): string {
  switch (engine) {
    case 'GROQ':
      return 'qwen/qwen3.8-27b';
    case 'GEMINI':
      return 'gemini-2.0-flash';
    case 'OPENAI':
      return 'gpt-4o-mini';
    case 'UPSTAGE':
      return 'ocr';
    case 'CLOVA':
      return 'general';
  }
}

async function fetchTenantOcrConfigRow(
  tenantId?: string,
  tenantCode?: string,
  skipCache = false
): Promise<TenantOcrConfigRow | null> {
  const cleanId = String(tenantId || '').trim();
  const cleanCode = String(tenantCode || '').trim();
  const cacheKey = `${cleanId}|${cleanCode}`;
  if (!skipCache) {
    const cached = ocrConfigCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.row;
    }
  }

  const { url, anonKey } = resolveCentralSupabaseConfig();
  const filters: string[] = [];
  if (cleanId) filters.push(`tenant_id=eq.${encodeURIComponent(cleanId)}`);
  else if (cleanCode) filters.push(`tenant_code=eq.${encodeURIComponent(cleanCode)}`);
  else filters.push(`tenant_id=eq.${encodeURIComponent('tenant-ebro-fl')}`);

  const endpoint = `${url}/rest/v1/core_tenant_ocr_configs?select=*&${filters.join('&')}&limit=1`;
  const resp = await fetch(endpoint, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`테넌트 OCR 설정 조회 실패 (HTTP ${resp.status}): ${errText}`);
  }
  const rows = (await resp.json()) as TenantOcrConfigRow[];
  const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  if (row) {
    ocrConfigCache.set(cacheKey, { expiresAt: Date.now() + 15000, row });
  }
  return row;
}

async function resolveTenantOcrRuntime(
  tenantId?: string,
  tenantCode?: string,
  skipCache = false
): Promise<ResolvedOcrRuntime> {
  const row = await fetchTenantOcrConfigRow(tenantId, tenantCode, skipCache);
  if (!row) {
    throw new Error(
      '해당 테넌트의 OCR 엔진 설정이 등록되어 있지 않습니다. 시스템 설정에서 엔진과 인증키를 저장해 주세요.'
    );
  }
  if (!row.is_active) {
    throw new Error('해당 테넌트의 OCR 기능이 비활성화되어 있습니다.');
  }

  const engine = (String(row.engine || 'GROQ').toUpperCase() as OcrEngineType) || 'GROQ';
  const slot = row.engine_configs?.[engine];
  const rawEncryptedKey = String(row.api_key_encrypted || slot?.apiKeyEncrypted || '').trim();
  const apiKey = decryptVaultSecret(rawEncryptedKey).trim();
  if (!apiKey) {
    throw new Error(
      `테넌트(${row.tenant_code})의 ${engine} OCR 인증키가 설정되어 있지 않습니다. 시스템 설정에서 인증키를 등록해 주세요.`
    );
  }

  const modelName = String(row.model_name || slot?.modelName || defaultModelForEngine(engine)).trim();
  const apiEndpoint = String(row.api_endpoint || slot?.apiEndpoint || '').trim();

  return {
    tenantId: row.tenant_id,
    tenantCode: row.tenant_code,
    engine,
    modelName,
    apiKey,
    apiEndpoint,
    isActive: row.is_active,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-tenant-id, x-tenant-code');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const body = req.body || {};
  const tenantId = String(body.tenantId || req.headers['x-tenant-id'] || '').trim() || undefined;
  const tenantCode = String(body.tenantCode || req.headers['x-tenant-code'] || '').trim() || undefined;
  const t0 = Date.now();

  // ── 실시간 사용 가능 모델 목록 조회 액션 (엔진 최신화) ──
  if (body.action === 'LIST_MODELS') {
    try {
      let engine: OcrEngineType;
      let apiKey: string;

      if (body.testApiKey && String(body.testApiKey).trim()) {
        engine = (String(body.testEngine || 'GROQ').toUpperCase() as OcrEngineType) || 'GROQ';
        apiKey = decryptVaultSecret(String(body.testApiKey).trim());
      } else {
        const runtime = await resolveTenantOcrRuntime(tenantId, tenantCode, true);
        engine = (String(body.testEngine || runtime.engine).toUpperCase() as OcrEngineType) || runtime.engine;
        apiKey = runtime.apiKey;
      }

      const models = await fetchLiveModelsForEngine(engine, apiKey);
      return res.status(200).json({
        success: true,
        engine,
        models,
        elapsedMs: Date.now() - t0,
      });
    } catch (err: any) {
      return res.status(200).json({
        success: false,
        error: err?.message || '사용 가능 모델 목록 조회 실패',
        models: [],
        elapsedMs: Date.now() - t0,
      });
    }
  }

  // ── 연결 테스트 액션 (신규 서버리스 함수 추가 없이 통합 처리) ──
  if (body.action === 'TEST_CONNECTION') {
    try {
      let engine: OcrEngineType;
      let modelName: string;
      let apiKey: string;
      let apiEndpoint: string;

      if (body.testApiKey && String(body.testApiKey).trim()) {
        engine = (String(body.testEngine || 'GROQ').toUpperCase() as OcrEngineType) || 'GROQ';
        apiKey = decryptVaultSecret(String(body.testApiKey).trim());
        modelName = String(body.testModelName || defaultModelForEngine(engine)).trim();
        apiEndpoint = String(body.testApiEndpoint || '').trim();
      } else {
        const runtime = await resolveTenantOcrRuntime(tenantId, tenantCode, true);
        engine = runtime.engine;
        modelName = String(body.testModelName || runtime.modelName).trim();
        apiKey = runtime.apiKey;
        apiEndpoint = String(body.testApiEndpoint || runtime.apiEndpoint).trim();
      }

      const testResult = await testEngineConnection({ engine, modelName, apiKey, apiEndpoint });
      return res.status(200).json({
        success: testResult.ok,
        engine,
        model: modelName,
        message: testResult.message,
        elapsedMs: Date.now() - t0,
      });
    } catch (err: any) {
      return res.status(200).json({
        success: false,
        error: err?.message || '연결 테스트 실패',
        elapsedMs: Date.now() - t0,
      });
    }
  }

  const { imageBase64, taskType, vehicleContext, assetContext, textHint } = body;

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ error: 'Missing imageBase64' });
  }

  const cleanImage = imageBase64.startsWith('data:')
    ? imageBase64
    : `data:image/jpeg;base64,${imageBase64}`;

  try {
    const runtime = await resolveTenantOcrRuntime(tenantId, tenantCode, false);
    const prompt = buildPromptForTask(taskType, { vehicleContext, assetContext, textHint });
    if (!prompt) {
      return res.status(400).json({
        error:
          'Invalid taskType. Must be ODOMETER, FUEL_RECEIPT, BUSINESS_LICENSE, BANKBOOK, CONTACT_CARD, or ASSET_NO',
      });
    }

    const result = await callTenantVisionEngine(runtime, prompt, cleanImage);
    const elapsedMs = Date.now() - t0;
    return res.status(200).json({
      success: true,
      engine: runtime.engine,
      model: runtime.modelName,
      taskType,
      elapsedMs,
      data: result,
    });
  } catch (error: any) {
    console.error('[Vision OCR API] Exception:', error);
    return res.status(200).json({
      success: false,
      error: error?.message || 'Vision analysis failed',
      elapsedMs: Date.now() - t0,
      data: null,
    });
  }
}

function buildPromptForTask(
  taskType: VisionTaskType,
  ctx: { vehicleContext?: any; assetContext?: any; textHint?: string }
): string | null {
  if (taskType === 'ODOMETER') {
    const currentMileageHint = ctx.vehicleContext?.currentMileage
      ? `(참고: 직전 누적거리 약 ${ctx.vehicleContext.currentMileage} km)`
      : '';
    return `당신은 자동차 계기판 주행거리 인식 전문가입니다.
제공된 자동차 계기판 사진에서 총 누적 주행거리(총 주행거리, ODO, ODOMETER, TOTAL km)를 추출하세요.

[주의사항]:
1. TRIP A, TRIP B, 구간거리(보통 10~999km 수준)는 절대 추출하지 마세요.
2. 계기판의 총 누적 주행거리(보통 10,000 ~ 400,000 km 범위)만을 정확히 판별하세요. ${currentMileageHint}
3. 속도계(0~220km/h), RPM, 외기온도(-20~40°C), 연비(km/L)와 혼동하지 마세요.
4. 반드시 유효한 JSON 형식으로만 응답하세요. 다른 설명은 일절 포함하지 마세요.

JSON 응답 포맷:
{
  "mileage": 125430,
  "confidence": 0.95,
  "unit": "km",
  "rawText": "ODO 125430 km"
}`;
  }

  if (taskType === 'FUEL_RECEIPT') {
    const defaultFuelHint = ctx.vehicleContext?.fuelType
      ? `(참고: 이 차량의 기본유종은 ${ctx.vehicleContext.fuelType})`
      : '';
    return `당신은 한국 주유소 영수증 회계 전표 인식 전문가입니다.
제공된 주유 영수증 사진에서 아래 핵심 정보를 추출하세요:
1. 주유일시 (fuelDate): "YYYY-MM-DD HH:mm" 형태
2. 주유소 상호 (gasStationName)
3. 유종 (fuelType): '경유' | '휘발유' | 'LPG' | '전기' 중 하나. ${defaultFuelHint}
4. 주유량 (fuelVolume): 리터(L) 단위 숫자
5. 결제금액 (fuelAmount): 총 결제금액(원) 정수 숫자
6. 리터단가 (unitPrice): 1리터당 단가(원) 정수 숫자
7. 결제구분 (paymentMethod): 'CORPORATE_CARD' 또는 'PERSONAL_EXPENSE'
8. 카드번호끝4자리 (cardLast4): 확인 가능한 경우 4자리 숫자

반드시 유효한 JSON 형식으로만 응답하세요.`;
  }

  if (taskType === 'BUSINESS_LICENSE') {
    const hintClause = ctx.textHint ? `\n[추출 보조 텍스트 힌트]:\n${ctx.textHint.slice(0, 1500)}` : '';
    return `당신은 대한민국 국세청 사업자등록증 문서 분석 전문 AI입니다.
제공된 사업자등록증 이미지(또는 스캔본/사진)를 정밀 분석하여 아래의 핵심 사업자 정보들을 추출하세요.${hintClause}

[추출 항목 및 포맷 규칙]:
1. bizRegNo (사업자등록번호): 10자리 숫자 (반드시 "000-00-00000" 하이픈 3단 형식).
2. companyName (상호 또는 법인명): 사업자등록증 상단의 "법인명(단체명)" 또는 "상호".
3. representative (대표자 성명): 대표자 성명.
4. openingDate (개업연월일): "YYYY-MM-DD" 포맷.
5. address (사업장 소재지): 사업장 소재지 전체 도로명 주소.
6. headOfficeAddress (본점 소재지): 기재되어 있는 경우 본점 주소 (없으면 null).
7. bizType (업태): 사업의 종류 중 "업태".
8. bizItem (종목): 사업의 종류 중 "종목".
9. taxEmail (세금계산서 전용 이메일): 기재된 이메일 주소가 있으면 추출, 없으면 null.
10. repContact (대표 전화번호): 기재된 전화번호가 있으면 추출, 없으면 null.
11. isCorporate (법인 여부): 법인사업자이면 true, 개인사업자이면 false.

반드시 유효한 JSON 형식으로만 응답하세요. 백틱(\`\`\`)이나 마크다운 설명은 일절 포함하지 마세요.`;
  }

  if (taskType === 'BANKBOOK') {
    const hintClause = ctx.textHint ? `\n[추출 보조 텍스트 힌트]:\n${ctx.textHint.slice(0, 1500)}` : '';
    return `당신은 대한민국 금융기관 통장사본 및 계좌개설확인서 문서 분석 전문 AI입니다.
제공된 통장사본 이미지에서 아래 3가지 핵심 입금 계좌 정보를 추출하세요.${hintClause}

1. bankName (은행명): 한국 표준 은행명 ("국민은행", "신한은행", "기업은행", "우리은행", "하나은행", "농협은행", "산업은행", "아이엠뱅크", "부산은행", "경남은행", "광주은행", "전북은행", "제주은행", "수협은행", "새마을금고", "신협", "우체국", "카카오뱅크", "케이뱅크", "토스뱅크", "제일은행" 중 하나로 정규화).
2. bankAccount (계좌번호): 하이픈(-) 유지, 계좌번호 숫자열 추출.
3. bankHolder (예금주): 통장에 기재된 예금주 성명 또는 법인/상호명.

반드시 유효한 JSON 형식으로만 응답하세요.`;
  }

  if (taskType === 'CONTACT_CARD') {
    const hintClause = ctx.textHint ? `\n[추출 보조 텍스트 힌트]:\n${ctx.textHint.slice(0, 1500)}` : '';
    return `당신은 명함 및 이메일 서명 인식 전문가입니다.
제공된 명함 사진 또는 이메일 서명 이미지에서 companyName, name, position, contact, email을 추출하여 반드시 유효한 JSON 형식으로만 응답하세요.${hintClause}`;
  }

  if (taskType === 'ASSET_NO') {
    const expectedModelsStr =
      Array.isArray(ctx.assetContext?.expectedModels) && ctx.assetContext.expectedModels.length > 0
        ? `\n[현재 할당 대상 모델]: ${ctx.assetContext.expectedModels.join(', ')}`
        : '';
    const candidatesStr =
      Array.isArray(ctx.assetContext?.candidateAssetNos) &&
      ctx.assetContext.candidateAssetNos.length > 0
        ? `\n[현재 주기장 가용 자산번호 후보 목록]:\n${ctx.assetContext.candidateAssetNos.slice(0, 120).join(', ')}`
        : '';
    return `당신은 건설장비·지게차·고소작업대 차체에 부착된 자산번호(관리번호) 스티커 및 명판 시리얼번호를 판독하는 현장 장비 OCR 전문가입니다.${expectedModelsStr}${candidatesStr}
제공된 이미지에서 assetNo, matchedCandidate, serialNo, modelName, rawTokens, confidence, rawText를 반드시 유효한 JSON 형식으로만 응답하세요.`;
  }

  return null;
}

function parseJsonResponseText(raw: string): any {
  const cleaned = String(raw || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  return JSON.parse(cleaned);
}

async function fetchLiveModelsForEngine(
  engine: OcrEngineType,
  apiKey: string
): Promise<{ id: string; recommended: boolean }[]> {
  if (engine === 'CLOVA') {
    return [
      { id: 'general', recommended: true },
      { id: 'template', recommended: false },
    ];
  }
  if (!apiKey) {
    throw new Error('인증키가 입력되어 있지 않습니다.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    if (engine === 'GROQ') {
      const r = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(`Groq 모델 조회 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}`);
      }
      const json = (await r.json()) as { data?: { id?: string; active?: boolean }[] };
      const excluded = ['whisper', 'tts', 'playai', 'guard', 'embed', 'orpheus', 'allam', 'distil'];
      const visionHints = ['qwen', 'vision', 'vl', 'scout', 'maverick', 'pixtral', 'multimodal', 'llava'];
      const list = (json.data || [])
        .filter((m) => m.id && m.active !== false)
        .map((m) => String(m.id))
        .filter((id) => !excluded.some((ex) => id.toLowerCase().includes(ex)));

      const scored = list.map((id) => {
        const lower = id.toLowerCase();
        const recommended = visionHints.some((h) => lower.includes(h));
        return { id, recommended };
      });
      scored.sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        return b.id.localeCompare(a.id);
      });
      return scored;
    }

    if (engine === 'GEMINI') {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
        { signal: controller.signal }
      );
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(`Gemini 모델 조회 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}`);
      }
      const json = (await r.json()) as {
        models?: { name?: string; supportedGenerationMethods?: string[] }[];
      };
      const list = (json.models || [])
        .filter(
          (m) =>
            m.name &&
            m.name.toLowerCase().includes('gemini') &&
            !m.name.toLowerCase().includes('embedding') &&
            (m.supportedGenerationMethods || []).includes('generateContent')
        )
        .map((m) => String(m.name).replace(/^models\//, ''));

      const scored = list.map((id) => ({
        id,
        recommended: id.includes('flash') && !id.includes('8b') && !id.includes('exp'),
      }));
      scored.sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        return b.id.localeCompare(a.id);
      });
      return scored;
    }

    if (engine === 'OPENAI') {
      const r = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(`OpenAI 모델 조회 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}`);
      }
      const json = (await r.json()) as { data?: { id?: string }[] };
      const excluded = ['audio', 'realtime', 'transcribe', 'tts', 'search', 'embed', 'instruct', 'whisper', 'dall', 'moderation'];
      const allowedPrefix = ['gpt-5', 'gpt-4.1', 'gpt-4o', 'o4-mini', 'o3'];
      const list = (json.data || [])
        .map((m) => String(m.id || ''))
        .filter(
          (id) =>
            id &&
            allowedPrefix.some((p) => id.startsWith(p)) &&
            !excluded.some((ex) => id.includes(ex))
        );
      const scored = list.map((id) => ({
        id,
        recommended: id === 'gpt-4o-mini' || id === 'gpt-4.1-mini' || id === 'gpt-5-mini' || id === 'gpt-4o',
      }));
      scored.sort((a, b) => {
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        return b.id.localeCompare(a.id);
      });
      return scored;
    }

    if (engine === 'UPSTAGE') {
      const r = await fetch('https://api.upstage.ai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      const base = [
        { id: 'ocr', recommended: true },
        { id: 'document-parse', recommended: true },
      ];
      if (!r.ok) return base;
      const json = (await r.json()) as { data?: { id?: string }[] };
      const extra = (json.data || [])
        .map((m) => String(m.id || ''))
        .filter((id) => id && !base.some((b) => b.id === id))
        .map((id) => ({ id, recommended: false }));
      return [...base, ...extra];
    }

    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function testEngineConnection(params: {
  engine: OcrEngineType;
  modelName: string;
  apiKey: string;
  apiEndpoint: string;
}): Promise<{ ok: boolean; message: string }> {
  const { engine, modelName, apiKey, apiEndpoint } = params;
  if (!apiKey) {
    return { ok: false, message: '인증키가 입력되어 있지 않습니다.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    if (engine === 'GROQ') {
      const r = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        return { ok: false, message: `Groq 인증 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}` };
      }
      return { ok: true, message: `Groq API 연결 정상 (모델: ${modelName})` };
    }

    if (engine === 'OPENAI') {
      const r = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        return { ok: false, message: `OpenAI 인증 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}` };
      }
      return { ok: true, message: `OpenAI API 연결 정상 (모델: ${modelName})` };
    }

    if (engine === 'GEMINI') {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
        { signal: controller.signal }
      );
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        return { ok: false, message: `Gemini 인증 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}` };
      }
      return { ok: true, message: `Gemini API 연결 정상 (모델: ${modelName})` };
    }

    if (engine === 'UPSTAGE') {
      const r = await fetch('https://api.upstage.ai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        return { ok: false, message: `Upstage 인증 실패 (HTTP ${r.status}): ${txt.slice(0, 160)}` };
      }
      return { ok: true, message: `Upstage API 연결 정상` };
    }

    if (engine === 'CLOVA') {
      if (!apiEndpoint) {
        return { ok: false, message: '네이버 클로바 OCR은 호출 주소(Invoke URL)가 필수입니다.' };
      }
      return { ok: true, message: '네이버 클로바 호출 주소 및 시크릿 키 형식 확인 완료' };
    }

    return { ok: false, message: `지원하지 않는 OCR 엔진입니다: ${engine}` };
  } catch (e: any) {
    return { ok: false, message: e?.message || '연결 시간 초과 또는 네트워크 오류' };
  } finally {
    clearTimeout(timeout);
  }
}

async function callTenantVisionEngine(
  runtime: ResolvedOcrRuntime,
  prompt: string,
  imageUrl: string
): Promise<any> {
  const { engine, modelName, apiKey, apiEndpoint } = runtime;

  if (engine === 'GROQ') {
    const modelsToTry = Array.from(
      new Set([
        modelName,
        'qwen/qwen3.8-27b',
        'qwen/qwen3.6-27b',
      ].filter(Boolean))
    );
    let lastError = 'Groq Vision API 응답 없음';
    for (const model of modelsToTry) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 14000);
      try {
        const groqRes = await fetch(
          apiEndpoint || 'https://api.groq.com/openai/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: prompt },
                    { type: 'image_url', image_url: { url: imageUrl } },
                  ],
                },
              ],
              response_format: { type: 'json_object' },
              temperature: 0.1,
              max_tokens: 700,
            }),
            signal: controller.signal,
          }
        );
        if (groqRes.ok) {
          const data = (await groqRes.json()) as any;
          const content = data?.choices?.[0]?.message?.content;
          if (content) return parseJsonResponseText(content);
        } else {
          const errText = await groqRes.text().catch(() => '');
          lastError = `Groq HTTP ${groqRes.status}: ${errText.slice(0, 180)}`;
        }
      } catch (e: any) {
        lastError = e?.message || lastError;
      } finally {
        clearTimeout(timeout);
      }
    }
    throw new Error(lastError);
  }

  if (engine === 'OPENAI') {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(apiEndpoint || 'https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelName || 'gpt-4o-mini',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: imageUrl } },
              ],
            },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.1,
          max_tokens: 700,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }
      const data = (await res.json()) as any;
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new Error('OpenAI Vision 응답이 비어 있습니다.');
      return parseJsonResponseText(content);
    } finally {
      clearTimeout(timeout);
    }
  }

  if (engine === 'GEMINI') {
    const mimeMatch = imageUrl.match(/^data:([^;]+);base64,(.*)$/);
    if (!mimeMatch) {
      throw new Error('유효하지 않은 이미지 데이터 형식입니다.');
    }
    const mimeType = mimeMatch[1];
    const base64Data = mimeMatch[2];
    const targetModel = modelName || 'gemini-2.0-flash';
    const geminiUrl =
      apiEndpoint ||
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 16000);
    try {
      const geminiRes = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: base64Data } },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: 'application/json',
            temperature: 0.1,
          },
        }),
        signal: controller.signal,
      });
      if (!geminiRes.ok) {
        const errText = await geminiRes.text().catch(() => '');
        throw new Error(`Gemini HTTP ${geminiRes.status}: ${errText.slice(0, 180)}`);
      }
      const gData = (await geminiRes.json()) as any;
      const text = gData?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Gemini Vision 응답이 비어 있습니다.');
      return parseJsonResponseText(text);
    } finally {
      clearTimeout(timeout);
    }
  }

  if (engine === 'UPSTAGE') {
    const mimeMatch = imageUrl.match(/^data:([^;]+);base64,(.*)$/);
    if (!mimeMatch) throw new Error('유효하지 않은 이미지 데이터 형식입니다.');
    const buf = Buffer.from(mimeMatch[2], 'base64');
    const form = new FormData();
    form.append('document', new Blob([buf], { type: mimeMatch[1] }), 'document.jpg');
    form.append('model', modelName || 'ocr');

    const res = await fetch(apiEndpoint || 'https://api.upstage.ai/v1/document-digitization', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Upstage HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const uData = (await res.json()) as any;
    return { rawText: uData?.text || '', confidence: uData?.confidence ?? 0.9 };
  }

  if (engine === 'CLOVA') {
    if (!apiEndpoint) {
      throw new Error('네이버 클로바 OCR 호출 주소(Invoke URL)가 설정되어 있지 않습니다.');
    }
    const mimeMatch = imageUrl.match(/^data:image\/([^;]+);base64,(.*)$/);
    const fmt = mimeMatch?.[1] === 'png' ? 'png' : 'jpg';
    const base64Data = mimeMatch ? mimeMatch[2] : imageUrl;

    const res = await fetch(apiEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OCR-SECRET': apiKey,
      },
      body: JSON.stringify({
        version: 'V2',
        requestId: `ocr-${Date.now()}`,
        timestamp: Date.now(),
        images: [{ format: fmt, name: 'document', data: base64Data }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Clova OCR HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const cData = (await res.json()) as any;
    const fields = cData?.images?.[0]?.fields || [];
    const rawText = fields.map((f: any) => f.inferText).filter(Boolean).join(' ');
    return { rawText, confidence: 0.9 };
  }

  throw new Error(`지원하지 않는 OCR 엔진입니다: ${engine}`);
}

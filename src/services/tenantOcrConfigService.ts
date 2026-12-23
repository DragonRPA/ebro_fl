import { centralSupabase, execDbMutation } from '../core/supabase';
import { encryptSecret } from '../utils/cryptoVault';
import type { OcrEngineType, TenantOcrConfig, TenantOcrEngineSlot } from '../types/domain';

export interface OcrEngineOptionMeta {
  engine: OcrEngineType;
  label: string;
  defaultModel: string;
  requiresEndpoint?: boolean;
}

export const OCR_ENGINE_OPTIONS: readonly OcrEngineOptionMeta[] = [
  {
    engine: 'GROQ',
    label: '그록 비전',
    defaultModel: 'qwen/qwen3.8-27b',
  },
  {
    engine: 'GEMINI',
    label: '제미나이 비전',
    defaultModel: 'gemini-2.0-flash',
  },
  {
    engine: 'OPENAI',
    label: '오픈에이아이 비전',
    defaultModel: 'gpt-4o-mini',
  },
  {
    engine: 'UPSTAGE',
    label: '업스테이지 문서판독',
    defaultModel: 'ocr',
  },
  {
    engine: 'CLOVA',
    label: '네이버 클로바',
    defaultModel: 'general',
    requiresEndpoint: true,
  },
] as const;

export function getDefaultModelForOcrEngine(engine: OcrEngineType): string {
  return OCR_ENGINE_OPTIONS.find((x) => x.engine === engine)?.defaultModel || '';
}

interface RawOcrConfigRow {
  tenant_id: string;
  tenant_code: string;
  engine: OcrEngineType;
  model_name?: string | null;
  api_key_encrypted?: string | null;
  api_endpoint?: string | null;
  engine_configs?: Partial<Record<OcrEngineType, TenantOcrEngineSlot>> | null;
  is_active?: boolean | null;
  updated_by?: string | null;
  updated_at?: string | null;
}

export async function fetchTenantOcrConfig(
  tenantId: string,
  tenantCode: string
): Promise<TenantOcrConfig> {
  const { data, error } = await centralSupabase
    .from('core_tenant_ocr_configs')
    .select('*')
    .eq('tenant_id', tenantId)
    .limit(1);

  if (error) {
    throw new Error(`문서판독 엔진 설정 조회 실패: ${error.message}`);
  }

  const row = (Array.isArray(data) && data.length > 0 ? data[0] : null) as RawOcrConfigRow | null;
  if (!row) {
    return {
      tenantId,
      tenantCode,
      engine: 'GROQ',
      modelName: getDefaultModelForOcrEngine('GROQ'),
      apiKeyEncrypted: '',
      apiEndpoint: '',
      engineConfigs: {},
      isActive: true,
      updatedBy: null,
      updatedAt: null,
    };
  }

  const engine = (row.engine || 'GROQ') as OcrEngineType;
  return {
    tenantId: row.tenant_id,
    tenantCode: row.tenant_code || tenantCode,
    engine,
    modelName: row.model_name || getDefaultModelForOcrEngine(engine),
    apiKeyEncrypted: row.api_key_encrypted || '',
    apiEndpoint: row.api_endpoint || '',
    engineConfigs: row.engine_configs || {},
    isActive: row.is_active !== false,
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at || null,
  };
}

export async function saveTenantOcrConfig(params: {
  tenantId: string;
  tenantCode: string;
  engine: OcrEngineType;
  modelName: string;
  plainApiKey?: string;
  existingConfig?: TenantOcrConfig | null;
  apiEndpoint: string;
  cachedModels?: string[];
  isActive: boolean;
  updatedBy: string;
}): Promise<TenantOcrConfig> {
  const {
    tenantId,
    tenantCode,
    engine,
    modelName,
    plainApiKey,
    existingConfig,
    apiEndpoint,
    cachedModels,
    isActive,
    updatedBy,
  } = params;

  const prevSlots: Partial<Record<OcrEngineType, TenantOcrEngineSlot>> = {
    ...(existingConfig?.engineConfigs || {}),
  };
  const trimmedPlain = String(plainApiKey || '').trim();
  const prevSlotKey =
    prevSlots[engine]?.apiKeyEncrypted ||
    (existingConfig?.engine === engine ? existingConfig.apiKeyEncrypted : '') ||
    '';
  const encryptedKey = trimmedPlain ? encryptSecret(trimmedPlain) : prevSlotKey;

  const cleanModel = String(modelName || '').trim() || getDefaultModelForOcrEngine(engine);
  const cleanEndpoint = String(apiEndpoint || '').trim();
  const nextCachedModels =
    cachedModels && cachedModels.length > 0
      ? cachedModels
      : prevSlots[engine]?.cachedModels || [];

  prevSlots[engine] = {
    apiKeyEncrypted: encryptedKey,
    modelName: cleanModel,
    apiEndpoint: cleanEndpoint,
    cachedModels: nextCachedModels,
  };

  const nowIso = new Date().toISOString();
  await execDbMutation('문서판독 엔진 설정 저장', () =>
    centralSupabase.from('core_tenant_ocr_configs').upsert(
      {
        tenant_id: tenantId,
        tenant_code: tenantCode,
        engine,
        model_name: cleanModel,
        api_key_encrypted: encryptedKey,
        api_endpoint: cleanEndpoint,
        engine_configs: prevSlots,
        is_active: isActive,
        updated_by: updatedBy,
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id' }
    )
  );

  return {
    tenantId,
    tenantCode,
    engine,
    modelName: cleanModel,
    apiKeyEncrypted: encryptedKey,
    apiEndpoint: cleanEndpoint,
    engineConfigs: prevSlots,
    isActive,
    updatedBy,
    updatedAt: nowIso,
  };
}

export async function testTenantOcrConnection(params: {
  tenantId: string;
  tenantCode: string;
  engine: OcrEngineType;
  modelName: string;
  plainApiKey?: string;
  apiEndpoint?: string;
}): Promise<{ success: boolean; message: string }> {
  const res = await fetch('/api/vision-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'TEST_CONNECTION',
      tenantId: params.tenantId,
      tenantCode: params.tenantCode,
      testEngine: params.engine,
      testModelName: params.modelName,
      testApiKey: params.plainApiKey ? encryptSecret(params.plainApiKey.trim()) : undefined,
      testApiEndpoint: params.apiEndpoint || undefined,
    }),
  });
  const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
  return {
    success: Boolean(json.success),
    message: json.message || json.error || (json.success ? '연결 확인 완료' : '연결 테스트 실패'),
  };
}

export async function listTenantOcrModels(params: {
  tenantId: string;
  tenantCode: string;
  engine: OcrEngineType;
  plainApiKey?: string;
}): Promise<{ success: boolean; models: { id: string; recommended: boolean }[]; error?: string }> {
  const res = await fetch('/api/vision-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'LIST_MODELS',
      tenantId: params.tenantId,
      tenantCode: params.tenantCode,
      testEngine: params.engine,
      testApiKey: params.plainApiKey ? encryptSecret(params.plainApiKey.trim()) : undefined,
    }),
  });
  const json = (await res.json()) as {
    success?: boolean;
    models?: { id: string; recommended: boolean }[];
    error?: string;
  };
  return {
    success: Boolean(json.success),
    models: Array.isArray(json.models) ? json.models : [],
    error: json.error,
  };
}

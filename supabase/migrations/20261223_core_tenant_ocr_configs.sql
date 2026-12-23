-- 멀티테넌트 OCR 엔진 선택 및 암호화 API 키 저장 테이블 (SSOT)
CREATE TABLE IF NOT EXISTS public.core_tenant_ocr_configs (
  tenant_id TEXT PRIMARY KEY REFERENCES public.core_tenants(id) ON DELETE CASCADE,
  tenant_code TEXT NOT NULL,
  engine TEXT NOT NULL DEFAULT 'GROQ' CHECK (engine IN ('GROQ', 'GEMINI', 'OPENAI', 'UPSTAGE', 'CLOVA')),
  model_name TEXT,
  api_key_encrypted TEXT,
  api_endpoint TEXT,
  engine_configs JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_core_tenant_ocr_configs_tenant_code
  ON public.core_tenant_ocr_configs (tenant_code);

ALTER TABLE public.core_tenant_ocr_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "core_tenant_ocr_configs_select_all" ON public.core_tenant_ocr_configs;
CREATE POLICY "core_tenant_ocr_configs_select_all"
  ON public.core_tenant_ocr_configs
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "core_tenant_ocr_configs_insert_all" ON public.core_tenant_ocr_configs;
CREATE POLICY "core_tenant_ocr_configs_insert_all"
  ON public.core_tenant_ocr_configs
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "core_tenant_ocr_configs_update_all" ON public.core_tenant_ocr_configs;
CREATE POLICY "core_tenant_ocr_configs_update_all"
  ON public.core_tenant_ocr_configs
  FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

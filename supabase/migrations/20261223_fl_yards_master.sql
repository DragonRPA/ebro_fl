-- 테넌트별 주기장(창고) 마스터 테이블 생성
CREATE TABLE IF NOT EXISTS public.fl_yards (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'tenant-ebro-fl',
  yard_code TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT,
  is_main BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  memo TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fl_yards_tenant_id
  ON public.fl_yards (tenant_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fl_yards_tenant_main
  ON public.fl_yards (tenant_id)
  WHERE is_main = TRUE;

ALTER TABLE public.fl_yards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fl_yards_select_all" ON public.fl_yards;
CREATE POLICY "fl_yards_select_all"
  ON public.fl_yards FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "fl_yards_insert_all" ON public.fl_yards;
CREATE POLICY "fl_yards_insert_all"
  ON public.fl_yards FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "fl_yards_update_all" ON public.fl_yards;
CREATE POLICY "fl_yards_update_all"
  ON public.fl_yards FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "fl_yards_delete_all" ON public.fl_yards;
CREATE POLICY "fl_yards_delete_all"
  ON public.fl_yards FOR DELETE TO anon, authenticated USING (true);

-- 기존 테넌트(tenant-ebro-fl)에 본사 사업장 주소 기반 기본 주 주기장 1건 시드
INSERT INTO public.fl_yards (id, tenant_id, yard_code, name, address, is_main, is_active, memo)
SELECT
  'YARD-MAIN-' || UPPER(REPLACE(t.id, 'tenant-', '')),
  t.id,
  'YARD-01',
  '본사 주기장',
  COALESCE(NULLIF(TRIM(t."businessAddress"), ''), NULLIF(TRIM(t."headOfficeAddress"), ''), ''),
  TRUE,
  TRUE,
  '본사 사업장 기본 주기장'
FROM public.core_tenants t
WHERE t.id = 'tenant-ebro-fl'
  AND NOT EXISTS (
    SELECT 1 FROM public.fl_yards y WHERE y.tenant_id = t.id
  );

NOTIFY pgrst, 'reload schema';

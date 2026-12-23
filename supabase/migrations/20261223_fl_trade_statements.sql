-- 매출처별 거래명세서(출고내역 다건 묶음 발행 및 팝빌 전자거래명세서·세금계산서 연동) 테이블 생성
CREATE TABLE IF NOT EXISTS public.fl_trade_statements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'tenant-ebro-fl',
  statement_no TEXT NOT NULL,
  partner_id TEXT NOT NULL,
  partner_name TEXT NOT NULL,
  statement_date TEXT NOT NULL,
  supply_amount_krw BIGINT NOT NULL DEFAULT 0,
  vat_amount_krw BIGINT NOT NULL DEFAULT 0,
  total_amount_krw BIGINT NOT NULL DEFAULT 0,
  fulfillment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'ISSUED',
  popbill_item_code TEXT NOT NULL DEFAULT '121',
  popbill_mgt_key TEXT,
  popbill_status TEXT,
  popbill_receiver_email TEXT,
  popbill_issued_at TIMESTAMPTZ,
  popbill_cancelled_at TIMESTAMPTZ,
  billing_id TEXT,
  tax_invoice_mgt_key TEXT,
  tax_invoice_no TEXT,
  tax_invoice_status TEXT,
  tax_invoice_issued_at TIMESTAMPTZ,
  issued_by TEXT,
  memo TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fl_trade_statements_tenant_id
  ON public.fl_trade_statements (tenant_id);

CREATE INDEX IF NOT EXISTS idx_fl_trade_statements_partner_status
  ON public.fl_trade_statements (tenant_id, partner_id, status);

CREATE INDEX IF NOT EXISTS idx_fl_trade_statements_date
  ON public.fl_trade_statements (tenant_id, statement_date DESC);

ALTER TABLE public.fl_trade_statements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fl_trade_statements_select_all" ON public.fl_trade_statements;
CREATE POLICY "fl_trade_statements_select_all"
  ON public.fl_trade_statements FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "fl_trade_statements_insert_all" ON public.fl_trade_statements;
CREATE POLICY "fl_trade_statements_insert_all"
  ON public.fl_trade_statements FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "fl_trade_statements_update_all" ON public.fl_trade_statements;
CREATE POLICY "fl_trade_statements_update_all"
  ON public.fl_trade_statements FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "fl_trade_statements_delete_all" ON public.fl_trade_statements;
CREATE POLICY "fl_trade_statements_delete_all"
  ON public.fl_trade_statements FOR DELETE TO anon, authenticated USING (true);

NOTIFY pgrst, 'reload schema';

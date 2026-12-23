-- 매입 통관 환율 시점·은행 환율 차이 보정값(KRW) 컬럼 추가
ALTER TABLE public.fl_purchases
  ADD COLUMN IF NOT EXISTS fx_adjustment_krw NUMERIC(18, 2) NOT NULL DEFAULT 0;

NOTIFY pgrst, 'reload schema';

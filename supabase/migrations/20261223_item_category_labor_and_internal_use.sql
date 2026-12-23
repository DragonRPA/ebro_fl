-- 1. 품목 마스터 표준 공임(KRW) 컬럼 추가
ALTER TABLE public.fl_item_masters
  ADD COLUMN IF NOT EXISTS standard_labor_cost_krw NUMERIC(18, 2) NOT NULL DEFAULT 0;

-- 2. 기존 '어태치먼트' 유형 데이터를 '부품'으로 일괄 이관
UPDATE public.fl_item_masters
   SET item_category = '부품'
 WHERE item_category = '어태치먼트';

UPDATE public.fl_inventory_units
   SET item_category = '부품'
 WHERE item_category = '어태치먼트';

UPDATE public.fl_purchase_lines
   SET item_category = '부품'
 WHERE item_category = '어태치먼트';

UPDATE public.fl_contract_lines
   SET item_category = '부품'
 WHERE item_category = '어태치먼트';

-- 3. 물품 유형 4분류(완제품, 부품, 소모품, 공구) CHECK 제약 갱신
ALTER TABLE public.fl_item_masters
  DROP CONSTRAINT IF EXISTS fl_item_masters_item_category_check;
ALTER TABLE public.fl_item_masters
  ADD CONSTRAINT fl_item_masters_item_category_check
  CHECK (item_category = ANY (ARRAY['완제품'::text, '부품'::text, '소모품'::text, '공구'::text]));

ALTER TABLE public.fl_inventory_units
  DROP CONSTRAINT IF EXISTS fl_inventory_units_item_category_check;
ALTER TABLE public.fl_inventory_units
  ADD CONSTRAINT fl_inventory_units_item_category_check
  CHECK (item_category = ANY (ARRAY['완제품'::text, '부품'::text, '소모품'::text, '공구'::text]));

-- 4. 재고 수불 유형에 소모품·공구 사용 차감('INTERNAL_USE') 허용
ALTER TABLE public.fl_stock_movements
  DROP CONSTRAINT IF EXISTS fl_stock_movements_movement_type_check;
ALTER TABLE public.fl_stock_movements
  ADD CONSTRAINT fl_stock_movements_movement_type_check
  CHECK (movement_type = ANY (ARRAY[
    'INBOUND'::text,
    'ACCOUNT_TRANSFER'::text,
    'TRADE_RESERVE'::text,
    'TRADE_OUTBOUND'::text,
    'TRADE_RETURN'::text,
    'RENTAL_OUTBOUND'::text,
    'RENTAL_RETURN'::text,
    'EXCHANGE_OUT'::text,
    'EXCHANGE_IN'::text,
    'REPAIR_OUT'::text,
    'INTERNAL_USE'::text,
    'DISPOSAL'::text
  ]));

NOTIFY pgrst, 'reload schema';

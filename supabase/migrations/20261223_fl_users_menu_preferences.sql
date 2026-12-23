-- 사용자별 좌측 메뉴 개인화(표시 순서, 즐겨찾기, 숨김, 배경·강조·항목 색상) JSONB 컬럼 추가
ALTER TABLE public.fl_users
  ADD COLUMN IF NOT EXISTS menu_preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

NOTIFY pgrst, 'reload schema';

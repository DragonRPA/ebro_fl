-- 사용자별 웹앱(모바일) 접속 허용 여부 및 기능별 권한제어 컬럼 추가
ALTER TABLE public.fl_users
  ADD COLUMN IF NOT EXISTS webapp_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.fl_users
  ADD COLUMN IF NOT EXISTS webapp_permissions JSONB NOT NULL DEFAULT '{}'::jsonb;

NOTIFY pgrst, 'reload schema';

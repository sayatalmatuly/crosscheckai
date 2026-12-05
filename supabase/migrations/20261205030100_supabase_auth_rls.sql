-- CrossCheck AI — настройки, специфичные для Supabase. Применять ПОСЛЕ 20261205030000_init_crosscheck.sql
-- (или после `python manage.py migrate`).
--
-- 1) Закрываем таблицы от Data API (PostgREST).
--    Supabase автоматически публикует таблицы схемы public через REST по публичному ключу (sb_publishable_…).
--    Все данные CrossCheck читаются и пишутся только через Django, который подключается ролью postgres
--    (владелец таблиц) и RLS обходит. Поэтому: RLS включён на всех таблицах и политик для anon/authenticated
--    НЕТ — через публичный ключ прочитать или изменить данные нельзя. Дополнительно отзываем у этих ролей права.
--
-- 2) Связь профиля с пользователем Supabase.
--    checks_profile.auth_id хранит id пользователя из auth.users (uuid строкой). Внешний ключ не ставим:
--    у демо-профилей и приглашённых, ещё не вошедших, auth_id пустой, а тип столбца задаёт Django (varchar).
--    Вместо FK — триггер: при удалении пользователя в Supabase его профиль отвязывается (auth_id = ''),
--    история проверок и активности сохраняется.

BEGIN;

-- ── 1. Row Level Security ─────────────────────────────────────────
ALTER TABLE public."auth_group" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auth_group_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auth_permission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auth_user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auth_user_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auth_user_user_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_activity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_check" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_drawing" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_invite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_issue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_issueevent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_profile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_project" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."checks_report" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."django_admin_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."django_content_type" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."django_migrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."django_session" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
-- таблицы, которые Django создаст позже (новые миграции), тоже не будут видны через публичный ключ
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- ── 2. Профиль ↔ auth.users ───────────────────────────────────────
CREATE INDEX IF NOT EXISTS checks_profile_auth_id_nonempty ON public.checks_profile (auth_id) WHERE auth_id <> '';

CREATE OR REPLACE FUNCTION public.crosscheck_unlink_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.checks_profile SET auth_id = '' WHERE auth_id = OLD.id::text;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.crosscheck_unlink_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crosscheck_unlink_profile ON auth.users;
CREATE TRIGGER crosscheck_unlink_profile
  AFTER DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.crosscheck_unlink_profile();

COMMIT;

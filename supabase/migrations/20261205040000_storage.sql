-- CrossCheck AI: приватные бакеты Supabase Storage для облачного режима (Vercel).
--   drawings — чертежи и расчёты проектов (<папка проекта>/<файл>), до 50 МБ на файл (лимит бесплатного тарифа);
--   reports  — сгенерированные отчёты PDF/XLSX/CSV;
--   cache    — общий кэш зданий OpenStreetMap для карты.
-- Бакеты закрытые (public = false), политик для anon/authenticated на storage.objects нет:
-- браузер получает доступ только по коротким подписанным ссылкам, которые выдаёт Django
-- с SUPABASE_SECRET_KEY. Повторный запуск безопасен.

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('drawings', 'drawings', false, 52428800),
  ('reports',  'reports',  false, 52428800),
  ('cache',    'cache',    false, 20971520)
on conflict (id) do nothing;

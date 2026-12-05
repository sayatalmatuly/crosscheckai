-- CrossCheck AI: лимиты бакетов Storage под бесплатный тариф Supabase. Повторный запуск безопасен.
--
-- На бесплатном тарифе глобальный лимит файла — 50 МБ: бакет с лимитом больше (раньше было 300 МБ)
-- всё равно не примет файл крупнее 50 МБ. Ограничений по MIME-типу нет: браузер шлёт для .dwg/.dxf
-- application/octet-stream или пустой тип, а расширение проверяет Django.
--
-- На тарифе Pro: Storage → Settings → Upload file size limit (например, 300 МБ), затем
--   update storage.buckets set file_size_limit = 314572800 where id = 'drawings';
-- и в Vercel переменная STORAGE_MAX_UPLOAD_MB=300.

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('drawings', 'drawings', false, 52428800),
  ('reports',  'reports',  false, 52428800),
  ('cache',    'cache',    false, 20971520)
on conflict (id) do nothing;

update storage.buckets set file_size_limit = 52428800, allowed_mime_types = null where id = 'drawings';
update storage.buckets set allowed_mime_types = null where id in ('reports', 'cache');

"""Настройки Django для CrossCheck AI (локальный прототип, без авторизации)."""
import os
from pathlib import Path

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")  # ключи Supabase и DATABASE_URL — в backend/.env (не в git)

# На Vercel (переменная VERCEL задаётся платформой) файловая система только для чтения, кроме /tmp,
# а /tmp живёт только пока жив экземпляр функции.
ON_VERCEL = bool(os.environ.get("VERCEL"))
WRITABLE = Path("/tmp/crosscheck") if ON_VERCEL else BASE_DIR

# Папка, за которой следит watch_projects: projects/<Проект>/*.dxf + calc.csv|calc.xlsx
PROJECTS_DIR = Path(os.environ.get("CROSSCHECK_PROJECTS",
                                   WRITABLE / "projects" if ON_VERCEL else BASE_DIR.parent / "projects")).resolve()

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "dev-only-crosscheck-local-key")
DEBUG = os.environ.get("DJANGO_DEBUG", "0" if ON_VERCEL else "1") == "1"
# Обязательные на сервере переменные. На Vercel проверка — при старте функции (crosscheck/wsgi.py),
# а не здесь: настройки читаются ещё при сборке, где переменных может не быть.
MISSING_ENV = []
if not DEBUG and SECRET_KEY.startswith("dev-only"):
    MISSING_ENV.append("DJANGO_SECRET_KEY")
if not ON_VERCEL and MISSING_ENV:
    raise RuntimeError("DJANGO_DEBUG=0: задайте DJANGO_SECRET_KEY в backend/.env")
# Django слушает только локально (сайт ходит к нему через прокси Next.js), поэтому хватает localhost
ALLOWED_HOSTS = [h.strip() for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]").split(",") if h.strip()]
if ON_VERCEL:
    ALLOWED_HOSTS += [".vercel.app"] + [h for h in (os.environ.get("VERCEL_URL"), os.environ.get("VERCEL_PROJECT_PRODUCTION_URL")) if h]
if DEBUG:
    ALLOWED_HOSTS.append("*")
if ON_VERCEL:
    # Vercel принимает HTTPS и передаёт запрос дальше по HTTP с заголовком X-Forwarded-Proto
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
# Свой домен на Vercel: DJANGO_ALLOWED_HOSTS=crosscheck.kz и DJANGO_CSRF_TRUSTED_ORIGINS=https://crosscheck.kz
CSRF_TRUSTED_ORIGINS = [o.strip() for o in os.environ.get("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",") if o.strip()]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "corsheaders",
    "checks",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.gzip.GZipMiddleware",  # геометрия чертежей — мегабайты JSON, сжимается в разы
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "crosscheck.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "crosscheck.wsgi.application"

# По умолчанию SQLite; если задан DATABASE_URL (например, Postgres в Supabase) — он.
if ON_VERCEL and not os.environ.get("DATABASE_URL"):
    MISSING_ENV.append("DATABASE_URL")  # SQLite на Vercel не сохраняется между запросами
if os.environ.get("DATABASE_URL"):
    DATABASES = {"default": dj_database_url.config(conn_max_age=0 if ON_VERCEL else 60,
                                                   ssl_require=os.environ.get("DATABASE_SSL", "1") == "1")}
    _db = DATABASES["default"]
    # На Vercel каждый экземпляр функции держит своё соединение, а Session pooler Supabase (порт 5432)
    # пускает лишь pool_size клиентов (15 на бесплатном тарифе) → «EMAXCONNSESSION max clients reached».
    # Поэтому в облаке тот же адрес пулера переключаем на Transaction pooler (порт 6543).
    # Отключить: DATABASE_POOL_MODE=session.
    if (ON_VERCEL and str(_db.get("HOST", "")).endswith(".pooler.supabase.com") and str(_db.get("PORT")) == "5432"
            and os.environ.get("DATABASE_POOL_MODE", "transaction") != "session"):
        _db["PORT"] = 6543
    _db["CONN_HEALTH_CHECKS"] = True
    if str(_db.get("PORT")) == "6543":
        # Transaction pooler не держит курсоры, соединения и подготовленные запросы между транзакциями
        _db["DISABLE_SERVER_SIDE_CURSORS"] = True
        _db["CONN_MAX_AGE"] = 0
        _db.setdefault("OPTIONS", {})["prepare_threshold"] = None
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": WRITABLE / "db.sqlite3" if ON_VERCEL else BASE_DIR / "db.sqlite3",
            # watch_projects и runserver пишут в базу одновременно
            "OPTIONS": {"timeout": 20},
        }
    }

AUTH_PASSWORD_VALIDATORS = []

LANGUAGE_CODE = "ru"
TIME_ZONE = "Asia/Almaty"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"  # Vercel сам выполняет collectstatic при сборке
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Supabase Auth: фронтенд передаёт access token, Django проверяет подпись.
# Без SUPABASE_URL — демо-режим: API открыто (только для локальной сети).
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").strip()
SUPABASE_JWT_SECRET = os.environ.get("SUPABASE_JWT_SECRET", "").strip()  # legacy: только для старых проектов (HS256)
SUPABASE_JWT_AUDIENCE = os.environ.get("SUPABASE_JWT_AUDIENCE", "authenticated")
# Секретный ключ (sb_secret_… или service_role) — только здесь, на сервере: нужен для приглашений по email
SUPABASE_SECRET_KEY = os.environ.get("SUPABASE_SECRET_KEY", "").strip()
# Публичный ключ для запросов к Supabase Auth от имени пользователя (вход по логину, регистрация).
# На Vercel переменные проекта общие для сервисов, поэтому подойдёт и NEXT_PUBLIC_….
SUPABASE_PUBLISHABLE_KEY = (os.environ.get("SUPABASE_PUBLISHABLE_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
                            or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or "").strip()
if not SUPABASE_SECRET_KEY and os.environ.get("SUPABASE_SERVICE_ROLE_KEY"):
    # старое имя переменной — читаем, но предупреждаем
    SUPABASE_SECRET_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
    import logging as _l
    _l.getLogger("crosscheck").warning("SUPABASE_SERVICE_ROLE_KEY устарело: используйте SUPABASE_SECRET_KEY (sb_secret_…)")
if SUPABASE_JWT_SECRET:
    import logging as _l
    _l.getLogger("crosscheck").warning("Задан legacy SUPABASE_JWT_SECRET: нужен только проектам с подписью HS256; "
                                       "новые проекты проверяются по JWKS без него")

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["checks.auth.SupabaseAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["checks.auth.AuthenticatedOrDemo"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "UNAUTHENTICATED_USER": None,
}

# Браузер обращается к Django только через прокси Next.js (/api) — CORS нужен лишь для прямых запросов
CORS_ALLOWED_ORIGINS = [o.strip() for o in os.environ.get(
    "DJANGO_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if o.strip()]

# Большие DWG (100+ МБ) пишутся во временный файл, а не держатся в памяти
DATA_UPLOAD_MAX_MEMORY_SIZE = 20 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024

# Кэш контуров зданий OpenStreetMap (Overpass API)
OSM_CACHE_DIR = WRITABLE / "cache" / "osm"

# Сформированные отчёты и прочие файлы, создаваемые сервером (не в git)
MEDIA_ROOT = WRITABLE / "media"

"""Точка входа WSGI (Vercel: [tool.vercel] entrypoint = "crosscheck.wsgi:application")."""
import os

from django.core.exceptions import ImproperlyConfigured
from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "crosscheck.settings")
application = get_wsgi_application()

from django.conf import settings  # noqa: E402

if getattr(settings, "ON_VERCEL", False) and settings.MISSING_ENV:
    raise ImproperlyConfigured(
        "Не заданы переменные окружения проекта Vercel: " + ", ".join(settings.MISSING_ENV)
        + " (Vercel → Settings → Environment Variables, затем Redeploy)")

"""Учётные записи: регистрация с логином, вход по логину или почте, восстановление пароля по логину.

Supabase Auth умеет входить только по почте (или телефону), поэтому логин живёт в Profile.username,
а Django на сервере находит по нему почту и сам обращается к Supabase Auth. Почта наружу не отдаётся:
на неверный логин и неверный пароль ответ одинаковый. Частота попыток ограничена (по IP и по логину).
"""
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import services as S
from .auth import auth_enabled
from .models import AuthThrottle, Profile

log = logging.getLogger("crosscheck")

USERNAME_RE = re.compile(r"^[a-z0-9._-]{3,30}$")
RESERVED = {"admin", "administrator", "root", "support", "crosscheck", "api", "system", "null", "undefined"}
BAD_LOGIN = "Неверный логин или пароль"


def normalize_username(value):
    return str(value or "").strip().lower()


def username_problem(u, exclude_profile=None):
    """Текст ошибки для логина или None, если логин подходит и свободен."""
    if not USERNAME_RE.match(u):
        return "Логин: 3–30 символов — латиница, цифры, точка, дефис, подчёркивание"
    if u in RESERVED:
        return "Этот логин занят"
    qs = Profile.objects.filter(username__iexact=u)
    if exclude_profile is not None:
        qs = qs.exclude(pk=exclude_profile.pk)
    return "Этот логин занят" if qs.exists() else None


# ---------------------------------------------------------------- ограничение частоты

def client_ip(request):
    fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
    return (fwd.split(",")[0].strip() if fwd else "") or request.META.get("HTTP_X_REAL_IP", "") or request.META.get("REMOTE_ADDR", "")


def throttled(*rules):
    """rules: (ключ, лимит, окно в секундах). True — лимит исчерпан; иначе попытка записывается."""
    now = timezone.now()
    for key, limit, window in rules:
        if AuthThrottle.objects.filter(key=key, at__gte=now - timedelta(seconds=window)).count() >= limit:
            return True
    AuthThrottle.objects.bulk_create([AuthThrottle(key=key, at=now) for key, _, _ in rules])
    if now.second == 0:  # изредка чистим старые записи
        AuthThrottle.objects.filter(at__lt=now - timedelta(days=1)).delete()
    return False


def too_many():
    return Response({"error": "Слишком много попыток. Подождите несколько минут"}, status=status.HTTP_429_TOO_MANY_REQUESTS)


# ---------------------------------------------------------------- Supabase Auth

def _auth_call(path, body, query=None):
    """POST к Supabase Auth с публичным ключом (как это делал бы браузер). → (код, json)."""
    key = settings.SUPABASE_PUBLISHABLE_KEY or settings.SUPABASE_SECRET_KEY
    url = settings.SUPABASE_URL.rstrip("/") + "/auth/v1/" + path + ("?" + urllib.parse.urlencode(query) if query else "")
    headers = {"apikey": key, "Content-Type": "application/json"}
    if key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}
    except Exception as e:
        log.warning("Supabase Auth недоступен: %s", e)
        return 503, {}


def _origin(request):
    o = request.headers.get("Origin") or ""
    return o if re.match(r"^https?://[\w.:-]+$", o) else "http://localhost:3000"


def _tokens(data):
    keys = ("access_token", "refresh_token", "expires_in", "expires_at", "token_type")
    return {k: data[k] for k in keys if k in data}


def _auth_error(data):
    return data.get("msg") or data.get("error_description") or data.get("message") or data.get("error") or ""


def _not_configured():
    return Response({"error": "Вход по логину работает после подключения Supabase"}, status=status.HTTP_400_BAD_REQUEST)


def _admin_headers():
    key = settings.SUPABASE_SECRET_KEY
    h = {"apikey": key, "Content-Type": "application/json"}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    return h


def auth_user_email(auth_id):
    """Текущая почта пользователя в Supabase Auth (нужен секретный ключ) или ''."""
    if not (auth_enabled() and settings.SUPABASE_SECRET_KEY):
        return ""
    url = settings.SUPABASE_URL.rstrip("/") + "/auth/v1/admin/users/" + urllib.parse.quote(auth_id)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=_admin_headers()), timeout=15) as r:
            return (json.loads(r.read()).get("email") or "").lower()
    except Exception:
        return ""


def set_user_metadata(auth_id, data):
    """Дописывает user_metadata пользователю Supabase (нужен секретный ключ; ошибки не мешают сохранению)."""
    if not (auth_enabled() and settings.SUPABASE_SECRET_KEY):
        return
    url = settings.SUPABASE_URL.rstrip("/") + "/auth/v1/admin/users/" + urllib.parse.quote(auth_id)
    req = urllib.request.Request(url, data=json.dumps({"user_metadata": data}).encode(), headers=_admin_headers(), method="PUT")
    try:
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as e:
        log.warning("не удалось обновить user_metadata: %s", e)


# ---------------------------------------------------------------- эндпоинты

@api_view(["GET"])
def username_available(request):
    u = normalize_username(request.GET.get("u"))
    if throttled((f"avail:ip:{client_ip(request)}", 60, 60)):
        return too_many()
    problem = username_problem(u)
    return Response({"username": u, "available": problem is None, "error": problem})


@api_view(["POST"])
def signup(request):
    """Регистрация: проверяет логин, создаёт пользователя в Supabase Auth и сразу профиль с логином."""
    if not auth_enabled():
        return _not_configured()
    email = str(request.data.get("email") or "").strip().lower()
    password = str(request.data.get("password") or "")
    name = str(request.data.get("name") or "").strip()
    u = normalize_username(request.data.get("username"))
    if throttled((f"signup:ip:{client_ip(request)}", 10, 3600)):
        return too_many()
    if "@" not in email or len(password) < 8 or not name:
        return Response({"error": "Заполните имя, почту и пароль (не короче 8 символов)"}, status=status.HTTP_400_BAD_REQUEST)
    problem = username_problem(u)
    if problem:
        return Response({"error": problem, "field": "username"}, status=status.HTTP_400_BAD_REQUEST)
    code, data = _auth_call("signup", {"email": email, "password": password, "data": {"full_name": name, "username": u}},
                            {"redirect_to": _origin(request) + "/dashboard"})
    if code >= 300:
        msg = _auth_error(data)
        if code == 429:
            return too_many()
        return Response({"error": msg or "Не удалось зарегистрироваться"}, status=status.HTTP_400_BAD_REQUEST)
    user = data.get("user") or (data if data.get("id") else {})
    if not user.get("id") or user.get("identities") == []:
        # Supabase так отвечает, если почта уже зарегистрирована (без подтверждения не раскрывает это)
        return Response({"needs_confirmation": True})
    org = S.current_org()
    try:
        with transaction.atomic():
            p = (Profile.objects.filter(auth_id=user["id"]).first()
                 or Profile.objects.filter(auth_id="", email__iexact=email).first())  # приглашённый в команду
            if p is None:
                p = Profile(organization=org, full_name=name, email=email)
            p.auth_id, p.username, p.email = user["id"], u, email
            if not p.full_name:
                p.full_name = name
            p.save()
    except IntegrityError:  # логин заняли в ту же секунду
        return Response({"error": "Этот логин занят", "field": "username"}, status=status.HTTP_400_BAD_REQUEST)
    session = _tokens(data) if data.get("access_token") else None
    return Response({"needs_confirmation": session is None, "session": session})


@api_view(["POST"])
def login(request):
    """Вход по логину: почта находится на сервере, Supabase выдаёт сессию, фронт делает setSession."""
    if not auth_enabled():
        return _not_configured()
    login_ = normalize_username(request.data.get("login"))
    password = str(request.data.get("password") or "")
    if throttled((f"login:ip:{client_ip(request)}", 20, 300), (f"login:user:{login_}", 10, 300)):
        return too_many()
    p = Profile.objects.filter(username__iexact=login_).exclude(email="").first() if login_ else None
    if p is None or not password:
        return Response({"error": BAD_LOGIN}, status=status.HTTP_400_BAD_REQUEST)
    code, data = _auth_call("token", {"email": p.email, "password": password}, {"grant_type": "password"})
    if code == 400 and p.auth_id:
        # почту могли сменить в Supabase (подтвердили по письму), а профиль ещё не обновился — сверяем
        fresh = auth_user_email(p.auth_id)
        if fresh and fresh != p.email.lower():
            p.email = fresh
            p.save(update_fields=["email"])
            code, data = _auth_call("token", {"email": fresh, "password": password}, {"grant_type": "password"})
    if code == 200 and data.get("access_token"):
        return Response({"session": _tokens(data)})
    if code == 429:
        return too_many()
    if "not confirmed" in _auth_error(data).lower():
        return Response({"error": "Почта не подтверждена — откройте письмо от Supabase"}, status=status.HTTP_400_BAD_REQUEST)
    if code >= 500:
        return Response({"error": "Сервис входа недоступен, попробуйте позже"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response({"error": BAD_LOGIN}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["POST"])
def recover(request):
    """«Забыли пароль» по логину или почте. Ответ всегда одинаковый — не раскрываем, есть ли такой пользователь."""
    if not auth_enabled():
        return _not_configured()
    value = str(request.data.get("login") or "").strip()
    if throttled((f"recover:ip:{client_ip(request)}", 5, 600)):
        return too_many()
    if "@" in value:
        email = value.lower()
    else:
        p = Profile.objects.filter(username__iexact=normalize_username(value)).exclude(email="").first()
        email = p.email if p else ""
    if email:
        code, data = _auth_call("recover", {"email": email}, {"redirect_to": _origin(request) + "/reset-password"})
        if code >= 300 and code != 429:
            log.warning("recover: Supabase ответил %s %s", code, _auth_error(data))
    return Response({"ok": True})


for _v in (username_available, signup, login, recover):
    _v.cls.public = True

"""Вход через Supabase Auth: Django проверяет JWT, который фронтенд получил от Supabase.

Если SUPABASE_URL не задан, сайт работает в демо-режиме (без входа на сервере) —
так прототип запускается без ключей. Как только ключи заданы, все /api/* требуют токен.
"""
import contextvars
import logging

import jwt
from django.conf import settings
from rest_framework import authentication, exceptions, permissions

log = logging.getLogger(__name__)
current_claims = contextvars.ContextVar("current_claims", default=None)
_jwks_client = None


def auth_enabled():
    return bool(settings.SUPABASE_URL)


def _jwks():
    global _jwks_client
    if _jwks_client is None:
        url = settings.SUPABASE_URL.rstrip("/") + "/auth/v1/.well-known/jwks.json"
        _jwks_client = jwt.PyJWKClient(url, cache_keys=True, lifespan=3600)
    return _jwks_client


def verify_token(token):
    """Проверка подписи и срока: асимметричные ключи проекта (JWKS) или общий JWT secret (HS256)."""
    header = jwt.get_unverified_header(token)
    alg = header.get("alg", "")
    issuer = settings.SUPABASE_URL.rstrip("/") + "/auth/v1"  # токены выдаёт Auth именно этого проекта
    opts = dict(audience=settings.SUPABASE_JWT_AUDIENCE, issuer=issuer,
                options={"require": ["exp", "sub", "iss"]}, leeway=30)
    if alg == "HS256":
        if not settings.SUPABASE_JWT_SECRET:
            raise jwt.InvalidTokenError("токен подписан общим секретом, а SUPABASE_JWT_SECRET не задан")
        return jwt.decode(token, settings.SUPABASE_JWT_SECRET, algorithms=["HS256"], **opts)
    key = _jwks().get_signing_key_from_jwt(token).key
    return jwt.decode(token, key, algorithms=["RS256", "ES256", "EdDSA"], **opts)


def _token_from(request):
    h = request.META.get("HTTP_AUTHORIZATION", "")
    if h.lower().startswith("bearer "):
        return h[7:].strip()
    # для <iframe src> (PDF) заголовок не передать — допускаем токен в параметре
    return request.GET.get("access_token") or None


class SupabaseUser:
    is_authenticated = True
    is_anonymous = False

    def __init__(self, claims):
        self.claims = claims
        self.id = claims["sub"]
        self.email = claims.get("email", "")

    def __str__(self):
        return self.email or self.id


class SupabaseAuthentication(authentication.BaseAuthentication):
    def authenticate(self, request):
        current_claims.set(None)
        if not auth_enabled():
            return None
        token = _token_from(request)
        if not token:
            return None
        try:
            claims = verify_token(token)
        except Exception as e:
            raise exceptions.AuthenticationFailed(f"недействительный токен: {e}")
        current_claims.set(claims)
        return SupabaseUser(claims), token

    def authenticate_header(self, request):
        return 'Bearer realm="api"'


class AuthenticatedOrDemo(permissions.BasePermission):
    """С Supabase — только вошедшие пользователи; без Supabase (демо-режим) — открыто."""

    def has_permission(self, request, view):
        if getattr(view, "public", False) or not auth_enabled():
            return True
        return isinstance(getattr(request, "user", None), SupabaseUser)


def authenticate_request(request):
    """Для обычных Django-вью (отдача файлов): True, если вход не нужен или токен верный."""
    current_claims.set(None)
    if not auth_enabled():
        return True
    token = _token_from(request)
    if not token:
        return False
    try:
        current_claims.set(verify_token(token))
        return True
    except Exception:
        return False

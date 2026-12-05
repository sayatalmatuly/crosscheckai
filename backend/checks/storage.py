"""Хранилище файлов: локальный диск или Supabase Storage (облако, Vercel).

Режим выбирается переменной STORAGE: "local" | "supabase". По умолчанию — supabase на Vercel
(когда заданы SUPABASE_URL и SUPABASE_SECRET_KEY), иначе local.

Бакеты (приватные): drawings — файлы проектов (<папка проекта>/<файл>), reports — отчёты,
cache — кэш контуров зданий OSM. Используется REST API Storage напрямую, без SDK:
https://supabase.com/docs/reference/api (storage/v1).
"""
import base64
import json
import mimetypes
import re
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from django.conf import settings

# Лимит файла: на бесплатном тарифе Supabase глобально 50 МБ (бакет с большим лимитом не поможет).
# На Pro поднимите глобальный лимит (Storage → Settings) и задайте STORAGE_MAX_UPLOAD_MB.
MAX_UPLOAD = int(float(os.environ.get("STORAGE_MAX_UPLOAD_MB", "50")) * 1024 * 1024)
BUCKETS = {"drawings": MAX_UPLOAD, "reports": 50 * 1024 * 1024, "cache": 20 * 1024 * 1024}


class StorageError(Exception):
    pass


def mode():
    m = os.environ.get("STORAGE", "").strip().lower()
    if m in ("local", "supabase"):
        return m
    return "supabase" if getattr(settings, "ON_VERCEL", False) and settings.SUPABASE_URL and settings.SUPABASE_SECRET_KEY else "local"


def cloud():
    return mode() == "supabase"


def _base():
    if not (settings.SUPABASE_URL and settings.SUPABASE_SECRET_KEY):
        raise StorageError("для Supabase Storage нужны SUPABASE_URL и SUPABASE_SECRET_KEY")
    return settings.SUPABASE_URL.rstrip("/") + "/storage/v1"


def _headers(extra=None):
    key = settings.SUPABASE_SECRET_KEY
    h = {"apikey": key}
    if key.startswith("eyJ"):  # legacy service_role JWT — ещё и как Bearer
        h["Authorization"] = f"Bearer {key}"
    h.update(extra or {})
    return h


# Supabase Storage принимает в ключах только ASCII (буквы, цифры и !-.*'() &$@=;:+,?) — кириллица даёт
# 400 InvalidKey. Поэтому часть пути с другими символами кодируется обратимо: «b64-<base64url>».
_SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9_!\-.*'() &$@=;:+,?]+$")
_ENC = "b64-"


def encode_segment(seg):
    if _SAFE_SEGMENT.match(seg) and not seg.startswith(_ENC):
        return seg
    return _ENC + base64.urlsafe_b64encode(seg.encode("utf-8")).decode("ascii").rstrip("=")


def decode_segment(seg):
    if not seg.startswith(_ENC):
        return seg
    raw = seg[len(_ENC):]
    try:
        return base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode("utf-8")
    except Exception:
        return seg


def storage_key(path):
    """Человеческий путь (может быть с кириллицей) → ключ объекта в Storage."""
    return "/".join(encode_segment(p) for p in path.split("/"))


def _q(path):
    return "/".join(urllib.parse.quote(p, safe="") for p in storage_key(path).split("/"))


def _req(method, url, body=None, headers=None, timeout=60):
    data = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
    hdr = _headers(headers)
    if isinstance(body, (dict, list)):
        hdr["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=hdr)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:
        raise StorageError(f"Supabase Storage недоступен: {e}")


def _ok(status, raw, what):
    if status >= 300:
        try:
            msg = json.loads(raw).get("message") or raw[:200].decode("utf-8", "replace")
        except Exception:
            msg = raw[:200].decode("utf-8", "replace")
        raise StorageError(f"{what}: {status} {msg}")
    return json.loads(raw) if raw[:1] in (b"{", b"[") else raw


# ---------------------------------------------------------------- бакеты

def _encode_url(u):
    path, _, query = u.partition("?")
    return urllib.parse.quote(path, safe="/%") + ("?" + query if query else "")


def bucket_exists(name):
    st, _ = _req("GET", f"{_base()}/bucket/{name}")
    return st < 300


def ensure_buckets():
    out = {}
    for name, limit in BUCKETS.items():
        st, raw = _req("POST", f"{_base()}/bucket", {"id": name, "name": name, "public": False, "file_size_limit": limit})
        out[name] = "создан" if st < 300 else "уже есть" if st in (400, 409) and b"exist" in raw.lower() else f"ошибка {st}: {raw[:120]!r}"
    return out


# ---------------------------------------------------------------- объекты

def upload(bucket, path, data, content_type=None):
    ct = content_type or mimetypes.guess_type(path)[0] or "application/octet-stream"
    st, raw = _req("POST", f"{_base()}/object/{bucket}/{_q(path)}", data, {"Content-Type": ct, "x-upsert": "true"}, timeout=300)
    _ok(st, raw, f"загрузка {bucket}/{path}")


def download(bucket, path):
    st, raw = _req("GET", f"{_base()}/object/{bucket}/{_q(path)}", timeout=300)
    if st == 404 or (st == 400 and b"not found" in raw.lower()):
        return None
    _ok(st, raw, f"скачивание {bucket}/{path}")
    return raw


def remove(bucket, paths):
    if paths:
        st, raw = _req("DELETE", f"{_base()}/object/{bucket}", {"prefixes": [storage_key(p) for p in paths]})
        _ok(st, raw, f"удаление из {bucket}")


def list_prefix(bucket, prefix):
    st, raw = _req("POST", f"{_base()}/object/list/{bucket}", {"prefix": storage_key(prefix.rstrip("/")) + "/", "limit": 1000,
                                                              "sortBy": {"column": "name", "order": "asc"}})
    items = _ok(st, raw, f"список {bucket}/{prefix}")
    return [dict(name=decode_segment(i["name"]), size=(i.get("metadata") or {}).get("size"), updated=i.get("updated_at"),
                 mtime=_ts((i.get("metadata") or {}).get("lastModified") or i.get("updated_at")))
            for i in items if i.get("id")]  # без папок


def _ts(iso):
    """ISO-время Storage → unix-время (для mtime локальной копии) или None."""
    if not iso:
        return None
    from datetime import datetime
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def signed_download_url(bucket, path, expires=300, filename=None):
    st, raw = _req("POST", f"{_base()}/object/sign/{bucket}/{_q(path)}", {"expiresIn": expires})
    data = _ok(st, raw, f"ссылка на {bucket}/{path}")
    url = _base() + _encode_url(data.get("signedURL") or data.get("signedUrl"))
    if filename:
        url += ("&" if "?" in url else "?") + "download=" + urllib.parse.quote(filename)
    return url


def signed_upload_url(bucket, path):
    """Одноразовая ссылка для загрузки браузером напрямую в Storage (минуя лимит 4,5 МБ функций Vercel)."""
    st, raw = _req("POST", f"{_base()}/object/upload/sign/{bucket}/{_q(path)}", {}, {"x-upsert": "true"})
    data = _ok(st, raw, f"ссылка на загрузку {bucket}/{path}")
    return _base() + _encode_url(data["url"])


# ---------------------------------------------------------------- синхронизация папок проектов

_synced = {}


def sync_folder(folder_name, local_dir: Path, force=False):
    """Облако → /tmp: скачивает файлы проекта, которых нет локально или размер отличается."""
    import time
    if not cloud() or not folder_name:
        return
    if not force and time.time() - _synced.get(folder_name, 0) < 30:
        return
    _synced[folder_name] = time.time()
    local_dir.mkdir(parents=True, exist_ok=True)
    for item in list_prefix("drawings", folder_name):
        dst = local_dir / item["name"]
        same = dst.exists() and item["size"] is not None and dst.stat().st_size == item["size"]
        if not same:
            data = download("drawings", f"{folder_name}/{item['name']}")
            if data is None:
                continue
            dst.write_bytes(data)
        # время файла = время объекта в Storage: у всех экземпляров функции оно одинаковое,
        # и проверка не перезапускается только потому, что /tmp новый
        if item.get("mtime") and abs(dst.stat().st_mtime - item["mtime"]) > 0.01:
            os.utime(dst, (item["mtime"], item["mtime"]))


def align_mtime(folder_name, local_path: Path):
    """После загрузки в Storage: mtime локальной копии = время объекта в Storage."""
    if not cloud():
        return
    item = next((i for i in list_prefix("drawings", folder_name) if i["name"] == local_path.name), None)
    if item and item.get("mtime"):
        os.utime(local_path, (item["mtime"], item["mtime"]))


def save_project_file(folder_name, local_path: Path):
    """Копия файла проекта в облако (после загрузки через сайт)."""
    if cloud():
        upload("drawings", f"{folder_name}/{local_path.name}", local_path.read_bytes())
        align_mtime(folder_name, local_path)


def remove_project_files(folder_name, names):
    if cloud():
        remove("drawings", [f"{folder_name}/{n}" for n in names])

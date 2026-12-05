"""Хранилище файлов: локальный диск или Supabase Storage (облако, Vercel).

Режим выбирается переменной STORAGE: "local" | "supabase". По умолчанию — supabase на Vercel
(когда заданы SUPABASE_URL и SUPABASE_SECRET_KEY), иначе local.

Бакеты (приватные): drawings — файлы проектов (<папка проекта>/<файл>), reports — отчёты,
cache — кэш контуров зданий OSM. Используется REST API Storage напрямую, без SDK:
https://supabase.com/docs/reference/api (storage/v1).
"""
import json
import mimetypes
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from django.conf import settings

BUCKETS = {"drawings": 300 * 1024 * 1024, "reports": 50 * 1024 * 1024, "cache": 20 * 1024 * 1024}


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


def _q(path):
    return "/".join(urllib.parse.quote(p, safe="") for p in path.split("/"))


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
        st, raw = _req("DELETE", f"{_base()}/object/{bucket}", {"prefixes": list(paths)})
        _ok(st, raw, f"удаление из {bucket}")


def list_prefix(bucket, prefix):
    st, raw = _req("POST", f"{_base()}/object/list/{bucket}", {"prefix": prefix.rstrip("/") + "/", "limit": 1000,
                                                              "sortBy": {"column": "name", "order": "asc"}})
    items = _ok(st, raw, f"список {bucket}/{prefix}")
    return [dict(name=i["name"], size=(i.get("metadata") or {}).get("size"), updated=i.get("updated_at"))
            for i in items if i.get("id")]  # без папок


def signed_download_url(bucket, path, expires=300, filename=None):
    st, raw = _req("POST", f"{_base()}/object/sign/{bucket}/{_q(path)}", {"expiresIn": expires})
    data = _ok(st, raw, f"ссылка на {bucket}/{path}")
    url = _base() + (data.get("signedURL") or data.get("signedUrl"))
    if filename:
        url += ("&" if "?" in url else "?") + "download=" + urllib.parse.quote(filename)
    return url


def signed_upload_url(bucket, path):
    """Одноразовая ссылка для загрузки браузером напрямую в Storage (минуя лимит 4,5 МБ функций Vercel)."""
    st, raw = _req("POST", f"{_base()}/object/upload/sign/{bucket}/{_q(path)}", {}, {"x-upsert": "true"})
    data = _ok(st, raw, f"ссылка на загрузку {bucket}/{path}")
    return _base() + data["url"]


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
        if dst.exists() and item["size"] is not None and dst.stat().st_size == item["size"]:
            continue
        data = download("drawings", f"{folder_name}/{item['name']}")
        if data is not None:
            dst.write_bytes(data)


def save_project_file(folder_name, local_path: Path):
    """Копия файла проекта в облако (после загрузки через сайт)."""
    if cloud():
        upload("drawings", f"{folder_name}/{local_path.name}", local_path.read_bytes())


def remove_project_files(folder_name, names):
    if cloud():
        remove("drawings", [f"{folder_name}/{n}" for n in names])

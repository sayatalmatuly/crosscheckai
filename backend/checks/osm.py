"""Контуры существующих зданий из OpenStreetMap (Overpass API) с кэшем на диске.

Данные © участники OpenStreetMap, лицензия ODbL. Область делится на плитки 0.01°×0.01°,
каждая плитка запрашивается один раз и хранится в backend/cache/osm/ (публичные серверы
Overpass ограничивают частоту запросов, поэтому повторно не дёргаем).
"""
import json
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path

from django.conf import settings

import os

MIRRORS = [u for u in [os.environ.get("OVERPASS_URL", "").strip()] if u] + [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
TILE = 0.01
MAX_TILES = 9  # примерно 3×3 км: при большем охвате просим приблизить карту
TTL = 7 * 24 * 3600
USER_AGENT = "CrossCheck-prototype/0.1 (local building-placement demo)"


class OverpassError(Exception):
    pass


def cache_dir():
    d = Path(getattr(settings, "OSM_CACHE_DIR", settings.BASE_DIR / "cache" / "osm"))
    d.mkdir(parents=True, exist_ok=True)
    return d


def _query(q, timeout=40):
    last = "нет ответа"
    data = urllib.parse.urlencode({"data": q}).encode()
    for url in MIRRORS:
        for attempt in range(2):
            try:
                req = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    body = r.read()
                return json.loads(body)  # зеркало может вернуть HTML с ошибкой и кодом 200
            except Exception as e:
                last = f"{urllib.parse.urlparse(url).netloc}: {e}"
                time.sleep(1.5 * (attempt + 1))
    raise OverpassError(f"сервер карты OpenStreetMap недоступен ({last})")


def _tile_buildings(ty, tx):
    from . import storage
    path = cache_dir() / f"{ty}_{tx}.json"
    if path.exists() and time.time() - path.stat().st_mtime < TTL:
        return json.loads(path.read_text(encoding="utf-8"))
    if storage.cloud():  # в облаке /tmp живёт недолго — общий кэш в Storage
        try:
            raw = storage.download("cache", f"osm/{ty}_{tx}.json")
            if raw:
                path.write_bytes(raw)
                return json.loads(raw)
        except storage.StorageError:
            pass
    s, w = ty * TILE, tx * TILE
    n, e = s + TILE, w + TILE
    q = f'[out:json][timeout:30];way["building"]({s:.4f},{w:.4f},{n:.4f},{e:.4f});out geom tags;'
    data = _query(q)
    out = []
    for el in data.get("elements", []):
        geom = el.get("geometry") or []
        if len(geom) < 4:
            continue
        tags = el.get("tags", {})
        name = tags.get("name") or tags.get("addr:street", "")
        if tags.get("addr:housenumber"):
            name = f"{name} {tags['addr:housenumber']}".strip()
        out.append(dict(id=el["id"], name=name, kind=tags.get("building", "yes"),
                        levels=tags.get("building:levels"), height=tags.get("height"),
                        coords=[[round(p["lon"], 7), round(p["lat"], 7)] for p in geom]))
    path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    if storage.cloud():
        try:
            storage.upload("cache", f"osm/{ty}_{tx}.json", path.read_bytes(), "application/json")
        except storage.StorageError:
            pass
    return out


def buildings(south, west, north, east):
    """Здания в рамке (dict с id, name, kind, levels, coords [[lng, lat], ...])."""
    ty0, ty1 = math.floor(south / TILE), math.floor(north / TILE)
    tx0, tx1 = math.floor(west / TILE), math.floor(east / TILE)
    tiles = [(y, x) for y in range(ty0, ty1 + 1) for x in range(tx0, tx1 + 1)]
    if len(tiles) > MAX_TILES:
        return dict(too_large=True, buildings=[])
    seen, out = set(), []
    for ty, tx in tiles:
        for b in _tile_buildings(ty, tx):
            if b["id"] not in seen:
                seen.add(b["id"])
                out.append(b)
    return dict(too_large=False, buildings=out)

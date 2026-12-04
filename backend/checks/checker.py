"""Сверка чертежа (DXF) с расчётом (CSV/XLSX): сечение b×h и армирование колонн и балок.

Чистая логика без Django: её можно вызвать из консоли
    python -m checks.checker чертёж.dxf calc.csv
"""
import csv
import math
import re
import sys
from pathlib import Path

import ezdxf

# Подпись на чертеже: "К-3 400x400 4Ø20" (x/х/×, Ø/ø/D/d/%%c; К или K — колонна, Б или B — балка)
LABEL = re.compile(
    r"([КKБB]\s*-?\s*\d+)\s+(\d+)\s*[xх×*]\s*(\d+)\s+(\d+)\s*(?:[ØøDd⌀]|%%[cC])\s*(\d+)",
    re.I,
)

CRITICAL, IMPORTANT, MEDIUM = "critical", "important", "medium"
SECTION, REBAR, MISSING_DWG, MISSING_CALC = "section", "rebar", "missing_on_drawing", "missing_in_calc"

# латиница -> кириллица, чтобы "K-3" и "К-3" считались одним элементом
_LAT2CYR = str.maketrans({"K": "К", "B": "Б"})
AXIS_LAYER = re.compile(r"ОС|AXIS|GRID", re.I)
BEAM_LAYER = re.compile(r"БАЛ|BEAM", re.I)
MAX_PRIMITIVES = 20000  # чтобы огромный чертёж не раздувал ответ API


def norm(name):
    return re.sub(r"[\s\-]", "", str(name).upper().translate(_LAT2CYR))


def kind_of(name):
    return "beam" if norm(name).startswith("Б") else "column"


# ---------------------------------------------------------------- чертёж

def _text_entities(msp):
    """(текст, x, y, высота, слой) для TEXT, MTEXT и атрибутов блоков."""
    for e in msp.query("TEXT MTEXT"):
        if e.dxftype() == "MTEXT":
            text, h, p = e.plain_text(), e.dxf.get("char_height", 250), e.dxf.insert
        else:
            # у выровненного текста (по центру и т.п.) точка привязки — align_point
            text, h, p = e.dxf.text, e.dxf.get("height", 250), e.get_placement()[1]
        yield text or "", p.x, p.y, h, e.dxf.layer
    for ins in msp.query("INSERT"):
        for a in ins.attribs:
            p = a.dxf.insert
            yield a.dxf.text or "", p.x, p.y, a.dxf.get("height", 250), a.dxf.layer


def _geometry(msp):
    geo = {"lines": [], "polys": [], "circles": [], "texts": []}
    n = 0
    for e in msp:
        if n >= MAX_PRIMITIVES:
            break
        t = e.dxftype()
        layer = e.dxf.get("layer", "0")
        if t == "LINE":
            s, f = e.dxf.start, e.dxf.end
            geo["lines"].append([round(s.x), round(s.y), round(f.x), round(f.y), layer])
        elif t == "LWPOLYLINE":
            pts = [[round(x), round(y)] for x, y in e.get_points("xy")]
            geo["polys"].append({"points": pts, "closed": bool(e.closed), "layer": layer})
        elif t == "CIRCLE":
            c = e.dxf.center
            geo["circles"].append([round(c.x), round(c.y), round(e.dxf.radius), layer])
        else:
            continue
        n += 1
    for text, x, y, h, layer in _text_entities(msp):
        geo["texts"].append([round(x), round(y), round(h), text, layer])
    xs, ys = [], []
    for x1, y1, x2, y2, _ in geo["lines"]:
        xs += [x1, x2]; ys += [y1, y2]
    for p in geo["polys"]:
        xs += [q[0] for q in p["points"]]; ys += [q[1] for q in p["points"]]
    for x, y, r, _ in geo["circles"]:
        xs += [x - r, x + r]; ys += [y - r, y + r]
    for x, y, h, text, _ in geo["texts"]:
        xs += [x, x + h * 0.6 * len(text)]; ys += [y, y + h]
    geo["bounds"] = [min(xs), min(ys), max(xs), max(ys)] if xs else [0, 0, 1000, 1000]
    return geo


def _axes(geo):
    """Оси по подписям в кружках на слое осей: цифры — вертикальные (x), буквы — горизонтальные (y)."""
    vertical, horizontal = [], []
    for x, y, h, text, layer in geo["texts"]:
        t = text.strip()
        if not AXIS_LAYER.search(layer) or not t or len(t) > 3:
            continue
        # кружок оси: подпись стоит в центре окружности, координату оси берём по центру
        c = min(geo["circles"], key=lambda c: math.hypot(c[0] - x, c[1] - y), default=None)
        cx, cy = (c[0], c[1]) if c and math.hypot(c[0] - x, c[1] - y) < 4 * (c[2] or 1) else (x, y)
        if t.isdigit():
            if all(a[0] != t for a in vertical):
                vertical.append((t, cx))
        elif t.isalpha():
            if all(a[0] != t for a in horizontal):
                horizontal.append((t, cy))
    return {"x": sorted(vertical, key=lambda a: a[1]), "y": sorted(horizontal, key=lambda a: a[1])}


def locate(x, y, axes):
    """Ближайшие оси: "Ось 3/Б"."""
    if x is None or not (axes["x"] or axes["y"]):
        return ""
    vx = min(axes["x"], key=lambda a: abs(a[1] - x))[0] if axes["x"] else "?"
    hy = min(axes["y"], key=lambda a: abs(a[1] - y))[0] if axes["y"] else "?"
    return f"Ось {vx}/{hy}"


def _anchor(item, geo):
    """Точка элемента на плане: центр ближайшего контура колонны или середина ближайшей балки."""
    x, y = item["lx"], item["ly"]
    best, dist = None, 2500.0
    if item["type"] == "column":
        for p in geo["polys"]:
            if not p["closed"] or AXIS_LAYER.search(p["layer"]):
                continue
            pts = p["points"]
            w = max(q[0] for q in pts) - min(q[0] for q in pts)
            h = max(q[1] for q in pts) - min(q[1] for q in pts)
            if not (100 <= w <= 1500 and 100 <= h <= 1500):
                continue  # не колонна (стена, рамка листа)
            cx, cy = sum(q[0] for q in pts) / len(pts), sum(q[1] for q in pts) / len(pts)
            d = math.hypot(cx - x, cy - y)
            if d < dist:
                best, dist = (cx, cy), d
    else:
        lines = [l for l in geo["lines"] if not AXIS_LAYER.search(l[4])]
        beams = [l for l in lines if BEAM_LAYER.search(l[4])]
        for x1, y1, x2, y2, layer in beams or lines:
            mx, my = (x1 + x2) / 2, (y1 + y2) / 2
            d = math.hypot(mx - x, my - y)
            if d < dist:
                best, dist = (mx, my), d
    return best or (x, y)


def read_drawing(path):
    """Возвращает (элементы, геометрия). Элемент: name, type, b, h, n, d, x, y."""
    doc = ezdxf.readfile(str(path))
    msp = doc.modelspace()
    geo = _geometry(msp)
    geo["axes"] = _axes(geo)
    items = {}
    for text, x, y, _h, _layer in _text_entities(msp):
        for m in LABEL.finditer(text):
            name, b, h, n, d = m.groups()
            name = re.sub(r"\s+", "", name)
            items[norm(name)] = dict(name=name, type=kind_of(name), b=int(b), h=int(h),
                                     n=int(n), d=int(d), lx=x, ly=y)
    for it in items.values():
        it["x"], it["y"] = _anchor(it, geo)
    return items, geo


# ---------------------------------------------------------------- расчёт

def _rows_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        sample = f.read(4096)
        f.seek(0)
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        yield from csv.DictReader(f, dialect=dialect)


def _rows_xlsx(path):
    """Первый лист Excel: первая строка — заголовки."""
    from openpyxl import load_workbook

    wb = load_workbook(path, read_only=True, data_only=True)
    try:
        rows = wb.worksheets[0].iter_rows(values_only=True)
        header = [str(c).strip() if c is not None else "" for c in next(rows, [])]
        for r in rows:
            if any(v is not None for v in r):
                yield {h: ("" if v is None else str(v)) for h, v in zip(header, r)}
    finally:
        wb.close()


def read_calc(path):
    """Расчёт с колонками element,b,h,n_bars,d_bar: CSV (, ; или табуляция) или Excel (.xlsx)."""
    path = Path(path)
    rows = _rows_xlsx(path) if path.suffix.lower() in (".xlsx", ".xlsm") else _rows_csv(path)
    items = {}
    for r in rows:
        r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
        if not r.get("element"):
            continue
        name = r["element"]
        items[norm(name)] = dict(
            name=name, type=kind_of(name),
            b=int(float(r["b"])), h=int(float(r["h"])),
            n=int(float(r["n_bars"])), d=int(float(r["d_bar"])),
        )
    return items


# ---------------------------------------------------------------- сравнение

def _noun(t):
    return "балки" if t == "beam" else "колонны"


def compare(drawing, calc, axes=None):
    """Список расхождений (словари) и статистика по элементам."""
    axes = axes or {"x": [], "y": []}
    issues = []

    def add(src, kind, level, title, message, fix, dval, cval, details):
        x, y = src.get("x"), src.get("y")
        issues.append(dict(
            element=src["name"], kind=kind, level=level, title=title, message=message, fix=fix,
            drawing_value=dval, calc_value=cval, details=details,
            x=None if x is None else round(x), y=None if y is None else round(y),
            location=locate(x, y, axes),
        ))

    for key, c in calc.items():
        d = drawing.get(key)
        if d is None:
            add(c, MISSING_DWG, CRITICAL, f"Нет {_noun(c['type'])} на чертеже",
                "элемент есть в расчёте, но нет на чертеже",
                f"добавить на чертёж {c['name']} {c['b']}×{c['h']} {c['n']}Ø{c['d']}",
                "—", f"{c['b']} × {c['h']} мм, {c['n']}Ø{c['d']}", {"calc": c})
            continue
        if (d["b"], d["h"]) != (c["b"], c["h"]):
            add(d, SECTION, CRITICAL, f"Несоответствие сечения {_noun(c['type'])}",
                f"сечение {d['b']}×{d['h']} на чертеже, по расчёту {c['b']}×{c['h']}",
                f"исправить сечение на {c['b']}×{c['h']}",
                f"{d['b']} × {d['h']} мм", f"{c['b']} × {c['h']} мм",
                {"drawing": {"b": d["b"], "h": d["h"]}, "calc": {"b": c["b"], "h": c["h"]}})
        if (d["n"], d["d"]) != (c["n"], c["d"]):
            # площадь арматуры ∝ n·d²: если на чертеже меньше — недоармирование
            under = d["n"] * d["d"] ** 2 < c["n"] * c["d"] ** 2
            add(d, REBAR, CRITICAL if under else IMPORTANT,
                f"Различие в армировании {_noun(c['type'])}",
                f"армирование {d['n']}Ø{d['d']} на чертеже, по расчёту {c['n']}Ø{c['d']}"
                + (" (недоармирование)" if under else " (перерасход)"),
                f"исправить армирование на {c['n']}Ø{c['d']}",
                f"{d['n']}Ø{d['d']}", f"{c['n']}Ø{c['d']}",
                {"drawing": {"b": d["b"], "h": d["h"], "n": d["n"], "d": d["d"]},
                 "calc": {"b": c["b"], "h": c["h"], "n": c["n"], "d": c["d"]}})
    for key, d in drawing.items():
        if key not in calc:
            add(d, MISSING_CALC, MEDIUM, f"Нет {_noun(d['type'])} в расчёте",
                "элемент на чертеже, но нет в расчёте",
                "добавить элемент в расчёт или убрать с чертежа",
                f"{d['b']} × {d['h']} мм, {d['n']}Ø{d['d']}", "—", {"drawing": d})

    # критичные — первыми, дальше по порядку элементов
    order = {CRITICAL: 0, IMPORTANT: 1, MEDIUM: 2}
    issues.sort(key=lambda i: order[i["level"]])
    names = set(calc) | set(drawing)
    bad = {norm(i["element"]) for i in issues}
    stats = dict(
        elements_total=len(names),
        elements_ok=len(names - bad),
        issues_total=len(issues),
        issues_critical=sum(i["level"] == CRITICAL for i in issues),
    )
    return issues, stats


def check_files(dxf_path, calc_path):
    drawing, geo = read_drawing(dxf_path)
    calc = read_calc(calc_path)
    issues, stats = compare(drawing, calc, geo["axes"])
    return issues, stats, geo


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Использование: python -m checks.checker чертёж.dxf calc.csv|calc.xlsx")
    found, st, _ = check_files(sys.argv[1], sys.argv[2])
    for i in found:
        print(f"[{i['level']}] {i['element']} {i['location']}: {i['message']} → {i['fix']}")
    print(f"Итого расхождений: {len(found)} · элементов {st['elements_ok']}/{st['elements_total']} без ошибок")

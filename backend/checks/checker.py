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


def norm(name):
    return re.sub(r"[\s\-]", "", str(name).upper().translate(_LAT2CYR))


def kind_of(name):
    return "beam" if norm(name).startswith("Б") else "column"


# ---------------------------------------------------------------- чертёж

def _text_entities(msp):
    """(текст, x, y, высота, слой) для TEXT, MTEXT и атрибутов блоков (без раскрытия блоков)."""
    for e in msp.query("TEXT MTEXT"):
        try:
            if e.dxftype() == "MTEXT":
                text, h, p = e.plain_text(), e.dxf.get("char_height", 250), e.dxf.insert
            else:
                # у выровненного текста (по центру и т.п.) точка привязки — align_point
                text, h, p = e.dxf.text, e.dxf.get("height", 250), e.get_placement()[1]
        except Exception:
            continue
        yield text or "", p.x, p.y, h, e.dxf.layer
    for ins in msp.query("INSERT"):
        for a in ins.attribs:
            p = a.dxf.insert
            yield a.dxf.text or "", p.x, p.y, a.dxf.get("height", 250), a.dxf.layer


CURVES = {"LWPOLYLINE", "POLYLINE", "ARC", "ELLIPSE", "SPLINE"}
MAX_VERTICES = 400_000  # защита от гигантских чертежей: остальное не рисуем, флаг truncated


def _drawing_space(doc):
    """Пространство модели, а если оно пустое — самый наполненный лист (paper space)."""
    msp = doc.modelspace()
    if len(msp) >= 5:
        return msp, "model"
    best = max((lay for lay in doc.layouts if not lay.is_modelspace), key=len, default=None)
    return (best, f"лист «{best.name}»") if best is not None and len(best) > len(msp) else (msp, "model")


def _unit_tolerance(doc):
    """Точность упрощения дуг/сплайнов в единицах чертежа (≈2 см)."""
    units = doc.header.get("$INSUNITS", 4)
    return {1: 0.8, 2: 0.07, 4: 20.0, 5: 2.0, 6: 0.02}.get(units, 20.0)


def _geometry(doc, space):
    """Плоские примитивы для просмотра: блоки раскрываются с учётом вставки, кривые — в ломаные."""
    from ezdxf import disassemble, path as ezpath

    tol = _unit_tolerance(doc)
    lines, polys, circles, texts = [], [], [], []
    vertices = 0
    truncated = False
    for e in disassemble.recursive_decompose(space):
        if vertices > MAX_VERTICES:
            truncated = True
            break
        t = e.dxftype()
        try:
            layer = e.dxf.get("layer", "0")
            if t == "LINE":
                s, f = e.dxf.start, e.dxf.end
                lines.append([s.x, s.y, f.x, f.y, layer]); vertices += 2
            elif t == "CIRCLE":
                c = e.dxf.center
                circles.append([c.x, c.y, e.dxf.radius, layer]); vertices += 1
            elif t in CURVES:
                pts = [(v.x, v.y) for v in ezpath.make_path(e).flattening(tol)]
                if len(pts) >= 2:
                    closed = bool(getattr(e, "closed", False) or getattr(e, "is_closed", False)) or (
                        len(pts) > 2 and pts[0] == pts[-1])
                    polys.append({"points": pts, "closed": closed, "layer": layer}); vertices += len(pts)
            elif t in ("TEXT", "MTEXT"):
                if t == "MTEXT":
                    text, h, p = e.plain_text(), e.dxf.get("char_height", 250), e.dxf.insert
                    rot = e.get_rotation() if hasattr(e, "get_rotation") else e.dxf.get("rotation", 0)
                else:
                    text, h, p = e.dxf.text, e.dxf.get("height", 250), e.get_placement()[1]
                    rot = e.dxf.get("rotation", 0)
                if text and text.strip():
                    row = [p.x, p.y, h, text.strip()[:200], layer]
                    if round(rot or 0) % 360:
                        row.append(round(rot))  # поворот (градусы против часовой) — для вертикальных размеров
                    texts.append(row); vertices += 1
        except Exception:
            continue  # битый примитив не должен ронять весь чертёж
    return dict(lines=lines, polys=polys, circles=circles, texts=texts, truncated=truncated)


def _robust_bounds(geo):
    """Рамка чертежа без «улетевших» объектов: 1–99 перцентили координат с запасом."""
    xs, ys = [], []
    for x1, y1, x2, y2, _ in geo["lines"]:
        xs += [x1, x2]; ys += [y1, y2]
    for p in geo["polys"]:
        xs += [q[0] for q in p["points"]]; ys += [q[1] for q in p["points"]]
    for x, y, r, _ in geo["circles"]:
        xs += [x - r, x + r]; ys += [y - r, y + r]
    if not xs:
        for x, y, h, text, *_ in geo["texts"]:
            xs += [x, x + h * 0.6 * len(text)]; ys += [y, y + h]
    if not xs:
        return [0, 0, 1000, 1000]
    xs.sort(); ys.sort()
    n = len(xs)
    if n < 200:
        x0, x1, y0, y1 = xs[0], xs[-1], ys[0], ys[-1]
    else:
        lo, hi = int(n * 0.01), int(n * 0.99) - 1
        x0, x1, y0, y1 = xs[lo], xs[hi], ys[lo], ys[hi]
        px, py = (x1 - x0) * 0.08 or 1, (y1 - y0) * 0.08 or 1
        x0, x1, y0, y1 = max(xs[0], x0 - px), min(xs[-1], x1 + px), max(ys[0], y0 - py), min(ys[-1], y1 + py)
    return [x0, y0, x1, y1]


def _round_geometry(geo):
    """Округление координат под масштаб чертежа (меньше JSON без потери видимой точности)."""
    x0, y0, x1, y1 = geo["bounds"]
    span = max(x1 - x0, y1 - y0, 1e-9)
    nd = 0 if span > 2000 else 1 if span > 200 else 2 if span > 20 else 3
    r = (lambda v: int(round(v))) if nd == 0 else (lambda v: round(v, nd))
    geo["lines"] = [[r(a), r(b), r(c), r(d), l] for a, b, c, d, l in geo["lines"]]
    for p in geo["polys"]:
        pts = [[r(x), r(y)] for x, y in p["points"]]
        p["points"] = [q for i, q in enumerate(pts) if i == 0 or q != pts[i - 1]]  # без повторов
    geo["circles"] = [[r(x), r(y), r(rr) or 1, l] for x, y, rr, l in geo["circles"]]
    geo["texts"] = [[r(t[0]), r(t[1]), r(t[2]) or 1, *t[3:]] for t in geo["texts"]]
    geo["bounds"] = [r(v) for v in geo["bounds"]]
    return geo


def _axes(geo):
    """Оси по подписям в кружках на слое осей: цифры — вертикальные (x), буквы — горизонтальные (y)."""
    vertical, horizontal = [], []
    for x, y, h, text, layer, *_ in geo["texts"]:
        t = text.strip()
        if not AXIS_LAYER.search(layer) or not t or len(t) > 3:
            continue
        # кружок оси: подпись стоит в центре окружности, координату оси берём по центру
        c = min(geo["circles"], key=lambda c: math.hypot(c[0] - x, c[1] - y), default=None)
        cx, cy = (c[0], c[1]) if c and math.hypot(c[0] - x, c[1] - y) < 4 * (c[2] or 1) else (x, y)
        if t.isdigit():
            if all(a[0] != t for a in vertical):
                vertical.append((t, cx))
        elif t.isalpha() and t.isupper() and len(t) <= 2:  # «А», «Б», «АА»; не слова вроде «На», «Тип»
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


def load_dxf(path):
    """Открыть DXF; повреждённый файл (часто после конвертации DWG) — через режим восстановления."""
    try:
        return ezdxf.readfile(str(path))
    except Exception:
        from ezdxf import recover
        doc, _auditor = recover.readfile(str(path))
        return doc


def read_drawing(path, with_space=False):
    """Возвращает (элементы, геометрия[, пространство DXF]). Элемент: name, type, b, h, n, d, x, y."""
    doc = load_dxf(path)
    space, space_name = _drawing_space(doc)
    geo = _geometry(doc, space)
    geo["bounds"] = _robust_bounds(geo)
    geo["space"] = space_name
    geo["units"] = doc.header.get("$INSUNITS", 0)
    geo["axes"] = _axes(geo)
    items = {}
    for text, x, y, _h, _layer in list(_text_entities(space)) + [(t[3], t[0], t[1], t[2], t[4]) for t in geo["texts"]]:
        for m in LABEL.finditer(text):
            name, b, h, n, d = m.groups()
            name = re.sub(r"\s+", "", name)
            items.setdefault(norm(name), dict(name=name, type=kind_of(name), b=int(b), h=int(h),
                                              n=int(n), d=int(d), lx=x, ly=y))
    for it in items.values():
        it["x"], it["y"] = _anchor(it, geo)
    _round_geometry(geo)
    return (items, geo, space) if with_space else (items, geo)


def _labels(geo):
    """Подписи элементов «К-3 400x400 4Ø20» на листе PDF (координаты — точка подписи)."""
    items = {}
    for x, y, _h, text, *_ in geo["texts"]:
        for m in LABEL.finditer(text):
            name, b, h, n, d = m.groups()
            name = re.sub(r"\s+", "", name)
            items.setdefault(norm(name), dict(name=name, type=kind_of(name), b=int(b), h=int(h),
                                              n=int(n), d=int(d), lx=x, ly=y, x=x, y=y))
    return items


def read_pdf(path):
    """Векторный PDF: (элементы, геометрия, расхождения самого чертежа). Геометрия: {"sheets": [...], ...}.
    None вместо геометрии — в PDF нет векторных листов-чертежей (скан или текст)."""
    from . import consistency, pdfplan

    if not pdfplan.available():
        return {}, None, []
    sheets = pdfplan.read_pdf(path)
    if not sheets:
        return {}, None, []
    items, own = {}, []
    for g in sheets:
        g["axes"] = _axes(g)
        for key, it in _labels(g).items():
            it["sheet"] = g["page"]
            items.setdefault(key, it)
        own += consistency.sheet_issues(g, g["page"])
    geo = dict(kind="pdf", sheets=sheets, bounds=sheets[0]["bounds"], space=sheets[0]["space"], units=0,
               sheet_list=[dict(page=g["page"], title=g["title"], truncated=g["truncated"]) for g in sheets])
    return items, geo, own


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


def _rows_xls(path):
    """Старый Excel (.xls): первый лист, первая строка — заголовки."""
    import xlrd

    sh = xlrd.open_workbook(str(path)).sheet_by_index(0)
    header = [str(c).strip() for c in sh.row_values(0)] if sh.nrows else []
    for i in range(1, sh.nrows):
        row = sh.row_values(i)
        if any(v not in ("", None) for v in row):
            yield {h: ("" if v is None else str(v)) for h, v in zip(header, row)}


FIELDS = ("element", "b", "h", "n_bars", "d_bar")
# частые названия столбцов в выгрузках ЛИРА-САПР / SCAD / Excel
SYNONYMS = {
    "element": ["element", "элемент", "марка", "имя", "name", "обозначение", "позиция", "поз"],
    "b": ["b", "ширина", "b, мм", "b,мм", "b мм", "width"],
    "h": ["h", "высота", "h, мм", "h,мм", "h мм", "height"],
    "n_bars": ["n_bars", "n", "кол-во", "количество", "кол-во стержней", "количество стержней", "число стержней", "bars"],
    "d_bar": ["d_bar", "d", "ø", "диаметр", "d, мм", "диаметр, мм", "diameter"],
}


def calc_headers(path):
    """Заголовки и первые строки файла расчёта (для мастера сопоставления столбцов)."""
    rows = list(_iter_rows(path, limit=6))
    headers = list(rows[0].keys()) if rows else []
    return headers, rows[:5]


def auto_mapping(headers):
    """Угадывает, какой столбец что означает; возвращает {поле: заголовок}."""
    found = {}
    low = {h: h.strip().lower() for h in headers if h}
    for field, names in SYNONYMS.items():
        for h, l in low.items():
            if l in names and h not in found.values():
                found[field] = h
                break
    return found


def _iter_rows(path, limit=None):
    path = Path(path)
    ext = path.suffix.lower()
    rows = _rows_xlsx(path) if ext in (".xlsx", ".xlsm") else _rows_xls(path) if ext == ".xls" else _rows_csv(path)
    for i, r in enumerate(rows):
        if limit is not None and i >= limit:
            break
        yield {str(k).strip(): ("" if v is None else str(v).strip()) for k, v in r.items() if k is not None}


def _num(v):
    return int(round(float(str(v).replace(",", ".").replace(" ", ""))))


def calc_rows(path, mapping=None):
    """Все строки расчёта в едином виде + ошибки по строкам. mapping: {поле: заголовок столбца}."""
    rows = list(_iter_rows(path))
    headers = list(rows[0].keys()) if rows else []
    m = dict(auto_mapping(headers))
    m.update({k: v for k, v in (mapping or {}).items() if v})
    missing = [f for f in FIELDS if f not in m or m[f] not in headers]
    out = []
    for i, r in enumerate(rows, 2):  # строка 1 — заголовки
        if missing:
            break
        name = r.get(m["element"], "")
        if not name:
            continue
        try:
            out.append(dict(row=i, name=name, type=kind_of(name), b=_num(r[m["b"]]), h=_num(r[m["h"]]),
                            n=_num(r[m["n_bars"]]), d=_num(r[m["d_bar"]]), error=""))
        except (ValueError, KeyError):
            out.append(dict(row=i, name=name, type=kind_of(name), b=None, h=None, n=None, d=None,
                            error="не число в одном из столбцов"))
    return dict(headers=headers, mapping=m, missing=missing, rows=out)


def read_calc(path, mapping=None):
    """Расчёт: CSV (, ; или табуляция) или Excel (.xlsx, .xls). Столбцы — element,b,h,n_bars,d_bar
    или любые другие названия по сопоставлению mapping / автоопределению."""
    data = calc_rows(path, mapping)
    if data["missing"]:
        raise ValueError("в расчёте не найдены столбцы: " + ", ".join(data["missing"])
                         + " — укажите их в разделе «Расчёты» (сопоставление столбцов)")
    items = {}
    for r in data["rows"]:
        if r["error"]:
            continue
        items[norm(r["name"])] = dict(name=r["name"], type=r["type"], b=r["b"], h=r["h"], n=r["n"], d=r["d"])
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


def _ai_sheet_xy(it, geo):
    """Координаты элемента, найденного ИИ, по осям его листа (если оси на листе распознаны)."""
    for g in geo.get("sheets", []) if geo else []:
        if it.get("sheet") and g.get("page") != it["sheet"]:
            continue
        xs, ys = dict(g["axes"]["x"]), dict(g["axes"]["y"])
        if it.get("axis_x") in xs and it.get("axis_y") in ys:
            it["sheet"] = g.get("page")
            return xs[it["axis_x"]], ys[it["axis_y"]]
    return None, None


def check_files(dxf_path, calc_path, mapping=None, ai=None):
    """Чертёж (DXF или векторный PDF) читается всегда — для просмотра и проверки самого чертежа
    (размеры, марки, оси); сверка с расчётом — только если есть расчёт.
    ai — данные, которые ИИ извлёк из этого PDF (checks.ai.extract): расчёт из PDF становится расчётом
    для сверки (если файла расчёта нет), подписи, найденные ИИ, дополняют подписи с чертежа, а для PDF
    без векторных листов алгоритм рисует план по осям и элементам из этих данных.
    stats["own_issues"] — расхождения самого чертежа (они идут в конце списка issues)."""
    from . import ai as AI
    from . import consistency

    if Path(dxf_path).suffix.lower() == ".pdf":
        drawing, geo, own = read_pdf(dxf_path)
        if geo is None and ai:
            plan = AI.plan_geometry(ai)
            if plan:
                plan.update(page=0, title="План по данным ИИ")
                geo = dict(kind="pdf", sheets=[plan], bounds=plan["bounds"], space=plan["space"], units=4,
                           sheet_list=[dict(page=0, title="План по данным ИИ", truncated=False)], ai_plan=True)
        if geo is None:
            return [], dict(elements_total=0, elements_ok=0, issues_total=0, issues_critical=0,
                            labels_found=0, own_issues=0, no_vector=True), None
        axes = {"x": [], "y": []}
        if ai:  # подписи, которые нашёл ИИ (например, в таблицах или со сложным шрифтом)
            for key, it in AI.drawing_items(ai).items():
                if key not in drawing:
                    if geo.get("ai_plan"):
                        it["sheet"] = 0
                    it["x"], it["y"] = _ai_sheet_xy(it, geo)
                    drawing[key] = it
    else:
        drawing, geo, space = read_drawing(dxf_path, with_space=True)
        own = consistency.sheet_issues(geo, None, space)
        axes = geo["axes"]
    base = dict(elements_total=0, elements_ok=0, issues_total=len(own),
                issues_critical=sum(i["level"] == CRITICAL for i in own), labels_found=len(drawing), own_issues=len(own))
    ai_calc = AI.calc_items(ai) if ai else {}
    if calc_path is None and not ai_calc:
        return own, base, geo
    if calc_path is None:
        calc = ai_calc  # расчёт, найденный ИИ в самом PDF
    else:
        try:
            calc = read_calc(calc_path, mapping)
        except Exception as e:  # плохой расчёт не должен прятать чертёж
            return own, dict(base, calc_error=str(e)), geo
    issues, stats = compare(drawing, calc, axes)
    if calc is ai_calc:
        stats["calc_source"] = "ai"
        for i in issues:
            i["details"] = dict(i["details"], basis="Расчёт из PDF (ИИ)")
    for i in issues:  # в PDF элемент живёт на своём листе
        src = drawing.get(norm(i["element"]))
        if src and src.get("sheet"):
            i["details"] = dict(i["details"], sheet=src["sheet"])
            i["location"] = locate(i["x"], i["y"], next((g["axes"] for g in geo.get("sheets", []) if g["page"] == src["sheet"]), axes))
    stats.update(labels_found=len(drawing), own_issues=len(own),
                 issues_total=stats["issues_total"] + len(own),
                 issues_critical=stats["issues_critical"] + base["issues_critical"])
    return issues + own, stats, geo


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("Использование: python -m checks.checker чертёж.dxf [calc.csv|calc.xlsx|calc.xls]")
    found, st, _ = check_files(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
    for i in found:
        print(f"[{i['level']}] {i['element']} {i['location']}: {i['message']} → {i['fix']}")
    print(f"Итого расхождений: {len(found)} · элементов {st['elements_ok']}/{st['elements_total']} без ошибок")

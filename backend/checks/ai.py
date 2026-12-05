"""ИИ-анализ PDF через OpenAI (Responses API, официальный SDK openai).

Два шага, каждый — отдельный запрос (так оба укладываются во время функции Vercel):
  1. extract(pdf) — ИИ читает PDF (текст, таблицы и сами листы) и вытаскивает данные по строгой
     JSON-схеме: элементы (марка, сечение, армирование, бетон, лист-источник), оси с шагами,
     этажность и высоты, нагрузки, отметки. Эти данные идут в обычный алгоритм: сверка
     (расчёт из PDF ↔ подписи на чертеже) и 2D-план, если в PDF нет векторных листов.
  2. scene(extract) — ИИ сам строит 3D-модель: список объектов (колонны, балки, плиты, стены,
     фундаменты) с координатами и размерами в метрах. Сайт её только показывает (three.js).

Без ключа OPENAI_API_KEY или при ошибке API ничего не ломается: сайт показывает понятное
сообщение и обычную (алгоритмическую) геометрию. Результат кэшируется по хэшу файла.
"""
import base64
import hashlib
import json
import os
import time
from pathlib import Path

MODEL = os.environ.get("CROSSCHECK_AI_MODEL", "gpt-6.2-astra")  # флагман OpenAI (developers.openai.com/api/docs/models)
MAX_PDF_PAGES = 60            # больше — отправляем первые 60 страниц (лимит запроса и стоимость)
MAX_PDF_BYTES = 24 * 1024 * 1024  # PDF уходит в запросе base64 (+⅓ к размеру) — держим запрос небольшим
TIMEOUT = float(os.environ.get("CROSSCHECK_AI_TIMEOUT", "240"))


class AIError(Exception):
    """Понятная пользователю ошибка ИИ-анализа (показывается на сайте)."""


def available():
    """Можно ли звать ИИ: есть SDK openai и ключ OPENAI_API_KEY."""
    try:
        import openai  # noqa: F401
    except Exception:
        return False
    return bool(os.environ.get("OPENAI_API_KEY"))


def file_hash(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- схемы ответа

def _nullable(t):
    return {"anyOf": [{"type": t}, {"type": "null"}]}


def _obj(props, required=None):
    return {"type": "object", "properties": props, "required": required or list(props), "additionalProperties": False}


ELEMENT = _obj({
    "mark": {"type": "string", "description": "марка элемента, как в документе: К-3, Б-1, Пм-2, Ф-1"},
    "kind": {"type": "string", "enum": ["column", "beam", "slab", "wall", "foundation", "truss", "other"]},
    "origin": {"type": "string", "enum": ["calculation", "drawing", "specification"],
               "description": "откуда значения: расчёт/таблица результатов расчёта, подпись на плане, спецификация"},
    "b_mm": _nullable("number"), "h_mm": _nullable("number"),
    "length_mm": _nullable("number"),
    "n_bars": _nullable("integer"), "d_bar_mm": _nullable("integer"),
    "concrete": _nullable("string"), "steel": _nullable("string"),
    "axis_x": _nullable("string"), "axis_y": _nullable("string"),
    "level_m": _nullable("number"),
    "page": {"type": "integer", "description": "номер страницы PDF (с 1), где найдено"},
    "quote": {"type": "string", "description": "короткая цитата из документа, откуда взяты значения"},
})
EXTRACT_SCHEMA = _obj({
    "document_type": {"type": "string", "description": "что это за документ: рабочие чертежи КЖ, расчёт, АР и т.п."},
    "summary": {"type": "string", "description": "2–3 предложения: что в документе и что удалось извлечь"},
    "grid": _obj({
        "x": {"type": "array", "items": _obj({"name": {"type": "string"}, "offset_mm": {"type": "number"}})},
        "y": {"type": "array", "items": _obj({"name": {"type": "string"}, "offset_mm": {"type": "number"}})},
        "page": _nullable("integer"),
    }),
    "floors": _nullable("integer"),
    "floor_height_mm": _nullable("number"),
    "levels": {"type": "array", "items": _obj({"name": {"type": "string"}, "value_m": {"type": "number"}, "page": {"type": "integer"}})},
    "loads": {"type": "array", "items": _obj({"name": {"type": "string"}, "value": {"type": "number"},
                                              "unit": {"type": "string"}, "page": {"type": "integer"}})},
    "elements": {"type": "array", "items": ELEMENT},
    "notes": {"type": "array", "items": {"type": "string"}},
})

OBJECT = _obj({
    "kind": {"type": "string", "enum": ["column", "beam", "slab", "wall", "foundation", "truss", "roof", "other"]},
    "mark": {"type": "string"},
    "x": {"type": "number", "description": "центр по X, м"}, "y": {"type": "number", "description": "центр по Y (в плане), м"},
    "z": {"type": "number", "description": "низ объекта (отметка), м"},
    "sx": {"type": "number", "description": "размер по X, м"}, "sy": {"type": "number", "description": "размер по Y, м"},
    "sz": {"type": "number", "description": "высота, м"},
    "rotation_deg": {"type": "number"},
    "material": {"type": "string", "enum": ["concrete", "steel", "masonry", "glass", "other"]},
    "issue": {"type": "boolean", "description": "у элемента есть расхождение — подсветить"},
    "note": {"type": "string"},
})
SCENE_SCHEMA = _obj({
    "title": {"type": "string"},
    "description": {"type": "string", "description": "1–2 предложения: что построено и из каких данных"},
    "assumptions": {"type": "array", "items": {"type": "string"},
                    "description": "что пришлось предположить (например, высоту этажа), чтобы построить модель"},
    "objects": {"type": "array", "items": OBJECT},
})

EXTRACT_SYSTEM = """You extract structured engineering data from Russian/Kazakh construction documents \
(рабочие чертежи КЖ/КМ/АР, расчёты несущих конструкций, спецификации).
Extract only what the document actually states; never invent values. Use null for anything not given.
- elements: every structural element with its mark (К-1, Б-2, Ф-1, Пм-1…). For each one, record
  section b×h in mm, reinforcement as number of bars and bar diameter (e.g. 4Ø20 → n_bars 4, d_bar_mm 20),
  concrete class, the grid axes where it stands if the plan shows it, the page number and a short quote.
  origin = "calculation" for values from calculation results/tables, "drawing" for labels on a plan,
  "specification" for specification tables. The same mark may appear several times with different origins.
- grid: axis names and their offsets in mm from the first axis (from dimension chains between axes).
- levels, loads, floors and floor height if stated.
Keep quotes short (under 80 characters). Write summary and notes in Russian."""

SCENE_SYSTEM = """You build a simple 3D structural model of a building from extracted engineering data.
Coordinates in metres: X and Y in plan (X along the numbered axes, Y along the lettered axes, origin at \
the first axes), Z up from level ±0.000. Each object is a box: centre x/y, bottom z, sizes sx/sy/sz.
Place columns at axis intersections or where the data says (columns_mm gives column centres and sizes found \
on the drawing, in mm from the grid origin); walls along walls_mm segments; beams between columns at the top \
of each floor; slabs over outline_mm or the grid; foundations below zero. Keep it simple and readable. Use given sizes (mm → m). When something is missing, make a \
reasonable engineering assumption and list it in assumptions (in Russian). Mark issue=true for elements \
listed as having discrepancies. Keep the model under 400 objects; repeat typical floors only if floors are given. \
Write title, description, assumptions and notes in Russian."""


def _client():
    import openai
    return openai.OpenAI(timeout=TIMEOUT, max_retries=1)


def _pdf_bytes(path):
    """PDF для отправки: целиком или первые MAX_PDF_PAGES страниц (и не больше лимита запроса)."""
    data = Path(path).read_bytes()
    try:
        import fitz
        with fitz.open(str(path)) as doc:
            pages = doc.page_count
            if pages <= MAX_PDF_PAGES and len(data) <= MAX_PDF_BYTES:
                return data, pages, pages
            sub = fitz.open()
            sub.insert_pdf(doc, from_page=0, to_page=min(pages, MAX_PDF_PAGES) - 1)
            out = sub.tobytes(garbage=3, deflate=True)
            sub.close()
            if len(out) > MAX_PDF_BYTES:
                raise AIError("PDF слишком большой для ИИ-анализа (больше 24 МБ даже после сокращения до 60 страниц)")
            return out, pages, min(pages, MAX_PDF_PAGES)
    except AIError:
        raise
    except Exception:
        if len(data) > MAX_PDF_BYTES:
            raise AIError("PDF слишком большой для ИИ-анализа (больше 24 МБ)")
        return data, None, None


def _call(system, content, schema, max_tokens, effort, name):
    """Один запрос к OpenAI (Responses API) со строгой JSON-схемой ответа. Возвращает (dict, usage)."""
    import openai
    try:
        resp = _client().responses.create(
            model=MODEL, instructions=system, max_output_tokens=max_tokens,
            reasoning={"effort": effort},
            text={"format": {"type": "json_schema", "name": name, "schema": schema, "strict": True}},
            input=[{"role": "user", "content": content}],
        )
    except openai.AuthenticationError:
        raise AIError("Ключ OPENAI_API_KEY не принят — проверьте его в переменных окружения")
    except openai.PermissionDeniedError:
        raise AIError("У ключа OpenAI нет доступа к модели " + MODEL)
    except openai.NotFoundError:
        raise AIError("Модель ИИ не найдена: " + MODEL)
    except openai.RateLimitError:
        raise AIError("Слишком много запросов к ИИ — попробуйте через минуту")
    except openai.BadRequestError as e:
        raise AIError(f"ИИ не принял запрос: {e.message}")
    except openai.APITimeoutError:
        raise AIError("ИИ не успел ответить — попробуйте ещё раз")
    except openai.APIStatusError as e:
        raise AIError(f"Сервис ИИ ответил ошибкой {e.status_code} — попробуйте позже")
    except openai.APIConnectionError:
        raise AIError("Нет связи с сервисом ИИ")
    if any(getattr(c, "type", "") == "refusal" for o in resp.output or [] for c in getattr(o, "content", None) or []):
        raise AIError("ИИ отказался обрабатывать этот документ")
    if resp.status == "incomplete":
        if getattr(resp.incomplete_details, "reason", "") == "max_output_tokens":
            raise AIError("Ответ ИИ не поместился — документ слишком большой для одного запроса")
        raise AIError("ИИ вернул неполный ответ — попробуйте ещё раз")
    try:
        data = json.loads(resp.output_text or "")
    except ValueError:
        raise AIError("ИИ вернул неполный ответ — попробуйте ещё раз")
    u = resp.usage
    usage = dict(input_tokens=u.input_tokens if u else 0, output_tokens=u.output_tokens if u else 0, model=resp.model)
    return data, usage


def extract(path):
    """Шаг 1: данные из PDF. Возвращает dict: data, usage, seconds, pages_sent, pages_total, hash, model."""
    if not available():
        raise AIError("ИИ-анализ не настроен: задайте OPENAI_API_KEY в переменных окружения сервера")
    t0 = time.time()
    pdf, total, sent = _pdf_bytes(path)
    content = [
        {"type": "input_file", "filename": Path(path).name,
         "file_data": "data:application/pdf;base64," + base64.standard_b64encode(pdf).decode()},
        {"type": "input_text", "text": "Извлеки данные из этого документа по схеме."
            + (f" Документ сокращён до первых {sent} из {total} страниц." if total and sent and sent < total else "")},
    ]
    data, usage = _call(EXTRACT_SYSTEM, content, EXTRACT_SCHEMA, 32000, "medium", "drawing_extract")
    data["elements"] = _clean_elements(data.get("elements") or [])
    return dict(data=data, usage=usage, seconds=round(time.time() - t0, 1), pages_total=total, pages_sent=sent,
                hash=file_hash(path), model=usage["model"], at=time.time(), edited=False)


def scene(data, issues=()):
    """Шаг 2: 3D-модель, которую строит ИИ по извлечённым данным (и списку расхождений)."""
    if not available():
        raise AIError("ИИ-анализ не настроен: задайте OPENAI_API_KEY в переменных окружения сервера")
    t0 = time.time()
    payload = dict(grid=data.get("grid"), floors=data.get("floors"), floor_height_mm=data.get("floor_height_mm"),
                   levels=data.get("levels"), elements=data.get("elements"), document_type=data.get("document_type"),
                   columns_mm=data.get("columns_mm"), walls_mm=data.get("walls_mm"), outline_mm=data.get("outline_mm"),
                   discrepancies=[dict(element=i["element"], title=i["title"]) for i in issues][:80])
    payload = {k: v for k, v in payload.items() if v not in (None, [], {})}
    content = [{"type": "input_text", "text": "Данные здания (JSON):\n" + json.dumps(payload, ensure_ascii=False)
                + "\n\nПострой 3D-модель несущих конструкций по схеме."}]
    out, usage = _call(SCENE_SYSTEM, content, SCENE_SCHEMA, 48000, "low", "building_scene")
    out["objects"] = [o for o in out.get("objects", []) if _finite_box(o)][:600]
    return dict(scene=out, usage=usage, seconds=round(time.time() - t0, 1), model=usage["model"], at=time.time())


def _finite_box(o):
    try:
        vals = [float(o[k]) for k in ("x", "y", "z", "sx", "sy", "sz")]
    except (KeyError, TypeError, ValueError):
        return False
    return all(abs(v) < 5000 for v in vals) and all(v > 0 for v in vals[3:])


def _clean_elements(items):
    """Убираем мусор и пустые записи; числа приводим к целым мм."""
    out = []
    for e in items:
        mark = str(e.get("mark") or "").strip()
        if not mark:
            continue
        row = dict(e, mark=mark)
        for k in ("b_mm", "h_mm", "length_mm", "n_bars", "d_bar_mm"):
            v = row.get(k)
            try:
                row[k] = int(round(float(v))) if v is not None and float(v) > 0 else None
            except (TypeError, ValueError):
                row[k] = None
        out.append(row)
    return out


def calc_items(data):
    """Элементы из расчёта (origin=calculation) в формате checker.read_calc — для сверки с чертежом."""
    from .checker import kind_of, norm
    items = {}
    for e in data.get("elements") or []:
        if e.get("origin") != "calculation" or e.get("kind") not in ("column", "beam"):
            continue
        if None in (e.get("b_mm"), e.get("h_mm"), e.get("n_bars"), e.get("d_bar_mm")):
            continue
        name = e["mark"]
        items.setdefault(norm(name), dict(name=name, type=kind_of(name), b=e["b_mm"], h=e["h_mm"],
                                          n=e["n_bars"], d=e["d_bar_mm"], page=e.get("page")))
    return items


def drawing_items(data):
    """Подписи элементов на плане, найденные ИИ (origin=drawing): марка, параметры, оси, лист."""
    from .checker import kind_of, norm
    items = {}
    for e in data.get("elements") or []:
        if e.get("origin") != "drawing" or None in (e.get("b_mm"), e.get("h_mm"), e.get("n_bars"), e.get("d_bar_mm")):
            continue
        name = e["mark"]
        items.setdefault(norm(name), dict(name=name, type=kind_of(name), b=e["b_mm"], h=e["h_mm"], n=e["n_bars"],
                                          d=e["d_bar_mm"], sheet=e.get("page"), axis_x=e.get("axis_x"),
                                          axis_y=e.get("axis_y"), x=None, y=None))
    return items


def plan_geometry(data):
    """2D-план, который рисует алгоритм по данным ИИ (для PDF без векторных листов): оси, колонны, балки.
    Координаты в мм, формат как у DXF-геометрии."""
    grid = data.get("grid") or {}
    gx = [(a["name"], float(a["offset_mm"])) for a in grid.get("x") or []]
    gy = [(a["name"], float(a["offset_mm"])) for a in grid.get("y") or []]
    if len(gx) < 2 or len(gy) < 2:
        return None
    X, Y = dict(gx), dict(gy)
    W, H = max(X.values()), max(Y.values())
    lines, polys, circles, texts = [], [], [], []
    for name, x in gx:
        lines.append([x, -2000, x, H + 2000, "ОСИ"])
        circles.append([x, H + 2600, 450, "ОСИ"])
        texts.append([x, H + 2600, 400, name, "ОСИ"])
    for name, y in gy:
        lines.append([-2000, y, W + 2000, y, "ОСИ"])
        circles.append([-2600, y, 450, "ОСИ"])
        texts.append([-2600, y, 400, name, "ОСИ"])
    for e in data.get("elements") or []:
        x, y = X.get(e.get("axis_x") or ""), Y.get(e.get("axis_y") or "")
        if x is None or y is None:
            continue
        b, h = e.get("b_mm") or 400, e.get("h_mm") or 400
        if e.get("kind") == "column":
            polys.append({"points": [[x - b / 2, y - h / 2], [x + b / 2, y - h / 2], [x + b / 2, y + h / 2], [x - b / 2, y + h / 2]],
                          "closed": True, "layer": "КОЛОННЫ"})
        label = e["mark"] + (f" {b}x{h}" if e.get("b_mm") else "") + (f" {e['n_bars']}Ø{e['d_bar_mm']}" if e.get("n_bars") else "")
        texts.append([x + b / 2 + 150, y + h / 2 + 150, 220, label, "ПОДПИСИ"])
    return dict(lines=lines, polys=polys, circles=circles, texts=texts, bounds=[-3500, -3000, W + 3000, H + 3500],
                axes={"x": [[n, v] for n, v in gx], "y": [[n, v] for n, v in gy]}, space="по данным ИИ", units=4,
                truncated=False)


def dxf_summary(geo, section="", floors=None, floor_height_m=None):
    """Компактная выжимка DXF для ИИ (вместо мегабайтов геометрии): оси с шагами, колонны, стены,
    габарит, марки элементов, отметки. Координаты — мм от пересечения первых осей."""
    import re
    from .checker import _labels, locate
    units = geo.get("units") or 0
    x0, y0, x1, y1 = geo.get("bounds") or [0, 0, 1, 1]
    axes = geo.get("axes") or {"x": [], "y": []}
    # единицы в заголовке DXF часто неверны (мм в файле «в метрах», план 1:100 в листе) — масштаб берём
    # по шагу осей (обычно 1,2–18 м), а если осей нет — по заголовку и размеру чертежа
    steps = sorted(b - a for c in ("x", "y") for a, b in zip(sorted(v for _, v in axes.get(c) or []),
                                                               sorted(v for _, v in axes.get(c) or [])[1:]) if b - a > 0)
    med = steps[len(steps) // 2] if steps else None
    k = next((f for f in (1.0, 10.0, 100.0, 1000.0, 25.4) if med and 1200 <= med * f <= 18000), None)
    if k is None:
        k = {1: 25.4, 2: 304.8, 4: 1.0, 5: 10.0}.get(units) or (1000.0 if max(x1 - x0, y1 - y0) < 500 else 1.0)
    ax, ay = axes.get("x") or [], axes.get("y") or []
    ox = min((a[1] for a in ax), default=x0)
    oy = min((a[1] for a in ay), default=y0)
    mm = lambda v, o: round((v - o) * k)  # noqa: E731
    grid = dict(x=[dict(name=n, offset_mm=mm(v, ox)) for n, v in ax], y=[dict(name=n, offset_mm=mm(v, oy)) for n, v in ay])
    cols, seen = [], set()
    for p in geo.get("polys") or []:
        pts = p.get("points") or []
        if not p.get("closed") or len(pts) < 4 or re.search(r"ОС|AXIS|GRID", p.get("layer", ""), re.I):
            continue
        xs, ys = [q[0] for q in pts], [q[1] for q in pts]
        w, d = (max(xs) - min(xs)) * k, (max(ys) - min(ys)) * k
        if 150 <= w <= 1500 and 150 <= d <= 1500:
            c = (mm((max(xs) + min(xs)) / 2, ox), mm((max(ys) + min(ys)) / 2, oy))
            key = (round(c[0] / 50), round(c[1] / 50))
            if key not in seen:
                seen.add(key)
                cols.append([c[0], c[1], round(w), round(d)])
    walls = []
    for x_1, y_1, x_2, y_2, layer in geo.get("lines") or []:
        if re.search(r"СТЕН|WALL", layer, re.I) and ((x_2 - x_1) ** 2 + (y_2 - y_1) ** 2) ** 0.5 * k > 1000:
            walls.append([mm(x_1, ox), mm(y_1, oy), mm(x_2, ox), mm(y_2, oy)])
    for p in geo.get("polys") or []:
        if re.search(r"СТЕН|WALL", p.get("layer", ""), re.I):
            pts = p["points"]
            walls += [[mm(a[0], ox), mm(a[1], oy), mm(b[0], ox), mm(b[1], oy)] for a, b in zip(pts, pts[1:])]
    if ax and ay:
        outline = [0, 0, mm(max(a[1] for a in ax), ox), mm(max(a[1] for a in ay), oy)]
        gx = [g["offset_mm"] for g in grid["x"]]
        gy = [g["offset_mm"] for g in grid["y"]]
        # колонна — у пересечения осей (значки и мебель того же размера отбрасываем)
        cols = [c for c in cols if min(abs(c[0] - v) for v in gx) <= 700 and min(abs(c[1] - v) for v in gy) <= 700]
    else:
        outline = [mm(x0, ox), mm(y0, oy), mm(x1, ox), mm(y1, oy)]
    pad = 3000
    inside = lambda x, y: outline[0] - pad <= x <= outline[2] + pad and outline[1] - pad <= y <= outline[3] + pad  # noqa: E731
    cols = [c for c in cols if inside(c[0], c[1])]
    walls = [w for w in walls if inside(w[0], w[1]) and inside(w[2], w[3])]
    elements = []
    for it in _labels(geo).values():
        loc = locate(it["x"], it["y"], axes)
        m = re.match(r"Ось (.+)/(.+)", loc or "")
        elements.append(dict(mark=it["name"], kind=it["type"], origin="drawing", b_mm=it["b"], h_mm=it["h"],
                             n_bars=it["n"], d_bar_mm=it["d"], axis_x=m.group(1) if m else None,
                             axis_y=m.group(2) if m else None, x_mm=mm(it["x"], ox), y_mm=mm(it["y"], oy)))
    levels = sorted({float(t[3].replace(",", ".")) for t in geo.get("texts") or []
                     if re.fullmatch(r"[+\-±]?\d{1,2}[.,]\d{3}", t[3].strip().replace("±", ""))})[:20]
    return dict(document_type=f"DXF, раздел {section}".strip(", "), grid=grid, floors=floors,
                floor_height_mm=round(floor_height_m * 1000) if floor_height_m else None,
                levels=[dict(name=f"{v:+.3f}", value_m=v, page=0) for v in levels], elements=elements[:150],
                columns_mm=cols[:250], walls_mm=walls[:200], outline_mm=outline)


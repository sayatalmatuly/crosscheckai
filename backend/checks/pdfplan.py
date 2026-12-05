"""Векторный PDF → план в том же формате, что и DXF (линии, контуры, окружности, тексты, оси).

PDF чертежей из AutoCAD/Revit обычно векторные: в них есть линии и тексты с координатами.
Берём листы-чертежи (много линий), пропускаем титулы и текстовые листы. Координаты — пункты PDF,
ось Y направлена вверх (как в DXF), чтобы просмотрщик и маркеры работали одинаково.
PyMuPDF подключается лениво: без него PDF остаётся документом, сайт не падает.
"""
import math
import re

MIN_PATHS = 100          # меньше линий — титул или текст, не чертёж
MAX_SHEETS = 12          # сколько листов показываем как план
MAX_PAGES_SCANNED = 60   # дальше не читаем (защита от огромных альбомов)
MAX_VERTICES = 70_000    # на лист: больше — показываем часть (флаг truncated)
AXIS_TEXT = re.compile(r"^(\d{1,2}|[А-ЯA-Z]{1,2}|\d{1,2}[а-яa-z]?)$")


def available():
    try:
        import fitz  # noqa: F401
        return True
    except Exception:
        return False


def _bezier(p0, p1, p2, p3, n=6):
    out = []
    for k in range(1, n + 1):
        t = k / n
        a, b, c, d = (1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3
        out.append((a * p0.x + b * p1.x + c * p2.x + d * p3.x, a * p0.y + b * p1.y + c * p2.y + d * p3.y))
    return out


def _layer(path):
    """Псевдо-слой по стилю линии: в PDF слоёв обычно нет, а просмотрщику нужны группы."""
    if path.get("layer"):
        return str(path["layer"])
    dashes = (path.get("dashes") or "").strip()
    if dashes and not dashes.startswith("[] "):
        return "Штриховые"
    if path.get("fill") is not None and path.get("color") is None:
        return "Заливка"
    w = path.get("width") or 0
    return "Контуры" if w >= 0.6 else "Линии"


def _sheet(page, n, drawings):
    """Геометрия одного листа. Возвращает dict в формате DXF-геометрии."""
    H = page.rect.height
    # PyMuPDF отдаёт линии и тексты без учёта поворота листа (/Rotate): поворачиваем всё одинаково,
    # чтобы лист выглядел «как напечатано» (как в просмотрщике PDF)
    m = page.rotation_matrix
    rotated = bool(page.rotation % 360)
    fy = lambda y: round(H - y, 1)  # noqa: E731
    fx = lambda x: round(x, 1)  # noqa: E731
    P = (lambda q: q * m) if rotated else (lambda q: q)  # noqa: E731
    lines, polys, circles, texts = [], [], [], []
    vertices, truncated = 0, False
    for path in drawings:
        if vertices > MAX_VERTICES:
            truncated = True
            break
        layer = _layer(path)
        items = path.get("items") or []
        # окружность (кружок оси, отверстие): 4 кривые Безье с квадратной рамкой
        r = path.get("rect")
        if r is not None and rotated:
            r = r * m
        if items and all(it[0] == "c" for it in items) and len(items) in (4, 8) and r is not None \
                and r.width > 0.5 and abs(r.width - r.height) < 0.08 * r.width:
            circles.append([fx((r.x0 + r.x1) / 2), fy((r.y0 + r.y1) / 2), round(r.width / 2, 1), layer])
            vertices += 1
            continue
        seq = []

        def flush(closed=False):
            nonlocal seq, vertices
            if len(seq) == 2 and not closed:
                (x1, y1), (x2, y2) = seq
                lines.append([x1, y1, x2, y2, layer])
            elif len(seq) >= 2:
                polys.append({"points": [list(p) for p in seq], "closed": closed, "layer": layer})
            vertices += len(seq)
            seq = []

        for it in items:
            op = it[0]
            if op == "l":
                p1, p2 = P(it[1]), P(it[2])
                a, b = (fx(p1.x), fy(p1.y)), (fx(p2.x), fy(p2.y))
                if seq and seq[-1] != a:
                    flush()
                if not seq:
                    seq.append(a)
                seq.append(b)
            elif op == "c":
                cp = [P(q) for q in it[1:5]]
                a = (fx(cp[0].x), fy(cp[0].y))
                if seq and seq[-1] != a:
                    flush()
                if not seq:
                    seq.append(a)
                seq += [(fx(x), fy(y)) for x, y in _bezier(*cp)]
            elif op == "re":
                flush()
                q = it[1]
                seq = [(fx(c.x), fy(c.y)) for c in map(P, (q.tl, q.tr, q.br, q.bl))]
                flush(True)
            elif op == "qu":
                flush()
                q = it[1]
                seq = [(fx(c.x), fy(c.y)) for c in map(P, (q.ul, q.ur, q.lr, q.ll))]
                flush(True)
        flush(bool(path.get("closePath")))

    for block in page.get_text("dict").get("blocks", []):
        for ln in block.get("lines", []):
            spans = [s for s in ln.get("spans", []) if (s.get("text") or "").strip()]
            if not spans:
                continue
            text = "".join(s["text"] for s in spans).strip()
            ox, oy = spans[0]["origin"]
            size = max(s.get("size", 6) for s in spans)
            dx, dy = ln.get("dir", (1, 0))
            if rotated:
                import fitz
                o = fitz.Point(ox, oy) * m
                e = fitz.Point(ox + dx, oy + dy) * m
                ox, oy, dx, dy = o.x, o.y, e.x - o.x, e.y - o.y
            rot = round(-math.degrees(math.atan2(dy, dx)))  # в PDF Y вниз → поворот против часовой
            row = [fx(ox), fy(oy), round(size * 0.72, 1), text[:200], "Текст"]
            if rot % 360:
                row.append(rot)
            texts.append(row)

    # подписи осей: короткий текст внутри кружка → слой «ОСИ» (для поиска осей и стиля)
    for t in texts:
        if not AXIS_TEXT.match(t[3].strip()):
            continue
        cx, cy = t[0] + t[2] * 0.3 * len(t[3]), t[1] + t[2] * 0.5
        c = min(circles, key=lambda c: math.hypot(c[0] - cx, c[1] - cy), default=None)
        if c and 2 <= c[2] <= 25 and math.hypot(c[0] - cx, c[1] - cy) < c[2] * 1.1:
            t[4] = "ОСИ"
            t[0], t[1] = c[0], c[1]
            c[3] = "ОСИ"

    title = _title(texts)
    return dict(lines=lines, polys=polys, circles=circles, texts=texts, truncated=truncated,
                bounds=[0, 0, round(page.rect.width, 1), round(H, 1)], space=f"лист {n}", units=0,
                page=n, title=title)


def _title(texts):
    """Название листа: самая крупная подпись вида «План…», «Схема…», «Разрез…»."""
    cands = [t for t in texts if re.match(r"^(План|Схема|Разрез|Фасад|Узел|Генеральный|Сечени)", t[3])]
    pick = max(cands or texts, key=lambda t: t[2], default=None)
    return pick[3][:90] if pick else ""


def read_pdf(path):
    """Листы-чертежи PDF: список геометрий (не больше MAX_SHEETS). Пустой список — чертежей нет (растровый PDF)."""
    import fitz

    sheets = []
    with fitz.open(str(path)) as doc:
        for i, page in enumerate(doc):
            if i >= MAX_PAGES_SCANNED or len(sheets) >= MAX_SHEETS:
                break
            try:
                drawings = page.get_drawings()
                if len(drawings) < MIN_PATHS:
                    continue
                sheets.append(_sheet(page, i + 1, drawings))
            except Exception:
                continue  # битая страница не должна ронять весь альбом
    return sheets

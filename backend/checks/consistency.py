"""Проверки самого чертежа, без расчёта: работают для DXF и для векторного PDF.

  • размер подписан не тем числом, что начерчено (длина размерной линии в масштабе соседних размеров);
  • одна марка на листе с разными сечениями или армированием («К-3 400x400» и «К-3 500x500»);
  • буквы осей, которые по СПДС (ГОСТ 21.101) не используют: Ё, З, Й, О, Х, Ц, Ч, Щ, Ъ, Ы, Ь;
  • DXF: размер, у которого текст заменён вручную и не совпадает с измеренной длиной.

Каждое расхождение — словарь в том же формате, что и сверка с расчётом (checker.compare).
Пороговые значения выбраны осторожно: лучше пропустить спорный случай, чем показать ложную ошибку.
"""
import bisect
import math
import re

from .checker import IMPORTANT, LABEL, MEDIUM, locate, norm

NUM = re.compile(r"^\d{1,3}(?:[   ]\d{3})+$|^\d{2,6}$")
BAD_AXIS = set("ЁЗЙОХЦЧЩЪЫЬ")
DIM_KIND, MARK_KIND, AXIS_KIND, OVERRIDE_KIND = "dimension_chain", "mark_conflict", "axis_letter", "dimension_override"


def _num(text):
    t = text.strip()
    if not NUM.match(t):
        return None
    v = int(re.sub(r"\D", "", t))
    return v if 50 <= v <= 300_000 else None


def _issue(element, kind, level, title, message, fix, dval, rval, x, y, axes, sheet=None, ref="Требуется"):
    details = {"basis": ref}
    if sheet is not None:
        details["sheet"] = sheet
    return dict(element=element, kind=kind, level=level, title=title, message=message, fix=fix,
                drawing_value=dval, calc_value=rval, details=details,
                x=None if x is None else round(x), y=None if y is None else round(y),
                location=locate(x, y, axes or {"x": [], "y": []}))


def _dims(texts):
    """Числа-размеры: (значение, вдоль, поперёк, высота, ориентация 'h'|'v', x, y)."""
    out = []
    for t in texts:
        v = _num(t[3])
        if v is None:
            continue
        x, y, h = t[0], t[1], t[2] or 1
        rot = (t[5] if len(t) > 5 else 0) % 180
        w = h * 0.6 * len(t[3].strip())  # ширина надписи
        if rot == 0:
            out.append((v, x + w / 2, y, h, "h", x + w / 2, y + h / 2))
        elif rot == 90:
            out.append((v, y + w / 2, x, h, "v", x - h / 2, y + w / 2))
    return out


def _segments(geo):
    """Все отрезки листа: линии и рёбра коротких ломаных (размерные линии часто склеены с соседними)."""
    out = [(l[0], l[1], l[2], l[3]) for l in geo.get("lines", [])]
    for p in geo.get("polys", []):
        pts = p["points"]
        if 2 <= len(pts) <= 6:
            out += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]
    return out


def _measured(dims, segs):
    """Для каждой размерной подписи — длина её размерной линии между засечками (или None).

    Подпись стоит над своей размерной линией; концы участка — засечки (короткие косые штрихи под 45°)
    на этой линии слева и справа от подписи. Вертикальные размеры сводятся к горизонтальным поворотом."""
    res = []
    for orient in ("h", "v"):
        # в «горизонтальной» системе: u — вдоль размера, w — поперёк
        conv = (lambda x, y: (x, y)) if orient == "h" else (lambda x, y: (y, -x))
        lines, ticks = [], []
        for x1, y1, x2, y2 in segs:
            u1, w1 = conv(x1, y1)
            u2, w2 = conv(x2, y2)
            du, dw = u2 - u1, w2 - w1
            L = (du * du + dw * dw) ** 0.5
            if L <= 0:
                continue
            if abs(dw) <= L * 0.01:
                lines.append((min(u1, u2), max(u1, u2), (w1 + w2) / 2))
            elif 0.45 <= abs(dw) / L <= 0.9:  # засечка под ~45°
                ticks.append(((u1 + u2) / 2, (w1 + w2) / 2, L))
        lines.sort(key=lambda l: l[2])
        ws = [l[2] for l in lines]
        for d in dims:
            if d[4] != orient:
                continue
            v, cu, base, h = d[0], d[1], d[2], d[3]
            # базовая линия текста в той же системе координат
            bw = base if orient == "h" else -base
            lo, hi = bisect.bisect_left(ws, bw - 1.6 * h), bisect.bisect_right(ws, bw - 0.05 * h)
            best = None
            for u0, u1, w in lines[lo:hi]:
                if not (u0 - 0.01 <= cu <= u1 + 0.01) or u1 - u0 < h:
                    continue
                tk = sorted(t[0] for t in ticks if abs(t[1] - w) <= 0.5 * h and t[2] <= 4 * h and u0 - h <= t[0] <= u1 + h)
                left = [t for t in tk if t < cu - 0.3 * h]
                right = [t for t in tk if t > cu + 0.3 * h]
                if not left or not right:
                    continue
                seg = (left[-1], right[0], w)
                if abs((seg[0] + seg[1]) / 2 - cu) > 0.2 * (seg[1] - seg[0]) + 0.5 * h:
                    continue  # подпись вынесена в сторону (короткий размер) — участок не её, не гадаем
                if best is None or seg[1] - seg[0] < best[1] - best[0]:
                    best = seg
            if best:
                res.append(dict(d=d, length=best[1] - best[0], line=best[2]))
    return res


def dimension_geometry(geo, axes, sheet=None):
    """Размер подписан не тем числом, что начерчено.

    Масштаб берём у соседних размеров той же цепочки (та же размерная линия, не меньше двух соседей):
    так разные масштабы на одном листе (план 1:100 и узел 1:20) не путаются. Ошибка — если подпись
    отличается от построения на 4 % и больше (и не меньше 40 мм): мелкие неточности черчения не считаем."""
    meas = _measured(_dims(geo.get("texts", [])), _segments(geo))
    issues = []
    for m in meas:
        d = m["d"]
        peers = [n for n in meas if n is not m and n["d"][4] == d[4] and abs(n["line"] - m["line"]) <= 0.3 * d[3]]
        if len(peers) < 2:
            continue
        ks = sorted(n["length"] / n["d"][0] for n in peers)
        k = ks[len(ks) // 2]
        if sum(abs(x - k) <= 0.02 * k for x in ks) < max(2, len(ks) * 0.6):
            continue  # соседи сами не согласованы — масштаб не ясен, молчим
        real = m["length"] / k
        dev = abs(real - d[0]) / d[0]
        if abs(real - d[0]) < max(40, d[0] * 0.04):
            continue
        if dev > 0.6:
            continue  # слишком большая разница — скорее подпись относится к другому участку, не гадаем
        shown = f"{d[0]:,}".replace(",", " ")
        built = f"{int(round(real / 5) * 5):,}".replace(",", " ")
        issues.append(_issue(
            f"Размер {shown}", DIM_KIND, IMPORTANT if dev >= 0.1 else MEDIUM, "Размер не соответствует построению",
            f"подписано {shown}, а начерчено ≈ {built} мм (в масштабе соседних размеров той же цепочки) — "
            "похоже, текст размера заменён вручную или элемент сдвинут",
            "проверить размер: исправить подпись или геометрию, пересчитать цепочку и общий размер",
            shown, f"≈ {built}", d[5], d[6], axes, sheet, ref="По построению"))
    return issues


def mark_conflicts(texts, axes, sheet=None):
    """Одна марка подписана с разными параметрами."""
    seen = {}
    for t in texts:
        for m in LABEL.finditer(t[3]):
            name, b, h, n, d = m.groups()
            seen.setdefault(norm(name), []).append((re.sub(r"\s+", "", name), (int(b), int(h), int(n), int(d)), t[0], t[1]))
    issues = []
    for key, rows in seen.items():
        variants = {r[1] for r in rows}
        if len(variants) < 2:
            continue
        name = rows[0][0]
        fmt = lambda p: f"{p[0]}×{p[1]} {p[2]}Ø{p[3]}"  # noqa: E731
        main = max(variants, key=lambda v: sum(r[1] == v for r in rows))
        for r in rows:
            if r[1] == main:
                continue
            issues.append(_issue(
                name, MARK_KIND, IMPORTANT, f"Марка {name} подписана по-разному",
                f"на листе {name} {fmt(main)} и {name} {fmt(r[1])} — у одной марки должны быть одни параметры",
                f"исправить подпись на {name} {fmt(main)} или дать элементу другую марку",
                fmt(r[1]), fmt(main), r[2], r[3], axes, sheet, ref="Другие подписи марки"))
            break
    return issues


def axis_letters(texts, axes, sheet=None):
    issues = []
    for name, pos in axes.get("y", []):
        bad = [ch for ch in name.upper() if ch in BAD_AXIS]
        if not bad:
            continue
        t = next((t for t in texts if t[3].strip() == name and re.search(r"ОС|AXIS|GRID", t[4], re.I)), None)
        issues.append(_issue(
            f"Ось {name}", AXIS_KIND, MEDIUM, "Недопустимая буква в обозначении оси",
            f"буква «{bad[0]}» не используется для обозначения осей (ГОСТ 21.101, СПДС)",
            "переименовать ось следующей допустимой буквой", name, "без Ё, З, Й, О, Х, Ц, Ч, Щ, Ъ, Ы, Ь",
            t[0] if t else None, t[1] if t else pos, axes, sheet, ref="По СПДС"))
    return issues


def dxf_overrides(space, axes):
    """DIMENSION с текстом, заменённым вручную на число, не равное измеренной длине."""
    issues = []
    for dim in space.query("DIMENSION"):
        try:
            text = (dim.dxf.get("text", "") or "").strip()
            if not text or text == "<>":
                continue
            shown = _num(re.sub(r"\\[A-Za-z][^;]*;|[{}]", "", text))
            measured = dim.get_measurement()
            if shown is None or not isinstance(measured, (int, float)) or measured <= 0:
                continue
            # масштаб размерного стиля (DIMLFAC): вид 1:100 в листе, размеры в метрах и т.п.
            try:
                lfac = float(dim.override().get("dimlfac", 1.0) or 1.0)
            except Exception:
                lfac = 1.0
            measured *= abs(lfac)
            # чертёж может быть в см/дм/м, а подписи — в мм: длину переводим множителем 10ⁿ
            unit = 10 ** round(math.log10(shown / measured))
            measured *= unit
            if abs(shown - measured) < max(40.0, measured * 0.04):
                continue  # округления и мелкие неточности черчения не считаем (порог как у PDF)
            p = dim.dxf.get("text_midpoint") or dim.dxf.get("defpoint")
            mv = f"{int(round(measured)):,}".replace(",", " ")
            sv = f"{shown:,}".replace(",", " ")
            issues.append(_issue(
                f"Размер {sv}", OVERRIDE_KIND, IMPORTANT, "Текст размера не совпадает с длиной",
                f"на размере вручную написано {sv}, а по геометрии чертежа {mv}",
                "вернуть автоматический текст размера или исправить геометрию", sv, mv,
                p.x if p else None, p.y if p else None, axes, ref="По геометрии"))
        except Exception:
            continue
    return issues


def sheet_issues(geo, sheet=None, space=None):
    """Все проверки листа. space — пространство DXF (для размеров), для PDF не нужно."""
    texts, axes = geo.get("texts", []), geo.get("axes") or {"x": [], "y": []}
    out = dimension_geometry(geo, axes, sheet) + mark_conflicts(texts, axes, sheet) + axis_letters(texts, axes, sheet)
    if space is not None:
        out += dxf_overrides(space, axes)
    return out


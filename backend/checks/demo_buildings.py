"""Придуманные (синтетические) чертежи для демо-проектов в Кызылорде.

Для каждого здания генерируются:
  • КЖ — план колонн и балок с подписями «К-3 500x500 8Ø25»: его сверяет с расчётом настоящая проверка;
  • АР — архитектурный план (стены, двери, окна, помещения) для просмотра в 2D/3D;
  • calc.csv / calc.xlsx — расчёт с правильными сечениями и армированием.
Расхождения в КЖ заложены намеренно и по версиям: v1.0 → v1.1 → v1.2 часть из них «исправляют».
Ничего из этого не относится к реальным объектам — это учебные примеры.
"""
import csv
import math
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment

Y_NAMES = ["А", "Б", "В", "Г", "Д", "Е", "Ж", "И", "К", "Л"]
LAYERS = (("ОСИ", 8), ("КОЛОННЫ", 1), ("БАЛКИ", 5), ("ПЛИТА", 9), ("СТЕНЫ", 7), ("ПЕРЕГОРОДКИ", 7),
          ("ПРОЁМЫ", 4), ("ЛЕСТНИЦА", 7), ("РАЗМЕРЫ", 3), ("ПОДПИСИ", 7), ("ПОМЕЩЕНИЯ", 6), ("РАМКА", 7))


def grid(spec):
    xs, ys = [0.0], [0.0]
    for s in spec["xs"]:
        xs.append(xs[-1] + s)
    for s in spec["ys"]:
        ys.append(ys[-1] + s)
    return xs, ys


def elements(spec):
    """Колонны и балки здания с расчётными параметрами: {имя: (тип, b, h, n, d, геометрия)}."""
    xs, ys = grid(spec)
    out, n = {}, 0
    for j, y in enumerate(ys):
        for i, x in enumerate(xs):
            if (i, j) in spec.get("no_columns", set()):
                continue
            n += 1
            b, h, bars, d = spec["column"](i, j, len(xs), len(ys))
            out[f"К-{n}"] = ("column", b, h, bars, d, (x, y))
    # балка: ("y", j, i0, i1, …) — вдоль оси-буквы j от оси i0 до i1; ("x", i, j0, j1, …) — вдоль оси-цифры i
    for k, (along, a, i0, i1, b, h, bars, d) in enumerate(spec["beams"], 1):
        if along == "y":
            geo = ((xs[i0], ys[a]), (xs[i1], ys[a]))
        else:
            geo = ((xs[a], ys[i0]), (xs[a], ys[i1]))
        out[f"Б-{k}"] = ("beam", b, h, bars, d, geo)
    return out


def write_calc(spec, folder, fmt="csv"):
    rows = [(name, e[1], e[2], e[3], e[4]) for name, e in elements(spec).items()]
    folder = Path(folder)
    for old in ("calc.csv", "calc.xlsx"):
        (folder / old).unlink(missing_ok=True)
    if fmt == "xlsx":  # выгрузка «как из расчётной программы»: русские заголовки
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        ws.title = "Расчёт"
        ws.append(["Марка", "B, мм", "H, мм", "Кол-во стержней", "Диаметр, мм"])
        for r in rows:
            ws.append(list(r))
        path = folder / "calc.xlsx"
        wb.save(path)
        return path
    path = folder / "calc.csv"
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["element", "b", "h", "n_bars", "d_bar"])
        w.writerows(rows)
    return path


# ---------------------------------------------------------------- общие части чертежа

def _doc():
    doc = ezdxf.new("R2018", setup=True)
    for name, color in LAYERS:
        doc.layers.add(name, color=color)
    return doc


def _text(msp, s, x, y, h, layer="ПОДПИСИ", align=TextEntityAlignment.MIDDLE_CENTER):
    msp.add_text(s, height=h, dxfattribs={"layer": layer}).set_placement((x, y), align=align)


def _axes(msp, xs, ys, spec):
    W, H = xs[-1], ys[-1]
    for i, x in enumerate(xs):
        msp.add_line((x, -2600), (x, H + 2600), dxfattribs={"layer": "ОСИ", "linetype": "DASHDOT"})
        for y0 in (-3200, H + 3200):
            msp.add_circle((x, y0), 500, dxfattribs={"layer": "ОСИ"})
            _text(msp, str(i + 1), x, y0, 450, "ОСИ")
    for j, y in enumerate(ys):
        msp.add_line((-2600, y), (W + 2600, y), dxfattribs={"layer": "ОСИ", "linetype": "DASHDOT"})
        for x0 in (-3200, W + 3200):
            msp.add_circle((x0, y), 500, dxfattribs={"layer": "ОСИ"})
            _text(msp, Y_NAMES[j], x0, y, 450, "ОСИ")


def _dims(msp, xs, ys, wrong=None):
    """Размерные цепочки: шаги осей и общий размер (снизу и слева).
    wrong: {("x"|"y", номер шага): число} — подпись размера намеренно не совпадает с построением (для демо)."""
    wrong = wrong or {}

    def chain(points, fixed, horizontal, key=None):
        for k, (a, b) in enumerate(zip(points, points[1:])):
            p0, p1 = ((a, fixed), (b, fixed)) if horizontal else ((fixed, a), (fixed, b))
            msp.add_line(p0, p1, dxfattribs={"layer": "РАЗМЕРЫ"})
            for p in (p0, p1):  # засечки
                msp.add_line((p[0] - 150, p[1] - 150), (p[0] + 150, p[1] + 150), dxfattribs={"layer": "РАЗМЕРЫ"})
            label = f"{int(wrong.get((key, k), round(b - a))):,}".replace(",", " ")
            if horizontal:
                _text(msp, label, (a + b) / 2, fixed + 250, 300, "РАЗМЕРЫ", TextEntityAlignment.BOTTOM_CENTER)
            else:
                msp.add_text(label, height=300, rotation=90, dxfattribs={"layer": "РАЗМЕРЫ"}).set_placement(
                    (fixed - 250, (a + b) / 2), align=TextEntityAlignment.BOTTOM_CENTER)
    chain(xs, -4600, True, "x")
    chain([xs[0], xs[-1]], -5600, True)
    chain(ys, -4600, False, "y")
    chain([ys[0], ys[-1]], -5600, False)


def _frame(msp, xs, ys, title, sheet, project, stage="Р"):
    """Рамка листа и штамп (основная надпись) в масштабе 1:100."""
    W, H = xs[-1], ys[-1]
    x0, y0, x1, y1 = -8000, -12500, W + 6000, H + 6000
    msp.add_lwpolyline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], close=True, dxfattribs={"layer": "РАМКА", "const_width": 60})
    sx, sy, sw, sh = x1 - 18500, y0, 18500, 5500
    msp.add_lwpolyline([(sx, sy), (sx + sw, sy), (sx + sw, sy + sh), (sx, sy + sh)], close=True, dxfattribs={"layer": "РАМКА"})
    for dy in (1500, 3000, 4200):
        msp.add_line((sx, sy + dy), (sx + sw, sy + dy), dxfattribs={"layer": "РАМКА"})
    msp.add_line((sx + 7000, sy), (sx + 7000, sy + 3000), dxfattribs={"layer": "РАМКА"})
    msp.add_line((sx + 13000, sy), (sx + 13000, sy + 1500), dxfattribs={"layer": "РАМКА"})
    _text(msp, project, sx + sw / 2, sy + 4850, 380)
    _text(msp, title, sx + sw / 2, sy + 3600, 360)
    _text(msp, "Демо-проект CrossCheck · учебный пример", sx + 3500, sy + 2250, 230)
    _text(msp, f"Стадия {stage}", sx + 10000, sy + 2250, 300)
    _text(msp, f"Лист {sheet}", sx + 3500, sy + 750, 300)
    _text(msp, "Масштаб 1:100", sx + 10000, sy + 750, 300)
    _text(msp, "г. Кызылорда", sx + 15750, sy + 750, 260)


# ---------------------------------------------------------------- КЖ: план колонн и балок

def write_kzh(spec, path, errors=None, extras=(), sheet="КЖ-1", dim_errors=None):
    """errors: {имя: (b, h, n, d) | None — элемент не нанесён}; extras: [(имя, x, y, b, h, n, d)] — лишние на чертеже;
    dim_errors: {("x"|"y", шаг): число} — неверно подписанные размеры."""
    errors = errors or {}
    doc = _doc()
    msp = doc.modelspace()
    xs, ys = grid(spec)
    W, H = xs[-1], ys[-1]
    _axes(msp, xs, ys, spec)
    _dims(msp, xs, ys, dim_errors)
    o = 300
    msp.add_lwpolyline([(-o, -o), (W + o, -o), (W + o, H + o), (-o, H + o)], close=True, dxfattribs={"layer": "ПЛИТА"})

    for name, (kind, b, h, n, d, geo) in elements(spec).items():
        if name in errors:
            if errors[name] is None:
                continue
            b, h, n, d = errors[name]
        if kind == "column":
            x, y = geo
            msp.add_lwpolyline([(x - b / 2, y - h / 2), (x + b / 2, y - h / 2), (x + b / 2, y + h / 2), (x - b / 2, y + h / 2)],
                               close=True, dxfattribs={"layer": "КОЛОННЫ"})
            msp.add_line((x - b / 2, y - h / 2), (x + b / 2, y + h / 2), dxfattribs={"layer": "КОЛОННЫ"})
            msp.add_line((x - b / 2, y + h / 2), (x + b / 2, y - h / 2), dxfattribs={"layer": "КОЛОННЫ"})
            msp.add_text(f"{name} {b}x{h} {n}Ø{d}", height=170, dxfattribs={"layer": "ПОДПИСИ"}).set_placement(
                (x + b / 2 + 120, y + h / 2 + 120))
        else:
            (xa, ya), (xb, yb) = geo
            if ya == yb:
                x0, x1 = min(xa, xb) + 350, max(xa, xb) - 350
                for off in (-b / 2, b / 2):
                    msp.add_line((x0, ya + off), (x1, ya + off), dxfattribs={"layer": "БАЛКИ"})
                msp.add_mtext(f"{name} {b}×{h} {n}Ø{d}", dxfattribs={
                    "layer": "ПОДПИСИ", "char_height": 170, "insert": ((x0 + x1) / 2 - 1100, ya - b / 2 - 250)})
            else:
                y0, y1 = min(ya, yb) + 350, max(ya, yb) - 350
                for off in (-b / 2, b / 2):
                    msp.add_line((xa + off, y0), (xa + off, y1), dxfattribs={"layer": "БАЛКИ"})
                msp.add_mtext(f"{name} {b}×{h} {n}Ø{d}", dxfattribs={
                    "layer": "ПОДПИСИ", "char_height": 170, "insert": (xa + b / 2 + 200, (y0 + y1) / 2)})
    for name, x, y, b, h, n, d in extras:
        msp.add_lwpolyline([(x - b / 2, y - h / 2), (x + b / 2, y - h / 2), (x + b / 2, y + h / 2), (x - b / 2, y + h / 2)],
                           close=True, dxfattribs={"layer": "КОЛОННЫ"})
        msp.add_text(f"{name} {b}x{h} {n}Ø{d}", height=170, dxfattribs={"layer": "ПОДПИСИ"}).set_placement(
            (x + b / 2 + 120, y + h / 2 + 120))
    for sx, sy, sw, sh in spec.get("stairs", []):
        msp.add_lwpolyline([(sx, sy), (sx + sw, sy), (sx + sw, sy + sh), (sx, sy + sh)], close=True, dxfattribs={"layer": "ЛЕСТНИЦА"})
        _text(msp, "ЛК-1", sx + sw / 2, sy + sh / 2, 300)
    _text(msp, spec["kzh_title"], W / 2, H + 4600, 450)
    _text(msp, "Бетон B25, арматура A500С. Защитный слой 30 мм.", 0, -7800, 260, align=TextEntityAlignment.MIDDLE_LEFT)
    _frame(msp, xs, ys, spec["kzh_title"], sheet, spec["name"])
    doc.saveas(path)
    return path


def write_kzh_pdf(spec, path, errors=None, extras=(), dim_errors=None, sheet="КЖ-1"):
    """Тот же лист КЖ, выпущенный в PDF (векторный, масштаб 1:100) — как PDF из AutoCAD."""
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        dxf = write_kzh(spec, Path(tmp) / "kzh.dxf", errors, extras, sheet, dim_errors)
        dxf_to_pdf(dxf, path)
    return path


def dxf_to_pdf(dxf_path, pdf_path, scale=100):
    """Простой векторный вывод DXF в PDF (линии, полилинии, окружности, дуги, тексты) шрифтом DejaVu."""
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas

    font = Path(__file__).resolve().parent / "fonts" / "DejaVuSans.ttf"
    if "CCDemo" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("CCDemo", str(font)))
    msp = ezdxf.readfile(str(dxf_path)).modelspace()
    from ezdxf import bbox
    ext = bbox.extents(msp)
    k = 72 / 25.4 / scale  # мм чертежа → пункты PDF
    x0, y0 = ext.extmin.x - 1000, ext.extmin.y - 1000
    W, H = (ext.extmax.x - x0 + 1000) * k, (ext.extmax.y - y0 + 1000) * k
    P = lambda x, y: ((x - x0) * k, (y - y0) * k)  # noqa: E731
    c = canvas.Canvas(str(pdf_path), pagesize=(W, H))
    for e in msp:
        t = e.dxftype()
        layer = e.dxf.layer
        c.setLineWidth(0.9 if layer in ("КОЛОННЫ", "СТЕНЫ", "РАМКА") else 0.35)
        c.setDash(*((6, 2, 1, 2),) if layer == "ОСИ" and t == "LINE" else ())
        if t == "LINE":
            c.line(*P(e.dxf.start.x, e.dxf.start.y), *P(e.dxf.end.x, e.dxf.end.y))
        elif t == "LWPOLYLINE":
            pts = [P(x, y) for x, y in e.get_points("xy")]
            p = c.beginPath()
            p.moveTo(*pts[0])
            for q in pts[1:]:
                p.lineTo(*q)
            if e.closed:
                p.close()
            c.drawPath(p, stroke=1, fill=0)
        elif t == "CIRCLE":
            c.circle(*P(e.dxf.center.x, e.dxf.center.y), e.dxf.radius * k)
        elif t == "ARC":
            cx, cy, r = e.dxf.center.x, e.dxf.center.y, e.dxf.radius
            a0, a1 = e.dxf.start_angle, e.dxf.end_angle
            c.arc(*P(cx - r, cy - r), *P(cx + r, cy + r), a0, (a1 - a0) % 360 or 360)
        elif t in ("TEXT", "MTEXT"):
            if t == "TEXT":
                text, h, rot = e.dxf.text, e.dxf.height, e.dxf.get("rotation", 0)
                ha, va = e.dxf.get("halign", 0), e.dxf.get("valign", 0)
                pt = e.dxf.align_point if (ha or va) and e.dxf.hasattr("align_point") else e.dxf.insert
            else:
                text, h, rot, ha, va, pt = e.plain_text(), e.dxf.char_height, 0, 0, 3, e.dxf.insert
            size = h / 0.72 * k
            c.saveState()
            c.translate(*P(pt.x, pt.y))
            c.rotate(rot)
            c.setFont("CCDemo", size)
            dy = {0: 0, 1: 0, 2: -h * k / 2, 3: -h * k}.get(va, 0)
            draw = {1: c.drawCentredString, 2: c.drawRightString}.get(ha, c.drawString)
            draw(0, dy, text)
            c.restoreState()
    c.showPage()
    c.save()
    return pdf_path


# ---------------------------------------------------------------- АР: архитектурный план

def _wall(msp, a, b, t, layer="СТЕНЫ"):
    (x0, y0), (x1, y1) = a, b
    L = math.hypot(x1 - x0, y1 - y0) or 1
    nx, ny = -(y1 - y0) / L * t / 2, (x1 - x0) / L * t / 2
    msp.add_lwpolyline([(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)], close=True,
                       dxfattribs={"layer": layer})


def write_ar(spec, path, sheet="АР-1"):
    doc = _doc()
    msp = doc.modelspace()
    xs, ys = grid(spec)
    W, H = xs[-1], ys[-1]
    _axes(msp, xs, ys, spec)
    _dims(msp, xs, ys)
    t = 400
    for a, b in (((0, 0), (W, 0)), ((W, 0), (W, H)), ((W, H), (0, H)), ((0, H), (0, 0))):
        _wall(msp, a, b, t)
    # окна: в каждом пролёте наружных стен — три линии остекления
    for i in range(len(xs) - 1):
        for y in (0, H):
            cx = (xs[i] + xs[i + 1]) / 2
            for off in (-80, 0, 80):
                msp.add_line((cx - 900, y + off), (cx + 900, y + off), dxfattribs={"layer": "ПРОЁМЫ"})
    for j in range(len(ys) - 1):
        for x in (0, W):
            cy = (ys[j] + ys[j + 1]) / 2
            for off in (-80, 0, 80):
                msp.add_line((x + off, cy - 900), (x + off, cy + 900), dxfattribs={"layer": "ПРОЁМЫ"})
    for (i0, j0), (i1, j1) in spec.get("partitions", []):
        _wall(msp, (xs[i0], ys[j0]), (xs[i1], ys[j1]), 120, "ПЕРЕГОРОДКИ")
    # двери: створка и дуга открывания
    for (i, j), ang in spec.get("doors", []):
        x, y = xs[i] + (xs[i + 1] - xs[i]) * 0.35 if ang in (0, 180) else xs[i], ys[j] + (ys[min(j + 1, len(ys) - 1)] - ys[j]) * 0.35 if ang in (90, 270) else ys[j]
        r = 1000
        msp.add_line((x, y), (x + r * math.cos(math.radians(ang + 90)), y + r * math.sin(math.radians(ang + 90))), dxfattribs={"layer": "ПРОЁМЫ"})
        msp.add_arc((x, y), r, ang, ang + 90, dxfattribs={"layer": "ПРОЁМЫ"})
    for name, (i0, j0, i1, j1) in spec.get("rooms", []):
        cx, cy = (xs[i0] + xs[i1]) / 2, (ys[j0] + ys[j1]) / 2
        area = (xs[i1] - xs[i0]) * (ys[j1] - ys[j0]) / 1e6
        _text(msp, name, cx, cy + 250, 380, "ПОМЕЩЕНИЯ")
        _text(msp, f"{area:.1f} м²".replace(".", ","), cx, cy - 350, 300, "ПОМЕЩЕНИЯ")
    for (i0, j0, i1, j1) in spec.get("courts", []):  # разметка спортивной площадки
        x0, y0, x1, y1 = xs[i0] + 2000, ys[j0] + 2000, xs[i1] - 2000, ys[j1] - 2000
        msp.add_lwpolyline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], close=True, dxfattribs={"layer": "ПОМЕЩЕНИЯ"})
        msp.add_line(((x0 + x1) / 2, y0), ((x0 + x1) / 2, y1), dxfattribs={"layer": "ПОМЕЩЕНИЯ"})
        msp.add_circle(((x0 + x1) / 2, (y0 + y1) / 2), 1800, dxfattribs={"layer": "ПОМЕЩЕНИЯ"})
        for xe, s in ((x0, 1), (x1, -1)):
            msp.add_arc((xe, (y0 + y1) / 2), 6750, -90 if s > 0 else 90, 90 if s > 0 else 270, dxfattribs={"layer": "ПОМЕЩЕНИЯ"})
    for sx, sy, sw, sh in spec.get("stairs", []):
        msp.add_lwpolyline([(sx, sy), (sx + sw, sy), (sx + sw, sy + sh), (sx, sy + sh)], close=True, dxfattribs={"layer": "ЛЕСТНИЦА"})
        for k in range(1, int(sh // 300)):
            msp.add_line((sx, sy + k * 300), (sx + sw / 2 - 50, sy + k * 300), dxfattribs={"layer": "ЛЕСТНИЦА"})
            msp.add_line((sx + sw / 2 + 50, sy + k * 300), (sx + sw, sy + k * 300), dxfattribs={"layer": "ЛЕСТНИЦА"})
    _text(msp, spec["ar_title"], W / 2, H + 4600, 450)
    _frame(msp, xs, ys, spec["ar_title"], sheet, spec["name"])
    doc.saveas(path)
    return path


# ---------------------------------------------------------------- здания

def _sport_col(i, j, nx, ny):
    edge_x, edge_y = i in (0, nx - 1), j in (0, ny - 1)
    if edge_x and edge_y:
        return 500, 500, 8, 20
    return 600, 600, 8, 25  # колонны зала под фермы пролётом 24 м


def _school_col(i, j, nx, ny):
    inner = 0 < i < nx - 1 and 0 < j < ny - 1
    return (500, 500, 8, 22) if inner else (400, 400, 4, 20)


def _house_col(i, j, nx, ny):
    inner = 0 < i < nx - 1 and 0 < j < ny - 1
    return (400, 400, 8, 18) if inner else (400, 400, 4, 18)


BUILDINGS = [
    dict(
        key="sport", folder="Демо_Спорткомплекс_Жибек_Жолы", name="Спорткомплекс на ул. Жибек Жолы (демо)",
        city="Кызылорда", sections=["КЖ", "АР"], phase="review", deadline_days=18, calc="xlsx", site_index=1, floors=2, floor_height=4.5,
        xs=[6000] * 6, ys=[6000, 12000, 6000],
        no_columns={(i, 1) for i in range(1, 6)} | {(i, 2) for i in range(1, 6)},  # зал без промежуточных колонн
        column=_sport_col,
        beams=[("y", 0, 0, 2, 400, 800, 4, 25), ("y", 0, 2, 4, 400, 800, 4, 25), ("y", 0, 4, 6, 400, 800, 4, 25),
               ("y", 3, 0, 2, 400, 800, 4, 25), ("y", 3, 2, 4, 400, 800, 4, 25), ("y", 3, 4, 6, 400, 800, 4, 25)],
        stairs=[(1200, 600, 2700, 4800)],
        partitions=[((0, 1), (6, 1)), ((0, 2), (6, 2)), ((3, 0), (3, 1)), ((3, 2), (3, 3))],
        doors=[((1, 1), 0), ((4, 1), 0), ((2, 2), 180), ((4, 2), 180), ((5, 0), 0)],
        rooms=[("Спортивный зал", (0, 1, 6, 2)), ("Раздевалка муж.", (0, 0, 3, 1)), ("Раздевалка жен.", (3, 0, 6, 1)),
               ("Тренерская", (0, 2, 3, 3)), ("Тренажёрный зал", (3, 2, 6, 3))],
        courts=[(0, 1, 6, 2)],
        kzh_title="План колонн и балок на отм. +4.500", ar_title="План 1 этажа",
        # версии: ошибки на чертеже КЖ (имя: (b, h, n, d) | None) и лишние элементы
        versions=[
            dict(days=14, errors={"К-3": (500, 500, 8, 25), "К-10": (600, 600, 8, 20), "Б-2": None, "Б-5": (400, 800, 5, 25)},
                 extras=[("К-19", 18000, 12000, 400, 400, 4, 16)], fix=["К-3", "Б-2", "К-19"]),
            dict(days=7, errors={"К-10": (600, 600, 8, 20), "Б-5": (400, 800, 5, 25)}, extras=[], fix=["К-10"]),
            dict(days=2, errors={"Б-5": (400, 800, 5, 25)}, extras=[], fix=[]),
        ],
    ),
    dict(
        key="school", folder="Демо_Школа_Саулет", name="Школа на 600 мест, мкр. Саулет (демо)",
        city="Кызылорда", sections=["КЖ", "АР"], phase="work", deadline_days=30, calc="csv", site_index=4, floors=3, floor_height=3.6,
        xs=[7200] * 6, ys=[6000, 3000, 6000],
        column=_school_col,
        beams=[("y", 1, 0, 3, 300, 600, 4, 22), ("y", 1, 3, 6, 300, 600, 4, 22),
               ("y", 2, 0, 3, 300, 600, 4, 22), ("y", 2, 3, 6, 300, 600, 4, 22),
               ("x", 3, 0, 1, 300, 500, 3, 20), ("x", 3, 2, 3, 300, 500, 3, 20)],
        stairs=[(14600, 6100, 2600, 2800)],
        partitions=[((0, 1), (6, 1)), ((0, 2), (6, 2)), ((2, 0), (2, 1)), ((4, 0), (4, 1)), ((2, 2), (2, 3)), ((4, 2), (4, 3))],
        doors=[((0, 1), 0), ((2, 1), 0), ((4, 1), 0), ((0, 2), 180), ((2, 2), 180), ((4, 2), 180)],
        rooms=[("Класс 101", (0, 0, 2, 1)), ("Класс 102", (2, 0, 4, 1)), ("Класс 103", (4, 0, 6, 1)),
               ("Рекреация", (0, 1, 6, 2)), ("Класс 104", (0, 2, 2, 3)), ("Кабинет физики", (2, 2, 4, 3)), ("Библиотека", (4, 2, 6, 3))],
        kzh_title="План колонн и балок на отм. +3.600", ar_title="План 1 этажа",
        versions=[
            dict(days=20, errors={"К-9": (400, 400, 4, 20), "К-16": (500, 500, 8, 18), "Б-3": (300, 500, 4, 22), "К-24": None},
                 extras=[], fix=["К-9", "К-24"]),
            dict(days=9, errors={"К-16": (500, 500, 8, 18), "Б-3": (300, 500, 4, 22)}, extras=[], fix=["К-16", "Б-3"]),
            dict(days=1, errors={}, extras=[], fix=[]),
        ],
    ),
    dict(
        key="house", folder="Демо_Жилой_дом_Акмешит", name="Жилой дом, мкр. Акмешит (демо)",
        city="Кызылорда", sections=["КЖ", "АР"], phase="work", deadline_days=9, calc="csv", site_index=3, floors=5, floor_height=3.0,
        xs=[6000, 5400, 6000, 5400, 6000], ys=[5400, 2400, 5400],
        column=_house_col,
        beams=[("y", 1, 0, 2, 300, 500, 3, 18), ("y", 1, 2, 4, 300, 500, 3, 18), ("y", 1, 4, 5, 300, 500, 3, 18),
               ("y", 2, 0, 2, 300, 500, 3, 18), ("y", 2, 2, 4, 300, 500, 3, 18)],
        stairs=[(11600, 5500, 2600, 2300)],
        partitions=[((0, 1), (5, 1)), ((0, 2), (5, 2)), ((2, 0), (2, 1)), ((4, 0), (4, 1)), ((2, 2), (2, 3)), ((4, 2), (4, 3))],
        doors=[((0, 1), 0), ((2, 1), 0), ((4, 1), 0), ((0, 2), 180), ((3, 2), 180)],
        rooms=[("Кв. 1 · 2-комн.", (0, 0, 2, 1)), ("Кв. 2 · 2-комн.", (2, 0, 4, 1)), ("Кв. 3 · 1-комн.", (4, 0, 5, 1)),
               ("Коридор", (0, 1, 5, 2)), ("Кв. 4 · 3-комн.", (0, 2, 2, 3)), ("Кв. 5 · 3-комн.", (2, 2, 5, 3))],
        kzh_title="План колонн и балок типового этажа", ar_title="План типового этажа",
        versions=[
            dict(days=10, errors={"К-8": (300, 300, 4, 18), "К-14": (400, 400, 4, 14), "Б-4": None},
                 extras=[], fix=["Б-4"]),
            dict(days=4, errors={"К-8": (300, 300, 4, 18), "К-14": (400, 400, 4, 14)}, extras=[], fix=["К-14"]),
            dict(days=0, errors={"К-8": (300, 300, 4, 18)}, extras=[], fix=[]),
        ],
    ),
]

"""Тестовый план колонн и балок (DXF) и расчёт к нему — для демо и для seed_demo.

Сетка осей 1–5 × А–Г с шагом 6000, колонны на всех пересечениях (К-1…К-20), 4 балки (Б-1…Б-4).
"""
import csv
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment

STEP = 6000
X_AXES = ["1", "2", "3", "4", "5"]
Y_AXES = ["А", "Б", "В", "Г"]
INTERIOR = {7, 8, 9, 12, 13, 14}


def calc_rows():
    rows = []
    for n in range(1, 21):
        b, h, bars, d = (500, 500, 8, 20) if n in INTERIOR or n == 5 else (400, 400, 4, 20)
        rows.append((f"К-{n}", b, h, bars, d))
    rows += [("Б-1", 300, 600, 4, 22), ("Б-2", 300, 600, 4, 22), ("Б-3", 300, 500, 3, 20), ("Б-4", 250, 450, 3, 16)]
    return rows


# Намеренные ошибки на чертеже (None — элемент забыли нанести)
ERRORS = {
    "К-3": ("К-3", 400, 400, 4, 16),   # недоармирование: 4Ø16 вместо 4Ø20 — критично
    "К-5": ("К-5", 400, 400, 8, 20),   # сечение 400×400 вместо 500×500 — критично
    "К-8": None,                       # колонну забыли нанести — критично
    "Б-2": ("Б-2", 300, 600, 5, 22),   # перерасход арматуры — важно
}

# балка: (имя, ось-линия, от оси, до оси)
BEAMS = [("Б-1", "А", 0, 1), ("Б-2", "Б", 1, 2), ("Б-3", "В", 2, 3), ("Б-4", "Г", 3, 4)]


def column_xy(n):
    i = n - 1
    return (i % 5) * STEP, (i // 5) * STEP


def write_calc(folder):
    with open(Path(folder) / "calc.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["element", "b", "h", "n_bars", "d_bar"])
        w.writerows(calc_rows())


def write_drawing(path, fixed=False, title="ПЛАН КОЛОНН И БАЛОК НА ОТМ. +3.300"):
    doc = ezdxf.new("R2018", setup=True)
    for name, color in (("ОСИ", 8), ("КОЛОННЫ", 1), ("БАЛКИ", 5), ("СТЕНЫ", 7), ("ЛЕСТНИЦА", 7),
                        ("РАЗМЕРЫ", 3), ("ПОДПИСИ", 7)):
        doc.layers.add(name, color=color)
    msp = doc.modelspace()
    W, H = 4 * STEP, 3 * STEP
    calc = {r[0]: r for r in calc_rows()}

    # оси с кружками
    for i, a in enumerate(X_AXES):
        x = i * STEP
        msp.add_line((x, -1800), (x, H + 1800), dxfattribs={"layer": "ОСИ"})
        msp.add_circle((x, -2300), 450, dxfattribs={"layer": "ОСИ"})
        msp.add_text(a, height=400, dxfattribs={"layer": "ОСИ"}).set_placement(
            (x, -2300), align=TextEntityAlignment.MIDDLE_CENTER)
    for j, a in enumerate(Y_AXES):
        y = j * STEP
        msp.add_line((-1800, y), (W + 1800, y), dxfattribs={"layer": "ОСИ"})
        msp.add_circle((-2300, y), 450, dxfattribs={"layer": "ОСИ"})
        msp.add_text(a, height=400, dxfattribs={"layer": "ОСИ"}).set_placement(
            (-2300, y), align=TextEntityAlignment.MIDDLE_CENTER)

    # наружные стены, перегородки и лестница
    o = 450
    msp.add_lwpolyline([(-o, -o), (W + o, -o), (W + o, H + o), (-o, H + o)], close=True,
                       dxfattribs={"layer": "СТЕНЫ", "const_width": 250})
    for a, b in [((STEP * 2, 0), (STEP * 2, STEP * 1.4)), ((0, STEP * 2), (STEP * 1.3, STEP * 2)),
                 ((STEP * 3, STEP * 2.6), (W, STEP * 2.6)), ((STEP * 3.5, 0), (STEP * 3.5, STEP)),
                 ((STEP * 0.6, STEP), (STEP * 0.6, STEP * 1.7))]:
        msp.add_line(a, b, dxfattribs={"layer": "СТЕНЫ"})
    sx, sy = STEP * 1.25, STEP * 1.2
    msp.add_lwpolyline([(sx, sy), (sx + 2400, sy), (sx + 2400, sy + 4200), (sx, sy + 4200)], close=True,
                       dxfattribs={"layer": "ЛЕСТНИЦА"})
    for k in range(1, 14):
        msp.add_line((sx, sy + k * 300), (sx + 2400, sy + k * 300), dxfattribs={"layer": "ЛЕСТНИЦА"})

    # размеры между осями
    for i in range(4):
        x = i * STEP
        msp.add_line((x, H + 1200), (x + STEP, H + 1200), dxfattribs={"layer": "РАЗМЕРЫ"})
        msp.add_text("6 000", height=250, dxfattribs={"layer": "РАЗМЕРЫ"}).set_placement(
            (x + STEP / 2, H + 1350), align=TextEntityAlignment.BOTTOM_CENTER)

    # колонны
    for n in range(1, 21):
        name = f"К-{n}"
        drawn = calc[name] if fixed else ERRORS.get(name, calc[name])
        if drawn is None:
            continue
        _, b, h, bars, d = drawn
        x, y = column_xy(n)
        msp.add_lwpolyline([(x - b / 2, y - h / 2), (x + b / 2, y - h / 2), (x + b / 2, y + h / 2),
                            (x - b / 2, y + h / 2)], close=True, dxfattribs={"layer": "КОЛОННЫ"})
        msp.add_text(f"{name} {b}x{h} {bars}Ø{d}", height=150,
                     dxfattribs={"layer": "ПОДПИСИ"}).set_placement((x + 350, y + 350))

    # балки: две линии контура между гранями колонн, подпись MTEXT над балкой
    for name, axis, i0, i1 in BEAMS:
        drawn = calc[name] if fixed else ERRORS.get(name, calc[name])
        _, b, h, bars, d = drawn
        y = Y_AXES.index(axis) * STEP
        x0, x1 = i0 * STEP + 300, i1 * STEP - 300
        for off in (-b / 2, b / 2):
            msp.add_line((x0, y + off), (x1, y + off), dxfattribs={"layer": "БАЛКИ"})
        msp.add_mtext(f"{name} {b}×{h} {bars}Ø{d}", dxfattribs={
            "layer": "ПОДПИСИ", "char_height": 150, "insert": ((x0 + x1) / 2 - 900, y - 350)})

    msp.add_text(title, height=350, dxfattribs={"layer": "ПОДПИСИ"}).set_placement((0, -3600))
    doc.saveas(path)
    return path


def make(folder, fixed=False, name="КЖ_План_колонн.dxf"):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    write_calc(folder)
    return write_drawing(folder / name, fixed)

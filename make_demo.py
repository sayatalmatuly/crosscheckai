"""Создаёт тестовые данные для демо: demo.dxf (план с подписями) и calc.csv (расчёт).

python make_demo.py           — чертёж с 4 намеренными ошибками
python make_demo.py --fixed   — исправленный чертёж (0 ошибок)
python make_demo.py --out projects/ЖК_Демо   — сразу в папку проекта
"""
import argparse
import csv
from pathlib import Path

import ezdxf

# Расчёт (как выгрузка из ЛИРА-САПР / SCAD): элемент, b, h, кол-во стержней, диаметр
CALC = [
    ("К-1", 400, 400, 4, 20), ("К-2", 400, 400, 4, 20), ("К-3", 400, 400, 4, 20),
    ("К-4", 400, 400, 4, 20), ("К-5", 500, 500, 8, 20), ("К-6", 500, 500, 8, 20),
    ("К-7", 400, 400, 4, 18), ("К-8", 400, 400, 4, 18),
    ("Б-1", 300, 600, 4, 22), ("Б-2", 300, 600, 4, 22), ("Б-3", 300, 500, 3, 20),
    ("Б-4", 250, 450, 3, 16),
]

# Намеренные ошибки на чертеже
ERRORS = {
    "К-3": ("К-3", 400, 400, 4, 16),   # недоармирование: 4Ø16 вместо 4Ø20 — критично
    "К-5": ("К-5", 400, 400, 8, 20),   # сечение 400×400 вместо 500×500 — критично
    "Б-2": ("Б-2", 300, 600, 5, 22),   # перерасход арматуры — проверить
    "К-8": None,                       # элемент забыли нанести на чертёж — критично
}


def make(out, fixed=False):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)

    with open(out / "calc.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["element", "b", "h", "n_bars", "d_bar"])
        w.writerows(CALC)

    doc = ezdxf.new("R2018", setup=True)
    doc.layers.add("КОЛОННЫ", color=1)
    doc.layers.add("БАЛКИ", color=5)
    doc.layers.add("ПОДПИСИ", color=7)
    msp = doc.modelspace()

    cols = [r for r in CALC if r[0].startswith("К")]
    beams = [r for r in CALC if r[0].startswith("Б")]
    step = 6000
    for i, row in enumerate(cols):
        x, y = (i % 4) * step, (i // 4) * step
        drawn = row if fixed else ERRORS.get(row[0], row)
        if drawn is None:
            continue
        name, b, h, n, d = drawn
        msp.add_lwpolyline([(x - b / 2, y - h / 2), (x + b / 2, y - h / 2), (x + b / 2, y + h / 2),
                            (x - b / 2, y + h / 2)], close=True, dxfattribs={"layer": "КОЛОННЫ"})
        msp.add_text(f"{name} {b}x{h} {n}Ø{d}", height=150,
                     dxfattribs={"layer": "ПОДПИСИ"}).set_placement((x + 350, y + 350))
    for i, row in enumerate(beams):
        x0, y = (i % 2) * 2 * step, 3 * step / 2 + (i // 2) * step * 2
        drawn = row if fixed else ERRORS.get(row[0], row)
        name, b, h, n, d = drawn
        msp.add_line((x0, y), (x0 + step, y), dxfattribs={"layer": "БАЛКИ"})
        # балки подписаны MTEXT — проверяем оба типа текста
        msp.add_mtext(f"{name} {b}×{h} {n}Ø{d}", dxfattribs={"layer": "ПОДПИСИ", "char_height": 150,
                                                             "insert": (x0 + 500, y + 300)})
    msp.add_text("ПЛАН КОЛОНН И БАЛОК — ЖК Демо", height=300,
                 dxfattribs={"layer": "ПОДПИСИ"}).set_placement((0, -1500))
    doc.saveas(out / "demo.dxf")
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--fixed", action="store_true", help="чертёж без ошибок")
    ap.add_argument("--out", default=".", help="папка для demo.dxf и calc.csv")
    a = ap.parse_args()
    p = make(a.out, a.fixed)
    print(f"Создано: {p / 'demo.dxf'}, {p / 'calc.csv'}"
          + ("" if a.fixed else f" · заложено ошибок: {len(ERRORS)}"))

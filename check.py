"""Сверка чертежа (DXF) с расчётом (CSV): сечение b×h и армирование колонн/балок.

Запуск: python check.py чертёж.dxf calc.csv   (или calc.xlsx)
"""
import csv
import re
import sys
from pathlib import Path

import ezdxf

# Подпись на чертеже: "К-3 400x400 4Ø20" (x/х/×, Ø/ø/D/d; К или K; Б — балки)
LABEL = re.compile(
    r"([КKБB]\s*-?\s*\d+)\s+(\d+)\s*[xх×*]\s*(\d+)\s+(\d+)\s*[ØøDd⌀]\s*(\d+)",
    re.I,
)

CRITICAL = "критично"
CHECK = "проверить"

# латиница -> кириллица, чтобы "K-3" и "К-3" считались одним элементом
_LAT2CYR = str.maketrans({"K": "К", "B": "Б"})


def norm(name):
    return re.sub(r"[\s\-]", "", name.upper().translate(_LAT2CYR))


def read_drawing(path):
    doc = ezdxf.readfile(str(path))
    items = {}
    texts = []
    for e in doc.modelspace().query("TEXT MTEXT"):
        texts.append(e.plain_text() if e.dxftype() == "MTEXT" else e.dxf.text)
    # подписи внутри блоков (вставленных в модель)
    for ins in doc.modelspace().query("INSERT"):
        for a in ins.attribs:
            texts.append(a.dxf.text)
    for text in texts:
        for m in LABEL.finditer(text or ""):
            name, b, h, n, d = m.groups()
            items[norm(name)] = dict(name=name.strip(), b=int(b), h=int(h), n=int(n), d=int(d))
    return items


def _open_csv(path):
    f = open(path, encoding="utf-8-sig", newline="")
    sample = f.read(4096)
    f.seek(0)
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    return f, dialect


def _rows_csv(path):
    f, dialect = _open_csv(path)
    with f:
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
        items[norm(r["element"])] = dict(
            name=r["element"],
            b=int(float(r["b"])),
            h=int(float(r["h"])),
            n=int(float(r["n_bars"])),
            d=int(float(r["d_bar"])),
        )
    return items


def compare(drawing, calc):
    """Список (элемент, уровень, сообщение, что исправить)."""
    issues = []
    for key, c in calc.items():
        d = drawing.get(key)
        if d is None:
            issues.append((c["name"], CRITICAL, "элемент есть в расчёте, но нет на чертеже",
                           f"добавить на чертёж {c['name']} {c['b']}×{c['h']} {c['n']}Ø{c['d']}"))
            continue
        if (d["b"], d["h"]) != (c["b"], c["h"]):
            issues.append((c["name"], CRITICAL,
                           f"сечение {d['b']}×{d['h']} на чертеже, по расчёту {c['b']}×{c['h']}",
                           f"исправить сечение на {c['b']}×{c['h']}"))
        if (d["n"], d["d"]) != (c["n"], c["d"]):
            # площадь арматуры ∝ n·d²: если на чертеже меньше — недоармирование
            under = d["n"] * d["d"] ** 2 < c["n"] * c["d"] ** 2
            issues.append((c["name"], CRITICAL if under else CHECK,
                           f"армирование {d['n']}Ø{d['d']} на чертеже, по расчёту {c['n']}Ø{c['d']}"
                           + (" (недоармирование)" if under else " (перерасход)"),
                           f"исправить армирование на {c['n']}Ø{c['d']}"))
    for key, d in drawing.items():
        if key not in calc:
            issues.append((d["name"], CHECK, "элемент на чертеже, но нет в расчёте",
                           "добавить элемент в расчёт или убрать с чертежа"))
    return issues


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Использование: python check.py чертёж.dxf calc.csv|calc.xlsx")
    found = compare(read_drawing(sys.argv[1]), read_calc(sys.argv[2]))
    for name, level, msg, fix in found:
        print(f"[{level}] {name}: {msg} → {fix}")
    print(f"Итого расхождений: {len(found)}")

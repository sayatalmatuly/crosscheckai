"""Следит за папкой projects/ и перепроверяет чертежи при каждом сохранении.

Структура: projects/<Проект>/*.dxf + projects/<Проект>/calc.csv (или calc.xlsx)
Если рядом лежит *.dwg и установлен ODA File Converter, он автоматически
конвертируется в DXF (путь можно задать переменной окружения ODA_CONVERTER).

Запуск: python watch.py
"""
import datetime
import json
import os
import shutil
import subprocess
import tempfile
import time
import traceback
from pathlib import Path

from check import compare, read_calc, read_drawing

ROOT = Path(os.environ.get("CROSSCHECK_PROJECTS", "projects"))
RESULTS = Path(os.environ.get("CROSSCHECK_RESULTS", "results.json"))
INTERVAL = 2  # секунды между опросами папки
WATCHED = {".dxf", ".csv", ".xlsx", ".dwg"}
CALC_NAMES = ("calc.csv", "calc.xlsx")

ODA_CANDIDATES = [
    os.environ.get("ODA_CONVERTER", ""),
    "/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter",
    r"C:\Program Files\ODA\ODAFileConverter\ODAFileConverter.exe",
    shutil.which("ODAFileConverter") or "",
]


def now():
    return datetime.datetime.now().strftime("%H:%M:%S")


def find_oda():
    return next((p for p in ODA_CANDIDATES if p and Path(p).exists()), None)


def convert_dwg(proj, oda):
    """DWG -> DXF рядом с исходником, если DXF старше DWG."""
    for dwg in proj.glob("*.dwg"):
        dxf = dwg.with_suffix(".dxf")
        if dxf.exists() and dxf.stat().st_mtime >= dwg.stat().st_mtime:
            continue
        with tempfile.TemporaryDirectory() as src, tempfile.TemporaryDirectory() as out:
            shutil.copy2(dwg, src)
            subprocess.run([oda, src, out, "ACAD2018", "DXF", "0", "1", "*.DWG"],
                           check=False, capture_output=True, timeout=120)
            produced = next(Path(out).glob("*.dxf"), None)
            if produced:
                shutil.move(str(produced), dxf)
                print(f"{now()} конвертирован {dwg.name} -> {dxf.name}")


def find_calc(proj):
    return next((proj / n for n in CALC_NAMES if (proj / n).exists()), None)


def check_file(dxf, calc):
    try:
        issues = compare(read_drawing(dxf), read_calc(calc)) if calc else []
        error = None if calc else "нет файла calc.csv или calc.xlsx в папке проекта"
    except Exception as e:  # файл мог быть сохранён наполовину — повторим на следующем цикле
        issues, error = [], f"не удалось прочитать: {e}"
    return {
        "checked": now(),
        "error": error,
        "issues": [dict(element=n, level=l, message=m, fix=f) for n, l, m, f in issues],
    }


def scan(oda=None):
    results = {}
    for proj in sorted(p for p in ROOT.iterdir() if p.is_dir()):
        if oda:
            try:
                convert_dwg(proj, oda)
            except Exception:
                traceback.print_exc()
        calc = find_calc(proj)
        for dxf in sorted(proj.glob("*.dxf")):
            results[f"{proj.name}/{dxf.name}"] = check_file(dxf, calc)
    # атомарная запись, чтобы дашборд не прочитал файл наполовину
    tmp = RESULTS.with_suffix(".tmp")
    tmp.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, RESULTS)
    return results


def snapshot():
    return {str(f): f.stat().st_mtime for f in ROOT.rglob("*") if f.suffix.lower() in WATCHED}


def main():
    ROOT.mkdir(exist_ok=True)
    oda = find_oda()
    print(f"Слежу за {ROOT.resolve()} · ODA File Converter: {oda or 'не найден (DWG не конвертируются)'}")
    seen = None
    while True:
        try:
            stamp = snapshot()
            if stamp != seen:
                time.sleep(0.5)  # даём программе дописать файл
                results = scan(oda)
                seen = snapshot()
                total = sum(len(r["issues"]) for r in results.values())
                print(f"{now()} проверено чертежей: {len(results)}, расхождений: {total}")
        except Exception:
            traceback.print_exc()
        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()

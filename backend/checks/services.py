"""Запуск проверок, слежение за папкой projects/ и сводные показатели для дашбордов."""
import datetime
import re
import shutil
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path

import os

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from . import checker
from .models import Activity, Check, Drawing, Issue, Organization, Profile, Project

CALC_NAMES = ("calc.csv", "calc.xlsx")
SECTION_RE = re.compile(r"^(КЖ|КМ|ОВ|ВК|АР|ЭОМ|ЭМ|КР)(?=[_\-\s.])", re.I)
ODA_CANDIDATES = [
    os.environ.get("ODA_CONVERTER", ""),
    "/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter",
    r"C:\Program Files\ODA\ODAFileConverter\ODAFileConverter.exe",
    shutil.which("ODAFileConverter") or "",
]


# ---------------------------------------------------------------- контекст «бюро / пользователь»

def current_org():
    org = Organization.objects.first()
    if org is None:
        org = Organization.objects.create(name="Моё бюро", specialization="Проектирование")
    return org


def current_profile():
    org = current_org()
    p = Profile.objects.filter(is_current=True).first() or Profile.objects.first()
    if p is None:
        p = Profile.objects.create(organization=org, full_name="Инженер", is_current=True)
    return p


# ---------------------------------------------------------------- файлы

def find_oda():
    return next((p for p in ODA_CANDIDATES if p and Path(p).exists()), None)


def convert_dwg(folder, oda):
    """DWG -> DXF рядом с исходником, если DXF старше DWG."""
    for dwg in list(folder.glob("*.dwg")) + list(folder.glob("*.DWG")):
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


def find_calc(folder):
    return next((folder / n for n in CALC_NAMES if (folder / n).exists()), None)


def section_of(filename):
    m = SECTION_RE.match(filename)
    return m.group(1).upper() if m else "КЖ"


def safe_folder_name(name):
    return re.sub(r"[^\w\-№ ]+", "", name).strip().replace(" ", "_") or "Проект"


def project_dir(project):
    if not project.folder:
        project.folder = safe_folder_name(project.name)
        project.save(update_fields=["folder"])
    d = settings.PROJECTS_DIR / project.folder
    d.mkdir(parents=True, exist_ok=True)
    return d


# ---------------------------------------------------------------- проверка

def run_check(drawing, dxf_path, calc_path, reason=""):
    """Проверяет чертёж, сохраняет Check + Issue и пишет в историю активности."""
    profile = current_profile()
    try:
        if calc_path is None:
            raise FileNotFoundError("в папке проекта нет calc.csv или calc.xlsx")
        issues, stats, geo = checker.check_files(dxf_path, calc_path)
        error = ""
    except Exception as e:  # файл мог быть сохранён наполовину — повторим при следующем изменении
        issues, stats, geo, error = [], {}, None, f"не удалось проверить: {e}"

    with transaction.atomic():
        if geo is not None:
            drawing.geometry = geo
        drawing.updated_at = timezone.now()
        drawing.save()
        check = Check.objects.create(
            drawing=drawing, version=drawing.version, error=error,
            elements_total=stats.get("elements_total", 0), elements_ok=stats.get("elements_ok", 0),
            issues_total=stats.get("issues_total", 0), issues_critical=stats.get("issues_critical", 0),
        )
        Issue.objects.bulk_create([
            Issue(check_run=check, number=n, sheet=drawing.sheet,
                  **{k: i[k] for k in ("element", "kind", "level", "title", "message", "fix", "location",
                                       "drawing_value", "calc_value", "details", "x", "y")})
            for n, i in enumerate(issues, 1)
        ])
        org = drawing.project.organization
        if reason:
            Activity.objects.create(organization=org, actor=profile, action=reason,
                                    target=drawing.name, project=drawing.project)
        Activity.objects.create(
            organization=org, actor=profile, project=drawing.project, target=drawing.name,
            action="Ошибка проверки" if error else f"Проверка завершена · расхождений: {len(issues)}",
        )
    return check


def scan_project(project, folder, oda=None):
    """Проверяет изменившиеся чертежи одной папки проекта. Возвращает список новых проверок."""
    if oda:
        try:
            convert_dwg(folder, oda)
        except Exception:
            pass
    calc = find_calc(folder)
    calc_mtime = calc.stat().st_mtime if calc else 0
    done = []
    for dxf in sorted(folder.glob("*.dxf")):
        rel = str(dxf.relative_to(settings.PROJECTS_DIR))
        dwg = dxf.with_suffix(".dwg")
        shown = dwg.name if dwg.exists() else dxf.name
        drawing = Drawing.objects.filter(project=project, path=rel).first()
        mtime = dxf.stat().st_mtime
        if drawing is None:
            n = project.drawings.count() + 1
            section = section_of(dxf.name)
            drawing = Drawing.objects.create(project=project, path=rel, name=shown, section=section,
                                             sheet=f"{section}-{n}", file_mtime=mtime, calc_mtime=calc_mtime)
            reason = "Загружен чертёж"
        elif drawing.file_mtime != mtime or drawing.calc_mtime != calc_mtime:
            reason = "Обновлён чертёж" if drawing.file_mtime != mtime else "Обновлён расчёт"
            if drawing.file_mtime != mtime:
                drawing.version_minor += 1
            drawing.file_mtime, drawing.calc_mtime, drawing.name = mtime, calc_mtime, shown
        else:
            continue
        done.append(run_check(drawing, dxf, calc, reason))
    return done


def scan_all(oda=None):
    """Один проход по projects/: новые папки становятся проектами, изменённые файлы — проверками."""
    root = settings.PROJECTS_DIR
    root.mkdir(parents=True, exist_ok=True)
    org = current_org()
    done = []
    for folder in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")):
        project = Project.objects.filter(folder=folder.name).first()
        if project is None:
            if not any(folder.glob("*.dxf")) and not any(folder.glob("*.dwg")):
                continue
            project = Project.objects.create(organization=org, name=folder.name.replace("_", " "),
                                             folder=folder.name, sections=["КЖ"], phase="review")
        done += scan_project(project, folder, oda)
    return done


def snapshot():
    root = settings.PROJECTS_DIR
    if not root.exists():
        return {}
    return {str(f): f.stat().st_mtime for f in root.rglob("*")
            if f.suffix.lower() in {".dxf", ".dwg", ".csv", ".xlsx"}}


# ---------------------------------------------------------------- сводки

def latest_checks(org):
    """drawing_id -> последняя проверка."""
    latest = {}
    for c in (Check.objects.filter(drawing__project__organization=org)
              .order_by("drawing_id", "-created_at").select_related("drawing")):
        latest.setdefault(c.drawing_id, c)
    return latest


def project_summary(project, latest, today=None):
    today = today or timezone.localdate()
    drawings = list(project.drawings.all())
    checks = [latest[d.id] for d in drawings if d.id in latest]
    total = sum(c.elements_total for c in checks)
    ok = sum(c.elements_ok for c in checks)
    critical = sum(c.issues_critical for c in checks)
    issues = sum(c.issues_total for c in checks)
    compliance = round(100 * ok / total, 1) if total else None
    days_left = (project.deadline - today).days if project.deadline else None
    if not checks:
        status = "pending"
    elif critical:
        status = "issues"
    elif days_left is not None and days_left <= 14 and (compliance or 0) < 90:
        status = "risk"
    else:
        status = "ok"
    updated = max((d.updated_at for d in drawings), default=None)
    return dict(
        id=project.id, name=project.name, city=project.city, sections=project.sections,
        stage=project.stage, phase=project.phase, deadline=project.deadline, days_left=days_left,
        status=status, compliance=compliance, elements_ok=ok, elements_total=total,
        issues=issues, critical=critical, drawings=len(drawings), checked=len(checks),
        updated_at=updated, is_demo=project.is_demo, folder=project.folder,
    )


def drawing_summary(d, check):
    return dict(
        id=d.id, name=d.name, section=d.section, sheet=d.sheet, version=d.version,
        updated_at=d.updated_at, project={"id": d.project_id, "name": d.project.name},
        result=check.result if check else "pending",
        compliance=check.compliance if check else None,
        issues=check.issues_total if check else 0, critical=check.issues_critical if check else 0,
        checked_at=check.created_at if check else None, error=check.error if check else "",
    )


def daily_series(org, days):
    """По дням: соответствие и открытые расхождения по последним на тот день проверкам чертежей."""
    per_drawing = defaultdict(list)
    for c in Check.objects.filter(drawing__project__organization=org).order_by("created_at"):
        per_drawing[c.drawing_id].append(c)
    today = timezone.localdate()
    tz = timezone.get_current_timezone()
    out = []
    for back in range(days - 1, -1, -1):
        day = today - datetime.timedelta(days=back)
        end = datetime.datetime.combine(day + datetime.timedelta(days=1), datetime.time.min, tzinfo=tz)
        ok = total = issues = critical = 0
        for checks in per_drawing.values():
            last = None
            for c in checks:
                if c.created_at < end:
                    last = c
                else:
                    break
            if last:
                ok += last.elements_ok; total += last.elements_total
                issues += last.issues_total; critical += last.issues_critical
        out.append(dict(date=day, compliance=round(100 * ok / total, 1) if total else None,
                        issues=issues, critical=critical))
    return out

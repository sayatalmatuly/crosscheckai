"""Запуск проверок, слежение за папкой projects/ и сводные показатели для дашбордов."""
import datetime
import math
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

CALC_NAMES = ("calc.csv", "calc.xlsx", "calc.xls")
CONVERTED = ".converted"  # куда кладём DXF, полученные из DWG (папку пользователя не засоряем)
MAX_DXF_MB = 300
# Марки разделов проекта (СН РК / ГОСТ 21.101): КЖ, КМ, АР, ГП, ОВ, ВК, НВК, ЭОМ, ЭСН, ТХ, ПС, СКС …
STRUCTURAL = {"КЖ", "КЖИ", "КМ", "КМД", "КР"}  # разделы, которые сверяются с расчётом
SECTION_RE = re.compile(r"^(КЖИ|КЖ|КМД|КМ|КР|АР|АС|ГП|ГСН|ОВиК|ОВ|ВК|НВК|ЭОМ|ЭСН|ЭМ|ЭН|ВН|ТХ|ТМ|ПС|ПТ|СКС|СОУЭ|СС|АОВ|ИГИ|ОПЗ|ПЗ)(?=[_\-\s.])", re.I)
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


def _sync_from_claims(p, claims):
    """Почта в профиле = почта в Supabase Auth (после подтверждения смены она приходит в новом токене);
    логин из user_metadata подхватывается, если в профиле его ещё нет и он свободен."""
    from django.db import IntegrityError
    changed = []
    email = (claims.get("email") or "").strip().lower()
    if email and p.email.lower() != email:
        p.email = email
        changed.append("email")
    meta_u = str((claims.get("user_metadata") or {}).get("username") or "").strip().lower()
    if not p.username and meta_u:
        from .accounts import username_problem
        if username_problem(meta_u, exclude_profile=p) is None:
            p.username = meta_u
            changed.append("username")
    if changed:
        try:
            p.save(update_fields=changed)
        except IntegrityError:
            pass


def current_profile():
    """Профиль вошедшего пользователя Supabase (создаётся при первом входе) или демо-профиль."""
    from .auth import current_claims

    org = current_org()
    claims = current_claims.get()
    if claims:
        p = Profile.objects.filter(auth_id=claims["sub"]).first()
        if p is None:
            meta = claims.get("user_metadata") or {}
            email = claims.get("email", "")
            p = Profile.objects.filter(auth_id="", email__iexact=email).first() if email else None
            if p:  # демо-профиль с той же почтой становится профилем этого пользователя
                p.auth_id = claims["sub"]
                p.save(update_fields=["auth_id"])
            else:
                p = Profile.objects.create(organization=org, auth_id=claims["sub"], email=email,
                                           full_name=meta.get("full_name") or (email.split("@")[0] if email else "Пользователь"),
                                           position=meta.get("position", ""))
        _sync_from_claims(p, claims)
        return p
    p = Profile.objects.filter(is_current=True).first() or Profile.objects.first()
    if p is None:
        p = Profile.objects.create(organization=org, full_name="Инженер", is_current=True)
    return p


# ---------------------------------------------------------------- файлы

LIBREDWG_CANDIDATES = [os.environ.get("DWG2DXF", ""), "/opt/homebrew/bin/dwg2dxf", "/usr/local/bin/dwg2dxf",
                       "/usr/bin/dwg2dxf", shutil.which("dwg2dxf") or ""]


def find_oda():
    """Конвертер DWG → DXF: LibreDWG (dwg2dxf, без интерфейса) или ODA File Converter."""
    lib = next((p for p in LIBREDWG_CANDIDATES if p and Path(p).exists()), None)
    if lib:
        return ("libredwg", lib)
    oda = next((p for p in ODA_CANDIDATES if p and Path(p).exists()), None)
    return ("oda", oda) if oda else None


def converter_name(conv):
    return {"libredwg": "LibreDWG (dwg2dxf)", "oda": "ODA File Converter"}[conv[0]] if conv else None


def _convert_one(dwg, dxf, conv):
    """Возвращает текст ошибки или ''."""
    kind, exe = conv
    dxf.parent.mkdir(exist_ok=True)
    if kind == "libredwg":
        tmp = dxf.with_suffix(".tmp.dxf")
        r = subprocess.run([exe, "-y", "-o", str(tmp), str(dwg)], capture_output=True, timeout=600)
        if tmp.exists() and tmp.stat().st_size > 0:
            tmp.replace(dxf)
            return ""
        tail = (r.stderr or b"").decode("utf-8", "replace").strip().splitlines()[-1:] or ["нет вывода"]
        return f"LibreDWG не смог прочитать DWG ({tail[0][:200]})"
    with tempfile.TemporaryDirectory() as src, tempfile.TemporaryDirectory() as out:
        shutil.copy2(dwg, src)
        subprocess.run([exe, src, out, "ACAD2018", "DXF", "0", "1", "*.DWG"], check=False, capture_output=True, timeout=600)
        produced = next(Path(out).glob("*.dxf"), None)
        if produced:
            shutil.move(str(produced), dxf)
            return ""
    return "ODA File Converter не создал DXF"


def converted_path(dwg):
    return dwg.parent / CONVERTED / (dwg.stem + ".dxf")


def convert_dwg(folder, conv):
    """DWG → DXF в скрытую папку .converted/, если DXF старше DWG. Возвращает {dwg: ошибка}."""
    errors = {}
    for dwg in [p for p in folder.iterdir() if p.suffix.lower() == ".dwg"]:
        dxf = converted_path(dwg)
        if dxf.exists() and dxf.stat().st_mtime >= dwg.stat().st_mtime:
            continue
        if not conv:
            errors[dwg] = ("Конвертация DWG доступна в локальной установке; загрузите DXF"
                           if getattr(settings, "ON_VERCEL", False) else
                           "нет конвертера DWG → DXF: установите LibreDWG (brew install libredwg) или ODA File Converter")
            continue
        try:
            err = _convert_one(dwg, dxf, conv)
        except subprocess.TimeoutExpired:
            err = "конвертация DWG заняла больше 10 минут"
        except Exception as e:
            err = f"ошибка конвертации: {e}"
        if err:
            errors[dwg] = err
    return errors


def find_calc(folder):
    return next((folder / n for n in CALC_NAMES if (folder / n).exists()), None)


def section_of(filename):
    m = SECTION_RE.match(filename)
    return m.group(1).upper() if m else "КЖ"


def safe_folder_name(name):
    return re.sub(r"[^\w\-№ ]+", "", name).strip().replace(" ", "_") or "Проект"


def local_project_dir(project, force_sync=False):
    """Папка проекта на диске; в облаке перед этим подтягивает файлы из Supabase Storage."""
    from . import storage
    d = project_dir(project)
    storage.sync_folder(project.folder, d, force=force_sync)
    return d


def project_dir(project):
    if not project.folder:
        project.folder = safe_folder_name(project.name)
        project.save(update_fields=["folder"])
    d = settings.PROJECTS_DIR / project.folder
    d.mkdir(parents=True, exist_ok=True)
    return d


# ---------------------------------------------------------------- проверка

def run_check(drawing, dxf_path, calc_path, reason="", error=""):
    """Читает чертёж (для просмотра) и сверяет с расчётом; сохраняет Check + Issue и историю."""
    profile = current_profile()
    issues, stats, geo, note = [], {}, None, ""
    ai_state = ai_for_file(drawing, dxf_path)  # данные ИИ по этому же файлу (кэш по хэшу)
    if not error and dxf_path is not None:
        try:
            if Path(dxf_path).stat().st_size > MAX_DXF_MB * 1024 * 1024:
                raise ValueError(f"файл больше {MAX_DXF_MB} МБ — слишком большой для просмотра")
            issues, stats, geo = checker.check_files(dxf_path, calc_path, drawing.project.calc_mapping,
                                                     ai=(ai_state or {}).get("extract", {}).get("data"))
            own = issues[len(issues) - stats.get("own_issues", 0):] if stats.get("own_issues") else []
            if stats.get("no_vector"):
                note = "PDF без векторных чертежей (скан или текст) — показан как документ"
            elif calc_path is None and stats.get("calc_source") != "ai":
                note = "Чертёж открыт без сверки: в папке проекта нет расчёта (calc.csv, calc.xlsx или calc.xls)"
            elif stats.get("calc_error"):
                note = f"Расчёт не прочитан: {stats['calc_error']}"
            elif not stats.get("labels_found"):
                note = ("На чертеже не найдено подписей элементов вида «К-3 400x400 4Ø20» — сверять нечего"
                        if drawing.section in STRUCTURAL else
                        f"Чертёж раздела {drawing.section} открыт для просмотра — сверка с расчётом выполняется для КЖ и КМ")
                # например, архитектурный план рядом с КЖ: элементы расчёта не «отсутствуют» на нём;
                # остаются только расхождения самого чертежа (размеры, марки, оси)
                issues = own
                stats = dict(stats, elements_total=0, elements_ok=0, issues_total=len(own),
                             issues_critical=sum(i["level"] == "critical" for i in own))
        except Exception as e:  # файл мог быть сохранён наполовину — повторим при следующем изменении
            error = f"не удалось прочитать чертёж: {e}"

    prev = drawing.latest_check()
    carry = {(i.element, i.kind): i for i in prev.issues.all()} if prev else {}

    with transaction.atomic():
        if geo is not None:
            if ai_state:
                geo["ai"] = ai_state
            drawing.geometry = geo
        elif drawing.kind == "pdf" and drawing.geometry:
            # новая версия PDF без векторных листов — старый план не показываем (данные ИИ по файлу — оставляем)
            drawing.geometry = {"ai": ai_state} if ai_state else {}
        drawing.updated_at = timezone.now()
        drawing.save()
        check = Check.objects.create(
            drawing=drawing, version=drawing.version, error=error, note=note,
            elements_total=stats.get("elements_total", 0), elements_ok=stats.get("elements_ok", 0),
            issues_total=stats.get("issues_total", 0), issues_critical=stats.get("issues_critical", 0),
        )
        created = Issue.objects.bulk_create([
            Issue(check_run=check, number=n,
                  sheet=f"{drawing.sheet} · стр. {i['details']['sheet']}" if (i.get("details") or {}).get("sheet") else drawing.sheet,
                  status=carry[(i["element"], i["kind"])].status if (i["element"], i["kind"]) in carry else "open",
                  assignee=carry[(i["element"], i["kind"])].assignee if (i["element"], i["kind"]) in carry else None,
                  **{k: i[k] for k in ("element", "kind", "level", "title", "message", "fix", "location",
                                       "drawing_value", "calc_value", "details", "x", "y")})
            for n, i in enumerate(issues, 1)
        ])
        # история расхождения тянется за ним из проверки в проверку
        for new in created:
            old = carry.get((new.element, new.kind))
            if old:
                old.events.update(issue=new)
        org = drawing.project.organization
        if reason:
            Activity.objects.create(organization=org, actor=profile, action=reason,
                                    target=drawing.name, project=drawing.project)
        Activity.objects.create(
            organization=org, actor=profile, project=drawing.project, target=drawing.name,
            action="Ошибка чтения файла" if error else "Чертёж открыт без сверки" if note
            else f"Проверка завершена · расхождений: {len(issues)}",
        )
    return check


def ai_for_file(drawing, path):
    """Сохранённый ИИ-анализ чертежа, если он сделан по этому же файлу (по хэшу); иначе None."""
    state = (drawing.geometry or {}).get("ai") if drawing.pk else None
    if not state or not path:
        return None
    if drawing.kind != "pdf":  # DXF: 3D от ИИ строится по геометрии этой версии файла
        return state if state.get("mtime") is not None and abs(state["mtime"] - (drawing.file_mtime or 0)) < 0.01 else None
    from . import ai
    try:
        return state if state.get("extract", {}).get("hash") == ai.file_hash(path) else None
    except OSError:
        return None


def _upsert_drawing(project, rel, shown, kind, source, mtime, calc_mtime):
    """Создаёт или обновляет запись чертежа; возвращает (drawing, reason) или (drawing, None), если без изменений."""
    drawing = Drawing.objects.filter(project=project, path=rel).first()
    if drawing is None:
        n = project.drawings.count() + 1
        section = section_of(shown)
        drawing = Drawing.objects.create(project=project, path=rel, name=shown, section=section, kind=kind,
                                         source=source, sheet=f"{section}-{n}", file_mtime=mtime, calc_mtime=calc_mtime)
        return drawing, "Загружен чертёж" if kind == "dxf" else "Загружен документ"
    # время сравниваем с допуском: Postgres через пулер может вернуть float с округлением до микросекунд
    file_changed = abs((drawing.file_mtime or 0) - mtime) > 0.01
    calc_changed = kind in ("dxf", "pdf") and abs((drawing.calc_mtime or 0) - calc_mtime) > 0.01
    if file_changed or calc_changed:
        reason = "Обновлён чертёж" if file_changed else "Обновлён расчёт"
        if file_changed:
            drawing.version_minor += 1
        drawing.file_mtime, drawing.calc_mtime, drawing.name = mtime, calc_mtime, shown
        return drawing, reason
    return drawing, None


def scan_project(project, folder, oda=None):
    """Проверяет изменившиеся файлы одной папки проекта: DXF, DWG (через конвертацию), PDF."""
    conv_errors = convert_dwg(folder, oda) if any(p.suffix.lower() == ".dwg" for p in folder.iterdir()) else {}
    calc = find_calc(folder)
    calc_mtime = calc.stat().st_mtime if calc else 0
    root = settings.PROJECTS_DIR
    done = []
    files = sorted(p for p in folder.iterdir() if p.is_file() and not p.name.startswith((".", "~$")))
    for f in files:
        ext = f.suffix.lower()
        if ext == ".dxf":
            dwg = next((d for d in files if d.suffix.lower() == ".dwg" and d.stem == f.stem), None)
            if dwg:
                continue  # есть DWG с тем же именем — показываем его (DXF из него сконвертирован)
            drawing, reason = _upsert_drawing(project, str(f.relative_to(root)), f.name, "dxf", "",
                                              f.stat().st_mtime, calc_mtime)
            if reason:
                done.append(run_check(drawing, f, calc, reason))
        elif ext == ".dwg":
            dxf = converted_path(f)
            err = conv_errors.get(f, "")
            if not err and not dxf.exists():
                err = "DWG ещё не сконвертирован"
            mtime = f.stat().st_mtime
            drawing, reason = _upsert_drawing(project, str(f.relative_to(root)), f.name, "dxf", f.name, mtime, calc_mtime)
            if reason or (err and not drawing.checks.filter(error=err).exists()):
                done.append(run_check(drawing, None if err else dxf, calc, reason or "Повторная попытка чтения", error=err))
        elif ext == ".pdf":
            drawing, reason = _upsert_drawing(project, str(f.relative_to(root)), f.name, "pdf", "",
                                              f.stat().st_mtime, calc_mtime)
            from . import pdfplan
            # PDF тоже проверяется: векторные листы — план с расхождениями; загруженные раньше — один раз
            if pdfplan.available() and (reason or not drawing.checks.exists()):
                done.append(run_check(drawing, f, calc, reason or "Чертёж PDF прочитан"))
            elif reason:
                drawing.save()
                Activity.objects.create(organization=project.organization, actor=current_profile(), action=reason,
                                        target=f.name, project=project)
    return [c for c in done if c is not None]


def scan_all(oda=None):
    """Один проход по projects/: новые папки становятся проектами, изменённые файлы — проверками."""
    root = settings.PROJECTS_DIR
    root.mkdir(parents=True, exist_ok=True)
    org = current_org()
    done = []
    for folder in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")):
        project = Project.objects.filter(folder=folder.name).first()
        if project is None:
            if not any(p.suffix.lower() in (".dxf", ".dwg", ".pdf") for p in folder.iterdir()):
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
            if f.suffix.lower() in {".dxf", ".dwg", ".pdf", ".csv", ".xlsx", ".xls"}
            and CONVERTED not in f.parts and not f.name.startswith("~$")}


# ---------------------------------------------------------------- сводки

def latest_checks(org):
    """drawing_id -> последняя проверка."""
    latest = {}
    for c in (Check.objects.filter(drawing__project__organization=org)
              .order_by("drawing_id", "-created_at").select_related("drawing").defer("drawing__geometry")):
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
        status = "pending"  # ещё ничего не проверено
    elif critical:
        status = "issues"
    elif not total:  # без расчёта: проверки самих чертежей (размеры, марки, оси)
        status = "remarks" if issues else "clean"
    elif days_left is not None and days_left <= 14 and (compliance or 0) < 90:
        status = "risk"
    else:
        status = "remarks" if issues else "ok"
    updated = max((d.updated_at for d in drawings), default=None)
    return dict(
        id=project.id, name=project.name, city=project.city, sections=project.sections,
        stage=project.stage, phase=project.phase, deadline=project.deadline, days_left=days_left,
        status=status, compliance=compliance, elements_ok=ok, elements_total=total,
        issues=issues, critical=critical, drawings=len(drawings), checked=len(checks),
        updated_at=updated, is_demo=project.is_demo, folder=project.folder,
        illustrative=is_illustrative(project),
    )


def is_illustrative(project):
    """В проекте есть иллюстративные (демо) расхождения — сайт показывает метку «демо-пример»."""
    return Issue.objects.filter(check_run__drawing__project=project, details__illustrative=True).exists()


def can_delete_project(project, profile):
    """Удалять проект может ГИП, автор проекта или любой участник, если в бюро ещё нет ГИПа."""
    if profile.role == "gip":
        return True
    if Activity.objects.filter(project=project, action="Создан проект", actor=profile).exists():
        return True
    return not project.organization.members.filter(role="gip", is_demo=False).exists()


def delete_project(project, profile):
    """Удаляет проект с чертежами, проверками и отчётами: записи в базе, файлы на диске и в Storage."""
    from . import storage
    name, org, folder = project.name, project.organization, project.folder
    if storage.cloud():
        if folder:
            storage.remove("drawings", [f"{folder}/{x['name']}" for x in storage.list_prefix("drawings", folder)])
        storage.remove("reports", [r.file.split("/", 1)[-1] for r in project.reports.all()])
    for r in project.reports.all():
        (settings.MEDIA_ROOT / r.file).unlink(missing_ok=True)
    if folder:
        d = (settings.PROJECTS_DIR / folder).resolve()
        if d.parent == settings.PROJECTS_DIR.resolve() and d.is_dir():  # только папка проекта внутри projects/
            shutil.rmtree(d, ignore_errors=True)
    project.delete()
    Activity.objects.create(organization=org, actor=profile, action="Удалён проект", target=name)


def drawing_summary(d, check):
    return dict(
        id=d.id, name=d.name, section=d.section, sheet=d.sheet, version=d.version, kind=d.kind,
        updated_at=d.updated_at, project={"id": d.project_id, "name": d.project.name},
        result=("document" if d.kind == "pdf" and (check is None or check.note.startswith("PDF без векторных"))
                else check.result if check else "pending"),
        compliance=check.compliance if check and check.elements_total else None,
        issues=check.issues_total if check else 0, critical=check.issues_critical if check else 0,
        checked_at=check.created_at if check else None, error=check.error if check else "",
        note=check.note if check else "",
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


# ---------------------------------------------------------------- контур здания для карты

WALL_LAYER = re.compile(r"СТЕН|WALL|КОНТУР|OUTLINE|FACADE|ФАСАД", re.I)


def _area(pts):
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]))) / 2


def _hull(points):
    """Выпуклая оболочка (монотонная цепь Эндрю)."""
    pts = sorted(set(map(tuple, points)))
    if len(pts) < 3:
        return pts
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def footprint(geometry):
    """Контур здания в метрах относительно центра: [[x, y], ...] или None.

    Берётся самая большая замкнутая полилиния на слое стен/контура; если её нет —
    выпуклая оболочка колонн с отступом 0,5 м. Единицы DXF — мм (если план больше 300 единиц).
    """
    if not geometry or not geometry.get("bounds"):
        return None
    x0, y0, x1, y1 = geometry["bounds"]
    k = 0.001 if max(x1 - x0, y1 - y0) > 300 else 1.0
    walls = [p["points"] for p in geometry.get("polys", [])
             if p.get("closed") and WALL_LAYER.search(p.get("layer", "")) and len(p["points"]) >= 3]
    if walls:
        pts = max(walls, key=_area)
        source = "контур стен"
    else:
        cols = [p["points"] for p in geometry.get("polys", []) if p.get("closed") and len(p["points"]) >= 3
                and not re.search(r"ОС|AXIS|GRID", p.get("layer", ""), re.I)]
        corners = [q for c in cols for q in c]
        if len(corners) < 3:
            return None
        pad = 0.5 / k
        hull = _hull(corners)
        cx, cy = sum(p[0] for p in hull) / len(hull), sum(p[1] for p in hull) / len(hull)
        pts = []
        for x, y in hull:
            d = math.hypot(x - cx, y - cy) or 1
            pts.append([x + (x - cx) / d * pad, y + (y - cy) / d * pad])
        source = "оболочка по колоннам"
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    local = [[round((x - cx) * k, 3), round((y - cy) * k, 3)] for x, y in pts]
    return dict(points=local, source=source, width=round((max(xs) - min(xs)) * k, 1),
                depth=round((max(ys) - min(ys)) * k, 1), area=round(_area(local), 1))


def site_drawing(project):
    """Чертёж, по которому строится контур здания: выбранный на участке или первый КЖ с геометрией."""
    did = (project.site or {}).get("drawing_id")
    qs = project.drawings.exclude(geometry={})
    d = qs.filter(id=did).first() if did else None
    return d or qs.filter(section="КЖ").order_by("id").first() or qs.order_by("id").first()


# ---------------------------------------------------------------- расчёты

def calc_info(project, latest=None):
    """Файл расчёта проекта: формат, число элементов, ошибки, привязанные чертежи."""
    if not project.folder:
        return dict(file=None)
    calc = find_calc(local_project_dir(project))
    if not calc:
        return dict(file=None)
    try:
        data = checker.calc_rows(calc, project.calc_mapping)
        err = ("не найдены столбцы: " + ", ".join(data["missing"])) if data["missing"] else ""
    except Exception as e:
        data, err = dict(rows=[], headers=[], mapping={}, missing=list(checker.FIELDS)), f"файл не читается: {e}"
    rows = data["rows"]
    st = calc.stat()
    return dict(file=calc.name, fmt=calc.suffix.lower().lstrip("."), size=st.st_size,
                updated_at=timezone.datetime.fromtimestamp(st.st_mtime, tz=timezone.get_current_timezone()),
                elements=sum(1 for r in rows if not r["error"]), bad_rows=sum(1 for r in rows if r["error"]),
                columns=sum(1 for r in rows if r["type"] == "column" and not r["error"]),
                beams=sum(1 for r in rows if r["type"] == "beam" and not r["error"]),
                error=err, custom_mapping=bool(project.calc_mapping))


def recheck_project(project):
    """Перепроверить все чертежи проекта (например, после смены сопоставления столбцов)."""
    for d in project.drawings.filter(kind__in=("dxf", "pdf")):
        d.calc_mtime = -1
        d.save(update_fields=["calc_mtime"])
    if project.folder:
        return scan_project(project, local_project_dir(project, force_sync=True), find_oda())
    return []

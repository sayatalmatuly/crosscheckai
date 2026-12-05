"""JSON API для фронтенда на Next.js."""
import math
import urllib.parse
import time
from pathlib import Path

from django.db.models import Q
from django.views.decorators.clickjacking import xframe_options_sameorigin
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import services as S
from .models import Activity, Check, Drawing, Project

GREETINGS = [(5, "Доброй ночи"), (12, "Доброе утро"), (18, "Добрый день"), (23, "Добрый вечер")]


def greeting():
    h = timezone.localtime().hour
    return next((g for limit, g in GREETINGS if h < limit), "Доброй ночи")


def activity_rows(org, limit=8, project=None):
    qs = Activity.objects.filter(organization=org).select_related("actor", "project")
    if project:
        qs = qs.filter(project=project)
    return [dict(id=a.id, actor=a.actor.full_name if a.actor else "Система",
                 initials=a.actor.initials if a.actor else "CC", action=a.action, target=a.target,
                 project=a.project.name if a.project else "", project_id=a.project_id,
                 created_at=a.created_at) for a in qs[:limit]]


def person(p):
    return dict(id=p.id, name=p.full_name, initials=p.initials) if p else None


def issue_row(i):
    return dict(id=i.id, number=i.number, element=i.element, kind=i.kind, level=i.level, title=i.title,
                message=i.message, fix=i.fix, location=i.location, sheet=i.sheet,
                drawing_value=i.drawing_value, calc_value=i.calc_value, details=i.details, x=i.x, y=i.y,
                status=i.status, assignee=person(i.assignee))


def nav_counts(org, latest):
    return dict(checks_with_issues=sum(1 for c in latest.values() if c.issues_total),
                projects=Project.objects.filter(organization=org).count())


# ---------------------------------------------------------------- служебное

@api_view(["GET"])
def health(request):
    """Публично: жив ли сервер и включён ли вход через Supabase."""
    from .auth import auth_enabled
    from django.db import connection
    from . import storage
    conv = S.find_oda()
    db = S.settings.DATABASES["default"]
    host, port = str(db.get("HOST") or ""), str(db.get("PORT") or "")
    pooler = ("sqlite" if "sqlite" in db["ENGINE"] else
              "transaction" if port == "6543" else
              "session" if host.endswith(".pooler.supabase.com") else "direct")
    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
        db_state = "ok"
    except Exception as e:  # без строки подключения: только тип и первая строка ошибки
        db_state = f"error: {type(e).__name__}: {str(e).splitlines()[0][:160] if str(e) else ''}"
    out = dict(ok=db_state == "ok", auth=auth_enabled(), dwg_converter=S.converter_name(conv),
               db=db_state, db_pooler=pooler, storage=storage.mode())
    if S.settings.ON_VERCEL and pooler == "session":
        out["warning"] = "На Vercel нужен Transaction pooler (порт 6543): Session pooler быстро исчерпывает лимит клиентов"
    return Response(out, status=200 if out["ok"] else 503)


health.cls.public = True


# ---------------------------------------------------------------- профиль и бюро

def org_row(org):
    return dict(id=org.id, name=org.name, show_name=org.show_name, label=org.label,
                specialization=org.specialization)


@api_view(["GET", "PATCH"])
def organization(request):
    org = S.current_org()
    if request.method == "PATCH":
        if "name" in request.data:
            org.name = str(request.data["name"]).strip()[:200]
        if "show_name" in request.data:
            org.show_name = bool(request.data["show_name"])
        if "specialization" in request.data:
            org.specialization = str(request.data["specialization"]).strip()[:200]
        org.save()
    return Response(org_row(org))


@api_view(["GET", "PATCH"])
def me(request):
    p = S.current_profile()
    org = p.organization
    if request.method == "PATCH":
        from .accounts import normalize_username, set_user_metadata, username_problem
        from .auth import auth_enabled
        fields = ["full_name", "position", "phone", "language", "theme", "density", "animations"]
        if not auth_enabled():
            fields.append("email")  # с Supabase почта меняется только через Supabase Auth (с подтверждением)
        for f in fields:
            if f in request.data:
                setattr(p, f, request.data[f])
        if "username" in request.data:
            u = normalize_username(request.data["username"])
            if u != p.username:
                problem = username_problem(u, exclude_profile=p)
                if problem:
                    return Response({"error": problem, "field": "username"}, status=status.HTTP_400_BAD_REQUEST)
                p.username = u
                if p.auth_id:
                    set_user_metadata(p.auth_id, {"username": u})
        p.save()
    latest = S.latest_checks(org)
    projects = [S.project_summary(pr, latest) for pr in org.projects.exclude(phase="done")]
    return Response(dict(
        profile=dict(id=p.id, full_name=p.full_name, initials=p.initials, position=p.position,
                     email=p.email, username=p.username, phone=p.phone, language=p.language, theme=p.theme,
                     density=p.density, animations=p.animations),
        organization=org_row(org),
        nav=nav_counts(org, latest),
        projects=sorted(projects, key=lambda x: x["updated_at"] or timezone.now(), reverse=True)[:5],
        activity=activity_rows(org, 6),
    ))


# ---------------------------------------------------------------- дашборд ГИПа

@api_view(["GET"])
def dashboard(request):
    org = S.current_org()
    latest = S.latest_checks(org)
    today = timezone.localdate()
    projects = [S.project_summary(p, latest, today) for p in org.projects.all()]
    active = [p for p in projects if p["phase"] != "done"]
    drawings = list(Drawing.objects.filter(project__organization=org).select_related("project").defer("geometry"))

    checked = [d for d in drawings if d.id in latest]
    ok = sum(latest[d.id].elements_ok for d in checked)
    with_issues = sum(latest[d.id].elements_total - latest[d.id].elements_ok for d in checked)
    needs = sum(d.elements_expected for d in drawings if d.id not in latest)

    critical = []
    for d in checked:
        for i in latest[d.id].issues.filter(level="critical"):
            critical.append(dict(id=i.id, title=i.title, element=i.element, location=i.location,
                                 sheet=i.sheet, drawing_id=d.id, drawing=d.name, project=d.project.name,
                                 illustrative=bool((i.details or {}).get("illustrative"))))

    deadlines = sorted((p for p in active if p["deadline"] and p["deadline"] >= today),
                       key=lambda p: p["deadline"])[:4]
    return Response(dict(
        organization=org.label,
        kpi=dict(
            active_projects=len(active),
            checks_done_pct=round(100 * len(checked) / len(drawings)) if drawings else 0,
            critical_issues=sum(p["critical"] for p in projects),
            deadline_risk=sum(p["status"] == "risk" for p in active),
        ),
        progress=dict(ok=ok, with_issues=with_issues, needs_check=needs, total=ok + with_issues + needs),
        projects=projects,
        critical=critical[:8], critical_total=len(critical),
        recent_drawings=[S.drawing_summary(d, latest.get(d.id)) for d in drawings[:5]],
        activity=activity_rows(org, 5),
        compliance_series=S.daily_series(org, 14),
        deadlines=[dict(id=p["id"], name=p["name"], deadline=p["deadline"], days_left=p["days_left"],
                        status=p["status"]) for p in deadlines],
        nav=nav_counts(org, latest),
    ))


# ---------------------------------------------------------------- дашборд инженера

def project_status_counts(projects):
    """Каждый проект ровно в одной группе: критично / замечания / в норме."""
    crit = sum(x["status"] == "issues" for x in projects)
    warn = sum(x["status"] in ("risk", "remarks") or (x["status"] == "ok" and x["issues"] > 0) for x in projects)
    return dict(ok=len(projects) - crit - warn, warn=warn, critical=crit)


@api_view(["GET"])
def engineer(request):
    p = S.current_profile()
    org = p.organization
    latest = S.latest_checks(org)
    projects = [S.project_summary(pr, latest) for pr in org.projects.all()]
    active = [x for x in projects if x["phase"] != "done"]
    ok = sum(c.elements_ok for c in latest.values())
    total = sum(c.elements_total for c in latest.values())

    current = max(active, key=lambda x: (x["updated_at"] is not None, x["updated_at"] or 0), default=None)
    steps = None
    if current:
        pr = Project.objects.get(pk=current["id"])
        has_drawings = current["drawings"] > 0
        has_calc = bool(S.find_calc(S.settings.PROJECTS_DIR / pr.folder)) if pr.folder else pr.is_demo
        checked = current["checked"] > 0
        approved = checked and current["issues"] == 0
        steps = dict(drawings=has_drawings, calcs=bool(has_calc), check=checked, approval=approved)
        current = dict(current, steps=steps)

    recent = (Check.objects.filter(drawing__project__organization=org)
              .select_related("drawing", "drawing__project").defer("drawing__geometry").order_by("-created_at"))
    seen, recent_rows = set(), []
    for c in recent:
        if c.drawing_id in seen:
            continue
        seen.add(c.drawing_id)
        recent_rows.append(S.drawing_summary(c.drawing, c))
        if len(recent_rows) == 6:
            break

    return Response(dict(
        greeting=greeting(), first_name=p.full_name.split()[0] if p.full_name else "",
        organization=org.label,
        kpi=dict(active_projects=len(active),
                 checked_drawings=Check.objects.filter(drawing__project__organization=org).count(),
                 issues=sum(c.issues_total for c in latest.values()),
                 compliance=round(100 * ok / total, 1) if total else 100.0),
        current_project=current,
        status=project_status_counts(projects),
        recent_checks=recent_rows,
        issues_series=S.daily_series(org, 30),
        nav=nav_counts(org, latest),
    ))


# ---------------------------------------------------------------- проекты

@api_view(["GET", "POST"])
def projects(request):
    org = S.current_org()
    if request.method == "POST":
        name = (request.data.get("name") or "").strip()
        if not name:
            return Response({"error": "укажите название проекта"}, status=status.HTTP_400_BAD_REQUEST)
        sections = request.data.get("sections") or ["КЖ"]
        if isinstance(sections, str):
            sections = [s.strip() for s in sections.split(",") if s.strip()]
        deadline = request.data.get("deadline") or None
        p = Project.objects.create(organization=org, name=name, city=request.data.get("city", ""),
                                   sections=sections, deadline=deadline, phase="work")
        S.project_dir(p)
        from .models import Activity
        Activity.objects.create(organization=org, actor=S.current_profile(), action="Создан проект", target=p.name, project=p)
        return Response({"id": p.id}, status=status.HTTP_201_CREATED)
    latest = S.latest_checks(org)
    qs = org.projects.all()
    if request.GET.get("phase"):
        qs = qs.filter(phase=request.GET["phase"])
    if request.GET.get("q"):
        q = request.GET["q"]
        qs = qs.filter(Q(name__icontains=q) | Q(city__icontains=q) | Q(drawings__name__icontains=q)).distinct()
    counts = {k: org.projects.filter(phase=k).count() for k, _ in Project.PHASES}
    counts["all"] = org.projects.count()
    me = S.current_profile()
    return Response(dict(projects=[dict(S.project_summary(p, latest), can_delete=S.can_delete_project(p, me)) for p in qs],
                         counts=counts))


@api_view(["GET", "DELETE"])
def project_detail(request, pk):
    org = S.current_org()
    p = get_object_or_404(Project, pk=pk, organization=org)
    me = S.current_profile()
    if request.method == "DELETE":
        if not S.can_delete_project(p, me):
            return Response({"error": "Удалить проект может ГИП или автор проекта"}, status=status.HTTP_403_FORBIDDEN)
        if (request.data.get("confirm") or "").strip() != p.name:
            return Response({"error": "Для подтверждения введите название проекта"}, status=status.HTTP_400_BAD_REQUEST)
        S.delete_project(p, me)
        return Response(status=status.HTTP_204_NO_CONTENT)
    latest = S.latest_checks(org)
    drawings = [S.drawing_summary(d, latest.get(d.id)) for d in p.drawings.select_related("project").defer("geometry")]
    calc = S.find_calc(S.local_project_dir(p)) if p.folder else None
    return Response(dict(project=dict(S.project_summary(p, latest), can_delete=S.can_delete_project(p, me)), drawings=drawings,
                         calc=calc.name if calc else None, activity=activity_rows(org, 8, p)))


@api_view(["POST"])
def project_upload(request, pk):
    """multipart: drawing (.dxf/.dwg) и/или calc (.csv/.xlsx) — сохраняем в папку проекта и сразу проверяем."""
    org = S.current_org()
    p = get_object_or_404(Project, pk=pk, organization=org)
    from . import storage
    folder = S.project_dir(p)
    saved = []
    for field, allowed in (("calc", {".csv", ".xlsx", ".xls"}), ("drawing", {".dxf", ".dwg", ".pdf"})):
        f = request.FILES.get(field)
        if not f:
            continue
        ext = Path(f.name).suffix.lower()
        if ext not in allowed:
            return Response({"error": f"{f.name}: ожидается {', '.join(sorted(allowed))}"},
                            status=status.HTTP_400_BAD_REQUEST)
        name = f"calc{ext}" if field == "calc" else Path(f.name).name
        if field == "calc":
            for other in S.CALC_NAMES:  # один расчёт на проект
                (folder / other).unlink(missing_ok=True)
            storage.remove_project_files(p.folder, [n for n in S.CALC_NAMES if n != name])
        with open(folder / name, "wb") as out:
            for chunk in f.chunks():
                out.write(chunk)
        storage.save_project_file(p.folder, folder / name)
        saved.append(name)
    if not saved:
        return Response({"error": "прикрепите чертёж или расчёт"}, status=status.HTTP_400_BAD_REQUEST)
    checks = S.scan_project(p, folder, S.find_oda())
    return Response(dict(saved=saved, checks=[dict(id=c.id, drawing_id=c.drawing_id, issues=c.issues_total,
                                                   error=c.error) for c in checks]))


# ---------------------------------------------------------------- чертежи и проверки

@api_view(["GET"])
def drawings(request):
    org = S.current_org()
    latest = S.latest_checks(org)
    qs = Drawing.objects.filter(project__organization=org).select_related("project").defer("geometry")
    if request.GET.get("q"):
        q = request.GET["q"]
        qs = qs.filter(Q(name__icontains=q) | Q(project__name__icontains=q))
    if request.GET.get("issues") == "1":
        qs = [d for d in qs if d.id in latest and latest[d.id].issues_total]
    return Response(dict(drawings=[S.drawing_summary(d, latest.get(d.id)) for d in qs]))


@api_view(["GET"])
def drawing_detail(request, pk):
    from . import ai as AI
    org = S.current_org()
    d = get_object_or_404(Drawing.objects.select_related("project").defer("geometry"), pk=pk, project__organization=org)
    # из геометрии (это могут быть мегабайты) берём только служебные поля — страница опрашивается часто
    g = Drawing.objects.filter(pk=d.pk).values(
        "geometry__space", "geometry__units", "geometry__truncated", "geometry__sheet_list", "geometry__bounds",
        "geometry__ai__extract__at", "geometry__ai__scene__at").first() or {}
    history = list(d.checks.all()[:30])
    check = None
    if request.GET.get("check"):
        check = next((c for c in history if str(c.id) == request.GET["check"]), None)
    check = check or (history[0] if history else None)
    return Response(dict(
        drawing=S.drawing_summary(d, check),
        project=dict(id=d.project_id, name=d.project.name, stage=d.project.get_stage_display(),
                     illustrative=S.is_illustrative(d.project)),
        check=dict(id=check.id, created_at=check.created_at, version=check.version, result=check.result,
                   compliance=check.compliance if check.elements_total else None, elements_ok=check.elements_ok,
                   elements_total=check.elements_total, issues=check.issues_total,
                   critical=check.issues_critical, error=check.error, note=check.note) if check else None,
        issues=[issue_row(i) for i in check.issues.all()] if check else [],
        history=[dict(id=c.id, created_at=c.created_at, version=c.version, issues=c.issues_total,
                      critical=c.issues_critical, compliance=c.compliance if c.elements_total else None,
                      result=c.result) for c in history],
        geometry_version=f"{d.file_mtime}-{check.id if check else 0}",
        has_geometry=bool(g.get("geometry__bounds")),
        sheets=g.get("geometry__sheet_list") or [],
        ai=dict(extracted=bool(g.get("geometry__ai__extract__at")), scene=bool(g.get("geometry__ai__scene__at")),
                available=AI.available(),
                version=f'{g.get("geometry__ai__extract__at") or 0}-{g.get("geometry__ai__scene__at") or 0}'),
        kind=d.kind, file_url=f"/api/drawings/{d.id}/file",
        meta=dict(space=g.get("geometry__space"), units=g.get("geometry__units"),
                  truncated=bool(g.get("geometry__truncated")), source=d.source),
    ))


@api_view(["GET"])
def drawing_geometry(request, pk):
    """Геометрия чертежа отдельно от данных проверки: её много, и опрашивать её раз в 3 секунды незачем."""
    org = S.current_org()
    d = get_object_or_404(Drawing.objects.defer("geometry"), pk=pk, project__organization=org)
    if d.kind == "pdf":
        # PDF: один лист за запрос — весь альбом может быть больше лимита ответа (4,5 МБ на Vercel)
        try:
            n = max(0, int(request.GET.get("sheet", 0)))
        except ValueError:
            n = 0
        row = Drawing.objects.filter(pk=d.pk).values(f"geometry__sheets__{n}").first() or {}
        resp = Response(row.get(f"geometry__sheets__{n}") or {})
    else:
        resp = Response(Drawing.objects.filter(pk=d.pk).values_list("geometry", flat=True).first() or {})
    resp["Cache-Control"] = "private, max-age=300"
    return resp


def _ai_view(d):
    """Состояние ИИ-анализа для страницы чертежа."""
    from . import ai
    state = (d.geometry or {}).get("ai") or {}
    ex, sc = state.get("extract"), state.get("scene")
    return dict(
        available=ai.available(), model=ai.MODEL,
        extract=dict(data=ex["data"], seconds=ex.get("seconds"), usage=ex.get("usage"), model=ex.get("model"),
                     pages_total=ex.get("pages_total"), pages_sent=ex.get("pages_sent"), at=ex.get("at"),
                     edited=ex.get("edited", False)) if ex else None,
        scene=dict(sc["scene"], seconds=sc.get("seconds"), usage=sc.get("usage"), model=sc.get("model"),
                   at=sc.get("at"), stale=bool(ex and sc.get("at", 0) < ex.get("at", 0))) if sc else None,
    )


@api_view(["GET", "POST", "PATCH"])
def drawing_ai(request, pk):
    """ИИ-анализ PDF: GET — состояние; POST {step: "extract"|"scene"} — запустить шаг;
    PATCH {elements: [...]} — исправить извлечённые данные вручную (после правки сверка перезапускается)."""
    from . import ai
    org = S.current_org()
    d = get_object_or_404(Drawing.objects.select_related("project"), pk=pk, project__organization=org)
    if request.method == "GET":
        return Response(_ai_view(d))
    if d.kind != "pdf":
        # DXF: ИИ строит 3D по компактной выжимке геометрии (оси, колонны, стены, марки) — файл не нужен
        if request.data.get("step") != "scene":
            return Response({"error": "для DXF ИИ строит только 3D-модель"}, status=status.HTTP_400_BAD_REQUEST)
        if not (d.geometry or {}).get("bounds"):
            return Response({"error": "чертёж ещё не прочитан"}, status=status.HTTP_400_BAD_REQUEST)
        site = d.project.site or {}
        last = d.latest_check()
        issues = [dict(element=i.element, title=i.title) for i in last.issues.all()] if last else []
        try:
            data = ai.dxf_summary(d.geometry, d.section, site.get("floors"), site.get("floor_height"))
            sc = ai.scene(data, issues)
        except ai.AIError as e:
            return Response({"error": str(e)}, status=status.HTTP_502_BAD_GATEWAY)
        d.geometry = dict(d.geometry, ai=dict(scene=sc, mtime=d.file_mtime, source="dxf"))
        d.save(update_fields=["geometry"])
        Activity.objects.create(organization=org, actor=S.current_profile(), project=d.project, target=d.name,
                                action="ИИ построил 3D-модель")
        return Response(_ai_view(d))
    folder = S.local_project_dir(d.project) if d.project.folder else None
    path = (S.settings.PROJECTS_DIR / d.path).resolve()
    if not d.path or S.settings.PROJECTS_DIR.resolve() not in path.parents or not path.exists():
        return Response({"error": "файл чертежа не найден"}, status=status.HTTP_404_NOT_FOUND)
    state = dict((d.geometry or {}).get("ai") or {})
    try:
        if request.method == "PATCH":
            if not state.get("extract"):
                return Response({"error": "сначала запустите ИИ-анализ"}, status=status.HTTP_400_BAD_REQUEST)
            rows = request.data.get("elements")
            if not isinstance(rows, list):
                return Response({"error": "нужен список elements"}, status=status.HTTP_400_BAD_REQUEST)
            ex = dict(state["extract"])
            ex["data"] = dict(ex["data"], elements=ai._clean_elements(rows))
            ex.update(edited=True, at=time.time())
            state["extract"] = ex
            reason = "Данные ИИ исправлены вручную"
        elif request.data.get("step") == "scene":
            if not state.get("extract"):
                return Response({"error": "сначала ИИ должен прочитать PDF"}, status=status.HTTP_400_BAD_REQUEST)
            last = d.latest_check()
            issues = [dict(element=i.element, title=i.title) for i in last.issues.all()] if last else []
            state["scene"] = ai.scene(state["extract"]["data"], issues)
            g = dict(d.geometry or {}, ai=state)
            d.geometry = g
            d.save(update_fields=["geometry"])
            Activity.objects.create(organization=org, actor=S.current_profile(), project=d.project, target=d.name,
                                    action="ИИ построил 3D-модель")
            return Response(_ai_view(d))
        else:
            state = dict(state, extract=ai.extract(path))
            state.pop("scene", None)  # старая 3D-модель относится к прошлым данным
            reason = "ИИ извлёк данные из PDF"
    except ai.AIError as e:
        return Response({"error": str(e)}, status=status.HTTP_502_BAD_GATEWAY)
    d.geometry = dict(d.geometry or {}, ai=state)
    d.save(update_fields=["geometry"])
    S.run_check(d, path, S.find_calc(folder) if folder else None, reason)
    d.refresh_from_db()
    return Response(_ai_view(d))


@xframe_options_sameorigin  # PDF показывается во фрейме на странице чертежа (тот же сайт)
def drawing_file(request, pk):
    """Исходный файл (PDF показывается в браузере, DWG/DXF — скачивается)."""
    from django.http import FileResponse, Http404
    from .auth import authenticate_request

    if not authenticate_request(request):
        from django.http import JsonResponse
        return JsonResponse({"error": "нужен вход"}, status=401)
    from django.http import HttpResponseRedirect, JsonResponse
    from . import storage
    org = S.current_org()
    d = get_object_or_404(Drawing, pk=pk, project__organization=org)
    if storage.cloud():
        url = storage.signed_download_url("drawings", d.path, filename=None if d.kind == "pdf" else Path(d.path).name)
        return JsonResponse({"url": url}) if request.GET.get("signed") else HttpResponseRedirect(url)
    path = (S.settings.PROJECTS_DIR / d.path).resolve()
    if not d.path or S.settings.PROJECTS_DIR not in path.parents or not path.exists():
        raise Http404("файл не найден")
    inline = path.suffix.lower() == ".pdf"
    return FileResponse(open(path, "rb"), as_attachment=not inline, filename=path.name,
                        content_type="application/pdf" if inline else None)


@api_view(["GET"])
def search(request):
    org = S.current_org()
    q = (request.GET.get("q") or "").strip()
    if len(q) < 2:
        return Response(dict(projects=[], drawings=[]))
    pr = org.projects.filter(Q(name__icontains=q) | Q(city__icontains=q))[:5]
    dr = Drawing.objects.filter(project__organization=org, name__icontains=q).select_related("project")[:5]
    return Response(dict(projects=[dict(id=p.id, name=p.name, city=p.city) for p in pr],
                         drawings=[dict(id=d.id, name=d.name, project=d.project.name) for d in dr]))


# ---------------------------------------------------------------- карта и участок

KYZYLORDA = [44.8488, 65.5092]


def map_project(p, latest):
    d = S.site_drawing(p)
    summary = S.project_summary(p, latest)
    return dict(id=p.id, name=p.name, city=p.city, status=summary["status"], is_demo=p.is_demo,
                critical=summary["critical"], site=p.site or {},
                drawing=dict(id=d.id, name=d.name) if d else None,
                drawings=[dict(id=x.id, name=x.name) for x in p.drawings.exclude(geometry={})],
                footprint=S.footprint(d.geometry) if d else None)


@api_view(["GET"])
def site_map(request):
    org = S.current_org()
    latest = S.latest_checks(org)
    return Response(dict(center=KYZYLORDA, projects=[map_project(p, latest) for p in org.projects.all()]))


@api_view(["PATCH"])
def project_site(request, pk):
    org = S.current_org()
    p = get_object_or_404(Project, pk=pk, organization=org)
    site = dict(p.site or {})
    data = request.data
    if "parcel" in data:
        parcel = data["parcel"] or []
        if parcel and (len(parcel) < 3 or not all(isinstance(q, (list, tuple)) and len(q) == 2 for q in parcel)):
            return Response({"error": "участок — минимум 3 точки [lng, lat]"}, status=status.HTTP_400_BAD_REQUEST)
        site["parcel"] = [[float(a), float(b)] for a, b in parcel]
    if "setback" in data:
        site["setback"] = max(0.0, min(50.0, float(data["setback"] or 0)))
    if "building" in data:
        b = data["building"] or {}
        site["building"] = dict(lng=float(b["lng"]), lat=float(b["lat"]), rotation=float(b.get("rotation", 0)) % 360) if b else {}
    if "drawing_id" in data:
        site["drawing_id"] = data["drawing_id"]
    if "floors" in data:
        site["floors"] = max(1, min(60, int(data["floors"] or 1)))
    if "floor_height" in data:
        site["floor_height"] = max(2.4, min(8.0, float(data["floor_height"] or 3)))
    p.site = site
    p.save(update_fields=["site"])
    return Response(map_project(p, S.latest_checks(org)))


@api_view(["GET"])
def osm_buildings(request):
    from . import osm
    try:
        s, w, n, e = (float(v) for v in request.GET["bbox"].split(","))
    except (KeyError, ValueError):
        return Response({"error": "bbox=юг,запад,север,восток"}, status=status.HTTP_400_BAD_REQUEST)
    try:
        return Response(osm.buildings(s, w, n, e))
    except osm.OverpassError as ex:
        return Response({"error": str(ex), "buildings": []}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


# ---------------------------------------------------------------- расхождения: статус и ответственный

@api_view(["GET", "PATCH"])
def issue_detail(request, pk):
    from .models import Issue, IssueEvent, Profile
    org = S.current_org()
    i = get_object_or_404(Issue.objects.select_related("check_run__drawing__project", "assignee"),
                          pk=pk, check_run__drawing__project__organization=org)
    if request.method == "PATCH":
        actor = S.current_profile()
        if "status" in request.data and request.data["status"] in dict(Issue.STATUSES) and request.data["status"] != i.status:
            IssueEvent.objects.create(issue=i, actor=actor, kind="status", value_from=i.status, value_to=request.data["status"])
            i.status = request.data["status"]
        if "assignee_id" in request.data:
            new = Profile.objects.filter(pk=request.data["assignee_id"], organization=org).first() if request.data["assignee_id"] else None
            if new != i.assignee:
                IssueEvent.objects.create(issue=i, actor=actor, kind="assign",
                                          value_from=i.assignee.full_name if i.assignee else "", value_to=new.full_name if new else "")
                i.assignee = new
        i.save()
        d = i.check_run.drawing
        Activity.objects.create(organization=org, actor=actor, project=d.project, target=f"{i.element} · {d.name}",
                                action="Обновлено расхождение")
    events = [dict(id=e.id, kind=e.kind, value_from=e.value_from, value_to=e.value_to, created_at=e.created_at,
                   actor=e.actor.full_name if e.actor else "") for e in i.events.select_related("actor")]
    return Response(dict(issue=issue_row(i), events=events))


# ---------------------------------------------------------------- команда и приглашения

def _open_issue_counts(org):
    """Открытые расхождения (последние проверки) по ответственным."""
    latest = S.latest_checks(org)
    counts = {}
    for c in latest.values():
        for i in c.issues.filter(status__in=("open", "in_progress")).exclude(assignee=None):
            counts[i.assignee_id] = counts.get(i.assignee_id, 0) + 1
    return counts


@api_view(["GET", "POST"])
def team(request):
    from .models import Invite, Profile
    org = S.current_org()
    me = S.current_profile()
    if request.method == "POST":
        name = (request.data.get("full_name") or "").strip()
        if not name:
            return Response({"error": "укажите имя"}, status=status.HTTP_400_BAD_REQUEST)
        p = Profile.objects.create(organization=org, full_name=name, email=(request.data.get("email") or "").strip(),
                                   position=request.data.get("position", ""), role=request.data.get("role", "engineer"))
        return Response({"id": p.id}, status=status.HTTP_201_CREATED)
    counts = _open_issue_counts(org)
    members = []
    for p in org.members.all().order_by("-role", "full_name"):
        last = Activity.objects.filter(actor=p).first()
        members.append(dict(id=p.id, full_name=p.full_name, initials=p.initials, email=p.email, position=p.position,
                            role=p.role, is_demo=p.is_demo, is_me=p.id == me.id, linked=bool(p.auth_id),
                            open_issues=counts.get(p.id, 0), actions=Activity.objects.filter(actor=p).count(),
                            last=dict(action=last.action, target=last.target, created_at=last.created_at) if last else None))
    unassigned = 0
    for c in S.latest_checks(org).values():
        unassigned += c.issues.filter(status__in=("open", "in_progress"), assignee=None).count()
    invites = [dict(id=v.id, email=v.email, full_name=v.full_name, role=v.role, status=v.status, error=v.error,
                    created_at=v.created_at) for v in Invite.objects.filter(organization=org)[:30]]
    from .auth import auth_enabled
    return Response(dict(members=members, invites=invites, unassigned=unassigned, activity=activity_rows(org, 15),
                         can_email=bool(auth_enabled() and S.settings.SUPABASE_SECRET_KEY)))


@api_view(["PATCH", "DELETE"])
def team_member(request, pk):
    from .models import Profile
    org = S.current_org()
    p = get_object_or_404(Profile, pk=pk, organization=org)
    if request.method == "DELETE":
        if p.id == S.current_profile().id:
            return Response({"error": "нельзя удалить себя"}, status=status.HTTP_400_BAD_REQUEST)
        p.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    for f in ("full_name", "email", "position", "phone"):
        if f in request.data:
            setattr(p, f, str(request.data[f]).strip())
    if request.data.get("role") in dict(Profile.ROLES):
        p.role = request.data["role"]
    p.save()
    return Response({"ok": True})


@api_view(["POST"])
def team_invite(request):
    """Приглашение по email: при настроенном Supabase — письмо через Admin API, иначе запись «ожидает» + ссылка."""
    import json as _json
    import urllib.request
    from .auth import auth_enabled
    from .models import Invite, Profile
    org = S.current_org()
    email = (request.data.get("email") or "").strip().lower()
    if "@" not in email:
        return Response({"error": "укажите email"}, status=status.HTTP_400_BAD_REQUEST)
    name = (request.data.get("full_name") or "").strip() or email.split("@")[0]
    role = request.data.get("role") if request.data.get("role") in dict(Profile.ROLES) else "engineer"
    inv = Invite.objects.create(organization=org, email=email, full_name=name, role=role, invited_by=S.current_profile())
    # профиль заранее: при первом входе с этой почтой пользователь привяжется к нему (см. current_profile)
    if not Profile.objects.filter(organization=org, email__iexact=email).exists():
        Profile.objects.create(organization=org, full_name=name, email=email, role=role)
    origin = request.data.get("origin") or "http://localhost:3000"
    key = S.settings.SUPABASE_SECRET_KEY
    if auth_enabled() and key:
        try:
            headers = {"apikey": key, "Content-Type": "application/json"}
            if key.startswith("eyJ"):  # старый service_role JWT передаётся ещё и как Bearer
                headers["Authorization"] = f"Bearer {key}"
            body = _json.dumps({"email": email, "data": {"full_name": name}}).encode()
            url = S.settings.SUPABASE_URL.rstrip("/") + "/auth/v1/invite?redirect_to=" + urllib.parse.quote(origin + "/dashboard")
            urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers, method="POST"), timeout=15)
            inv.status = "sent"
        except Exception as e:
            inv.error = f"Supabase не отправил приглашение: {e}"
        inv.save()
    return Response(dict(id=inv.id, status=inv.status, error=inv.error,
                         link=f"{origin}/signup?email={urllib.parse.quote(email)}"))


# ---------------------------------------------------------------- расчёты

@api_view(["GET"])
def calcs(request):
    org = S.current_org()
    latest = S.latest_checks(org)
    out = []
    for p in org.projects.all():
        info = S.calc_info(p)
        drawings = [d for d in p.drawings.filter(kind="dxf")]
        checks = [latest[d.id] for d in drawings if d.id in latest]
        out.append(dict(project=dict(id=p.id, name=p.name, is_demo=p.is_demo), calc=info,
                        drawings=[dict(id=d.id, name=d.name) for d in drawings],
                        issues=sum(c.issues_total for c in checks), critical=sum(c.issues_critical for c in checks),
                        checked=sum(1 for c in checks if c.elements_total)))
    return Response(dict(projects=out))


@api_view(["GET", "PUT"])
def calc_detail(request, pk):
    from . import checker
    org = S.current_org()
    p = get_object_or_404(Project, pk=pk, organization=org)
    calc = S.find_calc(S.local_project_dir(p)) if p.folder else None
    if request.method == "PUT":  # сопоставление столбцов
        mapping = {k: v for k, v in (request.data.get("mapping") or {}).items() if k in checker.FIELDS and v}
        p.calc_mapping = mapping
        p.save(update_fields=["calc_mapping"])
        S.recheck_project(p)
    if not calc:
        return Response(dict(project=dict(id=p.id, name=p.name), file=None))
    data = checker.calc_rows(calc, p.calc_mapping)
    headers, preview = checker.calc_headers(calc)
    # расхождения по элементам из последних проверок чертежей проекта
    latest = S.latest_checks(org)
    by_el = {}
    for d in p.drawings.filter(kind="dxf"):
        c = latest.get(d.id)
        if c:
            for i in c.issues.all():
                by_el.setdefault(checker.norm(i.element), []).append(
                    dict(drawing_id=d.id, drawing=d.name, number=i.number, title=i.title, level=i.level))
    rows = []
    for r in data["rows"]:
        a_s = round(r["n"] * math.pi * r["d"] ** 2 / 4 / 100, 2) if r["n"] and r["d"] else None  # см²
        rows.append(dict(r, a_s=a_s, issues=by_el.get(checker.norm(r["name"]), [])))
    return Response(dict(project=dict(id=p.id, name=p.name), file=calc.name, fmt=calc.suffix.lower().lstrip("."),
                         headers=headers, preview=preview, mapping=data["mapping"], saved_mapping=p.calc_mapping,
                         missing=data["missing"], fields=list(checker.FIELDS), rows=rows))


# ---------------------------------------------------------------- отчёты

@api_view(["GET", "POST"])
def reports_list(request):
    from . import reports
    from .models import Drawing as Dwg, Report
    org = S.current_org()
    if request.method == "POST":
        p = get_object_or_404(Project, pk=request.data.get("project_id"), organization=org)
        d = Dwg.objects.filter(pk=request.data.get("drawing_id"), project=p).first() if request.data.get("drawing_id") else None
        fmt = request.data.get("format", "pdf")
        r = reports.generate(p, d, fmt if fmt in ("pdf", "xlsx", "csv") else "pdf", request.data.get("lang", "ru"),
                             S.current_profile())
        Activity.objects.create(organization=org, actor=S.current_profile(), project=p,
                                target=Path(r.file).name, action="Сформирован отчёт")
        return Response(dict(id=r.id, url=f"/api/reports/{r.id}/file"), status=status.HTTP_201_CREATED)
    items = Report.objects.filter(organization=org).select_related("project", "drawing", "created_by")[:50]
    return Response(dict(reports=[dict(id=r.id, project=dict(id=r.project_id, name=r.project.name),
                                       drawing=dict(id=r.drawing_id, name=r.drawing.name) if r.drawing else None,
                                       fmt=r.fmt, lang=r.lang, issues=r.issues, created_at=r.created_at,
                                       author=r.created_by.full_name if r.created_by else "",
                                       name=Path(r.file).name, url=f"/api/reports/{r.id}/file") for r in items]))


@api_view(["GET"])
def report_preview(request):
    from . import reports
    from .models import Drawing as Dwg
    org = S.current_org()
    p = get_object_or_404(Project, pk=request.GET.get("project"), organization=org)
    d = Dwg.objects.filter(pk=request.GET.get("drawing"), project=p).first() if request.GET.get("drawing") else None
    data = reports.collect(p, d)
    return Response(dict(compliance=data["compliance"], ok=data["ok"], total=data["total"], levels=data["levels"],
                         notes=data["notes"], drawings=[dict(id=x.id, name=x.name) for x in p.drawings.filter(kind="dxf")],
                         issues=[dict(issue_row(r["issue"]), drawing=dict(id=r["drawing"].id, name=r["drawing"].name))
                                 for r in data["rows"]]))


def report_file(request, pk):
    from django.http import FileResponse, Http404, JsonResponse  # noqa: F811
    from .auth import authenticate_request
    from .models import Report
    if not authenticate_request(request):
        return JsonResponse({"error": "нужен вход"}, status=401)
    from django.http import HttpResponseRedirect
    from . import storage
    r = get_object_or_404(Report, pk=pk, organization=S.current_org())
    if storage.cloud():
        url = storage.signed_download_url("reports", r.file.split("/", 1)[-1], filename=Path(r.file).name)
        return JsonResponse({"url": url}) if request.GET.get("signed") else HttpResponseRedirect(url)
    path = (S.settings.MEDIA_ROOT / r.file).resolve()
    if S.settings.MEDIA_ROOT.resolve() not in path.parents or not path.exists():
        raise Http404("файл отчёта не найден")
    ctype = {"pdf": "application/pdf", "csv": "text/csv; charset=utf-8",
             "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}[r.fmt]
    return FileResponse(open(path, "rb"), as_attachment=True, filename=path.name, content_type=ctype)


# ---------------------------------------------------------------- прямая загрузка в Supabase Storage

UPLOAD_EXT = {"drawing": {".dxf", ".dwg", ".pdf"}, "calc": {".csv", ".xlsx", ".xls"}}


@api_view(["POST"])
def upload_sign(request):
    """Шаг 1: ссылка, по которой браузер сам загрузит файл в Storage (без лимита 4,5 МБ функций Vercel)."""
    from . import storage
    org = S.current_org()
    p = get_object_or_404(Project, pk=request.data.get("project_id"), organization=org)
    if not storage.cloud():
        return Response({"mode": "local"})
    kind, name = request.data.get("kind"), Path(str(request.data.get("filename") or "")).name
    ext = Path(name).suffix.lower()
    if kind not in UPLOAD_EXT or ext not in UPLOAD_EXT[kind]:
        return Response({"error": f"{name}: ожидается {', '.join(sorted(UPLOAD_EXT.get(kind, [])))}"}, status=status.HTTP_400_BAD_REQUEST)
    limit_mb = storage.MAX_UPLOAD // (1024 * 1024)
    if int(request.data.get("size") or 0) > storage.MAX_UPLOAD:
        return Response({"error": f"Файл больше {limit_mb} МБ — это лимит хранилища Supabase на один файл",
                         "limit_mb": limit_mb}, status=status.HTTP_400_BAD_REQUEST)
    S.project_dir(p)  # папка проекта (и имя папки) должны существовать
    target = f"calc{ext}" if kind == "calc" else name
    path = f"{p.folder}/{target}"
    try:
        url = storage.signed_upload_url("drawings", path)
    except storage.StorageError as e:
        if "not found" in str(e).lower() and not storage.bucket_exists("drawings"):
            storage.ensure_buckets()  # бакеты не созданы (не выполнена миграция storage) — создаём
            url = storage.signed_upload_url("drawings", path)
        else:
            return Response({"error": f"Хранилище недоступно: {e}"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response({"mode": "supabase", "upload_url": url, "path": path, "name": target, "limit_mb": limit_mb})


@api_view(["POST"])
def upload_complete(request):
    """Шаг 2: файл уже в Storage — забираем во временную папку и проверяем."""
    from . import storage
    org = S.current_org()
    p = get_object_or_404(Project, pk=request.data.get("project_id"), organization=org)
    name = Path(str(request.data.get("name") or "")).name
    if not name:
        return Response({"error": "не указан файл"}, status=status.HTTP_400_BAD_REQUEST)
    folder = S.project_dir(p)
    try:
        data = storage.download("drawings", f"{p.folder}/{name}")
    except storage.StorageError as e:
        return Response({"error": f"Хранилище недоступно: {e}"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    if data is None:
        return Response({"error": "файл не найден в хранилище — загрузка не завершилась"}, status=status.HTTP_400_BAD_REQUEST)
    if name.startswith("calc."):
        others = [n for n in S.CALC_NAMES if n != name]
        for other in others:
            (folder / other).unlink(missing_ok=True)
        storage.remove_project_files(p.folder, others)
    (folder / name).write_bytes(data)
    storage.align_mtime(p.folder, folder / name)
    checks = S.scan_project(p, folder, S.find_oda())
    return Response(dict(saved=[name], checks=[dict(id=c.id, drawing_id=c.drawing_id, issues=c.issues_total,
                                                    error=c.error or c.note) for c in checks]))

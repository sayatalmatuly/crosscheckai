"""JSON API для фронтенда на Next.js."""
from pathlib import Path

from django.db.models import Q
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


def issue_row(i):
    return dict(id=i.id, number=i.number, element=i.element, kind=i.kind, level=i.level, title=i.title,
                message=i.message, fix=i.fix, location=i.location, sheet=i.sheet,
                drawing_value=i.drawing_value, calc_value=i.calc_value, details=i.details, x=i.x, y=i.y)


def nav_counts(org, latest):
    return dict(checks_with_issues=sum(1 for c in latest.values() if c.issues_total),
                projects=Project.objects.filter(organization=org).count())


# ---------------------------------------------------------------- профиль

@api_view(["GET", "PATCH"])
def me(request):
    p = S.current_profile()
    org = p.organization
    if request.method == "PATCH":
        for f in ("full_name", "position", "email", "phone", "language", "theme", "density", "animations"):
            if f in request.data:
                setattr(p, f, request.data[f])
        p.save()
    latest = S.latest_checks(org)
    projects = [S.project_summary(pr, latest) for pr in org.projects.exclude(phase="done")]
    return Response(dict(
        profile=dict(id=p.id, full_name=p.full_name, initials=p.initials, position=p.position,
                     email=p.email, phone=p.phone, language=p.language, theme=p.theme,
                     density=p.density, animations=p.animations),
        organization=dict(id=org.id, name=org.name, specialization=org.specialization,
                          storage_used_gb=org.storage_used_gb, storage_total_gb=org.storage_total_gb),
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
    drawings = list(Drawing.objects.filter(project__organization=org).select_related("project"))

    checked = [d for d in drawings if d.id in latest]
    ok = sum(latest[d.id].elements_ok for d in checked)
    with_issues = sum(latest[d.id].elements_total - latest[d.id].elements_ok for d in checked)
    needs = sum(d.elements_expected for d in drawings if d.id not in latest)

    critical = []
    for d in checked:
        for i in latest[d.id].issues.filter(level="critical"):
            critical.append(dict(id=i.id, title=i.title, element=i.element, location=i.location,
                                 sheet=i.sheet, drawing_id=d.id, drawing=d.name, project=d.project.name))

    deadlines = sorted((p for p in active if p["deadline"] and p["deadline"] >= today),
                       key=lambda p: p["deadline"])[:4]
    return Response(dict(
        organization=org.name,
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
    warn = sum(x["status"] == "risk" or (x["status"] == "ok" and x["issues"] > 0) for x in projects)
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
              .select_related("drawing", "drawing__project").order_by("-created_at"))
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
        organization=org.name,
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
    return Response(dict(projects=[S.project_summary(p, latest) for p in qs], counts=counts))


@api_view(["GET"])
def project_detail(request, pk):
    org = S.current_org()
    p = get_object_or_404(Project, pk=pk, organization=org)
    latest = S.latest_checks(org)
    drawings = [S.drawing_summary(d, latest.get(d.id)) for d in p.drawings.select_related("project")]
    calc = S.find_calc(S.settings.PROJECTS_DIR / p.folder) if p.folder else None
    return Response(dict(project=S.project_summary(p, latest), drawings=drawings,
                         calc=calc.name if calc else None, activity=activity_rows(org, 8, p)))


@api_view(["POST"])
def project_upload(request, pk):
    """multipart: drawing (.dxf/.dwg) и/или calc (.csv/.xlsx) — сохраняем в папку проекта и сразу проверяем."""
    org = S.current_org()
    p = get_object_or_404(Project, pk=pk, organization=org)
    folder = S.project_dir(p)
    saved = []
    for field, allowed in (("calc", {".csv", ".xlsx"}), ("drawing", {".dxf", ".dwg"})):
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
        with open(folder / name, "wb") as out:
            for chunk in f.chunks():
                out.write(chunk)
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
    qs = Drawing.objects.filter(project__organization=org).select_related("project")
    if request.GET.get("q"):
        q = request.GET["q"]
        qs = qs.filter(Q(name__icontains=q) | Q(project__name__icontains=q))
    if request.GET.get("issues") == "1":
        qs = [d for d in qs if d.id in latest and latest[d.id].issues_total]
    return Response(dict(drawings=[S.drawing_summary(d, latest.get(d.id)) for d in qs]))


@api_view(["GET"])
def drawing_detail(request, pk):
    org = S.current_org()
    d = get_object_or_404(Drawing.objects.select_related("project"), pk=pk, project__organization=org)
    history = list(d.checks.all()[:30])
    check = None
    if request.GET.get("check"):
        check = next((c for c in history if str(c.id) == request.GET["check"]), None)
    check = check or (history[0] if history else None)
    return Response(dict(
        drawing=S.drawing_summary(d, check),
        project=dict(id=d.project_id, name=d.project.name, stage=d.project.get_stage_display()),
        check=dict(id=check.id, created_at=check.created_at, version=check.version, result=check.result,
                   compliance=check.compliance, elements_ok=check.elements_ok,
                   elements_total=check.elements_total, issues=check.issues_total,
                   critical=check.issues_critical, error=check.error) if check else None,
        issues=[issue_row(i) for i in check.issues.all()] if check else [],
        history=[dict(id=c.id, created_at=c.created_at, version=c.version, issues=c.issues_total,
                      critical=c.issues_critical, compliance=c.compliance, result=c.result) for c in history],
        geometry=d.geometry,
    ))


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

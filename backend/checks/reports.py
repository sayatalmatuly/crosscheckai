"""Отчёты по проекту или чертежу: PDF (reportlab), XLSX (openpyxl), CSV. На русском, казахском или английском.

Переводы фраз интерфейса (названия расхождений, статусы) берутся из словаря фронтенда
frontend/lib/i18n-dict.ts, чтобы отчёт говорил тем же языком, что и сайт.
"""
import csv
import io
import json
import math
from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.utils import timezone

from . import services as S
from .models import Report

L = {
    "title": {"ru": "Отчёт о проверке", "kk": "Тексеру есебі", "en": "Check report"},
    "project": {"ru": "Проект", "kk": "Жоба", "en": "Project"},
    "drawing": {"ru": "Чертёж", "kk": "Сызба", "en": "Drawing"},
    "all_drawings": {"ru": "все чертежи проекта", "kk": "жобаның барлық сызбасы", "en": "all project drawings"},
    "generated": {"ru": "Сформирован", "kk": "Құрылған күні", "en": "Generated"},
    "by": {"ru": "Автор", "kk": "Авторы", "en": "Author"},
    "summary": {"ru": "Сводка", "kk": "Қорытынды", "en": "Summary"},
    "compliance": {"ru": "Соответствие расчёту", "kk": "Есепке сәйкестік", "en": "Compliance with calculation"},
    "elements": {"ru": "Элементов без ошибок", "kk": "Қатесіз элементтер", "en": "Elements without errors"},
    "total": {"ru": "Всего расхождений", "kk": "Барлық сәйкессіздік", "en": "Total mismatches"},
    "critical": {"ru": "Критично", "kk": "Сыни", "en": "Critical"},
    "important": {"ru": "Важно", "kk": "Маңызды", "en": "Important"},
    "medium": {"ru": "Средне", "kk": "Орташа", "en": "Medium"},
    "issues": {"ru": "Расхождения", "kk": "Сәйкессіздіктер", "en": "Mismatches"},
    "plan": {"ru": "План с отметками расхождений", "kk": "Сәйкессіздік белгілері бар жоспар", "en": "Plan with mismatch markers"},
    "none": {"ru": "Расхождений нет", "kk": "Сәйкессіздік жоқ", "en": "No mismatches"},
    "col_n": {"ru": "№", "kk": "№", "en": "#"},
    "col_drawing": {"ru": "Чертёж", "kk": "Сызба", "en": "Drawing"},
    "col_el": {"ru": "Элемент", "kk": "Элемент", "en": "Element"},
    "col_type": {"ru": "Тип", "kk": "Түрі", "en": "Type"},
    "col_level": {"ru": "Уровень", "kk": "Деңгейі", "en": "Level"},
    "col_loc": {"ru": "Место", "kk": "Орны", "en": "Location"},
    "col_dwg": {"ru": "На чертеже", "kk": "Сызбада", "en": "On drawing"},
    "col_calc": {"ru": "В расчёте", "kk": "Есепте", "en": "In calculation"},
    "col_fix": {"ru": "Что исправить", "kk": "Нені түзету керек", "en": "What to fix"},
    "col_status": {"ru": "Статус", "kk": "Күйі", "en": "Status"},
    "col_who": {"ru": "Ответственный", "kk": "Жауапты", "en": "Assignee"},
    "nocalc": {"ru": "сверка не выполнялась (нет расчёта или подписей)", "kk": "салыстыру жүргізілмеді (есеп немесе жазбалар жоқ)",
               "en": "not checked (no calculation or labels)"},
    "open": {"ru": "Открыто", "kk": "Ашық", "en": "Open"},
    "in_progress": {"ru": "В работе", "kk": "Жұмыста", "en": "In progress"},
    "fixed": {"ru": "Исправлено", "kk": "Түзетілді", "en": "Fixed"},
    "accepted": {"ru": "Принято", "kk": "Қабылданды", "en": "Accepted"},
    "footer": {"ru": "CrossCheck AI — сверка чертежей с расчётом", "kk": "CrossCheck AI — сызбаларды есеппен салыстыру",
               "en": "CrossCheck AI — drawing vs calculation check"},
}


def l(key, lang):
    return L[key].get(lang) or L[key]["ru"]


@lru_cache(maxsize=1)
def _ui_dict():
    path = settings.BASE_DIR.parent / "frontend" / "lib" / "i18n-dict.ts"
    try:
        s = path.read_text(encoding="utf-8")
        return json.loads(s[s.index("= ") + 2: s.rindex(";")])
    except Exception:
        return {"kk": {}, "en": {}}


def tr(text, lang):
    """Перевод фраз с сервера (названия расхождений, «исправить армирование на …»)."""
    if lang == "ru" or not text:
        return text or ""
    d = _ui_dict().get(lang, {})
    if text in d:
        return d[text]
    for prefix in ("исправить армирование на", "исправить сечение на", "добавить на чертёж"):
        if text.startswith(prefix + " "):
            tpl = d.get(prefix + " {x}")
            if tpl:
                return tpl.replace("{x}", text[len(prefix) + 1:])
    if text.startswith("Ось "):
        return d.get("Ось", "Ось") + text[3:]
    return text


def collect(project, drawing=None):
    """Данные отчёта: последние проверки выбранных чертежей и их расхождения."""
    drawings = [drawing] if drawing else list(project.drawings.filter(kind="dxf").order_by("name"))
    rows, total_ok, total_el, notes = [], 0, 0, []
    for d in drawings:
        c = d.latest_check()
        if not c:
            continue
        if c.note or c.error:
            notes.append(d.name)
        total_ok += c.elements_ok
        total_el += c.elements_total
        for i in c.issues.select_related("assignee"):
            rows.append(dict(drawing=d, issue=i))
    levels = {k: sum(1 for r in rows if r["issue"].level == k) for k in ("critical", "important", "medium")}
    compliance = round(100 * total_ok / total_el, 1) if total_el else None
    return dict(drawings=drawings, rows=rows, levels=levels, compliance=compliance, ok=total_ok, total=total_el, notes=notes)


def _issue_cells(n, r, lang):
    i = r["issue"]
    return [n, r["drawing"].name, i.element, tr(i.title, lang), l(i.level, lang), tr(i.location, lang) or "—",
            i.drawing_value, i.calc_value, tr(i.fix, lang), l(i.status, lang), i.assignee.full_name if i.assignee else ""]


def _headers(lang):
    return [l(k, lang) for k in ("col_n", "col_drawing", "col_el", "col_type", "col_level", "col_loc", "col_dwg",
                                 "col_calc", "col_fix", "col_status", "col_who")]


# ---------------------------------------------------------------- форматы

def build_csv(data, lang):
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(_headers(lang))
    for n, r in enumerate(data["rows"], 1):
        w.writerow(_issue_cells(n, r, lang))
    return ("\ufeff" + buf.getvalue()).encode("utf-8")  # BOM — чтобы Excel открыл кириллицу


def build_xlsx(data, project, drawing, lang, author):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = l("summary", lang)[:31]
    bold = Font(bold=True)
    ws.append([l("title", lang)]); ws["A1"].font = Font(bold=True, size=14)
    ws.append([l("project", lang), project.name])
    ws.append([l("drawing", lang), drawing.name if drawing else l("all_drawings", lang)])
    ws.append([l("generated", lang), timezone.localtime().strftime("%d.%m.%Y %H:%M")])
    ws.append([l("by", lang), author])
    ws.append([])
    ws.append([l("compliance", lang), f"{data['compliance']}%" if data["compliance"] is not None else "—"])
    ws.append([l("elements", lang), f"{data['ok']} / {data['total']}"])
    ws.append([l("total", lang), len(data["rows"])])
    for k in ("critical", "important", "medium"):
        ws.append([l(k, lang), data["levels"][k]])
    for row in ws.iter_rows(min_row=2, max_col=1):
        for c in row:
            c.font = bold
    ws.column_dimensions["A"].width = 28; ws.column_dimensions["B"].width = 45

    ws2 = wb.create_sheet(l("issues", lang)[:31])
    ws2.append(_headers(lang))
    fill = PatternFill("solid", fgColor="E8EEF8")
    for c in ws2[1]:
        c.font = bold; c.fill = fill
    red = PatternFill("solid", fgColor="FDE2E1")
    for n, r in enumerate(data["rows"], 1):
        ws2.append(_issue_cells(n, r, lang))
        if r["issue"].level == "critical":
            ws2.cell(row=ws2.max_row, column=5).fill = red
    for col, w in zip("ABCDEFGHIJK", (5, 30, 10, 34, 12, 12, 18, 18, 34, 14, 22)):
        ws2.column_dimensions[col].width = w
    for row in ws2.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _font():
    """Шрифт с кириллицей и казахскими буквами (ә, ғ, қ, ң, ө, ұ, ү, һ, і)."""
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    if "CC" in pdfmetrics.getRegisteredFontNames():
        return "CC", "CC-Bold"
    own = Path(__file__).resolve().parent / "fonts"  # DejaVu Sans в репозитории — работает и на Vercel
    candidates = [(str(own / "DejaVuSans.ttf"), str(own / "DejaVuSans-Bold.ttf")),
                  ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
                  ("/Library/Fonts/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf"),
                  ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
                  ("C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/arialbd.ttf")]
    for reg, bold in candidates:
        if Path(reg).exists():
            pdfmetrics.registerFont(TTFont("CC", reg))
            pdfmetrics.registerFont(TTFont("CC-Bold", bold if Path(bold).exists() else reg))
            return "CC", "CC-Bold"
    return "Helvetica", "Helvetica-Bold"


def _plan(drawing, issues, width, height):
    """План чертежа векторно (линии по слоям) с пронумерованными маркерами расхождений."""
    from reportlab.graphics.shapes import Circle, Drawing as RLDrawing, Line, PolyLine, Rect, String
    from reportlab.lib import colors

    g = drawing.geometry or {}
    x0, y0, x1, y1 = g.get("bounds") or [0, 0, 1, 1]
    k = min(width / max(x1 - x0, 1e-9), height / max(y1 - y0, 1e-9))
    ox, oy = (width - (x1 - x0) * k) / 2, (height - (y1 - y0) * k) / 2
    X = lambda x: ox + (x - x0) * k
    Y = lambda y: oy + (y - y0) * k
    d = RLDrawing(width, height)
    d.add(Rect(0, 0, width, height, fillColor=colors.HexColor("#f8fafc"), strokeColor=colors.HexColor("#cbd5e1"), strokeWidth=0.5))
    grey = colors.HexColor("#334155")
    budget = 15000  # PDF не должен весить десятки мегабайт
    for x1_, y1_, x2_, y2_, layer in g.get("lines", [])[:budget]:
        axis = "ОС" in layer.upper() or "AXIS" in layer.upper()
        d.add(Line(X(x1_), Y(y1_), X(x2_), Y(y2_), strokeColor=colors.HexColor("#94a3b8") if axis else grey,
                   strokeWidth=0.25 if axis else 0.4, strokeDashArray=[3, 2] if axis else None))
    for p in g.get("polys", [])[:budget]:
        pts = []
        for px, py in p["points"] + ([p["points"][0]] if p.get("closed") else []):
            pts += [X(px), Y(py)]
        if len(pts) >= 4:
            d.add(PolyLine(pts, strokeColor=grey, strokeWidth=0.4))
    for cx, cy, r, _layer in g.get("circles", [])[:budget]:
        d.add(Circle(X(cx), Y(cy), max(r * k, 0.4), strokeColor=grey, strokeWidth=0.4, fillColor=None))
    font, bold = _font()
    for i in issues:
        if i.x is None or i.y is None:
            continue
        col = colors.HexColor("#ef4444") if i.level == "critical" else colors.HexColor("#3b82f6")
        d.add(Circle(X(i.x), Y(i.y), 7, fillColor=col, strokeColor=colors.white, strokeWidth=1))
        d.add(String(X(i.x), Y(i.y) - 3, str(i.number), fontName=bold, fontSize=7.5, fillColor=colors.white, textAnchor="middle"))
    return d


def build_pdf(data, project, drawing, lang, author):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    font, bold = _font()
    st = lambda size=9, b=False, color="#0f172a": ParagraphStyle("p", fontName=bold if b else font, fontSize=size,
                                                                  leading=size * 1.3, textColor=colors.HexColor(color))
    buf = io.BytesIO()
    page = landscape(A4)
    doc = SimpleDocTemplate(buf, pagesize=page, leftMargin=14 * mm, rightMargin=14 * mm, topMargin=12 * mm, bottomMargin=12 * mm,
                            title=f"{l('title', lang)} — {project.name}", author=author)

    def footer(canvas, _doc):
        canvas.setFont(font, 7.5)
        canvas.setFillColor(colors.HexColor("#64748b"))
        canvas.drawString(14 * mm, 7 * mm, l("footer", lang))
        canvas.drawRightString(page[0] - 14 * mm, 7 * mm, f"{project.name} · {_doc.page}")

    story = [Paragraph(l("title", lang), st(18, True)), Spacer(1, 3 * mm)]
    meta = [[l("project", lang), project.name], [l("drawing", lang), drawing.name if drawing else l("all_drawings", lang)],
            [l("generated", lang), timezone.localtime().strftime("%d.%m.%Y %H:%M")], [l("by", lang), author]]
    t = Table([[Paragraph(a, st(9, True, "#475569")), Paragraph(b, st(9))] for a, b in meta], colWidths=[45 * mm, 150 * mm])
    t.setStyle(TableStyle([("BOTTOMPADDING", (0, 0), (-1, -1), 2), ("TOPPADDING", (0, 0), (-1, -1), 1),
                           ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    t.hAlign = "LEFT"
    story += [t, Spacer(1, 5 * mm)]

    comp = f"{data['compliance']}%" if data["compliance"] is not None else "—"
    tiles = [(l("compliance", lang), comp, "#2563eb"), (l("elements", lang), f"{data['ok']} / {data['total']}", "#0f172a"),
             (l("critical", lang), str(data["levels"]["critical"]), "#dc2626"),
             (l("important", lang), str(data["levels"]["important"]), "#2563eb"), (l("medium", lang), str(data["levels"]["medium"]), "#64748b")]
    kt = Table([[Paragraph(v, st(18, True, c)) for _, v, c in tiles], [Paragraph(a, st(8, False, "#475569")) for a, _, _ in tiles]],
               colWidths=[53 * mm] * 5)
    kt.hAlign = "LEFT"
    kt.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                            ("INNERGRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#e2e8f0")),
                            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
                            ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    story += [kt, Spacer(1, 4 * mm)]
    if data["notes"]:
        story.append(Paragraph(", ".join(data["notes"]) + " — " + l("nocalc", lang), st(8, False, "#b45309")))
        story.append(Spacer(1, 3 * mm))

    plan_drawings = [drawing] if drawing else [d for d in data["drawings"] if d.geometry][:3]
    for d in plan_drawings:
        if not d.geometry:
            continue
        c = d.latest_check()
        story += [Paragraph(f"{l('plan', lang)} · {d.name}", st(11, True)), Spacer(1, 2 * mm),
                  _plan(d, list(c.issues.all()) if c else [], 265 * mm, 105 * mm), Spacer(1, 4 * mm)]

    story += [PageBreak(), Paragraph(l("issues", lang), st(13, True)), Spacer(1, 3 * mm)]
    if not data["rows"]:
        story.append(Paragraph(l("none", lang), st(10)))
    else:
        head = [Paragraph(h, st(7.5, True, "#334155")) for h in _headers(lang)]
        body = [[Paragraph(str(v), st(7.5)) for v in _issue_cells(n, r, lang)] for n, r in enumerate(data["rows"], 1)]
        widths = [8, 34, 14, 40, 16, 16, 22, 22, 46, 18, 26]
        tbl = Table([head] + body, colWidths=[w * mm for w in widths], repeatRows=1)
        style = [("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eef8")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                 ("INNERGRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#e2e8f0")),
                 ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1"))]
        for n, r in enumerate(data["rows"], 1):
            if r["issue"].level == "critical":
                style.append(("BACKGROUND", (4, n), (4, n), colors.HexColor("#fde2e1")))
        tbl.setStyle(TableStyle(style))
        story.append(tbl)
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


def generate(project, drawing, fmt, lang, profile):
    """Создаёт файл отчёта, сохраняет его в media/reports и запись Report."""
    lang = lang if lang in ("ru", "kk", "en") else "ru"
    data = collect(project, drawing)
    author = profile.full_name if profile else ""
    if fmt == "pdf":
        content = build_pdf(data, project, drawing, lang, author)
    elif fmt == "xlsx":
        content = build_xlsx(data, project, drawing, lang, author)
    else:
        fmt, content = "csv", build_csv(data, lang)
    folder = settings.MEDIA_ROOT / "reports"
    folder.mkdir(parents=True, exist_ok=True)
    stamp = timezone.localtime().strftime("%Y%m%d-%H%M%S-%f")[:-3]
    base = S.safe_folder_name(project.name)[:40]
    name = f"{base}{('_' + Path(drawing.name).stem[:30]) if drawing else ''}_{stamp}_{lang}.{fmt}"
    (folder / name).write_bytes(content)
    from . import storage
    if storage.cloud():
        storage.upload("reports", name, content)
    return Report.objects.create(organization=project.organization, project=project, drawing=drawing,
                                 created_by=profile, fmt=fmt, lang=lang, file=f"reports/{name}", issues=len(data["rows"]))

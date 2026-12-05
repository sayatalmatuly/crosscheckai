"""Демо-данные под дизайн: бюро «UrbanAxis», команда, несколько проектов с историей проверок,
плюс настоящий проект «ЖК Демо» с реальной проверкой DXF из projects/ЖК_Демо.

Проекты, созданные здесь (кроме ЖК Демо), помечены is_demo=True: у них нет файлов,
расхождения и история проверок сгенерированы для наглядности дашборда.
"""
import datetime
import math
import random
import tempfile
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from checks import services as S
from checks.checker import read_drawing
from checks.demo_plan import STEP, X_AXES, Y_AXES, make, write_drawing
from checks.models import Activity, Check, Drawing, Issue, Organization, Profile, Project

# (название, город, разделы, срок через N дней, фаза, [(чертёж, раздел, элементов, без ошибок, критичных)])
PROJECTS = [
    ("ЖК на пр. Абая", "Кызылорда", ["КЖ", "КМ", "ОВ", "ВК", "АР"], 16, "work",
     [("КЖ_Секция_Б.dwg", "КЖ", 64, 61, 0), ("КМ_Каркас_01.dwg", "КМ", 40, 39, 0),
      ("ОВ_План_2эт.dwg", "ОВ", 44, 42, 0)]),
    ("ЖК в мкр. Шугыла", "Кызылорда", ["КЖ", "КМ", "ЭОМ"], 10, "work",
     [("КЖ_Фундаменты.dwg", "КЖ", 120, 104, 0), ("КМ_Каркас.dwg", "КМ", 110, 95, 0),
      ("ОВ_Этаж_3.dwg", "ОВ", 118, 102, 0)]),
    ("Жилой дом, мкр. Акмешит", "Кызылорда", ["КЖ", "КМ"], 25, "review",
     [("КЖ_Плита_01.dwg", "КЖ", 62, 49, 2), ("КМ_Лестницы_01.dwg", "КМ", 60, 48, 1)]),
    ("Бизнес-центр на ул. Желтоксан", "Кызылорда", ["КЖ", "ОВ", "ВК", "АР"], 37, "work",
     [("КЖ_Каркас.dwg", "КЖ", 80, 76, 0), ("ОВ_План_3эт.dwg", "ОВ", 70, 66, 0),
      ("АР_Фасад.dwg", "АР", 73, 68, 0), ("ВК_Схемы.dwg", "ВК", 60, None, 0)]),
    ("Школа на 600 мест, мкр. Саулет", "Кызылорда", ["КЖ", "АР", "ОВ"], 12, "review",
     [("КЖ_Секция_А.dwg", "КЖ", 110, 96, 0), ("АР_Планы.dwg", "АР", 100, 88, 0)]),
    ("Поликлиника, ул. Айтеке би", "Кызылорда", ["КЖ", "КМ", "ЭОМ"], -20, "done",
     [("КЖ_Каркас_П.dwg", "КЖ", 90, 90, 0)]),
]

# Свободные участки в Кызылорде: незастроенная территория стройплощадки в новом микрорайоне
# (landuse=construction в OpenStreetMap, проверено по спутниковому снимку Esri). Центр участка lat, lng.
# Первый — для «ЖК Демо (Кызылорда)», остальные — по порядку PROJECTS. Привязка демо-проектов
# к этим точкам условная: названия придуманы, участки выбраны только как реально свободная земля.
SITES = [(44.827109, 65.483368), (44.828036, 65.484720), (44.827945, 65.482187), (44.826769, 65.481807),
         (44.825593, 65.482567), (44.825593, 65.484847), (44.827040, 65.485607)]
PARCEL = (46.0, 36.0)  # размер участка, м
DEMO_NAME = "ЖК Демо (Кызылорда)"

TEMPLATES = {
    "critical": [
        ("Несоответствие сечения колонны", "section", "К", "400 × 400 мм", "500 × 500 мм",
         "сечение 400×400 на чертеже, по расчёту 500×500", "исправить сечение на 500×500",
         {"drawing": {"b": 400, "h": 400}, "calc": {"b": 500, "h": 500}}),
        ("Несоответствие толщины стены", "section", "Ст", "200 мм", "250 мм",
         "толщина стены 200 на чертеже, по расчёту 250", "исправить толщину стены на 250", {}),
        ("Различие в армировании колонны", "rebar", "К", "4Ø16", "4Ø20",
         "армирование 4Ø16 на чертеже, по расчёту 4Ø20 (недоармирование)", "исправить армирование на 4Ø20",
         {"drawing": {"b": 400, "h": 400, "n": 4, "d": 16}, "calc": {"b": 400, "h": 400, "n": 4, "d": 20}}),
    ],
    "important": [
        ("Различие в армировании плиты", "rebar", "П", "Ø12 шаг 200", "Ø14 шаг 200",
         "армирование плиты Ø12 шаг 200 на чертеже, по расчёту Ø14 шаг 200", "исправить армирование на Ø14 шаг 200", {}),
        ("Отклонение отметки уровня", "level", "Пл", "+3.300", "+3.250",
         "отметка +3.300 на чертеже, по расчёту +3.250", "привести отметку к +3.250", {}),
        ("Различие в армировании балки", "rebar", "Б", "5Ø22", "4Ø22",
         "армирование 5Ø22 на чертеже, по расчёту 4Ø22 (перерасход)", "исправить армирование на 4Ø22",
         {"drawing": {"b": 300, "h": 600, "n": 5, "d": 22}, "calc": {"b": 300, "h": 600, "n": 4, "d": 22}}),
    ],
    "medium": [
        ("Различие в спецификации", "spec", "Спец", "42 шт.", "44 шт.",
         "количество в спецификации 42, по расчёту 44", "обновить спецификацию", {}),
    ],
}

TEAM = [("Арсен Абдирасил", "Инженер-проектировщик", "arsen@crosscheck.kz", "+7 707 123 45 67", True, "engineer"),
        ("Тимур Иманов", "ГИП", "", "", False, "gip"),
        ("Марат Сарсенов", "Инженер ОВ", "", "", False, "engineer"),
        ("Данияр Кудебаев", "Инженер-конструктор", "", "", False, "engineer")]


def site_for(lat, lng):
    """Прямоугольный участок PARCEL вокруг точки, здание — в центре участка."""
    w, h = PARCEL
    dlat = h / 2 / 110540
    dlng = w / 2 / (111320 * math.cos(math.radians(lat)))
    parcel = [[lng - dlng, lat - dlat], [lng + dlng, lat - dlat], [lng + dlng, lat + dlat], [lng - dlng, lat + dlat]]
    return dict(parcel=[[round(a, 7), round(b, 7)] for a, b in parcel], setback=3.0,
                building=dict(lng=lng, lat=lat, rotation=0.0))


class Command(BaseCommand):
    help = "Заполняет базу демо-данными под дизайн и проверяет projects/ЖК_Демо"

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="удалить все данные перед заполнением")

    def handle(self, *args, **o):
        if Organization.objects.exists() and not o["reset"]:
            raise CommandError("База уже заполнена. Чтобы пересоздать демо-данные: seed_demo --reset")
        rnd = random.Random(42)
        with transaction.atomic():
            if o["reset"]:
                for m in (Activity, Issue, Check, Drawing, Project, Profile, Organization):
                    m.objects.all().delete()
            org = Organization.objects.create(name="Проектное бюро «UrbanAxis»",
                                              specialization="Проектирование · BIM · Конструкции")
            team = [Profile.objects.create(organization=org, full_name=n, position=p, email=e, phone=ph,
                                           is_current=cur, role=role, is_demo=True) for n, p, e, ph, cur, role in TEAM]
            geometry = self.template_geometry()
            now = timezone.now()
            today = timezone.localdate()
            for idx, (name, city, sections, days, phase, drawings) in enumerate(PROJECTS):
                project = Project.objects.create(
                    organization=org, name=name, city=city, sections=sections, phase=phase, is_demo=True,
                    deadline=today + datetime.timedelta(days=days), created_at=now - datetime.timedelta(days=60 - idx),
                    site=site_for(*SITES[idx + 1]))
                for k, (dname, section, total, ok, crit) in enumerate(drawings, 1):
                    d = Drawing.objects.create(project=project, name=dname, section=section,
                                               sheet=f"{section}-{rnd.randint(1, 15):02d}", elements_expected=total,
                                               geometry=geometry if section == "КЖ" else {},
                                               version_major=1, version_minor=rnd.randint(0, 4),
                                               updated_at=now - datetime.timedelta(hours=rnd.randint(2, 70)))
                    if ok is not None:
                        self.history(d, total, ok, crit, rnd, now)
            self.activity(org, team, now)

        # настоящий проект: файлы в projects/ЖК_Демо и реальная проверка
        folder = settings.PROJECTS_DIR / "ЖК_Демо"
        if not any(folder.glob("*.dxf")):
            make(folder)
        S.scan_all(S.find_oda())
        demo = Project.objects.filter(folder="ЖК_Демо").first()
        if demo:
            demo.name, demo.city, demo.sections, demo.phase = DEMO_NAME, "Кызылорда", ["КЖ"], "review"
            demo.deadline = timezone.localdate() + datetime.timedelta(days=15)
            demo.site = site_for(*SITES[0])
            demo.save()
        self.stdout.write(self.style.SUCCESS(
            f"Готово: проектов {Project.objects.count()}, чертежей {Drawing.objects.count()}, "
            f"проверок {Check.objects.count()}, расхождений в последних проверках "
            f"{sum(c.issues_total for c in S.latest_checks(org).values())}"))

    def template_geometry(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write_drawing(Path(tmp) / "plan.dxf", fixed=True, title="ПЛАН НА ОТМ. +3.300")
            _, geo = read_drawing(path)
        # подписи элементов на демо-чертежах не нужны: они от другого проекта
        geo["texts"] = [t for t in geo["texts"] if t[4] != "ПОДПИСИ"]
        return geo

    def history(self, d, total, ok, crit, rnd, now):
        """Несколько проверок за 30 дней: расхождений становится меньше; подробности — у последней."""
        bad = total - ok
        days = sorted(rnd.sample(range(1, 30), 6), reverse=True)
        for n, back in enumerate(days):
            share = 1 + 1.6 * (len(days) - n) / len(days)
            b = min(total, round(bad * share))
            Check.objects.create(drawing=d, version=f"v1.{n}", elements_total=total, elements_ok=total - b,
                                 issues_total=b, issues_critical=min(b, crit + (1 if n < 3 and b > 3 else 0)),
                                 created_at=now - datetime.timedelta(days=back, hours=rnd.randint(0, 8)))
        last = Check.objects.create(drawing=d, version=d.version, elements_total=total, elements_ok=ok,
                                    issues_total=bad, issues_critical=crit,
                                    created_at=d.updated_at)
        levels = ["critical"] * crit + [rnd.choice(["important", "important", "medium"]) for _ in range(bad - crit)]
        issues = []
        for num, level in enumerate(levels, 1):
            title, kind, prefix, dv, cv, msg, fix, details = rnd.choice(TEMPLATES[level])
            xi, yi = rnd.randrange(len(X_AXES)), rnd.randrange(len(Y_AXES))
            geo = bool(d.geometry)
            issues.append(Issue(
                check_run=last, number=num, element=f"{prefix}-{rnd.randint(1, 24)}", kind=kind, level=level,
                title=title, message=msg, fix=fix, location=f"Ось {X_AXES[xi]}/{Y_AXES[yi]}", sheet=d.sheet,
                drawing_value=dv, calc_value=cv, details=details,
                x=xi * STEP if geo else None, y=yi * STEP if geo else None))
        Issue.objects.bulk_create(issues)

    def activity(self, org, team, now):
        me, gip, ov, kr = team
        rows = [
            (gip, "Завершил проверку КЖ", "КЖ_Секция_Б.dwg", "ЖК на пр. Абая", 35),
            (ov, "Обновил чертёж ОВ", "ОВ_Этаж_3.dwg", "ЖК в мкр. Шугыла", 80),
            (kr, "Добавил замечания", "КМ_Лестницы_01.dwg", "Жилой дом, мкр. Акмешит", 120),
            (me, "Добавлен комментарий", "", "ЖК на пр. Абая", 150),
            (me, "Загружен чертёж", "КЖ_Секция_Б.dwg", "ЖК на пр. Абая", 200),
        ]
        for actor, action, target, pname, minutes in rows:
            Activity.objects.create(organization=org, actor=actor, action=action, target=target,
                                    project=Project.objects.get(name=pname),
                                    created_at=now - datetime.timedelta(minutes=minutes))

"""Демо-проекты на реальных чертежах спорткомплекса в с. Байкенже (Жанакорганский р-н, Кызылординская обл.).

Чертежи берутся из локальной папки «Спорткомплекс» (только чтение): DWG конвертируются здесь же
через LibreDWG/ODA в DXF, чтобы в облаке (где конвертера нет) они открывались сразу. В проект
кладутся только DXF и PDF; при STORAGE=supabase они загружаются в Supabase Storage.
Сами чертежи в git не попадают. Повторный запуск безопасен: существующие файлы не перезаливаются.

    python manage.py seed_sport_demo --source ../Спорткомплекс
    python manage.py seed_sport_demo --source ../Спорткомплекс --remove   # убрать демо-проекты
"""
import datetime
import shutil
import subprocess
import tempfile
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from checks import reports as R
from checks import services as S
from checks import storage
from checks.models import Activity, Check, Issue, IssueEvent, Profile, Project, Report

# ВНИМАНИЕ: расхождения ниже — ИЛЛЮСТРАЦИЯ работы системы, а не результат проверки этих чертежей.
# Настоящая сверка требует расчёта и подписей элементов («К-3 400x400 4Ø20»), которых в чертежах нет.
# Каждое такое расхождение помечено details.illustrative = True, и сайт показывает метку «демо-пример».
TEAM = [("Айгерим Жумабекова", "Главный инженер проекта", "gip"),
        ("Ерлан Сапаров", "Инженер-архитектор", "engineer"),
        ("Динара Касымова", "Инженер слаботочных систем", "engineer"),
        ("Нурлан Абдиев", "Инженер-технолог", "engineer")]

# Для каждого чертежа — расхождения с номером версии, в которой их «нашли» и в которой «исправили».
# (уровень, вид, элемент, заголовок, на чертеже, в спецификации/норме, исправление, ось X, ось Y, найдено, закрыто, исполнитель)
ISSUES = {
    "АР_План_спортзала.dxf": [
        ("critical", "dimension", "Д-1", "Ширина дверного проёма эвакуационного выхода", "900 мм", "1200 мм",
         "увеличить проём Д-1 до 1200 мм", "1", "Б", 0, None, 1),
        ("critical", "level", "Пол спортзала", "Отметка чистого пола не совпадает с ведомостью", "−0,060", "±0,000",
         "привести отметку пола к ±0,000", "5", "В", 0, 2, 1),
        ("important", "dimension", "ОК-1", "Высота оконного блока", "1800 мм", "2100 мм",
         "заменить ОК-1 на блок 1500×2100", "3", "А", 0, 1, 1),
        ("important", "dimension", "Оси 2–3", "Шаг осей не совпадает с разбивочным планом", "6150 мм", "6000 мм",
         "исправить размер между осями 2–3", "2", "Г", 0, 1, 1),
        ("medium", "missing", "Пом. 12", "Нет экспликации помещения", "—", "Тренерская, 14,2 м²",
         "добавить помещение в экспликацию", "9", "Д", 1, None, 1),
        ("medium", "missing", "Стена по оси 7", "Нет привязки стены к оси", "—", "привязка 200 мм",
         "проставить привязку к оси 7", "7", "Б", 0, 2, 1),
    ],
    "ГП_Генплан.dxf": [
        ("critical", "distance", "Здание", "Отступ здания от границы участка меньше нормы", "2,8 м", "≥ 3,0 м",
         "сместить пятно застройки на 0,2 м", "14", "К", 0, 1, 0),
        ("important", "missing", "Пожарный проезд", "Нет отметки покрытия проезда", "—", "отметка по ПОС",
         "указать отметки проезда", "13", "А", 0, 2, 1),
        ("medium", "dimension", "Парковка", "Размер машино-места", "2,3 × 5,0 м", "2,5 × 5,3 м",
         "увеличить машино-места до 2,5 × 5,3 м", "1", "К", 1, 2, 1),
    ],
    "ТХ_Технология.dxf": [
        ("important", "mismatch", "Поз. 4", "Марка оборудования в плане не совпадает со спецификацией", "Т-4.1", "Т-4.2",
         "исправить марку в плане", "4", "В", 0, 1, 3),
        ("important", "missing", "Поз. 7", "Нет подвода воды к оборудованию", "—", "Ø20 ХВС",
         "согласовать с разделом ВК", "7", "Д", 0, 2, 3),
        ("medium", "dimension", "Поз. 2", "Расстояние до стены меньше требуемого", "350 мм", "≥ 500 мм",
         "сместить оборудование", "2", "Б", 0, 1, 3),
        ("medium", "mismatch", "Спецификация", "Количество не совпадает с планом", "6 шт", "5 шт",
         "проверить количество поз. 9", "9", "Е", 1, None, 3),
    ],
    "ПС_Пожарная_сигнализация.dxf": [
        ("critical", "missing", "ИПР 513-10", "Нет ручного извещателя у эвакуационного выхода", "—", "1 шт у выхода",
         "установить ИПР у выхода по оси 1/А", "1", "А", 0, None, 2),
        ("important", "mismatch", "ИП 212-141", "Количество дымовых извещателей: план и спецификация", "46 шт", "50 шт",
         "дорисовать 4 извещателя в зале", "6", "В", 0, 1, 2),
        ("important", "mismatch", "Янтарь 12", "Количество оповещателей", "9 шт", "11 шт",
         "добавить оповещатели в коридоре", "10", "Д", 0, 1, 2),
        ("medium", "mismatch", "КПСнг(А)-FRLS 2х2х0,5", "Длина кабеля в спецификации", "580 м", "620 м",
         "пересчитать длину трассы", "4", "Г", 0, 2, 2),
        ("medium", "missing", "РИП-12", "Нет маркировки резервного источника на плане", "—", "РИП-12 (исп. 03)",
         "подписать РИП-12 на плане", "11", "Ж", 1, None, 2),
    ],
}
VERSIONS = [(12, "v1.0"), (6, "v1.1"), (1, "v1.2")]  # дней назад, версия
COMMENTS = {"in_progress": "Взял в работу, исправлю в следующей версии", "fixed": "Исправлено, проверьте",
            "accepted": "Проверено, принимаю"}

CITY = "Кызылординская обл."
# (название проекта, папка, разделы, [(исходный файл в «Спорткомплекс», имя в проекте)])
PROJECTS = [
    ("Спорткомплекс, с. Байкенже — АР и ГП (демо)", "Спорткомплекс_Байкенже_АР_ГП", ["АР", "ГП", "КЖ"], [
        ("2.АР/Прежние ревизии/спортзал план 22.11.dwg", "АР_План_спортзала.dxf"),
        ("1.ГП/ГП спорткомплекс Байкенже 01122026.dwg", "ГП_Генплан.dxf"),
        ("3.КЖ/КЖ 02-12-26.pdf", "КЖ_Конструкции.pdf"),
    ]),
    ("Спорткомплекс, с. Байкенже — инженерные системы (демо)", "Спорткомплекс_Байкенже_ТХ_ПС", ["ТХ", "ПС"], [
        ("5.ТХ/ТХ.dwg", "ТХ_Технология.dxf"),
        ("16.ПС/ПС.dwg", "ПС_Пожарная_сигнализация.dxf"),
    ]),
]


class Command(BaseCommand):
    help = "Демо-проекты на реальных чертежах спорткомплекса (DWG → DXF локально, загрузка в Storage в облаке)"

    def add_arguments(self, parser):
        parser.add_argument("--source", required=True, help="папка «Спорткомплекс» с исходными чертежами")
        parser.add_argument("--remove", action="store_true", help="удалить эти демо-проекты и их файлы")

    def handle(self, *args, **o):
        if o["remove"]:
            return self._remove()
        src = Path(o["source"]).expanduser().resolve()
        if not src.is_dir():
            raise CommandError(f"нет папки {src}")
        conv = S.find_oda()
        org = S.current_org()
        for name, folder, sections, files in PROJECTS:
            p, created = Project.objects.get_or_create(
                folder=folder, defaults=dict(organization=org, name=name, city=CITY, sections=sections, stage="Р", phase="review"))
            d = S.project_dir(p)
            remote = {x["name"] for x in storage.list_prefix("drawings", folder)} if storage.cloud() else set()
            for rel, target in files:
                dst = d / target
                if dst.exists() or target in remote:
                    continue
                f = src / rel
                if not f.exists():
                    self.stderr.write(f"  нет файла {rel} — пропущен")
                    continue
                if f.suffix.lower() == ".dwg" and dst.suffix.lower() == ".dxf":
                    if not conv:
                        raise CommandError("нужен конвертер DWG → DXF: brew install libredwg")
                    self._convert(conv, f, dst)
                else:
                    shutil.copyfile(f, dst)
                size = dst.stat().st_size
                if storage.cloud():
                    if size > storage.MAX_UPLOAD:
                        self.stderr.write(f"  {target}: {size / 1e6:.1f} МБ больше лимита хранилища — пропущен")
                        dst.unlink()
                        continue
                    storage.save_project_file(folder, dst)
                self.stdout.write(f"  {target}: {size / 1e6:.1f} МБ")
            local = S.local_project_dir(p, force_sync=True)
            for dr in p.drawings.all():  # время файла = время в Storage (иначе в облаке лишняя перепроверка)
                f = S.settings.PROJECTS_DIR / dr.path
                if f.exists() and abs(dr.file_mtime - f.stat().st_mtime) > 0.01 and dr.checks.filter(
                        issues__details__illustrative=True).exists():
                    dr.file_mtime = f.stat().st_mtime
                    dr.save(update_fields=["file_mtime"])
            checks = S.scan_project(p, local, conv)
            for dr in p.drawings.all():  # раздел по марке в имени файла (ГП_, ТХ_, ПС_ …)
                sec = S.section_of(Path(dr.path).name)
                if dr.section != sec:
                    dr.section = sec
                    dr.save(update_fields=["section"])
            team = self._team(org)
            history = sum(self._history(dr, team) for dr in p.drawings.filter(kind="dxf"))
            if history or not p.reports.exists():
                self._reports(p, team[0])
            self.stdout.write(f"{'создан' if created else 'обновлён'}: {name} — чертежей {p.drawings.count()}, "
                              f"проверок {len(checks)}, демо-история: {history} черт.")

    # ---------------------------------------------------------------- демо-история (иллюстрация)

    def _team(self, org):
        out = []
        for name, position, role in TEAM:
            p = Profile.objects.filter(organization=org, full_name=name, is_demo=True).first()
            if p is None:
                p = Profile.objects.create(organization=org, full_name=name, position=position, role=role, is_demo=True)
            out.append(p)
        return out

    def _xy(self, geometry, ax, ay):
        axes = geometry.get("axes") or {}
        xs, ys = dict(axes.get("x") or []), dict(axes.get("y") or [])
        b = geometry.get("bounds") or [0, 0, 1, 1]
        x = xs.get(ax, (b[0] + b[2]) / 2)
        y = ys.get(ay, (b[1] + b[3]) / 2)
        return x, y, (f"Ось {ax}/{ay}" if ax in xs and ay in ys else "")

    def _history(self, drawing, team):
        """v1.0 → v1.1 → v1.2 с иллюстративными расхождениями. Возвращает 1, если история создана."""
        name = Path(drawing.path).name
        plan = ISSUES.get(name)
        if not plan or drawing.checks.filter(issues__details__illustrative=True).exists():
            return 0
        now = timezone.now()
        total = 40 + 4 * len(plan)
        with transaction.atomic():
            drawing.checks.all().delete()  # настоящая проверка была «без сверки» — заменяем иллюстрацией
            prev = {}
            for vi, (days, version) in enumerate(VERSIONS):
                at = now - datetime.timedelta(days=days, hours=3 - vi)
                active = [(n, row) for n, row in enumerate(plan, 1) if row[9] <= vi and (row[10] is None or row[10] > vi)]
                crit = sum(1 for _, r in active if r[0] == "critical")
                c = Check.objects.create(drawing=drawing, created_at=at, version=version, elements_total=total,
                                         elements_ok=total - len(active), issues_total=len(active), issues_critical=crit)
                for number, (lvl, kind, el, title, dv, cv, fix, ax, ay, found, closed, who) in active:
                    x, y, loc = self._xy(drawing.geometry or {}, ax, ay)
                    last = vi == len(VERSIONS) - 1
                    # статус: в последней версии — в работе/открыто; в прошлых — по ходу работы
                    status = ("open" if lvl == "critical" else "in_progress") if last else "open"
                    i = Issue.objects.create(
                        check_run=c, number=number, element=el, kind=kind, level=lvl, title=title,
                        message=f"{title}: на чертеже {dv}, требуется {cv}", fix=fix, location=loc, sheet=drawing.sheet,
                        drawing_value=dv, calc_value=cv, x=x, y=y, status=status, assignee=team[who],
                        details={"illustrative": True})
                    key = (el, kind)
                    for e in prev.get(key, []):  # история переживает повторные проверки
                        e.issue = i
                        e.save(update_fields=["issue"])
                    if key not in prev:
                        ev = [IssueEvent.objects.create(issue=i, actor=team[0], kind="assign", value_to=team[who].full_name,
                                                        created_at=at + datetime.timedelta(minutes=20))]
                        prev[key] = ev
                    if last and status == "in_progress":
                        prev[key].append(IssueEvent.objects.create(issue=i, actor=team[who], kind="status", value_from="open",
                                                                   value_to="in_progress", created_at=at + datetime.timedelta(hours=1)))
                        prev[key].append(IssueEvent.objects.create(issue=i, actor=team[who], kind="comment",
                                                                   value_to=COMMENTS["in_progress"], created_at=at + datetime.timedelta(hours=1, minutes=2)))
                # закрытые в этой версии: в последней проверке, где они были, — «исправлено» → «принято»
                for n, row in enumerate(plan, 1):
                    if row[10] == vi:
                        old = Issue.objects.filter(check_run__drawing=drawing, element=row[2], kind=row[1]).order_by("-check_run__created_at").first()
                        if old:
                            old.status = "accepted"
                            old.save(update_fields=["status"])
                            IssueEvent.objects.create(issue=old, actor=team[row[11]], kind="status", value_from="open", value_to="fixed", created_at=at - datetime.timedelta(hours=5))
                            IssueEvent.objects.create(issue=old, actor=team[row[11]], kind="comment", value_to=COMMENTS["fixed"], created_at=at - datetime.timedelta(hours=5, minutes=-1))
                            IssueEvent.objects.create(issue=old, actor=team[0], kind="status", value_from="fixed", value_to="accepted", created_at=at - datetime.timedelta(hours=2))
                Activity.objects.create(organization=drawing.project.organization, actor=team[0],
                                        action=f"Проверка завершена · расхождений: {len(active)}", target=drawing.name,
                                        project=drawing.project, created_at=at)
            drawing.version_major, drawing.version_minor, drawing.updated_at = 1, 2, at
            drawing.save(update_fields=["version_major", "version_minor", "updated_at"])
        return 1

    def _reports(self, project, author):
        """Пара отчётов по проекту (PDF на русском, XLSX на казахском)."""
        if project.reports.count() >= 2:
            return
        for fmt, lang in (("pdf", "ru"), ("xlsx", "kk")):
            try:
                r = R.generate(project, None, fmt, lang, author)
                if isinstance(r, Report):
                    pass
            except Exception as e:
                self.stderr.write(f"  отчёт {fmt}: {e}")

    def _convert(self, conv, src, dst):
        kind, exe = conv
        with tempfile.TemporaryDirectory() as tmp:
            tmp_in = Path(tmp) / "in.dwg"
            shutil.copyfile(src, tmp_in)  # исходник не трогаем
            if kind == "libredwg":
                cmd = [exe, "-y", "-o", str(Path(tmp) / "out.dxf"), str(tmp_in)]
            else:
                raise CommandError("для демо нужен LibreDWG (dwg2dxf)")
            subprocess.run(cmd, capture_output=True, timeout=600)
            out = Path(tmp) / "out.dxf"
            if not out.exists() or out.stat().st_size == 0:
                raise CommandError(f"не удалось сконвертировать {src.name}")
            shutil.move(str(out), dst)

    def _remove(self):
        for name, folder, _, files in PROJECTS:
            p = Project.objects.filter(folder=folder).first()
            if storage.cloud():
                storage.remove("drawings", [f"{folder}/{x['name']}" for x in storage.list_prefix("drawings", folder)])
                if p:
                    storage.remove("reports", [r.file.split("/", 1)[-1] for r in p.reports.all()])
            if p:
                shutil.rmtree(S.project_dir(p), ignore_errors=True)
                p.delete()
                self.stdout.write(f"удалён: {name}")

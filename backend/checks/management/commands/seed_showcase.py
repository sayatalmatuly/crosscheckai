"""Демо-витрина: три придуманных проекта в Кызылорде с настоящей проверкой.

Чертежи (КЖ + АР) и расчёт генерируются (checks/demo_buildings.py), загружаются как обычные файлы
(в облаке — в Supabase Storage) и проверяются настоящей сверкой. Версии v1.0 → v1.1 → v1.2:
часть заложенных ошибок «исправляют», команда назначает ответственных, меняет статусы, оставляет
комментарии; в конце — пара отчётов. Повторный запуск ничего не дублирует.

    python manage.py seed_showcase            # создать (пропускает уже созданные проекты)
    python manage.py seed_showcase --reset    # пересоздать демо-проекты
    python manage.py seed_showcase --remove   # удалить демо-проекты
    python manage.py seed_showcase --pdf      # добавить в демо-проекты PDF-выпуск листа КЖ (проверка PDF)
"""
import datetime
import os

from django.core.management.base import BaseCommand
from django.utils import timezone

from checks import demo_buildings as B
from checks import reports as R
from checks import services as S
from checks import storage
from checks.management.commands.seed_demo import SITES, site_for
from checks.models import Activity, Check, Issue, IssueEvent, Profile, Project

TEAM = [("Айгерим Жумабекова", "Главный инженер проекта", "gip"),
        ("Ерлан Сапаров", "Инженер-конструктор", "engineer"),
        ("Динара Касымова", "Инженер-конструктор", "engineer"),
        ("Нурлан Абдиев", "Архитектор", "engineer")]
SAY = {
    "take": "Взял в работу, исправлю в следующей версии",
    "fixed": "Исправлено, проверьте",
    "accepted": "Проверено, принимаю",
    "remind": "Срок сдачи близко — прошу исправить до выпуска",
}


class Command(BaseCommand):
    help = "Три демо-проекта в Кызылорде с придуманными чертежами и настоящей сверкой (v1.0 → v1.2)"

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="пересоздать демо-проекты")
        parser.add_argument("--remove", action="store_true", help="удалить демо-проекты")
        parser.add_argument("--pdf", action="store_true",
                            help="добавить PDF-выпуск листа КЖ (с неверно подписанным размером) и проверить его")

    def handle(self, *args, **o):
        org = S.current_org()
        team = self._team(org)
        for spec in B.BUILDINGS:
            p = Project.objects.filter(folder=spec["folder"]).first()
            if p and (o["reset"] or o["remove"]):
                S.delete_project(p, team[0])
                p = None
                self.stdout.write(f"удалён: {spec['name']}")
            if o["remove"]:
                continue
            if p and p.drawings.filter(checks__version="v1.2").exists():
                self.stdout.write(f"уже есть: {spec['name']}")
            else:
                if p:
                    S.delete_project(p, team[0])  # недостроенный прошлый запуск
                p = self._build(org, team, spec)
            if o["pdf"]:
                self._pdf(p, spec)

    def _pdf(self, p, spec):
        """PDF-выпуск последней версии листа КЖ: та же сверка с расчётом + проверка размеров по построению."""
        name = "КЖ_План_колонн_и_балок_выпуск.pdf"
        d = S.project_dir(p)
        remote = {x["name"] for x in storage.list_prefix("drawings", p.folder)} if storage.cloud() else set()
        if name in remote or (d / name).exists() and p.drawings.filter(path__endswith=name).exists():
            self.stdout.write(f"  PDF уже есть: {p.name}")
            return
        v = spec["versions"][-1]
        xs, _ = B.grid(spec)
        wrong = {("x", 1): int(round(xs[2] - xs[1])) + 300}  # подпись на 300 мм больше построения
        B.write_kzh_pdf(spec, d / name, v["errors"], v["extras"], dim_errors=wrong)
        self._put(p, d / name, timezone.now())
        checks = S.scan_project(p, S.local_project_dir(p, force_sync=True), None)
        pdf = p.drawings.filter(path__endswith=name).first()
        c = pdf.latest_check() if pdf else None
        self.stdout.write(f"  PDF: {p.name} — расхождений {c.issues_total if c else '—'} (проверок {len(checks)})")

    # ----------------------------------------------------------------

    def _team(self, org):
        out = []
        for name, position, role in TEAM:
            p = Profile.objects.filter(organization=org, full_name=name, is_demo=True).first()
            if p is None:
                p = Profile.objects.create(organization=org, full_name=name, position=position, role=role, is_demo=True)
            out.append(p)
        return out

    def _ev(self, issue, actor, kind, at, value_to="", value_from=""):
        IssueEvent.objects.create(issue=issue, actor=actor, kind=kind, value_from=value_from, value_to=value_to, created_at=at)

    def _put(self, p, path, at):
        """Файл проекта: время файла = время версии; в облаке — загрузка в Storage."""
        ts = at.timestamp()
        os.utime(path, (ts, ts))
        storage.save_project_file(p.folder, path)  # в облаке выравнивает время по Storage

    def _build(self, org, team, spec):
        now = timezone.now()
        idx = spec["site_index"]
        site = site_for(*SITES[idx])
        site.update(floors=spec["floors"], floor_height=spec["floor_height"])
        first = now - datetime.timedelta(days=spec["versions"][0]["days"] + 3)
        p = Project.objects.create(organization=org, name=spec["name"], city=spec["city"], sections=spec["sections"],
                                   stage="Р", phase=spec["phase"], folder=spec["folder"], site=site, created_at=first,
                                   deadline=timezone.localdate() + datetime.timedelta(days=spec["deadline_days"]))
        Activity.objects.create(organization=org, actor=team[0], action="Создан проект", target=p.name, project=p, created_at=first)
        d = S.project_dir(p)
        kzh, ar = d / "КЖ_План_колонн_и_балок.dxf", d / "АР_План_этажа.dxf"
        gip, kr1, kr2, arch = team
        engineers = [kr1, kr2]
        fixed_prev = []
        for vi, v in enumerate(spec["versions"]):
            at = now - datetime.timedelta(days=v["days"], hours=4 - vi)
            if vi == 0:
                self._put(p, B.write_calc(spec, d, spec["calc"]), at - datetime.timedelta(hours=1))
                self._put(p, B.write_ar(spec, ar), at - datetime.timedelta(minutes=40))
            self._put(p, B.write_kzh(spec, kzh, v["errors"], v["extras"]), at)
            mark = timezone.now()
            S.scan_project(p, S.local_project_dir(p, force_sync=True), None)
            # история «во времени»: проверка и записи ленты — в момент версии
            Check.objects.filter(drawing__project=p, created_at__gte=mark).update(created_at=at)
            Activity.objects.filter(project=p, created_at__gte=mark).update(created_at=at)
            p.drawings.update(updated_at=at)
            kd = p.drawings.get(path__endswith=kzh.name)
            check = kd.checks.order_by("-created_at").first()
            # принято: то, что исправили к этой версии
            for old in fixed_prev:
                old.status = "accepted"
                old.save(update_fields=["status"])
                self._ev(old, gip, "status", at + datetime.timedelta(hours=2), "accepted", "fixed")
                self._ev(old, gip, "comment", at + datetime.timedelta(hours=2, minutes=1), SAY["accepted"])
            fixed_prev = []
            last = vi == len(spec["versions"]) - 1
            for n, i in enumerate(check.issues.all()):
                if not i.assignee:  # новое расхождение: ГИП назначает конструктора
                    who = engineers[int("".join(ch for ch in i.element if ch.isdigit()) or 0) % 2]  # один элемент — один исполнитель
                    i.assignee = who
                    i.save(update_fields=["assignee"])
                    self._ev(i, gip, "assign", at + datetime.timedelta(minutes=30), who.full_name)
                who = i.assignee
                if i.element in v["fix"]:
                    if i.status == "open":
                        self._ev(i, who, "status", at + datetime.timedelta(hours=3), "in_progress", "open")
                        self._ev(i, who, "comment", at + datetime.timedelta(hours=3, minutes=1), SAY["take"])
                    self._ev(i, who, "status", at + datetime.timedelta(days=1), "fixed", "in_progress")
                    self._ev(i, who, "comment", at + datetime.timedelta(days=1, minutes=1), SAY["fixed"])
                    i.status = "fixed"
                    i.save(update_fields=["status"])
                    fixed_prev.append(i)
                elif last and i.status == "open":
                    if i.level == "critical":
                        self._ev(i, gip, "comment", at + datetime.timedelta(hours=1), SAY["remind"])
                    else:
                        self._ev(i, who, "status", at + datetime.timedelta(hours=2), "in_progress", "open")
                        self._ev(i, who, "comment", at + datetime.timedelta(hours=2, minutes=1), SAY["take"])
                        i.status = "in_progress"
                        i.save(update_fields=["status"])
        for fmt, lang in (("pdf", "ru"), ("xlsx", "kk")):
            try:
                r = R.generate(p, None, fmt, lang, gip)
                r.created_at = now - datetime.timedelta(hours=1)
                r.save(update_fields=["created_at"])
            except Exception as e:
                self.stderr.write(f"  отчёт {fmt}: {e}")
        latest = {c.drawing_id: c for c in Check.objects.filter(drawing__project=p).order_by("created_at")}
        found = [(c.version, c.issues_total) for c in Check.objects.filter(drawing__path__endswith=kzh.name, drawing__project=p).order_by("created_at")]
        self.stdout.write(f"создан: {p.name} — КЖ по версиям (версия, расхождений): {found}; проверок {len(latest)} черт.")
        return p

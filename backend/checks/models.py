from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower
from django.utils import timezone


class Organization(models.Model):
    name = models.CharField("бюро", max_length=200)
    specialization = models.CharField(max_length=200, blank=True)  # «Проектирование · BIM · Конструкции»
    show_name = models.BooleanField(default=True)  # показывать название бюро в интерфейсе

    @property
    def label(self):
        """Название для шапок и приветствий: пусто, если скрыто или не задано."""
        return self.name.strip() if self.show_name else ""

    def __str__(self):
        return self.name


class Profile(models.Model):
    THEMES = [("dark", "Тёмная"), ("light", "Светлая")]
    DENSITY = [("comfortable", "Комфортная"), ("compact", "Компактная")]
    ROLES = [("gip", "ГИП"), ("engineer", "Инженер"), ("viewer", "Наблюдатель")]

    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="members")
    full_name = models.CharField(max_length=200)
    position = models.CharField(max_length=200, blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=50, blank=True)
    language = models.CharField(max_length=10, default="ru")
    theme = models.CharField(max_length=10, choices=THEMES, default="dark")
    density = models.CharField(max_length=20, choices=DENSITY, default="comfortable")
    animations = models.BooleanField(default=True)
    is_current = models.BooleanField(default=False)  # демо-режим без входа: «текущий пользователь»
    auth_id = models.CharField(max_length=64, blank=True, db_index=True)  # id пользователя Supabase (sub)
    role = models.CharField(max_length=20, choices=ROLES, default="engineer")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=False)  # участник из seed_demo, не реальный человек
    # Логин для входа вместо почты: хранится в нижнем регистре, уникален без учёта регистра (пустой — не задан)
    username = models.CharField(max_length=30, blank=True, default="")

    class Meta:
        constraints = [models.UniqueConstraint(Lower("username"), condition=~Q(username=""),
                                               name="checks_profile_username_ci_unique")]

    @property
    def initials(self):
        parts = self.full_name.split()
        return "".join(p[0] for p in parts[:2]).upper()

    def __str__(self):
        return self.full_name


class Project(models.Model):
    PHASES = [("work", "В работе"), ("review", "На проверке"), ("done", "Завершён")]
    STAGES = [("П", "Проект"), ("Р", "Рабочая документация")]

    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="projects")
    name = models.CharField(max_length=200)
    city = models.CharField(max_length=100, blank=True)
    sections = models.JSONField(default=list)  # ["КЖ", "КМ", "ОВ"]
    stage = models.CharField(max_length=2, choices=STAGES, default="П")
    phase = models.CharField(max_length=10, choices=PHASES, default="work")
    deadline = models.DateField(null=True, blank=True)
    folder = models.CharField(max_length=255, blank=True)  # подпапка в projects/, за которой следит watch
    is_demo = models.BooleanField(default=False)  # заполнен seed_demo, без реальных файлов
    # Сопоставление столбцов расчёта: {"element": "Марка", "b": "B, мм", ...} для нестандартных выгрузок
    calc_mapping = models.JSONField(default=dict, blank=True)
    # Участок на карте: {"parcel": [[lng, lat], ...], "setback": м, "floors": n, "floor_height": м,
    #                    "building": {"lng": .., "lat": .., "rotation": градусы}, "drawing_id": id}
    site = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["created_at"]

    def __str__(self):
        return self.name


class Drawing(models.Model):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="drawings")
    name = models.CharField(max_length=255)  # имя файла, как его видит инженер
    section = models.CharField(max_length=10, default="КЖ")
    sheet = models.CharField(max_length=50, blank=True)  # ссылка на лист, напр. «КЖ-1»
    path = models.CharField(max_length=500, blank=True)  # путь к DXF/PDF относительно PROJECTS_DIR
    kind = models.CharField(max_length=10, default="dxf")  # dxf (чертёж, в т.ч. из DWG) или pdf (документ)
    source = models.CharField(max_length=500, blank=True)  # исходный файл (например, .dwg), если отличается
    version_major = models.PositiveIntegerField(default=1)
    version_minor = models.PositiveIntegerField(default=0)
    file_mtime = models.FloatField(default=0)
    calc_mtime = models.FloatField(default=0)
    geometry = models.JSONField(default=dict, blank=True)
    elements_expected = models.PositiveIntegerField(default=0)  # для ещё не проверенных
    updated_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-updated_at"]

    @property
    def version(self):
        return f"v{self.version_major}.{self.version_minor}"

    def latest_check(self):
        return self.checks.order_by("-created_at").first()

    def __str__(self):
        return self.name


class Check(models.Model):
    drawing = models.ForeignKey(Drawing, on_delete=models.CASCADE, related_name="checks")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    version = models.CharField(max_length=20, default="v1.0")
    elements_total = models.PositiveIntegerField(default=0)
    elements_ok = models.PositiveIntegerField(default=0)
    issues_total = models.PositiveIntegerField(default=0)
    issues_critical = models.PositiveIntegerField(default=0)
    error = models.TextField(blank=True)  # файл не прочитан
    note = models.TextField(blank=True)  # чертёж открыт, но сверка не выполнена (нет расчёта, нет подписей)

    class Meta:
        ordering = ["-created_at"]

    @property
    def compliance(self):
        return round(100 * self.elements_ok / self.elements_total, 1) if self.elements_total else 100.0

    @property
    def result(self):
        if self.error:
            return "convert" if self.error.startswith("Конвертация DWG") else "error"
        if self.note and not self.issues_total:
            # чертёж проверен сам по себе (размеры, марки, оси) и ошибок нет — «Ошибки не найдены»;
            # «Без сверки» остаётся для случаев, когда проверить не удалось (например, расчёт не прочитан)
            if self.note.startswith(("Чертёж открыт без сверки", "На чертеже не найдено подписей", "Чертёж раздела")):
                return "clean"
            return "nocheck"
        if self.issues_critical:
            return "critical"
        return "warning" if self.issues_total else "ok"


class Issue(models.Model):
    LEVELS = [("critical", "Критично"), ("important", "Важно"), ("medium", "Средне")]
    STATUSES = [("open", "Открыто"), ("in_progress", "В работе"), ("fixed", "Исправлено"), ("accepted", "Принято")]

    check_run = models.ForeignKey(Check, on_delete=models.CASCADE, related_name="issues")
    number = models.PositiveIntegerField()
    element = models.CharField(max_length=50)
    kind = models.CharField(max_length=30)
    level = models.CharField(max_length=10, choices=LEVELS)
    title = models.CharField(max_length=200)
    message = models.TextField()
    fix = models.TextField(blank=True)
    location = models.CharField(max_length=50, blank=True)
    sheet = models.CharField(max_length=50, blank=True)
    drawing_value = models.CharField(max_length=100, blank=True)
    calc_value = models.CharField(max_length=100, blank=True)
    details = models.JSONField(default=dict, blank=True)
    x = models.FloatField(null=True, blank=True)
    y = models.FloatField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUSES, default="open")
    assignee = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="assigned_issues")

    class Meta:
        ordering = ["number"]


class IssueEvent(models.Model):
    """История расхождения: смена статуса, назначение ответственного. Переживает повторные проверки."""
    issue = models.ForeignKey(Issue, on_delete=models.CASCADE, related_name="events")
    actor = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL)
    kind = models.CharField(max_length=20)  # status | assign
    value_from = models.CharField(max_length=200, blank=True)
    value_to = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["created_at"]


class Report(models.Model):
    """Сформированный отчёт (файл в backend/media/reports/)."""
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="reports")
    project = models.ForeignKey("Project", on_delete=models.CASCADE, related_name="reports")
    drawing = models.ForeignKey("Drawing", null=True, blank=True, on_delete=models.SET_NULL)
    created_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL)
    fmt = models.CharField(max_length=10)  # pdf | xlsx | csv
    lang = models.CharField(max_length=5, default="ru")
    file = models.CharField(max_length=500)
    issues = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]


class Invite(models.Model):
    """Приглашение в бюро по email: через Supabase Admin API или ссылкой, пока Supabase не настроен."""
    STATUSES = [("pending", "Ожидает"), ("sent", "Отправлено"), ("accepted", "Принято")]
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="invites")
    email = models.EmailField()
    full_name = models.CharField(max_length=200, blank=True)
    role = models.CharField(max_length=20, default="engineer")
    status = models.CharField(max_length=20, choices=STATUSES, default="pending")
    error = models.TextField(blank=True)
    invited_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]


class Activity(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="activity")
    actor = models.ForeignKey(Profile, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=200)  # «Загружен чертёж», «Проверка завершена»
    target = models.CharField(max_length=255, blank=True)
    project = models.ForeignKey(Project, null=True, blank=True, on_delete=models.CASCADE)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]


class AuthThrottle(models.Model):
    """Попытки входа/проверок логина — ограничение частоты (в базе: на Vercel память у экземпляров своя)."""
    key = models.CharField(max_length=200, db_index=True)
    at = models.DateTimeField(default=timezone.now, db_index=True)

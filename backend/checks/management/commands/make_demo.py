from django.conf import settings
from django.core.management.base import BaseCommand

from checks.demo_plan import ERRORS, make


class Command(BaseCommand):
    help = "Тестовый чертёж и расчёт в projects/ЖК_Демо (по умолчанию с 4 ошибками; --fixed — без ошибок)"

    def add_arguments(self, parser):
        parser.add_argument("--fixed", action="store_true", help="исправленный чертёж")
        parser.add_argument("--out", default=None, help="папка проекта (по умолчанию projects/ЖК_Демо)")

    def handle(self, *args, **o):
        out = o["out"] or settings.PROJECTS_DIR / "ЖК_Демо"
        path = make(out, o["fixed"])
        self.stdout.write(f"Создано: {path} и calc.csv · "
                          + ("без ошибок" if o["fixed"] else f"заложено ошибок: {len(ERRORS)}"))

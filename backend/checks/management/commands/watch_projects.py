import time

from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from checks import services as S


class Command(BaseCommand):
    help = "Следит за папкой projects/ и проверяет каждый сохранённый чертёж"

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="один проход и выход")
        parser.add_argument("--interval", type=float, default=2.0)

    def handle(self, *args, **o):
        oda = S.find_oda()
        self.stdout.write(f"Слежу за {settings.PROJECTS_DIR} · ODA File Converter: "
                          f"{oda or 'не найден (DWG не конвертируются)'}")
        seen = None
        while True:
            try:
                stamp = S.snapshot()
                if stamp != seen:
                    time.sleep(0.5)  # даём программе дописать файл
                    done = S.scan_all(oda)
                    seen = S.snapshot()
                    for c in done:
                        self.stdout.write(f"{timezone.localtime():%H:%M:%S} {c.drawing.project.name}/"
                                          f"{c.drawing.name}: расхождений {c.issues_total}"
                                          + (f" · {c.error}" if c.error else ""))
            except Exception as e:
                self.stderr.write(f"ошибка: {e}")
            if o["once"]:
                break
            time.sleep(o["interval"])

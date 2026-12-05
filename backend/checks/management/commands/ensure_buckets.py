from django.core.management.base import BaseCommand

from checks import storage


class Command(BaseCommand):
    help = "Создаёт приватные бакеты Supabase Storage: drawings, reports, cache"

    def handle(self, *args, **o):
        for name, state in storage.ensure_buckets().items():
            self.stdout.write(f"{name}: {state}")

from django.core.management.base import BaseCommand

from biglietteria.jobs import run_maintenance


class Command(BaseCommand):
    help = 'Expire unpaid orders, retry Wallet passes and fiscal titles (also run by the scheduler).'

    def handle(self, *args, **options):
        self.stdout.write(str(run_maintenance()))

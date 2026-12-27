from django.core.management.base import BaseCommand

from comunicazione import servizi


class Command(BaseCommand):
    help = "Accoda i promemoria dovuti e fa un giro della coda delle notifiche (WhatsApp, push, email)."

    def handle(self, *args, **options):
        accodati = servizi.accoda_promemoria()
        fatte = servizi.processa_coda()
        self.stdout.write(f"invia_notifiche: promemoria accodati={accodati} notifiche processate={fatte}")

import signal
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from biglietteria.outbox import process_outbox


class Command(BaseCommand):
    help = 'Send the queued emails (tickets). With --loop keeps running and polls the queue.'

    def add_arguments(self, parser):
        parser.add_argument('--loop', action='store_true', help='Keep running')
        parser.add_argument('--interval', type=float, default=10.0, help='Seconds between polls in --loop mode')
        parser.add_argument('--batch', type=int, default=25, help="Emails per round (capped by the rate limit)")

    def handle(self, *args, **options):
        self._stop = False
        if options['loop']:
            for sig in (signal.SIGINT, signal.SIGTERM):
                try:
                    signal.signal(sig, self._request_stop)
                except (ValueError, OSError):
                    pass
        while True:
            if options['loop']:
                # Long-running process: drop broken or stale DB connections between rounds
                close_old_connections()
            counts = process_outbox(batch=options['batch'])
            if counts or not options['loop']:
                self.stdout.write(f'outbox: {counts or "nothing to send"}')
            if not options['loop'] or self._stop:
                break
            if not counts.get('sent') or sum(counts.values()) < options['batch']:
                # Queue drained: wait. Otherwise go straight to the next batch.
                slept = 0.0
                while slept < options['interval'] and not self._stop:
                    time.sleep(0.5)
                    slept += 0.5
            if self._stop:
                break

    def _request_stop(self, *args):
        self._stop = True

#!/bin/sh
# Entrypoint del container GetInvolved (prodotto ELEFIX).
#
# - Con argomenti li esegue e basta: ELEFIX lancia così il migrate one-shot
#   degli aggiornamenti (`containers.run(command=["python", "manage.py",
#   "migrate", "--noinput"])`), che deve uscire.
# - Senza argomenti avvia gunicorn e, a parte, il processo dei job pianificati
#   (`manage.py run_scheduler`, uno solo per container). Su SIGTERM (standby,
#   ricreazione, aggiornamento) li ferma entrambi in modo pulito.
#
# Le migrazioni non partono da qui: le esegue ELEFIX (hook `migrate`).
set -e

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

PORT="${PORT:-8000}"
WEB_CONCURRENCY="${WEB_CONCURRENCY:-3}"
GUNICORN_THREADS="${GUNICORN_THREADS:-4}"
GUNICORN_TIMEOUT="${GUNICORN_TIMEOUT:-60}"
# Log di accesso con l'IP vero del visitatore (intestazione di Cloudflare,
# vedi RealClientIpMiddleware) prima dell'IP del proxy (%(h)s).
REAL_IP_HEADER_LC=$(printf '%s' "${REAL_IP_HEADER:-CF-Connecting-IP}" | tr 'A-Z' 'a-z')
case "$REAL_IP_HEADER_LC" in
  off|0|none|no) ACCESS_LOG_FORMAT='%(h)s %(l)s %(u)s %(t)s "%(r)s" %(s)s %(b)s "%(f)s" "%(a)s" %(L)ss' ;;
  *) ACCESS_LOG_FORMAT="%({${REAL_IP_HEADER_LC}}i)s via %(h)s %(t)s \"%(r)s\" %(s)s %(b)s \"%(f)s\" \"%(a)s\" %(L)ss" ;;
esac

SCHED_PID=""
if [ "${SCHEDULER_ENABLED:-1}" != "0" ]; then
  python manage.py run_scheduler &
  SCHED_PID=$!
fi

gunicorn backend.wsgi:application \
  --bind "0.0.0.0:${PORT}" \
  --workers "${WEB_CONCURRENCY}" \
  --threads "${GUNICORN_THREADS}" \
  --worker-class gthread \
  --timeout "${GUNICORN_TIMEOUT}" \
  --graceful-timeout 8 \
  --access-logfile - \
  --access-logformat "${ACCESS_LOG_FORMAT}" \
  --error-logfile - &
WEB_PID=$!

term() {
  kill -TERM "$WEB_PID" 2>/dev/null || true
  if [ -n "$SCHED_PID" ]; then
    kill -TERM "$SCHED_PID" 2>/dev/null || true
  fi
}
trap term TERM INT

set +e
wait "$WEB_PID"
STATUS=$?
# Un segnale interrompe `wait` prima che gunicorn abbia finito: aspettalo.
while kill -0 "$WEB_PID" 2>/dev/null; do
  wait "$WEB_PID"
  STATUS=$?
done

if [ -n "$SCHED_PID" ]; then
  kill -TERM "$SCHED_PID" 2>/dev/null
  wait "$SCHED_PID" 2>/dev/null
fi
exit "$STATUS"

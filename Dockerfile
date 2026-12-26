# syntax=docker/dockerfile:1.6
#
# GetInvolved come prodotto ELEFIX: un solo container, una sola origine.
#   /            sito pubblico (client, Vite)
#   /gestione/   pannello organizzatore (admin, Vite, base /gestione/)
#   /api/        API Django REST, /admin/ admin Django, /media/ upload
#   /api/health  healthcheck usato da ELEFIX
# Django (gunicorn + WhiteNoise) serve tutto; i job pianificati girano in un
# processo a parte lanciato dall'entrypoint. Dettagli: docs/ELEFIX.md.
#
# Ordine pensato per la cache (guida ELEFIX §3.3): dipendenze prima dei
# sorgenti, APP_VERSION in fondo, COPY --chown invece di chown -R.

# ─── 1. Build dei due frontend ───────────────────────────────────────────────
FROM node:22-alpine AS web-build
WORKDIR /src

COPY admin/package.json admin/package-lock.json admin/
COPY client/package.json client/package-lock.json client/
RUN --mount=type=cache,target=/root/.npm cd admin && npm ci --no-audit --no-fund
RUN --mount=type=cache,target=/root/.npm cd client && npm ci --no-audit --no-fund

COPY shared/ shared/
COPY admin/ admin/
COPY client/ client/
# Nessun VITE_API_URL: in produzione le API sono sulla stessa origine.
RUN cd admin && npm run build
RUN cd client && npm run build

# ─── 2. Runtime ──────────────────────────────────────────────────────────────
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl dos2unix \
 && rm -rf /var/lib/apt/lists/*

# Utente e cartelle prima dei sorgenti. /app/backend/media è il punto di mount
# del volume persistente (elefix.yaml: services.app.media_path).
RUN useradd --create-home --uid 1000 app \
 && mkdir -p /app/backend/media /app/backend/staticfiles /app/frontend \
 && chown app:app /app /app/backend /app/backend/media /app/backend/staticfiles /app/frontend

# Entrypoint CRLF-safe (il repo si modifica anche da Windows).
COPY docker-entrypoint.sh /usr/local/bin/app-entry
RUN dos2unix /usr/local/bin/app-entry && chmod +x /usr/local/bin/app-entry

COPY backend/requirements.txt /app/backend/requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip pip install -r /app/backend/requirements.txt

COPY --chown=app:app backend/ /app/backend/
COPY --chown=app:app --from=web-build /src/client/dist/ /app/frontend/
COPY --chown=app:app --from=web-build /src/admin/dist/ /app/frontend/gestione/

# ELEFIX esegue `python manage.py migrate` con exec/run nella WORKDIR:
# manage.py deve stare qui.
WORKDIR /app/backend
USER app

ENV FRONTEND_DIST_DIR=/app/frontend \
    MEDIA_ROOT=/app/backend/media \
    PORT=8000

# File statici dell'admin Django (servizi da WhiteNoise). SECRET_KEY finta:
# serve solo a importare i settings, il build non ha le variabili di ELEFIX.
RUN SECRET_KEY=build-only python manage.py collectstatic --noinput -v 0

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=10 \
  CMD curl -fsS http://localhost:8000/api/health >/dev/null || exit 1

ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

ENTRYPOINT ["app-entry"]

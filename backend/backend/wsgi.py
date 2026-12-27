"""
WSGI config for backend project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/5.2/howto/deployment/wsgi/
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings')

application = get_wsgi_application()

# Riscaldamento: le URL (e con loro view, serializer e modelli di tutte le app)
# si importano qui, all'avvio del worker di gunicorn, non alla prima richiesta
# di un visitatore. Nessuna query: il database non serve ancora.
from django.urls import get_resolver  # noqa: E402

get_resolver().url_patterns

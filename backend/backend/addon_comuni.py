"""Pezzi comuni agli add-on "documenti" (fatture SDI, bonifici, liberatorie, spese).

- ``seed_categorie``: crea i permessi delle categorie di ``PERMISSION_SEED`` sui
  database migrati prima che esistessero e li dà al Super Admin (come
  ``biglietteria/apps.py``). I database nuovi li ricevono dalla migrazione RBAC.
- ``callback_elefix_valida``: le chiamate di ELEFIX all'istanza portano
  ``X-Elefix-Auth-Token`` e ``X-Elefix-Signature: sha256=<HMAC del corpo>``
  (guida §8.4, §27.3, §28.3), da confrontare a tempo costante.
- ``permesso``: permesso DRF per un codename del registro (Super Admin sempre).
"""
from __future__ import annotations

import hashlib
import hmac

from django.conf import settings
from django.http import HttpResponse
from rest_framework.permissions import BasePermission


def seed_categorie(*nomi):
    def seed(sender, **kwargs):
        from api.models import AppPermission, PermissionCategory, Role
        from api.permission_registry import PERMISSION_SEED

        super_admin = Role.objects.filter(name='Super Admin').first()
        for nome_categoria, permessi in PERMISSION_SEED:
            if nome_categoria not in nomi:
                continue
            categoria, _ = PermissionCategory.objects.get_or_create(name=nome_categoria)
            for nome, codename in permessi:
                perm, _ = AppPermission.objects.get_or_create(
                    codename=codename, defaults={'name': nome, 'category': categoria},
                )
                if super_admin:
                    super_admin.permissions.add(perm)
    return seed


def callback_elefix_valida(request, body: bytes, firma_obbligatoria=True) -> bool:
    """Token dell'istanza e, se richiesta (o comunque presente), firma HMAC del corpo."""
    token = settings.ELEFIX_INSTANCE_AUTH_TOKEN
    if not token or not hmac.compare_digest(request.headers.get('X-Elefix-Auth-Token', ''), token):
        return False
    firma = request.headers.get('X-Elefix-Signature', '')
    if not firma and not firma_obbligatoria:
        return True
    attesa = 'sha256=' + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(firma, attesa)


def elefix_configurato() -> bool:
    return bool(settings.ELEFIX_BASE_URL and settings.ELEFIX_INSTANCE_SLUG and settings.ELEFIX_INSTANCE_AUTH_TOKEN)


def permesso(codename):
    class Permesso(BasePermission):
        message = 'Permesso negato.'

        def has_permission(self, request, view):
            user = request.user
            return bool(user and user.is_authenticated and user.has_app_permission(codename))

    Permesso.__name__ = f'Permesso_{codename.replace(".", "_")}'
    return Permesso


def file_response(contenuto: bytes, content_type: str, nome: str, inline=True):
    response = HttpResponse(contenuto, content_type=content_type)
    response['Content-Disposition'] = f'{"inline" if inline else "attachment"}; filename="{nome}"'
    response['Cache-Control'] = 'private, no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    return response

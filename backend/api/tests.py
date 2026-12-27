from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Role, User

EVENT_PERMS = ['events.create', 'events.edit_own', 'events.delete_own']


class CreazioneEventiSoloAdminTests(TestCase):
    """GetInvolved vende i biglietti di un solo evento: solo gli admin creano eventi."""

    def _utente(self, nome, **extra):
        return User.objects.create_user(
            username=nome, email=f'{nome}@example.test', password='x', **extra
        )

    def test_ruolo_base_senza_permessi_sugli_eventi(self):
        base = Role.objects.get(name='Base')
        codici = set(base.permissions.values_list('codename', flat=True))
        self.assertFalse(codici & set(EVENT_PERMS))

    def test_chi_si_registra_non_puo_creare_eventi(self):
        cliente = self._utente('cliente')
        self.assertTrue(cliente.roles.filter(name='Base').exists())
        for perm in EVENT_PERMS:
            self.assertFalse(cliente.has_app_permission(perm), perm)
        client = APIClient()
        client.force_authenticate(cliente)
        risposta = client.post('/api/event/', {'title': 'Festa abusiva'}, format='json')
        self.assertEqual(risposta.status_code, 403)

    def test_admin_puo_creare_eventi(self):
        admin = self._utente('admin')
        admin.roles.add(Role.objects.get(name='Super Admin'))
        client = APIClient()
        client.force_authenticate(admin)
        risposta = client.post('/api/event/', {'title': 'Halloween'}, format='json')
        # Il permesso passa: al massimo il serializer rifiuta i campi mancanti.
        self.assertNotEqual(risposta.status_code, 403)

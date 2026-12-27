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


class StaffOClienteTests(TestCase):
    """Un solo accesso: dopo il login lo staff va al pannello, il cliente al profilo."""

    def _utente(self, nome):
        return User.objects.create_user(username=nome, email=f'{nome}@example.test', password='x')

    def test_cliente_registrato_non_e_staff(self):
        self.assertFalse(self._utente('cliente').is_staff_member)

    def test_super_admin_e_staff(self):
        admin = self._utente('admin')
        admin.roles.add(Role.objects.get(name='Super Admin'))
        self.assertTrue(admin.is_staff_member)

    def test_addetto_con_un_permesso_del_pannello_e_staff(self):
        from api.models import AppPermission
        addetto = self._utente('addetto')
        ruolo = Role.objects.create(name='Ingresso')
        ruolo.permissions.add(AppPermission.objects.get(codename='tickets.scan'))
        addetto.roles.add(ruolo)
        self.assertTrue(addetto.is_staff_member)

    def test_il_profilo_dice_se_e_staff(self):
        client = APIClient()
        client.force_authenticate(self._utente('cliente2'))
        risposta = client.get('/api/user/profile/')
        self.assertEqual(risposta.status_code, 200)
        self.assertIs(risposta.json()['is_staff_member'], False)


class VecchioGetInvolvedToltoTests(TestCase):
    """Le parti del vecchio GetInvolved multi-evento non ci sono più (CHANGELOG v0.2.0)."""

    def test_niente_permesso_dev_tools(self):
        from api.models import AppPermission, PermissionCategory
        self.assertFalse(AppPermission.objects.filter(codename='developer.view').exists())
        self.assertFalse(PermissionCategory.objects.filter(name='Sviluppo').exists())

    def test_profilo_senza_dati_organizzatore_citta_e_generi(self):
        client = APIClient()
        client.force_authenticate(User.objects.create_user(username='u', email='u@example.test', password='x'))
        dati = client.get('/api/user/profile/').json()
        for campo in ('organizer_profile', 'location', 'music_preferences'):
            self.assertNotIn(campo, dati)

    def test_vecchie_api_tolte(self):
        admin = User.objects.create_user(username='a', email='a@example.test', password='x')
        admin.roles.add(Role.objects.get(name='Super Admin'))
        client = APIClient()
        client.force_authenticate(admin)
        for metodo, percorso in (
            ('get', '/api/event/public/'), ('get', '/api/event/public/1/'),
            ('post', '/api/tickets/purchase/'), ('post', '/api/tickets/validate/'),
            ('get', '/api/tickets/event/1/'), ('get', '/api/tickets/1/download/google/'),
            ('patch', '/api/user/admin-onboarding/'),
        ):
            self.assertEqual(getattr(client, metodo)(percorso).status_code, 404, percorso)


class ProfiloERuoliSicuriTests(TestCase):
    """Nessuno si dà ruoli dal proprio profilo; la gestione utenti cambia solo i ruoli."""

    def setUp(self):
        from rest_framework.test import APIClient
        from .models import Role, User
        self.client = APIClient()
        self.staff_role = Role.objects.create(name='Addetto prova')
        self.super_admin, _ = Role.objects.get_or_create(name='Super Admin')
        self.cliente = User.objects.create_user(username='cli', email='cli@example.com', password='Vecchia-pass-123')
        self.admin = User.objects.create_user(username='adm', email='adm@example.com', password='Admin-pass-123')
        self.admin.roles.add(self.super_admin)

    def test_cliente_non_si_assegna_ruoli(self):
        self.client.force_authenticate(self.cliente)
        r = self.client.patch('/api/user/profile/', {'role_ids': [self.staff_role.id, self.super_admin.id]}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertFalse(self.cliente.roles.filter(id__in=[self.staff_role.id, self.super_admin.id]).exists())

    def test_profilo_non_cambia_email_ne_password(self):
        self.client.force_authenticate(self.cliente)
        r = self.client.patch('/api/user/profile/', {'email': 'altro@example.com', 'password': 'Nuova-pass-456', 'first_name': 'Ada'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.cliente.refresh_from_db()
        self.assertEqual(self.cliente.email, 'cli@example.com')
        self.assertTrue(self.cliente.check_password('Vecchia-pass-123'))
        self.assertEqual(self.cliente.first_name, 'Ada')

    def test_gestione_utenti_cambia_solo_i_ruoli(self):
        self.client.force_authenticate(self.admin)
        r = self.client.patch(f'/api/users/{self.cliente.id}/', {'role_ids': [self.staff_role.id], 'email': 'x@example.com', 'password': 'Presa-123456'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.cliente.refresh_from_db()
        self.assertTrue(self.cliente.roles.filter(id=self.staff_role.id).exists())
        self.assertEqual(self.cliente.email, 'cli@example.com')
        self.assertTrue(self.cliente.check_password('Vecchia-pass-123'))

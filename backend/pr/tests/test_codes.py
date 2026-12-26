from django.test import TestCase

from api.permission_registry import PERMISSION_SEED, Perms
from giochi.models import ProfiloGiocatore
from pr import services
from pr.apps import seed_pr_permissions
from pr.models import PrCode, PrProfile

from .helpers import PrFixture, base_settings, make_user


@base_settings
class JoinTests(TestCase):

    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    def test_join_needs_terms(self):
        user = make_user()
        with self.assertRaises(services.PrError) as ctx:
            services.join(user, accept_terms=False, nickname='Lupetto')
        self.assertEqual(ctx.exception.code, 'terms_required')
        self.assertFalse(PrProfile.objects.exists())

    def test_join_needs_public_nickname(self):
        user = make_user()
        with self.assertRaises(services.PrError) as ctx:
            services.join(user, accept_terms=True, nickname='')
        self.assertEqual(ctx.exception.code, 'nickname_invalid')
        with self.assertRaises(services.PrError):
            services.join(user, accept_terms=True, nickname='admin')

    def test_join_reuses_affiliate_code_and_games_nickname(self):
        user = make_user()
        ProfiloGiocatore.objects.create(utente=user, nickname='Zucca')
        profile, created = services.join(user, accept_terms=True)
        self.assertTrue(created)
        user.refresh_from_db()
        self.assertEqual(profile.code, user.affiliate_code)
        self.assertTrue(PrCode.objects.filter(profile=profile, code=user.affiliate_code, retired_at=None).exists())
        self.assertEqual(services.public_nickname(user), 'Zucca')
        again, created = services.join(user, accept_terms=True)
        self.assertFalse(created)
        self.assertEqual(again.pk, profile.pk)

    def test_join_api(self):
        from rest_framework.test import APIClient
        user = make_user()
        api = APIClient()
        api.force_authenticate(user)
        r = api.post('/api/pr/join/', {'accept_terms': False, 'nickname': 'Lupetto'}, format='json')
        self.assertEqual(r.status_code, 400)
        r = api.post('/api/pr/join/', {'accept_terms': True, 'nickname': 'Lupetto'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        r = api.get('/api/pr/me/')
        self.assertTrue(r.data['is_pr'])
        self.assertEqual(r.data['profile']['share_path'], f"/?pr={r.data['profile']['code']}")
        self.assertEqual(r.data['nickname'], 'Lupetto')


@base_settings
class CodeTests(PrFixture, TestCase):

    def test_code_is_uppercase_and_case_insensitive_unique(self):
        self.assertEqual(self.profile.code, 'GIULIA10')
        other = make_user()
        services.join(other, accept_terms=True, nickname='Marmotta')
        with self.assertRaises(services.PrError) as ctx:
            services.change_code(other, 'Giulia10')
        self.assertEqual(ctx.exception.code, 'code_taken')

    def test_form_rules(self):
        for bad in ('AB1', 'A' * 16, 'GIU LIA', 'GIULIA-10', 'GIULIà10', ''):
            with self.assertRaises(services.PrError, msg=bad) as ctx:
                services.change_code(self.pr_user, bad)
            self.assertEqual(ctx.exception.code, 'code_invalid')
        services.change_code(self.pr_user, 'abcd')
        self.assertEqual(PrProfile.objects.get(pk=self.profile.pk).code, 'ABCD')

    def test_reserved_and_offensive_codes(self):
        for bad in ('STAFF', 'ADMIN1', 'FREE10', 'OMAGGIO', 'GRATIS2027', 'BUSTHORROR', 'XSTAFFX', 'STRONZO1'):
            with self.assertRaises(services.PrError, msg=bad) as ctx:
                services.change_code(self.pr_user, bad)
            self.assertEqual(ctx.exception.code, 'code_invalid', bad)

    def test_old_code_stays_blocked_and_stops_working(self):
        services.change_code(self.pr_user, 'GIULIA20')
        self.assertEqual(PrCode.objects.get(code='GIULIA10').retired_at is not None, True)
        other = make_user()
        services.join(other, accept_terms=True, nickname='Marmotta')
        with self.assertRaises(services.PrError) as ctx:
            services.change_code(other, 'giulia10')
        self.assertEqual(ctx.exception.code, 'code_taken')
        self.assertEqual(self.validate('GIULIA10').data, {'valid': False, 'reason': 'inactive'})
        self.assertTrue(self.validate('GIULIA20').data['valid'])

    def test_back_to_own_old_code(self):
        services.change_code(self.pr_user, 'GIULIA20')
        services.change_code(self.pr_user, 'GIULIA10')
        self.assertTrue(self.validate('giulia10').data['valid'])
        self.assertEqual(self.validate('GIULIA20').data['reason'], 'inactive')

    def test_change_limit(self):
        self.profile.refresh_from_db()
        left = services.code_changes_left(self.profile)  # one already used in the fixture
        for i in range(left):
            services.change_code(self.pr_user, f'NUOVO{i}A')
        with self.assertRaises(services.PrError) as ctx:
            services.change_code(self.pr_user, 'ULTIMOA')
        self.assertEqual(ctx.exception.code, 'code_change_limit')

    def test_same_code_is_not_a_change(self):
        before = PrProfile.objects.get(pk=self.profile.pk).code_changes
        services.change_code(self.pr_user, 'giulia10')
        self.assertEqual(PrProfile.objects.get(pk=self.profile.pk).code_changes, before)

    def test_suspended_pr_cannot_change(self):
        services.set_suspended(self.profile, True)
        with self.assertRaises(services.PrError) as ctx:
            services.change_code(self.pr_user, 'GIULIA30')
        self.assertEqual(ctx.exception.code, 'pr_suspended')

    def test_code_api(self):
        self.api.force_authenticate(self.pr_user)
        r = self.api.post('/api/pr/me/code/', {'code': 'staff'}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (400, 'code_invalid'))
        r = self.api.post('/api/pr/me/code/', {'code': 'lupo2027'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['code'], 'LUPO2027')
        self.assertEqual(r.data['share_path'], '/?pr=LUPO2027')

    def test_profile_patch_follows_pr_rules(self):
        """The old profile endpoint can't be used to dodge the rules."""
        self.api.force_authenticate(self.pr_user)
        r = self.api.patch('/api/user/profile/', {'affiliate_code': 'FREE99'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('affiliate_code', r.data)
        r = self.api.patch('/api/user/profile/', {'affiliate_code': 'lupo77'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['affiliate_code'], 'LUPO77')
        self.assertEqual(PrCode.objects.get(code='GIULIA10').retired_at is not None, True)
        self.assertTrue(PrCode.objects.filter(code='LUPO77', retired_at=None).exists())

    def test_non_pr_cannot_take_pr_old_code(self):
        services.change_code(self.pr_user, 'GIULIA20')
        user = make_user()
        with self.assertRaises(services.PrError):
            services.change_code(user, 'GIULIA10')


@base_settings
class PermissionSeedTests(TestCase):

    def test_pr_manage_registered(self):
        codenames = [c for _, perms in PERMISSION_SEED for _, c in perms]
        self.assertIn(Perms.PR_MANAGE, codenames)
        from api.models import AppPermission, Role
        AppPermission.objects.filter(codename=Perms.PR_MANAGE).delete()
        seed_pr_permissions(sender=None)
        perm = AppPermission.objects.get(codename=Perms.PR_MANAGE)
        self.assertEqual(perm.category.name, 'Programma PR')
        sa = Role.objects.filter(name='Super Admin').first()
        if sa:
            self.assertTrue(sa.permissions.filter(pk=perm.pk).exists())

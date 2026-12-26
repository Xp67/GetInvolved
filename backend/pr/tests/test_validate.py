from decimal import Decimal

from django.core.cache import cache
from django.test import TestCase, override_settings

from api.models import Event
from pr import services
from pr.models import PrEventRule

from .helpers import PrFixture, base_settings, make_user


@base_settings
class ValidateTests(PrFixture, TestCase):

    def test_valid_percent(self):
        r = self.validate('giulia10')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data['valid'])
        d = r.data['discount']
        self.assertEqual((d['type'], d['value'], d['label']), ('percent', '10.00', '-10%'))

    def test_valid_fixed_labels(self):
        self.rule.discount_type = PrEventRule.DISCOUNT_FIXED
        self.rule.discount_value = Decimal('2.50')
        self.rule.save()
        d = self.validate('GIULIA10').data['discount']
        self.assertEqual((d['type'], d['value'], d['label'], d['scope']), ('fixed', '2.50', '-2,50 € a biglietto', 'ticket'))
        self.rule.fixed_scope = PrEventRule.SCOPE_ORDER
        self.rule.discount_value = Decimal('5')
        self.rule.save()
        d = self.validate('GIULIA10').data['discount']
        self.assertEqual((d['value'], d['label']), ('5.00', '-5 €'))

    def test_attribution_only(self):
        self.rule.discount_type = PrEventRule.DISCOUNT_NONE
        self.rule.save()
        self.assertEqual(self.validate('GIULIA10').data, {'valid': True, 'discount': None})

    def test_not_found(self):
        self.assertEqual(self.validate('NESSUNO1').data, {'valid': False, 'reason': 'not_found'})
        self.assertEqual(self.validate('???').data, {'valid': False, 'reason': 'not_found'})
        # An affiliation code of a user who is not a PR is not a PR code
        user = make_user()
        self.assertEqual(self.validate(user.affiliate_code).data['reason'], 'not_found')

    def test_inactive_when_suspended(self):
        services.set_suspended(self.profile, True, reason='abuso')
        self.assertEqual(self.validate('GIULIA10').data, {'valid': False, 'reason': 'inactive'})
        services.set_suspended(self.profile, False)
        self.assertTrue(self.validate('GIULIA10').data['valid'])

    def test_not_applicable(self):
        self.rule.enabled = False
        self.rule.save()
        self.assertEqual(self.validate('GIULIA10').data['reason'], 'not_applicable')
        other = Event.objects.create(title='Altra', organizer=self.organizer, status='PUBLISHED')
        self.assertEqual(self.validate('GIULIA10', event=other.id).data['reason'], 'not_applicable')
        self.assertEqual(self.validate('GIULIA10', event=999999).data['reason'], 'not_applicable')
        self.rule.enabled = True
        self.rule.save()
        Event.objects.filter(pk=self.event.pk).update(status='DRAFT')
        self.assertEqual(self.validate('GIULIA10').data['reason'], 'not_applicable')

    def test_own_code(self):
        self.assertEqual(self.validate('GIULIA10', user=self.pr_user).data, {'valid': False, 'reason': 'own_code'})
        self.assertTrue(self.validate('GIULIA10', user=self.buyer).data['valid'])

    def test_bad_request(self):
        r = self.api.get('/api/biglietteria/pr-codes/validate/', {'code': 'GIULIA10'})
        self.assertEqual(r.status_code, 400)
        r = self.api.get('/api/biglietteria/pr-codes/validate/', {'event': self.event.id})
        self.assertEqual(r.status_code, 400)

    def test_bad_token_is_anonymous(self):
        r = self.client.get('/api/biglietteria/pr-codes/validate/', {'code': 'GIULIA10', 'event': self.event.id},
                            HTTP_AUTHORIZATION='Bearer non-valido')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()['valid'])

    def test_discount_null_when_cap_reached(self):
        self.rule.max_discounted_orders_per_pr = 1
        self.rule.save()
        self.buy_with(self.early, 1)
        self.assertEqual(self.validate('GIULIA10').data, {'valid': True, 'discount': None})

    def test_rate_limit(self):
        cache.clear()
        with override_settings(PR={'RATES': {'validate_ip': '3/min', 'validate_user': '100/min'}}):
            codes = [self.validate(f'TENTA{i}X').status_code for i in range(5)]
        self.assertEqual(codes[:3], [200, 200, 200])
        self.assertEqual(codes[3:], [429, 429])
        cache.clear()

    def test_rate_limit_per_user(self):
        cache.clear()
        with override_settings(PR={'RATES': {'validate_ip': '100/min', 'validate_user': '2/min'}}):
            codes = [self.validate(f'TENTA{i}X', user=self.buyer).status_code for i in range(3)]
        self.assertEqual(codes, [200, 200, 429])
        cache.clear()

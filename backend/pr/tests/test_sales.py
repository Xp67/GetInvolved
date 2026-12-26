"""Discount at checkout, attribution, commission at payment, reversal at refund."""
from decimal import Decimal
from unittest import mock

from django.test import TestCase

from api.models import Ticket
from biglietteria import refunds
from biglietteria.models import Order
from pr import services
from pr.models import PrCommission, PrEventRule

from .helpers import PrFixture, base_settings, stripe_refund


@base_settings
class DiscountTests(PrFixture, TestCase):

    def order_for(self, category, qty, code='GIULIA10'):
        res, _ = self.checkout(category, qty, codice_pr=code)
        self.assertEqual(res.status_code, 201, res.data)
        return self.order_from(res)

    def test_percent(self):
        order = self.order_for(self.early, 2)  # 2 x 15 €
        self.assertEqual((order.subtotal_cents, order.discount_cents, order.total_cents), (3000, 300, 2700))
        self.assertEqual(order.pr_reference, self.profile.reference)
        self.assertEqual(order.codice_pr, 'GIULIA10')

    def test_code_case_insensitive_at_checkout(self):
        order = self.order_for(self.early, 1, code='giulia10')
        self.assertEqual(order.discount_cents, 150)

    def test_fixed_per_ticket_and_per_order(self):
        self.rule.discount_type = PrEventRule.DISCOUNT_FIXED
        self.rule.discount_value = Decimal('2')
        self.rule.save()
        self.assertEqual(self.order_for(self.early, 2).discount_cents, 400)
        self.rule.fixed_scope = PrEventRule.SCOPE_ORDER
        self.rule.discount_value = Decimal('5')
        self.rule.save()
        self.assertEqual(self.order_for(self.vip, 2).discount_cents, 500)

    def test_fixed_never_above_price(self):
        self.rule.discount_type = PrEventRule.DISCOUNT_FIXED
        self.rule.discount_value = Decimal('100')
        self.rule.save()
        order = self.order_for(self.early, 1)
        self.assertEqual((order.discount_cents, order.total_cents), (1500, 0))

    def test_max_discount(self):
        self.rule.max_discount_cents = 250
        self.rule.save()
        self.assertEqual(self.order_for(self.early, 2).discount_cents, 250)

    def test_only_on_some_bands(self):
        self.rule.discount_categories.set([self.early])
        res = self.checkout_items([(self.early, 1), (self.vip, 1)])  # 15 € + 50 €
        self.assertEqual(res.status_code, 201, res.data)
        order = self.order_from(res)
        self.assertEqual(order.discount_cents, 150)
        self.pay(order)
        prices = dict(Ticket.objects.filter(order=order).values_list('category_id', 'unit_price_cents'))
        # The discount goes on the early bird ticket only
        self.assertEqual(prices, {self.early.id: 1350, self.vip.id: 5000})

    def test_band_not_eligible_still_attributes(self):
        self.rule.discount_categories.set([self.vip])
        order = self.order_for(self.early, 1)
        self.assertEqual(order.discount_cents, 0)
        self.assertEqual(order.pr_reference, self.profile.reference)

    def test_own_code_refused(self):
        res, _ = self.checkout(self.early, 1, user=self.pr_user, codice_pr='GIULIA10')
        self.assertEqual(res.status_code, 400)
        self.assertEqual((res.data['code'], res.data['reason']), ('codice_pr_invalid', 'own_code'))
        self.assertFalse(Order.objects.filter(buyer=self.pr_user).exists())

    def test_invalid_reasons_at_checkout(self):
        res, _ = self.checkout(self.early, 1, codice_pr='NONESISTE')
        self.assertEqual(res.data['reason'], 'not_found')
        services.set_suspended(self.profile, True)
        res, _ = self.checkout(self.early, 1, codice_pr='GIULIA10')
        self.assertEqual(res.data['reason'], 'inactive')

    def test_cap_on_discounted_orders(self):
        self.rule.max_discounted_orders_per_pr = 1
        self.rule.save()
        first = self.order_for(self.early, 1)
        second = self.order_for(self.early, 1)
        self.assertEqual((first.discount_cents, second.discount_cents), (150, 0))
        self.assertEqual(second.pr_reference, self.profile.reference)

    def test_no_code_no_attribution(self):
        res, _ = self.checkout(self.early, 1)
        self.assertEqual(self.order_from(res).pr_reference, '')


@base_settings
class CommissionTests(PrFixture, TestCase):

    def commissions(self, **kw):
        return PrCommission.objects.filter(profile=self.profile, **kw)

    def test_nothing_before_payment(self):
        res, _ = self.checkout(self.early, 2, codice_pr='GIULIA10')
        self.assertEqual(res.status_code, 201)
        self.assertFalse(PrCommission.objects.exists())

    def test_accrued_at_payment(self):
        order = self.buy_with(self.early, 2)
        self.assertEqual(order.status, Order.STATUS_PAID)
        rows = list(self.commissions())
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(c.status == PrCommission.STATUS_ACCRUED and c.amount_cents == 100 for c in rows))
        self.assertTrue(all(c.code == 'GIULIA10' and c.order_id == order.id for c in rows))
        totals = services.profile_totals(self.profile)
        self.assertEqual((totals['tickets_sold'], totals['commission_accrued_cents']), (2, 200))

    def test_webhook_retry_does_not_double(self):
        res, _ = self.checkout(self.early, 1, codice_pr='GIULIA10')
        order = self.order_from(res)
        self.pay(order, event_id='evt_same')
        self.pay(order, event_id='evt_same')
        self.pay(order)
        self.assertEqual(self.commissions().count(), 1)

    def test_levels(self):
        self.rule.commission_levels = [{'from_ticket': 3, 'commission_cents': 200},
                                       {'from_ticket': 5, 'commission_cents': 300}]
        self.rule.save()
        self.buy_with(self.early, 2)
        self.buy_with(self.pre1, 2)
        self.buy_with(self.pre1, 1)
        self.assertEqual(list(self.commissions().values_list('amount_cents', flat=True)), [100, 100, 200, 200, 300])

    def test_commission_bands(self):
        self.rule.commission_categories.set([self.vip])
        self.buy_with(self.early, 1)
        self.buy_with(self.vip, 1)
        amounts = dict(self.commissions().values_list('ticket__category_id', 'amount_cents'))
        self.assertEqual(amounts, {self.early.id: 0, self.vip.id: 100})
        # Both count as sold through the PR
        self.assertEqual(services.profile_totals(self.profile)['tickets_sold'], 2)

    def test_commission_never_above_price(self):
        self.rule.discount_type = PrEventRule.DISCOUNT_FIXED
        self.rule.discount_value = Decimal('14.50')
        self.rule.commission_cents = 500
        self.rule.save()
        self.buy_with(self.early, 1)  # paid 0,50 €
        self.assertEqual(self.commissions().get().amount_cents, 50)

    def test_suspended_before_payment_earns_nothing(self):
        res, _ = self.checkout(self.early, 1, codice_pr='GIULIA10')
        order = self.order_from(res)
        services.set_suspended(self.profile, True)
        self.pay(order)
        c = self.commissions().get()
        self.assertEqual((c.status, c.void_reason, c.amount_cents), (PrCommission.STATUS_VOID, 'pr_suspended', 0))

    def test_self_purchase_guard_at_payment(self):
        """Even if an order of the PR got a reference somehow, no commission is paid."""
        res, _ = self.checkout(self.early, 1, user=self.pr_user)
        order = self.order_from(res)
        Order.objects.filter(pk=order.pk).update(pr_reference=self.profile.reference, codice_pr='GIULIA10')
        order.refresh_from_db()
        self.pay(order)
        self.assertEqual(self.commissions().get().void_reason, 'self_purchase')

    def test_code_change_keeps_sales(self):
        self.buy_with(self.early, 1)
        services.change_code(self.pr_user, 'GIULIA20')
        self.buy_with(self.early, 1, code='GIULIA20')
        self.assertEqual(sorted(self.commissions().values_list('code', flat=True)), ['GIULIA10', 'GIULIA20'])
        self.assertEqual(services.profile_totals(self.profile)['tickets_sold'], 2)

    def test_full_refund_reverses(self):
        order = self.buy_with(self.early, 2)
        r = self.refund(order)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.commissions(status=PrCommission.STATUS_REVERSED).count(), 2)
        totals = services.profile_totals(self.profile)
        self.assertEqual((totals['tickets_sold'], totals['commission_accrued_cents']), (0, 0))

    def test_partial_refund_by_ticket(self):
        order = self.buy_with(self.early, 2)
        ticket = order.tickets.first()
        r = self.refund(order, {'ticket_codes': [str(ticket.ticket_code)]})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(PrCommission.objects.get(ticket=ticket).status, PrCommission.STATUS_REVERSED)
        self.assertEqual(self.commissions(status=PrCommission.STATUS_ACCRUED).count(), 1)

    def test_refund_from_gateway_dashboard_reverses(self):
        order = self.buy_with(self.early, 1)
        refunds.apply_gateway_refund(order.stripe_payment_intent_id, order.total_cents)
        self.assertEqual(self.commissions().get().status, PrCommission.STATUS_REVERSED)

    def test_void_ticket_reverses(self):
        order = self.buy_with(self.early, 1)
        refunds.void_ticket(order.tickets.get(), self.organizer)
        self.assertEqual(self.commissions().get().status, PrCommission.STATUS_REVERSED)

    def test_refund_after_payout_is_flagged(self):
        order = self.buy_with(self.early, 1)
        self.event_in_the_past()
        services.mark_paid(self.profile, self.organizer)
        self.assertEqual(self.commissions().get().status, PrCommission.STATUS_PAID)
        with mock.patch('stripe.Refund.create', side_effect=lambda **kw: stripe_refund(kw['amount'])):
            refunds.refund_order(order, self.organizer)
        c = self.commissions().get()
        self.assertEqual((c.status, c.reversed_after_payout), (PrCommission.STATUS_REVERSED, True))
        self.assertEqual(services.event_summary(self.event)['commission_reversed_after_payout'], 1)

    def test_amount_only_refund_keeps_commission(self):
        order = self.buy_with(self.early, 1)
        r = self.refund(order, {'amount_cents': 100})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.commissions().get().status, PrCommission.STATUS_ACCRUED)

    def test_other_resolvers_still_work(self):
        """BIGLIETTERIA_PR_RESOLVER pointing at an old-style resolver (no `lines`)."""
        from biglietteria import pr as hook
        calls = []

        def old(codice, evento, subtotal_cents=0, buyer=None):
            calls.append(codice)
            return hook.PrResolution(valid=True, reference='user:1', discount_cents=100)
        with mock.patch('biglietteria.pr.resolve_codice_pr', old):
            order = self.buy_with(self.early, 1)
        self.assertEqual((calls, order.discount_cents), (['GIULIA10'], 100))
        self.assertFalse(PrCommission.objects.exists())

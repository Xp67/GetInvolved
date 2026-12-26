"""PR programme rules: joining, codes, discount, attribution, commissions, payouts.

Hooks called by the ticketing (biglietteria/pr.py):
- resolve_codice_pr: checkout with a `codice_pr`;
- discount_categories: which tickets of an order share the discount;
- on_tickets_issued: payment confirmed, tickets issued -> commission accrued;
- on_tickets_cancelled: ticket refunded or voided -> commission reversed.
"""
import datetime
import logging
from decimal import ROUND_DOWN, Decimal

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Q, Sum
from django.utils import timezone

from api.models import Event, Ticket, User
from biglietteria.models import Order
from biglietteria.utils import event_timezone

from . import codes
from .conf import value
from .models import PrClickDaily, PrCode, PrCommission, PrEventRule, PrPayout, PrPayoutDetails, PrProfile

logger = logging.getLogger(__name__)

# Reasons returned by the validate endpoint (contract with the public site)
REASON_NOT_FOUND = 'not_found'
REASON_INACTIVE = 'inactive'
REASON_NOT_APPLICABLE = 'not_applicable'
REASON_OWN_CODE = 'own_code'

REASON_MESSAGES = {
    REASON_NOT_FOUND: 'Codice PR non riconosciuto.',
    REASON_INACTIVE: 'Questo codice PR non è più attivo.',
    REASON_NOT_APPLICABLE: 'Questo codice PR non vale per questo evento.',
    REASON_OWN_CODE: 'Non puoi usare il tuo codice PR per i tuoi acquisti.',
}


class PrError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status

    def as_dict(self):
        return {'code': self.code, 'detail': self.message}


# --- profiles and codes -------------------------------------------------------


def get_profile(user):
    if not user or not user.is_authenticated:
        return None
    return PrProfile.objects.filter(user=user).select_related('user').first()


def code_unavailable(code, user):
    """None if `code` (normalised) can be taken by `user`, else the reason."""
    if User.objects.filter(affiliate_code__iexact=code).exclude(pk=user.pk).exists():
        return 'Questo codice è già usato da un altro utente.'
    taken = PrCode.objects.filter(code=code).exclude(profile__user=user).exists()
    if taken:
        return 'Questo codice è già stato usato da un altro PR.'
    return None


def _fresh_code(user):
    from api.models import generate_affiliate_code
    for _ in range(50):
        code = generate_affiliate_code()
        if not codes.format_error(code) and not code_unavailable(code, user):
            return code
    raise PrError('code_generation_failed', 'Impossibile generare un codice, riprova.', status=500)


def _nickname_error(user, nickname):
    """Leaderboards show only the public nickname of the games app (giochi.ProfiloGiocatore)."""
    from giochi.models import ProfiloGiocatore
    from giochi.nickname import errore_nickname, normalizza, pulisci

    if ProfiloGiocatore.objects.filter(utente=user).exists():
        return None, None
    nickname = pulisci(nickname or '')
    if not nickname:
        return 'Scegli un nickname: è l\'unico dato che compare nella classifica dei PR.', None
    reason = errore_nickname(nickname, user)
    if reason:
        return reason, None
    if ProfiloGiocatore.objects.filter(nickname_normalizzato=normalizza(nickname)).exists():
        return 'Questo nickname è già usato.', None
    return None, nickname


def join(user, *, accept_terms, nickname=''):
    """The user becomes a PR at once (no approval, as decided in the spec)."""
    from giochi.models import ProfiloGiocatore

    existing = get_profile(user)
    if existing:
        return existing, False
    if not accept_terms:
        raise PrError('terms_required', 'Per diventare PR devi accettare il regolamento PR.')
    error, clean_nickname = _nickname_error(user, nickname)
    if error:
        raise PrError('nickname_invalid', error)

    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk)
        current = codes.normalize(user.affiliate_code)
        if codes.format_error(current) or code_unavailable(current, user):
            current = _fresh_code(user)
            user.affiliate_code = current
            user.save(update_fields=['affiliate_code'])
        if clean_nickname:
            try:
                with transaction.atomic():
                    ProfiloGiocatore.objects.create(utente=user, nickname=clean_nickname)
            except IntegrityError:
                raise PrError('nickname_invalid', 'Questo nickname è già usato.')
        profile = PrProfile.objects.create(user=user, terms_version=value('TERMS_VERSION'),
                                           terms_accepted_at=timezone.now())
        PrCode.objects.get_or_create(code=current, defaults={'profile': profile})
    return profile, True


def code_changes_left(profile):
    return max(0, value('CODE_MAX_CHANGES') - profile.code_changes)


def change_code(user, new_code):
    """Change the personal code of `user` following the PR rules.

    For a PR: the old code is retired (stops working, stays blocked), sales already made
    stay attributed, and the number of changes is limited. For a user who is not a PR the
    same form and uniqueness rules apply to the affiliation code, without a history.
    Raises PrError.
    """
    code = codes.normalize(new_code)
    error = codes.format_error(code)
    if error:
        raise PrError('code_invalid', error)

    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk)
        if codes.normalize(user.affiliate_code) == code:
            return user.affiliate_code
        error = code_unavailable(code, user)
        if error:
            raise PrError('code_taken', error)
        profile = PrProfile.objects.select_for_update().filter(user=user).first()
        if profile is not None:
            if profile.status != PrProfile.STATUS_ACTIVE:
                raise PrError('pr_suspended', 'Il tuo profilo PR è sospeso: non puoi cambiare codice.', status=403)
            if code_changes_left(profile) <= 0:
                raise PrError('code_change_limit', 'Hai già cambiato il codice il numero massimo di volte.',
                              status=409)
            now = timezone.now()
            PrCode.objects.filter(profile=profile, retired_at__isnull=True).update(retired_at=now)
            mine = PrCode.objects.filter(profile=profile, code=code).first()
            if mine:
                # Going back to one of your own old codes
                mine.retired_at = None
                mine.save(update_fields=['retired_at'])
            else:
                PrCode.objects.create(profile=profile, code=code)
            profile.code_changes += 1
            profile.save(update_fields=['code_changes'])
        user.affiliate_code = code
        user.save(update_fields=['affiliate_code'])
    return code


def set_suspended(profile, suspended, by=None, reason=''):
    profile.status = PrProfile.STATUS_SUSPENDED if suspended else PrProfile.STATUS_ACTIVE
    profile.suspended_reason = reason[:255] if suspended else ''
    profile.suspended_at = timezone.now() if suspended else None
    profile.suspended_by = by if suspended else None
    profile.save(update_fields=['status', 'suspended_reason', 'suspended_at', 'suspended_by'])
    return profile


# --- checking a code for an event ---------------------------------------------


def active_rule(event):
    if event is None or event.status != 'PUBLISHED':
        return None
    rule = PrEventRule.objects.filter(event=event, enabled=True).first()
    return rule


def check_code(code, event, buyer=None):
    """Returns (reason, profile, rule): reason is None when the code is valid for the event."""
    code = codes.normalize(code)
    if not codes.is_well_formed(code):
        return REASON_NOT_FOUND, None, None
    entry = PrCode.objects.select_related('profile__user').filter(code=code).first()
    if entry is None:
        return REASON_NOT_FOUND, None, None
    profile = entry.profile
    if entry.retired_at is not None or not profile.is_active:
        return REASON_INACTIVE, profile, None
    rule = active_rule(event)
    if rule is None:
        return REASON_NOT_APPLICABLE, profile, None
    if buyer is not None and getattr(buyer, 'is_authenticated', False) and buyer.pk == profile.user_id:
        return REASON_OWN_CODE, profile, rule
    return None, profile, rule


def discounted_orders_count(profile, event):
    now = timezone.now()
    return Order.objects.filter(event=event, pr_reference=profile.reference, discount_cents__gt=0).filter(
        Q(status__in=(Order.STATUS_PAID, Order.STATUS_PARTIALLY_REFUNDED))
        | Q(status=Order.STATUS_PENDING, expires_at__gt=now)
    ).count()


def discount_available(rule, profile, lock=False):
    """True if the rule gives a discount and this PR's code has not used up its discounted orders.

    lock=True (checkout, inside its transaction): the PR profile row is locked before
    counting, so two checkouts with the same code at once can't both take the last
    discounted order. The checkout also holds the event lock; this one makes the cap safe
    on its own, whatever the caller locks.
    """
    if rule.discount_type == PrEventRule.DISCOUNT_NONE or rule.discount_value <= 0:
        return False
    if rule.max_discounted_orders_per_pr:
        if lock and transaction.get_connection().in_atomic_block:
            PrProfile.objects.select_for_update().filter(pk=profile.pk).exists()
        if discounted_orders_count(profile, rule.event) >= rule.max_discounted_orders_per_pr:
            return False
    return True


def _euro_label(amount):
    text = f'{amount:.2f}'.replace('.', ',')
    return text[:-3] if text.endswith(',00') else text


def discount_info(rule, profile):
    """The `discount` object of the validate endpoint, or None (attribution only)."""
    if not discount_available(rule, profile):
        return None
    amount = Decimal(rule.discount_value).quantize(Decimal('0.01'))
    if rule.discount_type == PrEventRule.DISCOUNT_PERCENT:
        label = f'-{_euro_label(amount)}%'
    elif rule.fixed_scope == PrEventRule.SCOPE_TICKET:
        label = f'-{_euro_label(amount)} € a biglietto'
    else:
        label = f'-{_euro_label(amount)} €'
    categories = sorted(rule.discount_categories.values_list('id', flat=True))
    return {
        'type': 'percent' if rule.discount_type == PrEventRule.DISCOUNT_PERCENT else 'fixed',
        'value': f'{amount:.2f}',
        'label': label,
        # Extra fields (additive to the agreed contract)
        'scope': 'order' if rule.discount_type == PrEventRule.DISCOUNT_PERCENT else rule.fixed_scope,
        'categories': categories or None,
        'max_discount_cents': rule.max_discount_cents or None,
    }


def compute_discount(rule, lines):
    """Discount in cents for `lines` = [(category, quantity), ...]. No cap on the subtotal here."""
    eligible = set(rule.discount_categories.values_list('id', flat=True))
    rows = [(int((Decimal(c.price) * 100).quantize(Decimal('1'))), q) for c, q in lines
            if not eligible or c.id in eligible]
    eligible_subtotal = sum(p * q for p, q in rows)
    if not eligible_subtotal:
        return 0
    if rule.discount_type == PrEventRule.DISCOUNT_PERCENT:
        pct = Decimal(rule.discount_value)
        discount = int((Decimal(eligible_subtotal) * pct / 100).quantize(Decimal('1'), rounding=ROUND_DOWN))
    elif rule.discount_type == PrEventRule.DISCOUNT_FIXED:
        cents = int((Decimal(rule.discount_value) * 100).quantize(Decimal('1')))
        if rule.fixed_scope == PrEventRule.SCOPE_TICKET:
            discount = sum(min(cents, p) * q for p, q in rows)
        else:
            discount = cents
    else:
        discount = 0
    discount = min(discount, eligible_subtotal)
    if rule.max_discount_cents:
        discount = min(discount, rule.max_discount_cents)
    return max(0, discount)


def resolve_codice_pr(codice, evento, *, subtotal_cents=0, buyer=None, lines=None):
    """Implementation of biglietteria.pr.resolve_codice_pr (see its contract)."""
    from biglietteria.pr import PrResolution

    reason, profile, rule = check_code(codice, evento, buyer)
    if reason:
        return PrResolution(valid=False, message=REASON_MESSAGES[reason], reason=reason)
    discount = 0
    if lines and discount_available(rule, profile, lock=True):
        discount = compute_discount(rule, lines)
    return PrResolution(valid=True, reference=profile.reference, discount_cents=min(discount, subtotal_cents))


def discount_categories(order):
    """Category ids that share the order's discount, None = all tickets."""
    rule = PrEventRule.objects.filter(event_id=order.event_id).first()
    if rule is None:
        return None
    ids = set(rule.discount_categories.values_list('id', flat=True))
    return ids or None


def profile_from_reference(reference):
    if not reference or not reference.startswith('pr:'):
        return None
    try:
        pk = int(reference[3:])
    except ValueError:
        return None
    return PrProfile.objects.filter(pk=pk).first()


# --- commissions --------------------------------------------------------------


def level_amount(rule, n):
    """Commission of the n-th ticket (1-based) a PR sells on the event."""
    amount = rule.commission_cents
    levels = sorted(rule.commission_levels or [], key=lambda lvl: int(lvl.get('from_ticket', 0)))
    for lvl in levels:
        if n >= int(lvl.get('from_ticket', 0)):
            amount = int(lvl.get('commission_cents', 0))
    return amount


def on_tickets_issued(order, tickets):
    """Payment confirmed and tickets issued: attribute them to the PR and accrue the commission.

    Runs inside the ticketing transaction, with the event row locked, so the counts used
    for the levels cannot race.
    """
    profile = profile_from_reference(order.pr_reference)
    if profile is None or not tickets:
        return []
    rule = PrEventRule.objects.filter(event_id=order.event_id).first()
    commission_ids = set(rule.commission_categories.values_list('id', flat=True)) if rule else set()
    void_reason = ''
    if not profile.is_active:
        void_reason = 'pr_suspended'
    elif order.buyer_id == profile.user_id:
        void_reason = 'self_purchase'

    n = PrCommission.objects.filter(profile=profile, event_id=order.event_id,
                                    status__in=PrCommission.COUNTED).count()
    code = codes.normalize(order.codice_pr)[:30]
    rows = []
    for ticket in tickets:
        if void_reason:
            rows.append(PrCommission(ticket=ticket, order=order, event_id=order.event_id, profile=profile,
                                     code=code, amount_cents=0, status=PrCommission.STATUS_VOID,
                                     void_reason=void_reason))
            continue
        n += 1
        amount = 0
        if rule and ticket.unit_price_cents > 0 and (not commission_ids or ticket.category_id in commission_ids):
            amount = min(level_amount(rule, n), ticket.unit_price_cents)
        rows.append(PrCommission(ticket=ticket, order=order, event_id=order.event_id, profile=profile,
                                 code=code, amount_cents=amount))
    return PrCommission.objects.bulk_create(rows)


def on_tickets_cancelled(tickets):
    """Tickets refunded or voided: their commission is reversed (also if already paid)."""
    ids = [t.pk for t in tickets]
    if not ids:
        return 0
    now = timezone.now()
    paid = PrCommission.objects.filter(ticket_id__in=ids, status=PrCommission.STATUS_PAID)
    for c in paid:
        logger.warning('PR commission %s reversed after payout (ticket %s)', c.pk, c.ticket_id)
    n = paid.update(status=PrCommission.STATUS_REVERSED, reversed_at=now, reversed_after_payout=True)
    n += PrCommission.objects.filter(ticket_id__in=ids, status=PrCommission.STATUS_ACCRUED).update(
        status=PrCommission.STATUS_REVERSED, reversed_at=now)
    return n


# --- numbers ------------------------------------------------------------------


def payable_cutoff():
    """Events on or before this date have payable commissions."""
    today = timezone.now().astimezone(event_timezone()).date()
    return today - datetime.timedelta(days=value('PAYOUT_HOLD_DAYS'))


def payable_commissions(profile=None):
    qs = PrCommission.objects.filter(status=PrCommission.STATUS_ACCRUED, amount_cents__gt=0,
                                     event__date__isnull=False, event__date__lte=payable_cutoff())
    if profile is not None:
        qs = qs.filter(profile=profile)
    return qs


def _sum(qs):
    return qs.aggregate(n=Sum('amount_cents'))['n'] or 0


def profile_totals(profile, event=None):
    """Only numbers: never anything about the customers."""
    qs = PrCommission.objects.filter(profile=profile)
    if event is not None:
        qs = qs.filter(event=event)
    payable = payable_commissions(profile)
    if event is not None:
        payable = payable.filter(event=event)
    return {
        'tickets_sold': qs.filter(status__in=PrCommission.COUNTED).count(),
        'tickets_reversed': qs.filter(status=PrCommission.STATUS_REVERSED).count(),
        'commission_accrued_cents': _sum(qs.filter(status=PrCommission.STATUS_ACCRUED)),
        'commission_payable_cents': _sum(payable),
        'commission_paid_cents': _sum(qs.filter(status=PrCommission.STATUS_PAID)),
    }


def clicks(profile, days=None):
    qs = PrClickDaily.objects.filter(profile=profile)
    if days:
        qs = qs.filter(day__gt=timezone.now().date() - datetime.timedelta(days=days))
    return qs.aggregate(n=Sum('count'))['n'] or 0


def record_click(code):
    """A visit through a PR link. Counted per day, nothing about the visitor is stored."""
    code = codes.normalize(code)
    if not codes.is_well_formed(code):
        return False
    entry = PrCode.objects.select_related('profile').filter(code=code, retired_at__isnull=True).first()
    if entry is None or not entry.profile.is_active:
        return False
    day = timezone.now().astimezone(event_timezone()).date()
    row, _ = PrClickDaily.objects.get_or_create(profile=entry.profile, day=day)
    PrClickDaily.objects.filter(pk=row.pk).update(count=F('count') + 1)
    return True


def public_nickname(user):
    from giochi.models import ProfiloGiocatore
    p = ProfiloGiocatore.objects.filter(utente=user).first()
    return p.nickname if p else None


def leaderboard(event, me=None, size=None):
    """PRs by tickets sold on the event. Only nickname and number of tickets."""
    from giochi.models import ProfiloGiocatore

    size = size or value('LEADERBOARD_SIZE')
    rows = (PrCommission.objects.filter(event=event, status__in=PrCommission.COUNTED,
                                        profile__status=PrProfile.STATUS_ACTIVE,
                                        profile__show_in_leaderboard=True)
            .values('profile_id', 'profile__user_id').annotate(tickets=Count('id')).order_by('-tickets', 'profile_id'))
    rows = list(rows)
    nicknames = dict(ProfiloGiocatore.objects.filter(
        utente_id__in=[r['profile__user_id'] for r in rows], escluso_classifiche=False,
    ).values_list('utente_id', 'nickname'))
    ranked, rank, prev, position = [], 0, None, 0
    for r in rows:
        nickname = nicknames.get(r['profile__user_id'])
        if not nickname:
            continue
        position += 1
        if r['tickets'] != prev:
            rank, prev = position, r['tickets']
        ranked.append({'rank': rank, 'nickname': nickname, 'tickets': r['tickets'],
                       'is_me': bool(me and r['profile_id'] == me.pk)})
    mine = next((r for r in ranked if r['is_me']), None)
    return {'top': ranked[:size], 'me': mine, 'participants': len(ranked)}


def events_for_pr():
    """Published events with the PR programme on."""
    return (Event.objects.filter(status='PUBLISHED', pr_rule__enabled=True)
            .select_related('pr_rule').order_by('date', 'id'))


def event_summary(event):
    """For us: tickets issued with and without a PR."""
    active = Ticket.objects.filter(category__event=event, status__in=Ticket.ACTIVE_STATUSES)
    total = active.count()
    with_pr = PrCommission.objects.filter(event=event, status__in=PrCommission.COUNTED).count()
    commissions = PrCommission.objects.filter(event=event)
    discount = Order.objects.filter(event=event, status__in=Order.PAID_STATUSES).exclude(pr_reference='') \
        .aggregate(n=Sum('discount_cents'))['n'] or 0
    return {
        'tickets_total': total,
        'tickets_with_pr': with_pr,
        'tickets_without_pr': max(total - with_pr, 0),
        'active_prs': commissions.filter(status__in=PrCommission.COUNTED).values('profile').distinct().count(),
        'discount_given_cents': discount,
        'commission_accrued_cents': _sum(commissions.filter(status=PrCommission.STATUS_ACCRUED)),
        'commission_paid_cents': _sum(commissions.filter(status=PrCommission.STATUS_PAID)),
        'commission_reversed_after_payout': commissions.filter(reversed_after_payout=True).count(),
    }


# --- payouts ------------------------------------------------------------------


def open_payout(profile):
    return PrPayout.objects.filter(profile=profile, status=PrPayout.STATUS_REQUESTED).first()


def request_payout(profile, *, full_name, fiscal_code, address, iban, accept_occasional):
    """The PR asks to be paid: only above the threshold, and only then we ask for the data."""
    if not profile.is_active:
        raise PrError('pr_suspended', 'Il tuo profilo PR è sospeso.', status=403)
    payable = _sum(payable_commissions(profile))
    threshold = value('PAYOUT_THRESHOLD_CENTS')
    if payable < threshold or payable <= 0:
        raise PrError('below_threshold',
                      f'Puoi chiedere il pagamento da {threshold / 100:.2f} € di provvigioni pagabili.'.replace('.', ','),
                      status=409)
    if not accept_occasional:
        raise PrError('occasional_required', 'Serve la conferma della prestazione occasionale.')
    with transaction.atomic():
        PrPayoutDetails.objects.update_or_create(profile=profile, defaults={
            'full_name': full_name, 'fiscal_code': fiscal_code, 'address': address, 'iban': iban,
            'occasional_work_accepted_at': timezone.now(),
        })
        payout = open_payout(profile)
        if payout is None:
            payout = PrPayout.objects.create(profile=profile, requested_at=timezone.now())
        else:
            payout.requested_at = timezone.now()
            payout.save(update_fields=['requested_at'])
    return payout


def mark_paid(profile, by, reference='', note=''):
    """We paid the PR everything payable now. Returns the payout."""
    with transaction.atomic():
        profile = PrProfile.objects.select_for_update().get(pk=profile.pk)
        ids = list(payable_commissions(profile).select_for_update().values_list('id', flat=True))
        if not ids:
            raise PrError('nothing_to_pay', 'Nessuna provvigione da pagare per questo PR.', status=409)
        amount = PrCommission.objects.filter(id__in=ids).aggregate(n=Sum('amount_cents'))['n'] or 0
        payout = open_payout(profile) or PrPayout(profile=profile)
        payout.status = PrPayout.STATUS_PAID
        payout.amount_cents = amount
        payout.paid_at = timezone.now()
        payout.paid_by = by
        payout.reference = (reference or '')[:100]
        payout.note = (note or '')[:500]
        payout.save()
        PrCommission.objects.filter(id__in=ids).update(status=PrCommission.STATUS_PAID, payout=payout)
    return payout

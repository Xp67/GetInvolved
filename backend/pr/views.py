"""PR programme API. See docs/PROGRAMMA_PR.md.

The PR endpoints return numbers only: never names, emails or other data of the customers
the PR brought (privacy: "I PR vedono solo numeri").
"""
import csv
import io
from urllib.parse import urlsplit

from django.conf import settings
from django.db.models import Count, Q, Sum
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import Event
from api.permission_registry import Perms

from . import services, throttles
from .conf import value
from .models import PrCode, PrCommission, PrEventRule, PrPayout, PrPayoutDetails, PrProfile
from .serializers import (
    ClickSerializer, CodeSerializer, JoinSerializer, MarkPaidSerializer, MeUpdateSerializer,
    PayoutRequestSerializer, RuleSerializer, SuspendSerializer, mask,
)


def _error(code, detail, http_status=status.HTTP_400_BAD_REQUEST, **extra):
    return Response({'code': code, 'detail': detail, **extra}, status=http_status)


def _pr_error(exc):
    return Response(exc.as_dict(), status=exc.status)


class CanManagePr(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and
                    (user.is_super_admin or user.has_app_permission(Perms.PR_MANAGE)))


def _event_brief(event):
    return {'id': event.id, 'title': event.title, 'date': event.date.isoformat() if event.date else None}


def _rule_public(rule, profile):
    """What a PR needs to know about an event's rules (no data of other people)."""
    return {
        'discount': services.discount_info(rule, profile),
        'commission_cents': rule.commission_cents,
        'commission_levels': rule.commission_levels or [],
        'commission_categories': sorted(rule.commission_categories.values_list('id', flat=True)) or None,
    }


# --- public site: the PR's own page -------------------------------------------


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = services.get_profile(request.user)
        data = {
            'is_pr': profile is not None,
            'terms_version': value('TERMS_VERSION'),
            'code_rules': {'min_length': value('CODE_MIN_LENGTH'), 'max_length': value('CODE_MAX_LENGTH'),
                           'max_changes': value('CODE_MAX_CHANGES')},
            'payout_threshold_cents': value('PAYOUT_THRESHOLD_CENTS'),
            'nickname': services.public_nickname(request.user),
            'profile': None,
        }
        if profile is None:
            return Response(data)

        data['profile'] = {
            'status': profile.status,
            'suspended_reason': profile.suspended_reason if not profile.is_active else '',
            'code': profile.code,
            'share_path': f'/?pr={profile.code}',
            'code_changes_left': services.code_changes_left(profile),
            'show_in_leaderboard': profile.show_in_leaderboard,
            'joined_at': profile.created_at,
            'terms_version': profile.terms_version,
            'terms_outdated': profile.terms_version != value('TERMS_VERSION'),
        }
        totals = services.profile_totals(profile)
        totals['clicks_total'] = services.clicks(profile)
        totals['clicks_30d'] = services.clicks(profile, days=30)
        data['totals'] = totals

        events = list(services.events_for_pr())
        seen = {e.id for e in events}
        extra_ids = set(PrCommission.objects.filter(profile=profile).values_list('event_id', flat=True)) - seen
        events += list(Event.objects.filter(id__in=extra_ids).order_by('date', 'id'))
        rows = []
        for event in events:
            rule = getattr(event, 'pr_rule', None) if event.id in seen else None
            board = services.leaderboard(event, me=profile)
            rows.append({
                'event': _event_brief(event),
                'programme_open': rule is not None,
                'rules': _rule_public(rule, profile) if rule else None,
                **services.profile_totals(profile, event),
                'rank': board['me']['rank'] if board['me'] else None,
                'participants': board['participants'],
            })
        data['events'] = rows

        payable = totals['commission_payable_cents']
        details = PrPayoutDetails.objects.filter(profile=profile).first()
        open_payout = services.open_payout(profile)
        data['payout'] = {
            'payable_cents': payable,
            'can_request': profile.is_active and payable > 0 and payable >= value('PAYOUT_THRESHOLD_CENTS'),
            'open_request': {'requested_at': open_payout.requested_at} if open_payout else None,
            'details': {
                'full_name': details.full_name,
                'fiscal_code': mask(details.fiscal_code, 3, 1),
                'iban': mask(details.iban, 4, 4),
            } if details else None,
            'history': [
                {'amount_cents': p.amount_cents, 'paid_at': p.paid_at, 'reference': p.reference}
                for p in profile.payouts.filter(status=PrPayout.STATUS_PAID)
            ],
        }
        return Response(data)

    def patch(self, request):
        profile = services.get_profile(request.user)
        if profile is None:
            return _error('not_pr', 'Non sei un PR.', status.HTTP_404_NOT_FOUND)
        s = MeUpdateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        profile.show_in_leaderboard = s.validated_data['show_in_leaderboard']
        profile.save(update_fields=['show_in_leaderboard'])
        return Response({'show_in_leaderboard': profile.show_in_leaderboard})


class JoinView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        s = JoinSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            profile, created = services.join(request.user, accept_terms=s.validated_data['accept_terms'],
                                             nickname=s.validated_data['nickname'])
        except services.PrError as exc:
            return _pr_error(exc)
        return Response({'code': profile.code, 'status': profile.status},
                        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class CodeView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [throttles.CodeChangeUser]

    def post(self, request):
        s = CodeSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        profile = services.get_profile(request.user)
        if profile is None:
            return _error('not_pr', 'Diventa PR per scegliere il tuo codice.', status.HTTP_404_NOT_FOUND)
        try:
            code = services.change_code(request.user, s.validated_data['code'])
        except services.PrError as exc:
            return _pr_error(exc)
        profile.refresh_from_db()
        return Response({'code': code, 'share_path': f'/?pr={code}',
                         'code_changes_left': services.code_changes_left(profile)})


def _allowed_origins(request):
    origins = {request.build_absolute_uri('/').rstrip('/')}
    for name in ('FRONTEND_URL', 'SITE_URL'):
        url = (getattr(settings, name, '') or '').rstrip('/')
        if url:
            origins.add(url)
    return origins


class QrView(APIView):
    """QR of the PR link, as SVG text. `origin` = the site address the page is on."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        import qrcode
        import qrcode.image.svg

        profile = services.get_profile(request.user)
        if profile is None:
            return _error('not_pr', 'Non sei un PR.', status.HTTP_404_NOT_FOUND)
        origin = (request.query_params.get('origin') or getattr(settings, 'FRONTEND_URL', '') or '').rstrip('/')
        parts = urlsplit(origin)
        if parts.scheme not in ('http', 'https') or not parts.netloc or parts.path or parts.query \
                or origin not in _allowed_origins(request):
            return _error('origin_not_allowed', 'Indirizzo del sito non riconosciuto.')
        url = f'{origin}/?pr={profile.code}'
        img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=2)
        buf = io.BytesIO()
        img.save(buf)
        return Response({'url': url, 'svg': buf.getvalue().decode('utf-8')})


class PayoutRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        profile = services.get_profile(request.user)
        if profile is None:
            return _error('not_pr', 'Non sei un PR.', status.HTTP_404_NOT_FOUND)
        s = PayoutRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            payout = services.request_payout(profile, **s.validated_data)
        except services.PrError as exc:
            return _pr_error(exc)
        return Response({'requested_at': payout.requested_at}, status=status.HTTP_201_CREATED)


class LeaderboardView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        try:
            # Only events the public can see: no titles or numbers of draft events
            event = Event.objects.get(pk=int(request.query_params.get('event', '')),
                                      status__in=('PUBLISHED', 'CONCLUDED'))
        except (ValueError, Event.DoesNotExist):
            return _error('event_not_found', 'Evento non trovato.', status.HTTP_404_NOT_FOUND)
        return Response({'event': _event_brief(event),
                         **services.leaderboard(event, me=services.get_profile(request.user))})


class ClickView(APIView):
    """The public site reports a visit through a PR link (?pr=CODE). Optional, no personal data."""
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [throttles.ClickIP]

    def post(self, request):
        s = ClickSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        services.record_click(s.validated_data['code'])
        # Same answer for valid and unknown codes: this is not a way to test codes
        return Response(status=status.HTTP_204_NO_CONTENT)


class ValidateView(APIView):
    """GET /api/biglietteria/pr-codes/validate/?code=<c>&event=<id> (contract with the public site)."""
    authentication_classes = [throttles.OptionalJWT]
    permission_classes = [AllowAny]
    throttle_classes = [throttles.ValidateIP, throttles.ValidateUser]

    def get(self, request):
        code = (request.query_params.get('code') or '').strip()
        raw_event = request.query_params.get('event') or ''
        if not code or len(code) > 40 or not raw_event.isdigit():
            return _error('invalid_request', 'Servono code ed event.')
        event = Event.objects.filter(pk=int(raw_event)).first()
        reason, profile, rule = services.check_code(code, event, request.user)
        if reason:
            return Response({'valid': False, 'reason': reason})
        return Response({'valid': True, 'discount': services.discount_info(rule, profile)})


# --- organizer panel (pr.manage) ------------------------------------------------


def _profiles_with_numbers(qs, event=None):
    f = Q(commissions__event=event) if event else Q()
    return qs.annotate(
        n_tickets=Count('commissions', filter=f & Q(commissions__status__in=PrCommission.COUNTED), distinct=True),
        n_accrued=Sum('commissions__amount_cents', filter=f & Q(commissions__status=PrCommission.STATUS_ACCRUED)),
        n_paid=Sum('commissions__amount_cents', filter=f & Q(commissions__status=PrCommission.STATUS_PAID)),
    )


def _profile_row(p):
    payable = services._sum(services.payable_commissions(p))
    return {
        'id': p.id,
        'user_id': p.user_id,
        'username': p.user.username,
        'email': p.user.email,
        'name': f'{p.user.first_name} {p.user.last_name}'.strip(),
        'nickname': services.public_nickname(p.user),
        'code': p.code,
        'status': p.status,
        'suspended_reason': p.suspended_reason,
        'joined_at': p.created_at,
        'tickets_sold': p.n_tickets,
        'commission_accrued_cents': p.n_accrued or 0,
        'commission_payable_cents': payable,
        'commission_paid_cents': p.n_paid or 0,
        'clicks_total': services.clicks(p),
        'has_payout_details': hasattr(p, 'payout_details'),
        'payout_requested_at': (services.open_payout(p).requested_at if services.open_payout(p) else None),
    }


class AdminProfilesView(APIView):
    permission_classes = [CanManagePr]

    def get(self, request):
        qs = PrProfile.objects.select_related('user', 'payout_details').order_by('-created_at')
        s = request.query_params.get('status')
        if s in (PrProfile.STATUS_ACTIVE, PrProfile.STATUS_SUSPENDED):
            qs = qs.filter(status=s)
        search = (request.query_params.get('search') or '').strip()
        if search:
            qs = qs.filter(Q(user__username__icontains=search) | Q(user__email__icontains=search)
                           | Q(id__in=PrCode.objects.filter(code__icontains=search).values('profile_id')))
        event = None
        if (request.query_params.get('event') or '').isdigit():
            event = Event.objects.filter(pk=int(request.query_params['event'])).first()
        rows = [_profile_row(p) for p in _profiles_with_numbers(qs, event)]
        return Response({'results': rows, 'count': len(rows)})


class AdminProfileDetailView(APIView):
    permission_classes = [CanManagePr]

    def get(self, request, pk):
        p = get_object_or_404(_profiles_with_numbers(PrProfile.objects.select_related('user')), pk=pk)
        data = _profile_row(p)
        data['codes'] = [{'code': c.code, 'created_at': c.created_at, 'retired_at': c.retired_at}
                         for c in p.codes.order_by('created_at')]
        per_event = []
        for event_id in p.commissions.values_list('event_id', flat=True).distinct():
            event = Event.objects.get(pk=event_id)
            per_event.append({'event': _event_brief(event), **services.profile_totals(p, event),
                              'reversed_after_payout': p.commissions.filter(event=event,
                                                                            reversed_after_payout=True).count()})
        data['events'] = per_event
        details = PrPayoutDetails.objects.filter(profile=p).first()
        data['payout_details'] = {
            'full_name': details.full_name, 'fiscal_code': details.fiscal_code, 'address': details.address,
            'iban': details.iban, 'occasional_work_accepted_at': details.occasional_work_accepted_at,
            'updated_at': details.updated_at,
        } if details else None
        data['payouts'] = [{'id': x.id, 'status': x.status, 'requested_at': x.requested_at,
                            'amount_cents': x.amount_cents, 'paid_at': x.paid_at, 'reference': x.reference,
                            'note': x.note} for x in p.payouts.all()]
        return Response(data)


class AdminSuspendView(APIView):
    permission_classes = [CanManagePr]
    suspend = True

    def post(self, request, pk):
        profile = get_object_or_404(PrProfile, pk=pk)
        s = SuspendSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        services.set_suspended(profile, self.suspend, by=request.user, reason=s.validated_data['reason'])
        return Response({'id': profile.id, 'status': profile.status})


class AdminMarkPaidView(APIView):
    permission_classes = [CanManagePr]

    def post(self, request, pk):
        profile = get_object_or_404(PrProfile, pk=pk)
        s = MarkPaidSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            payout = services.mark_paid(profile, request.user, **s.validated_data)
        except services.PrError as exc:
            return _pr_error(exc)
        return Response({'id': payout.id, 'amount_cents': payout.amount_cents, 'paid_at': payout.paid_at})


class AdminEventsView(APIView):
    permission_classes = [CanManagePr]

    def get(self, request):
        events = Event.objects.exclude(status='ARCHIVED').order_by('-date', '-id')
        rules = {r.event_id: r for r in PrEventRule.objects.filter(event__in=events)}
        return Response([{**_event_brief(e), 'status': e.status,
                          'programme_enabled': bool(rules.get(e.id) and rules[e.id].enabled)} for e in events])


class AdminRuleView(APIView):
    permission_classes = [CanManagePr]

    def _payload(self, event, rule):
        categories = [{'id': c.id, 'name': c.name, 'price': str(c.price)} for c in event.ticket_categories.all()]
        return {'event': _event_brief(event), 'categories': categories,
                'rule': RuleSerializer(rule).data if rule else None}

    def get(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id)
        return Response(self._payload(event, PrEventRule.objects.filter(event=event).first()))

    def put(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id)
        rule = PrEventRule.objects.filter(event=event).first()
        s = RuleSerializer(rule, data=request.data, partial=rule is not None, context={'event': event})
        s.is_valid(raise_exception=True)
        rule = s.save(event=event, updated_by=request.user)
        return Response(self._payload(event, rule))


class AdminEventSummaryView(APIView):
    permission_classes = [CanManagePr]

    def get(self, request, event_id):
        event = get_object_or_404(Event, pk=event_id)
        return Response({'event': _event_brief(event), **services.event_summary(event)})


def _payable_rows():
    rows = []
    payable = services.payable_commissions().values('profile_id').annotate(
        amount=Sum('amount_cents'), tickets=Count('id'))
    profiles = {p.id: p for p in PrProfile.objects.select_related('user', 'payout_details')
                .filter(id__in=[r['profile_id'] for r in payable])}
    for r in payable:
        p = profiles[r['profile_id']]
        details = getattr(p, 'payout_details', None)
        open_payout = services.open_payout(p)
        rows.append({'profile': p, 'details': details, 'amount_cents': r['amount'], 'tickets': r['tickets'],
                     'requested_at': open_payout.requested_at if open_payout else None})
    rows.sort(key=lambda x: -x['amount_cents'])
    return rows


class AdminPayoutsView(APIView):
    """Commissions to pay now (events older than PAYOUT_HOLD_DAYS)."""
    permission_classes = [CanManagePr]

    def get(self, request):
        return Response({
            'hold_days': value('PAYOUT_HOLD_DAYS'),
            'threshold_cents': value('PAYOUT_THRESHOLD_CENTS'),
            'results': [{
                'profile_id': r['profile'].id, 'code': r['profile'].code, 'status': r['profile'].status,
                'nickname': services.public_nickname(r['profile'].user), 'email': r['profile'].user.email,
                'amount_cents': r['amount_cents'], 'tickets': r['tickets'], 'requested_at': r['requested_at'],
                'has_payout_details': r['details'] is not None,
            } for r in _payable_rows()],
        })


def _csv_safe(value):
    """Text the PR typed (name, address) must not become a formula in Excel/LibreOffice."""
    text = '' if value is None else str(value)
    return "'" + text if text[:1] in ('=', '+', '-', '@', '\t', '\r') else text


class AdminPayoutsCsvView(APIView):
    permission_classes = [CanManagePr]

    def get(self, request):
        out = io.StringIO()
        out.write('﻿')
        w = csv.writer(out, delimiter=';')
        w.writerow(['id_pr', 'codice', 'stato_pr', 'email', 'nome_cognome', 'codice_fiscale', 'indirizzo', 'iban',
                    'biglietti', 'importo_eur', 'richiesta_il', 'prestazione_occasionale_accettata_il'])
        for r in _payable_rows():
            p, d = r['profile'], r['details']
            w.writerow([p.id, _csv_safe(p.code), p.status, _csv_safe(p.user.email),
                        _csv_safe(d.full_name if d else ''), _csv_safe(d.fiscal_code if d else ''),
                        _csv_safe(d.address if d else ''), _csv_safe(d.iban if d else ''), r['tickets'],
                        f"{r['amount_cents'] / 100:.2f}".replace('.', ','),
                        r['requested_at'].isoformat() if r['requested_at'] else '',
                        d.occasional_work_accepted_at.isoformat() if d else ''])
        name = f"provvigioni-pr-da-pagare-{timezone.now().date().isoformat()}.csv"
        response = HttpResponse(out.getvalue(), content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="{name}"'
        response['Cache-Control'] = 'no-store'
        return response

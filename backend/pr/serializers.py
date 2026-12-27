import re
from decimal import Decimal

from rest_framework import serializers

from api.models import TicketCategory

from .models import PrEventRule


class JoinSerializer(serializers.Serializer):
    accept_terms = serializers.BooleanField()
    nickname = serializers.CharField(max_length=40, required=False, allow_blank=True, default='')


class CodeSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=40)


class MeUpdateSerializer(serializers.Serializer):
    show_in_leaderboard = serializers.BooleanField()


class ClickSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=40)


class SuspendSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')


class MarkPaidSerializer(serializers.Serializer):
    reference = serializers.CharField(max_length=100, required=False, allow_blank=True, default='')
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')


_CF = re.compile(r'^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$')


def iban_ok(iban):
    if not re.match(r'^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$', iban):
        return False
    moved = iban[4:] + iban[:4]
    digits = ''.join(str(int(ch, 36)) for ch in moved)
    return int(digits) % 97 == 1


class PayoutRequestSerializer(serializers.Serializer):
    """Data to pay a PR. TODO legale: fields to be confirmed with the commercialista."""
    full_name = serializers.CharField(max_length=150)
    fiscal_code = serializers.CharField(max_length=20)
    address = serializers.CharField(max_length=300)
    iban = serializers.CharField(max_length=50)
    accept_occasional = serializers.BooleanField()

    def validate_full_name(self, v):
        v = ' '.join(v.split())
        if len(v) < 3:
            raise serializers.ValidationError('Scrivi nome e cognome.')
        return v

    def validate_fiscal_code(self, v):
        v = re.sub(r'\s+', '', v).upper()
        if not _CF.match(v):
            raise serializers.ValidationError('Codice fiscale non valido.')
        return v

    def validate_address(self, v):
        v = ' '.join(v.split())
        if len(v) < 5:
            raise serializers.ValidationError('Scrivi l\'indirizzo di residenza.')
        return v

    def validate_iban(self, v):
        v = re.sub(r'\s+', '', v).upper()
        if not iban_ok(v):
            raise serializers.ValidationError('IBAN non valido.')
        return v


class LevelSerializer(serializers.Serializer):
    from_ticket = serializers.IntegerField(min_value=1, max_value=100000)
    commission_cents = serializers.IntegerField(min_value=0, max_value=100000)


class RuleSerializer(serializers.ModelSerializer):
    discount_categories = serializers.PrimaryKeyRelatedField(many=True, required=False,
                                                             queryset=TicketCategory.objects.all())
    commission_categories = serializers.PrimaryKeyRelatedField(many=True, required=False,
                                                               queryset=TicketCategory.objects.all())
    commission_levels = LevelSerializer(many=True, required=False)

    class Meta:
        model = PrEventRule
        fields = ['enabled', 'discount_type', 'discount_value', 'fixed_scope', 'max_discount_cents',
                  'discount_categories', 'max_discounted_orders_per_pr', 'commission_cents',
                  'commission_levels', 'commission_categories', 'updated_at']
        read_only_fields = ['updated_at']

    def validate(self, data):
        event = self.context['event']
        for field in ('discount_categories', 'commission_categories'):
            if any(c.event_id != event.id for c in data.get(field, [])):
                raise serializers.ValidationError({field: 'Fascia di un altro evento.'})
        kind = data.get('discount_type', getattr(self.instance, 'discount_type', PrEventRule.DISCOUNT_NONE))
        amount = data.get('discount_value', getattr(self.instance, 'discount_value', Decimal('0')))
        if amount < 0:
            raise serializers.ValidationError({'discount_value': 'Non può essere negativo.'})
        if kind == PrEventRule.DISCOUNT_PERCENT and amount > 100:
            raise serializers.ValidationError({'discount_value': 'Al massimo 100%.'})
        levels = data.get('commission_levels')
        if levels is not None:
            starts = [lvl['from_ticket'] for lvl in levels]
            if len(starts) != len(set(starts)):
                raise serializers.ValidationError({'commission_levels': 'Due livelli partono dallo stesso biglietto.'})
            data['commission_levels'] = sorted(
                [{'from_ticket': lvl['from_ticket'], 'commission_cents': lvl['commission_cents']} for lvl in levels],
                key=lambda lvl: lvl['from_ticket'])
        return data


def mask(text, keep_start=2, keep_end=4):
    text = text or ''
    if len(text) <= keep_start + keep_end:
        return '*' * len(text)
    return text[:keep_start] + '*' * (len(text) - keep_start - keep_end) + text[-keep_end:]

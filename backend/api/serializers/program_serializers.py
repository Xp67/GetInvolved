"""Programma della serata (docs/VETRINA.md, "Programma della serata")."""
from django.db import transaction
from rest_framework import serializers

from ..models import EventProgramItem

PROGRAM_MAX_ITEMS = 30


class EventProgramItemSerializer(serializers.ModelSerializer):
    # "HH:MM" in uscita; in entrata anche "HH:MM:SS"
    time = serializers.TimeField(format='%H:%M', input_formats=['%H:%M', '%H:%M:%S'])
    title = serializers.CharField(max_length=120, trim_whitespace=True)
    text = serializers.CharField(
        max_length=EventProgramItem.TEXT_MAX, allow_blank=True, required=False, default='', trim_whitespace=True,
    )

    class Meta:
        model = EventProgramItem
        fields = ['id', 'time', 'title', 'text', 'order']
        read_only_fields = ['id', 'order']


class EventProgramSerializer(serializers.Serializer):
    """``PUT /api/event/<id>/program/``: ``{"program": [{time, title, text}, ...]}``.

    Sostituisce l'intera lista; l'ordine è quello dell'elenco inviato.
    """

    program = EventProgramItemSerializer(many=True, allow_empty=True)

    def validate_program(self, items):
        if len(items) > PROGRAM_MAX_ITEMS:
            raise serializers.ValidationError(f'Al massimo {PROGRAM_MAX_ITEMS} righe nel programma.')
        return items

    def save(self, **kwargs):
        event = self.context['event']
        items = self.validated_data['program']
        with transaction.atomic():
            event.program_items.all().delete()
            EventProgramItem.objects.bulk_create([
                EventProgramItem(event=event, time=i['time'], title=i['title'], text=i.get('text', ''), order=n)
                for n, i in enumerate(items)
            ])
        return event

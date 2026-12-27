from rest_framework import serializers

from api.models import Event

from . import font_caricati
from .models import SHOWCASE_SET_STATUSES, EventTheme, FontCaricato, SiteSettings, validate_hex_color

COLOR_FIELDS = ('primary_color', 'accent_color', 'text_color', 'surface_color')


class HexColorField(serializers.CharField):
    """``#RRGGBB``, salvato in maiuscolo."""

    def __init__(self, **kwargs):
        kwargs.setdefault('max_length', 7)
        super().__init__(**kwargs)
        self.validators.append(validate_hex_color)

    def to_internal_value(self, data):
        return super().to_internal_value(data).strip().upper()


class EventThemeSerializer(serializers.ModelSerializer):
    """Allestimento di un evento nel pannello (JSON o multipart per le immagini).

    ``background_color`` è il campo che ``Event`` aveva già: si scrive sull'evento.
    Hero e locandina si caricano dall'editor dell'evento e qui sono in sola lettura;
    il logo dell'evento si carica qui.
    """

    primary_color = HexColorField(required=False)
    accent_color = HexColorField(required=False)
    text_color = HexColorField(required=False)
    surface_color = HexColorField(required=False)
    background_color = HexColorField(source='event.background_color', required=False)
    hero_image = serializers.ImageField(source='event.hero_image', read_only=True)
    poster_image = serializers.ImageField(source='event.poster_image', read_only=True)
    remove_background_image = serializers.BooleanField(write_only=True, required=False, default=False)
    remove_og_image = serializers.BooleanField(write_only=True, required=False, default=False)
    remove_logo = serializers.BooleanField(write_only=True, required=False, default=False)
    event_id = serializers.IntegerField(source='event.pk', read_only=True)
    event_title = serializers.CharField(source='event.title', read_only=True)
    event_status = serializers.CharField(source='event.status', read_only=True)
    # Font scaricati (font_caricati.py): l'id per scegliere, null o '' per
    # tornare al font in bundle; *_info per il pannello (nome, fonte, licenza).
    heading_font_custom = serializers.PrimaryKeyRelatedField(
        queryset=FontCaricato.objects.all(), allow_null=True, required=False,
        error_messages={'does_not_exist': 'Font inesistente.'},
    )
    body_font_custom = serializers.PrimaryKeyRelatedField(
        queryset=FontCaricato.objects.all(), allow_null=True, required=False,
        error_messages={'does_not_exist': 'Font inesistente.'},
    )
    heading_font_custom_info = serializers.SerializerMethodField()
    body_font_custom_info = serializers.SerializerMethodField()

    class Meta:
        model = EventTheme
        fields = [
            'event_id', 'event_title', 'event_status',
            'background_color', 'surface_color', 'text_color', 'primary_color', 'accent_color',
            'heading_font', 'body_font', 'heading_font_custom', 'body_font_custom',
            'heading_font_custom_info', 'body_font_custom_info', 'background_image', 'og_image',
            'hero_image', 'poster_image', 'logo',
            'remove_background_image', 'remove_og_image', 'remove_logo', 'updated_at',
        ]
        read_only_fields = ['updated_at']
        extra_kwargs = {
            'background_image': {'required': False, 'allow_null': True},
            'og_image': {'required': False, 'allow_null': True},
            'logo': {'required': False, 'allow_null': True},
        }

    def get_heading_font_custom_info(self, obj):
        return font_caricati.summary(obj.heading_font_custom)

    def get_body_font_custom_info(self, obj):
        return font_caricati.summary(obj.body_font_custom)

    def _check_kind(self, font, kind):
        if font is not None and font.kind != kind:
            raise serializers.ValidationError(
                'Questo font è stato scaricato per i titoli.' if font.kind == 'heading'
                else 'Questo font è stato scaricato per il testo.'
            )
        return font

    def validate_heading_font_custom(self, font):
        return self._check_kind(font, 'heading')

    def validate_body_font_custom(self, font):
        return self._check_kind(font, 'body')

    def update(self, instance, validated_data):
        event_data = validated_data.pop('event', {})
        for flag, field in (
            ('remove_background_image', 'background_image'),
            ('remove_og_image', 'og_image'),
            ('remove_logo', 'logo'),
        ):
            if validated_data.pop(flag, False) and field not in validated_data:
                validated_data[field] = None
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if 'background_color' in event_data:
            event = instance.event
            event.background_color = event_data['background_color']
            event.save(update_fields=['background_color'])
        return instance


class ShowcaseEventSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = Event
        fields = ['id', 'title', 'status', 'date']


class SiteSettingsSerializer(serializers.ModelSerializer):
    showcase_event = serializers.PrimaryKeyRelatedField(
        queryset=Event.objects.all(), allow_null=True,
        error_messages={'does_not_exist': 'Evento inesistente.'},
    )
    showcase_event_details = ShowcaseEventSummarySerializer(source='showcase_event', read_only=True)
    updated_by_name = serializers.SerializerMethodField()

    class Meta:
        model = SiteSettings
        fields = ['showcase_event', 'showcase_event_details', 'updated_at', 'updated_by_name']
        read_only_fields = ['updated_at']

    def get_updated_by_name(self, obj):
        user = obj.updated_by
        if not user:
            return None
        return f'{user.first_name} {user.last_name}'.strip() or user.username

    def validate_showcase_event(self, event):
        if event is not None and event.status not in SHOWCASE_SET_STATUSES:
            raise serializers.ValidationError(
                'In vetrina può andare solo un evento pubblicato: pubblicalo prima.'
            )
        return event

from rest_framework import serializers

from .models import Intro, Tappa


class FormBooleanField(serializers.BooleanField):
    """In multipart un booleano assente resta assente (DRF lo leggerebbe come False)."""

    default_empty_html = serializers.empty


class _ImageRemoveMixin:
    """``remove_immagine=true`` toglie l'immagine (se non se ne carica una nuova)."""

    def _apply_remove(self, validated_data):
        if validated_data.pop('remove_immagine', False) and 'immagine' not in validated_data:
            validated_data['immagine'] = None
        return validated_data


class IntroSerializer(_ImageRemoveMixin, serializers.ModelSerializer):
    remove_immagine = serializers.BooleanField(write_only=True, required=False, default=False)

    class Meta:
        model = Intro
        fields = ['titolo', 'testo', 'immagine', 'remove_immagine', 'updated_at']
        read_only_fields = ['updated_at']
        extra_kwargs = {'immagine': {'required': False, 'allow_null': True}}

    def update(self, instance, validated_data):
        return super().update(instance, self._apply_remove(validated_data))


class TappaSerializer(_ImageRemoveMixin, serializers.ModelSerializer):
    remove_immagine = serializers.BooleanField(write_only=True, required=False, default=False)
    anno = serializers.IntegerField(min_value=1900, max_value=2100, required=False)
    pubblicata = FormBooleanField(required=False)

    class Meta:
        model = Tappa
        fields = [
            'id', 'anno', 'data', 'titolo', 'testo', 'immagine', 'remove_immagine',
            'tipo', 'luogo', 'pubblicata', 'ordine', 'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']
        extra_kwargs = {'immagine': {'required': False, 'allow_null': True}}

    def validate(self, attrs):
        data = attrs.get('data', getattr(self.instance, 'data', None))
        anno = attrs.get('anno', getattr(self.instance, 'anno', None))
        if anno is None:
            if data is None:
                raise serializers.ValidationError({'anno': 'Indica l\'anno della tappa.'})
            attrs['anno'] = anno = data.year
        if data is not None and data.year != anno:
            raise serializers.ValidationError(
                {'data': f'La data è del {data.year}, l\'anno della tappa è {anno}.'}
            )
        return attrs

    def create(self, validated_data):
        validated_data.pop('remove_immagine', None)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        return super().update(instance, self._apply_remove(validated_data))

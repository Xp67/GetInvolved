"""Chi siamo: la storia del gruppo sul sito pubblico (docs/CHI_SIAMO.md).

- ``Intro``: il testo d'apertura della pagina, una sola riga (pk=1, ``Intro.load()``).
- ``Tappa``: un momento della storia, un evento fatto o una trasformazione del
  brand. Il sito le mostra in ordine cronologico: anno, data (se c'è), poi
  l'ordine manuale per le tappe dello stesso giorno o dello stesso anno.
"""
from django.core.exceptions import ValidationError
from django.core.validators import FileExtensionValidator, MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F

# Immagini: stessi formati che il sito sa mostrare, al massimo 5 MB.
IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif']
IMAGE_MAX_BYTES = 5 * 1024 * 1024


def validate_image_size(file):
    if file and getattr(file, 'size', 0) > IMAGE_MAX_BYTES:
        raise ValidationError('Immagine troppo grande: al massimo 5 MB.', code='immagine_troppo_grande')


IMAGE_VALIDATORS = [
    FileExtensionValidator(IMAGE_EXTENSIONS, message='Formato non ammesso: usa JPG, PNG, WebP o GIF.'),
    validate_image_size,
]


class Intro(models.Model):
    """Apertura della pagina: sempre la riga pk=1."""

    titolo = models.CharField(max_length=200, blank=True)
    testo = models.TextField(blank=True)
    immagine = models.ImageField(upload_to='chisiamo/intro/', null=True, blank=True, validators=IMAGE_VALIDATORS)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'intro di Chi siamo'
        verbose_name_plural = 'intro di Chi siamo'

    def __str__(self):
        return self.titolo or 'Intro di Chi siamo'

    @classmethod
    def load(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)


class Tappa(models.Model):
    TIPO_EVENTO = 'evento'
    TIPO_BRAND = 'brand'
    TIPO_CHOICES = [
        (TIPO_EVENTO, 'Evento'),
        (TIPO_BRAND, 'Brand'),
    ]

    anno = models.PositiveSmallIntegerField(validators=[MinValueValidator(1900), MaxValueValidator(2100)])
    data = models.DateField(null=True, blank=True)
    titolo = models.CharField(max_length=200)
    testo = models.TextField(blank=True)
    immagine = models.ImageField(upload_to='chisiamo/tappe/', null=True, blank=True, validators=IMAGE_VALIDATORS)
    tipo = models.CharField(max_length=10, choices=TIPO_CHOICES, default=TIPO_EVENTO)
    luogo = models.CharField(max_length=200, blank=True)
    pubblicata = models.BooleanField(default=True)
    ordine = models.PositiveIntegerField(default=0, help_text='Ordine tra le tappe dello stesso anno o giorno.')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'tappa'
        verbose_name_plural = 'tappe'
        # Senza data la tappa vale per "l'anno": viene prima di quelle datate.
        ordering = ['anno', F('data').asc(nulls_first=True), 'ordine', 'id']

    def __str__(self):
        return f'{self.anno} - {self.titolo}'

    def clean(self):
        if self.data and self.anno and self.data.year != self.anno:
            raise ValidationError({'data': f'La data è del {self.data.year}, l\'anno della tappa è {self.anno}.'})

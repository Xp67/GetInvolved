"""Vetrina del sito: quale evento mostra la home e con quale allestimento.

- ``EventTheme``: l'allestimento (colori, font dei titoli e del testo, sfondo, immagine
  social) di **un** evento, in un modello one-to-one con ``api.Event``. Si
  prepara il look dell'evento successivo senza toccare quello in vetrina.
  Colore di sfondo, hero e locandina restano i campi che ``Event`` aveva già
  (``background_color``, ``hero_image``, ``poster_image``): il tema li riusa.
  Il logo dell'evento (``logo``, sopra la data nella home) è del tema; il logo
  dell'organizzatore (``Event.organizer_logo``) resta per i biglietti.
- ``SiteSettings``: impostazioni uniche del sito (una sola riga, pk=1) con
  l'evento in vetrina.
"""
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator
from django.db import models

HEX_COLOR_MESSAGE = 'Colore non valido: usa il formato #RRGGBB (per esempio #FF6600).'
validate_hex_color = RegexValidator(r'^#[0-9A-Fa-f]{6}$', HEX_COLOR_MESSAGE, code='colore_non_valido')

# Stati con cui un evento può restare in vetrina. Metterlo in vetrina richiede
# PUBLISHED; dopo la festa il job lo porta a CONCLUDED e la home lo mostra
# ancora (vendite chiuse) finché un admin non mette in vetrina il successivo.
SHOWCASE_SET_STATUSES = ('PUBLISHED',)
SHOWCASE_VISIBLE_STATUSES = ('PUBLISHED', 'CONCLUDED')


class EventTheme(models.Model):
    # Liste chiuse: il sito pubblico ha i font in bundle (nessuna richiesta a
    # servizi esterni) e la chiave decide la famiglia CSS. Le stesse chiavi sono
    # in shared/src/vetrina/fonts.ts (famiglie) e nei caricatori del sito e del
    # pannello: un font nuovo va aggiunto in tutti e tre i posti.
    # Tutti OFL-1.1 tranne Permanent Marker e Special Elite (Apache-2.0); tutti
    # con le lettere accentate dell'italiano nel sottoinsieme latin.
    FONT_SISTEMA = 'sistema'
    HEADING_FONT_CHOICES = [
        (FONT_SISTEMA, 'Sistema (leggibile, predefinito)'),
        ('roboto', 'Roboto'),
        ('serif', 'Serif classico'),
        ('creepster', 'Creepster (horror)'),
        ('nosifer', 'Nosifer (horror, sangue)'),
        ('butcherman', 'Butcherman (horror, graffiato)'),
        ('metal-mania', 'Metal Mania (metal)'),
        ('unifraktur', 'UnifrakturMaguntia (gotico)'),
        ('bebas-neue', 'Bebas Neue (condensato, maiuscolo)'),
        ('oswald', 'Oswald (condensato)'),
        ('anton', 'Anton (condensato, pesante)'),
        ('abril-fatface', 'Abril Fatface (retrò)'),
        ('playfair', 'Playfair Display (elegante)'),
        ('permanent-marker', 'Permanent Marker (scritto a mano)'),
        ('special-elite', 'Special Elite (macchina da scrivere)'),
    ]
    FONT_CHOICES = HEADING_FONT_CHOICES  # nome storico

    BODY_FONT_ARCHIVO = 'archivo'
    BODY_FONT_CHOICES = [
        (BODY_FONT_ARCHIVO, 'Archivo (predefinito)'),
        ('inter', 'Inter'),
        ('work-sans', 'Work Sans'),
        ('ibm-plex-sans', 'IBM Plex Sans'),
        ('merriweather-sans', 'Merriweather Sans'),
        ('lora', 'Lora (serif)'),
    ]

    event = models.OneToOneField(
        'api.Event', on_delete=models.CASCADE, primary_key=True, related_name='theme',
    )
    primary_color = models.CharField(max_length=7, default='#7C3AED', validators=[validate_hex_color])
    accent_color = models.CharField(max_length=7, default='#F59E0B', validators=[validate_hex_color])
    text_color = models.CharField(max_length=7, default='#111827', validators=[validate_hex_color])
    surface_color = models.CharField(max_length=7, default='#FFFFFF', validators=[validate_hex_color])
    heading_font = models.CharField(max_length=20, choices=HEADING_FONT_CHOICES, default=FONT_SISTEMA)
    body_font = models.CharField(max_length=20, choices=BODY_FONT_CHOICES, default=BODY_FONT_ARCHIVO)
    # Font scaricati dall'admin (Google Fonts o un indirizzo) e ospitati nei
    # media: se ci sono vincono sulla chiave in bundle qui sopra.
    heading_font_custom = models.ForeignKey(
        'vetrina.FontCaricato', on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    body_font_custom = models.ForeignKey(
        'vetrina.FontCaricato', on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    background_image = models.ImageField(upload_to='vetrina/sfondi/', null=True, blank=True)
    og_image = models.ImageField(upload_to='vetrina/social/', null=True, blank=True)
    logo = models.ImageField(upload_to='vetrina/loghi/', null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'allestimento evento'
        verbose_name_plural = 'allestimenti eventi'

    def __str__(self):
        return f'Allestimento di {self.event}'


class FontCaricato(models.Model):
    """Un font scelto dall'admin da Google Fonts o da un indirizzo, scaricato una
    volta dal server e ospitato in ``MEDIA_ROOT/vetrina/font/<cartella>/``.

    I visitatori lo scaricano dai media del sito, mai da Google o dall'indirizzo
    di partenza. ``files`` ha solo dati controllati (vedi font_caricati.py):
    ``[{"path", "weight", "style", "format", "unicode_range", "subset"}]``; il
    CSS di partenza non si salva mai.
    """

    SOURCE_GOOGLE = 'google'
    SOURCE_URL = 'indirizzo'
    SOURCE_CHOICES = [(SOURCE_GOOGLE, 'Google Fonts'), (SOURCE_URL, 'Da indirizzo')]
    KIND_CHOICES = [('heading', 'Titoli'), ('body', 'Testo')]

    source = models.CharField(max_length=12, choices=SOURCE_CHOICES)
    kind = models.CharField(max_length=8, choices=KIND_CHOICES)
    family = models.CharField(max_length=100)
    css_name = models.CharField(max_length=120)
    category = models.CharField(max_length=20, blank=True, default='')
    license = models.CharField(max_length=120, blank=True, default='')
    source_url = models.URLField(max_length=2048)
    files = models.JSONField(default=list)
    size = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )

    class Meta:
        verbose_name = 'font caricato'
        verbose_name_plural = 'font caricati'
        indexes = [models.Index(fields=['source_url', 'kind'])]

    def __str__(self):
        return f'{self.family} ({self.get_source_display()}, {self.get_kind_display().lower()})'


class SiteSettings(models.Model):
    """Impostazioni uniche del sito: sempre la riga pk=1 (``SiteSettings.load()``)."""

    showcase_event = models.ForeignKey(
        'api.Event', on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )

    class Meta:
        verbose_name = 'impostazioni del sito'
        verbose_name_plural = 'impostazioni del sito'

    def __str__(self):
        return 'Impostazioni del sito'

    @classmethod
    def load(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def clean(self):
        event = self.showcase_event
        if event is not None and event.status not in SHOWCASE_SET_STATUSES:
            raise ValidationError({'showcase_event': 'In vetrina può andare solo un evento pubblicato.'})

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

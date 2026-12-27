from django.contrib import admin, messages

from . import servizi
from .models import Gioco, ObiettivoComunita, Partita, ProfiloGiocatore, PunteggioMigliore, Traguardo, Versamento


@admin.register(Gioco)
class GiocoAdmin(admin.ModelAdmin):
    list_display = ["nome", "slug", "evento", "attivo", "modalita_classifica", "punteggio_max", "durata_min_s", "verificatore"]
    list_filter = ["evento", "attivo", "modalita_classifica"]
    list_select_related = ["evento"]
    prepopulated_fields = {"slug": ["nome"]}
    fieldsets = [
        (None, {"fields": ["evento", "nome", "slug", "attivo", "modalita_classifica"]}),
        ("Limiti della partita", {"fields": ["punteggio_min", "punteggio_max", "durata_min_s", "durata_max_s", "caramelle_max_partita", "peso_caramella"]}),
        ("Limiti per utente", {"fields": ["partite_max_minuto", "partite_max_giorno"]}),
        ("Controlli specifici", {"fields": ["versione_regole", "verificatore"]}),
    ]


@admin.register(ProfiloGiocatore)
class ProfiloAdmin(admin.ModelAdmin):
    list_display = ["nickname", "utente", "escluso_classifiche", "aggiornato_il"]
    list_filter = ["escluso_classifiche"]
    search_fields = ["nickname", "utente__email", "utente__username"]
    raw_id_fields = ["utente"]


def _ricalcola(partite):
    fatte = set()
    for p in partite.select_related("gioco", "utente"):
        if (p.gioco_id, p.utente_id) not in fatte:
            fatte.add((p.gioco_id, p.utente_id))
            servizi.ricalcola_migliore(p.gioco, p.utente)


@admin.action(description="Annulla i punteggi selezionati (sospetti)")
def annulla(modeladmin, request, queryset):
    scelte = queryset.filter(stato=Partita.VALIDA)
    coppie = list(scelte.values_list("pk", flat=True))
    n = scelte.update(stato=Partita.ANNULLATA, motivo=f"Annullata da {request.user}")
    _ricalcola(Partita.objects.filter(pk__in=coppie))
    modeladmin.message_user(request, f"{n} partite annullate; classifiche ricalcolate.", messages.SUCCESS)


@admin.action(description="Ripristina le partite annullate selezionate")
def ripristina(modeladmin, request, queryset):
    scelte = queryset.filter(stato=Partita.ANNULLATA)
    coppie = list(scelte.values_list("pk", flat=True))
    n = scelte.update(stato=Partita.VALIDA, motivo="")
    _ricalcola(Partita.objects.filter(pk__in=coppie))
    modeladmin.message_user(request, f"{n} partite ripristinate; classifiche ricalcolate.", messages.SUCCESS)


@admin.register(Partita)
class PartitaAdmin(admin.ModelAdmin):
    list_display = ["id", "gioco", "utente", "stato", "punteggio", "caramelle", "durata_misurata_s", "verificata", "iniziata_il", "ip"]
    list_filter = ["gioco__evento", "gioco", "stato", "verificata"]
    search_fields = ["utente__email", "utente__profilo_giochi__nickname", "ip"]
    date_hierarchy = "iniziata_il"
    actions = [annulla, ripristina]
    readonly_fields = [
        "gioco", "utente", "token_id", "seme", "iniziata_il", "scade_il", "terminata_il", "punteggio", "caramelle",
        "durata_dichiarata_s", "durata_misurata_s", "dati", "verificata", "ip",
    ]
    fields = readonly_fields[:2] + ["stato", "motivo"] + readonly_fields[2:]
    list_select_related = ["gioco", "utente"]

    def has_add_permission(self, request):
        return False  # Le partite le apre solo il server.

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if change and "stato" in form.changed_data:
            servizi.ricalcola_migliore(obj.gioco, obj.utente)


@admin.action(description="Ricalcola dalle partite valide")
def ricalcola(modeladmin, request, queryset):
    for p in list(queryset.select_related("gioco", "utente")):
        servizi.ricalcola_migliore(p.gioco, p.utente)
    modeladmin.message_user(request, "Punteggi ricalcolati.", messages.SUCCESS)


@admin.register(PunteggioMigliore)
class PunteggioMiglioreAdmin(admin.ModelAdmin):
    list_display = ["gioco", "utente", "nickname", "punteggio", "ottenuto_il"]
    list_filter = ["gioco__evento", "gioco"]
    search_fields = ["utente__email", "utente__profilo_giochi__nickname"]
    ordering = ["gioco", "-punteggio", "ottenuto_il"]
    readonly_fields = ["gioco", "utente", "punteggio", "partita", "ottenuto_il"]
    actions = [ricalcola]

    @admin.display(description="Nickname")
    def nickname(self, obj):
        profilo = getattr(obj.utente, "profilo_giochi", None)
        return profilo.nickname if profilo else "—"

    def has_add_permission(self, request):
        return False


class TraguardoInline(admin.TabularInline):
    model = Traguardo
    extra = 1


@admin.register(ObiettivoComunita)
class ObiettivoAdmin(admin.ModelAdmin):
    list_display = ["titolo", "evento", "gioco", "metrica", "soglia", "avanzamento", "inizio", "fine", "attivo"]
    list_filter = ["evento", "attivo", "metrica", "gioco"]
    inlines = [TraguardoInline]

    @admin.display(description="Valore attuale")
    def avanzamento(self, obj):
        return f"{servizi.valore_obiettivo(obj)} / {obj.soglia}"


@admin.register(Versamento)
class VersamentoAdmin(admin.ModelAdmin):
    list_display = ["fonte", "caramelle", "gioco", "utente", "creato_il", "nota"]
    list_filter = ["fonte", "gioco"]
    raw_id_fields = ["utente"]

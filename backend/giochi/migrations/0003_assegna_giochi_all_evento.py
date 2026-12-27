# Passo 2 di 3: i giochi e gli obiettivi che esistono già vanno a un evento.
#
# - all'evento in vetrina (SiteSettings.showcase_event, qualunque sia il suo stato);
# - se non c'è, all'evento più recente (data della festa più recente; a pari data, o senza
#   data, l'ultimo creato);
# - se non esiste nessun evento restano senza evento: non compaiono sul sito finché un
#   admin non li assegna (o non li ricrea dal pannello nell'evento giusto).
#
# Gli obiettivi di un gioco prendono l'evento del gioco; quelli globali l'evento scelto.
# All'indietro non fa niente: le colonne le toglie il passo 1.

from django.db import migrations
from django.db.models import F


def evento_di_destinazione(apps):
    Event = apps.get_model("api", "Event")
    SiteSettings = apps.get_model("vetrina", "SiteSettings")
    in_vetrina = SiteSettings.objects.filter(pk=1).values_list("showcase_event_id", flat=True).first()
    if in_vetrina:
        return in_vetrina
    return (
        Event.objects.order_by(F("date").desc(nulls_last=True), "-created_at", "-id")
        .values_list("id", flat=True)
        .first()
    )


def assegna(apps, schema_editor):
    Gioco = apps.get_model("giochi", "Gioco")
    ObiettivoComunita = apps.get_model("giochi", "ObiettivoComunita")
    evento_id = evento_di_destinazione(apps)
    if evento_id is None:
        return
    Gioco.objects.filter(evento__isnull=True).update(evento_id=evento_id)
    for obiettivo in ObiettivoComunita.objects.filter(evento__isnull=True).select_related("gioco"):
        obiettivo.evento_id = obiettivo.gioco.evento_id if obiettivo.gioco_id else evento_id
        obiettivo.save(update_fields=["evento"])


class Migration(migrations.Migration):

    dependencies = [
        ("giochi", "0002_giochi_dell_evento"),
        ("vetrina", "0002_font_del_testo"),
    ]

    operations = [
        migrations.RunPython(assegna, migrations.RunPython.noop),
    ]

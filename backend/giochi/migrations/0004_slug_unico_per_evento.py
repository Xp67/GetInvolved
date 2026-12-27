# Passo 3 di 3: lo slug è unico dentro l'evento, non più in tutto il sito
# (ogni evento ha il suo "zucco", con la sua classifica).

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("giochi", "0003_assegna_giochi_all_evento"),
    ]

    operations = [
        migrations.AlterField(
            model_name="gioco",
            name="slug",
            field=models.SlugField(help_text="Unico dentro l'evento (lo stesso gioco torna con lo stesso slug in ogni evento)."),
        ),
        migrations.AddConstraint(
            model_name="gioco",
            constraint=models.UniqueConstraint(fields=("evento", "slug"), name="giochi_slug_unico_per_evento"),
        ),
    ]

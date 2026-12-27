# I giochi e gli obiettivi di comunità diventano dell'evento (passo 1 di 3: le colonne).

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("api", "0022_programma_serata"),
        ("giochi", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="gioco",
            name="evento",
            field=models.ForeignKey(
                blank=True, help_text="L'evento del gioco. Sul sito si vedono solo i giochi dell'evento in vetrina.",
                null=True, on_delete=django.db.models.deletion.CASCADE, related_name="giochi", to="api.event",
            ),
        ),
        migrations.AddField(
            model_name="obiettivocomunita",
            name="evento",
            field=models.ForeignKey(
                blank=True, help_text="L'evento dell'obiettivo. Con un gioco, è l'evento del gioco.",
                null=True, on_delete=django.db.models.deletion.CASCADE, related_name="obiettivi_giochi", to="api.event",
            ),
        ),
        migrations.AlterField(
            model_name="obiettivocomunita",
            name="gioco",
            field=models.ForeignKey(
                blank=True, help_text="Vuoto = obiettivo globale, su tutti i giochi dell'evento.", null=True,
                on_delete=django.db.models.deletion.CASCADE, related_name="obiettivi", to="giochi.gioco",
            ),
        ),
    ]

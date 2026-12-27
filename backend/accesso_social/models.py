"""Collegamento fra un account del sito e un'identità Google (broker SSO di ELEFIX, §29)."""
from django.conf import settings
from django.db import models


class IdentitaSocial(models.Model):
    """Un account Google già usato per entrare. Il ``sub`` di Google non cambia anche se
    cambia l'email: dal secondo accesso in poi si riconosce la persona da qui."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="identita_social")
    provider = models.CharField(max_length=20, default="google")
    sub = models.CharField(max_length=255)
    email = models.EmailField()
    collegata_il = models.DateTimeField(auto_now_add=True)
    ultimo_accesso = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["provider", "sub"], name="identita_social_unica")]
        verbose_name = "identità Google"
        verbose_name_plural = "identità Google"

    def __str__(self):
        return f"{self.provider}:{self.email} → {self.user_id}"

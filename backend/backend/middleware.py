"""Middleware per l'istanza ELEFIX."""


class ForwardedProtoMiddleware:
    """Considera https ogni richiesta che arriva dal proxy.

    Su ELEFIX il TLS lo chiude Cloudflare; il Caddy delle istanze inoltra in
    http e scrive ``X-Forwarded-Proto: http``. Senza questa correzione Django
    crederebbe le richieste in chiaro: link assoluti ``http://`` (contenuto
    misto nel browser), niente HSTS. Il container non è raggiungibile se non
    dal proxy, quindi riscrivere l'header è sicuro. Si attiva solo con
    ``ASSUME_HTTPS`` (acceso di default quando ``SITE_URL`` è https).
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.META["HTTP_X_FORWARDED_PROTO"] = "https"
        return self.get_response(request)

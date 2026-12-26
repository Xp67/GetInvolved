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


# Reti da cui arriva il proxy delle istanze: loopback e il blocco privato da cui
# Docker assegna le sue reti (172.16/12). Non la LAN (192.168/16, 10/8). Stesso
# default di ELEFIX (apps/common/real_ip.py).
DEFAULT_TRUSTED_PROXY_NETWORKS = ("127.0.0.0/8", "::1/128", "172.16.0.0/12")


def _parse_ip(value):
    import ipaddress

    try:
        return ipaddress.ip_address((value or "").strip())
    except ValueError:
        return None


class RealClientIpMiddleware:
    """Mette in ``REMOTE_ADDR`` l'IP vero del visitatore.

    Su ELEFIX ogni richiesta fa questo giro::

        visitatore → Cloudflare → cloudflared (sull'host) → Caddy (caddy-docker-proxy) → gunicorn

    Il Caddy delle istanze ha solo ``reverse_proxy {{upstreams 8000}}`` (label
    del container, ELEFIX ``docker_runtime._caddy_labels``), senza
    ``trusted_proxies``: ``REMOTE_ADDR`` è l'IP di Caddy sulla rete Docker e
    ``X-Forwarded-For`` contiene un solo indirizzo, il gateway Docker visto da
    Caddy. Sono uguali per tutti i visitatori, quindi un limite per IP
    diventerebbe un limite globale. L'IP vero è in ``CF-Connecting-IP``:
    Cloudflare lo scrive sovrascrivendo quello del client e Caddy lo inoltra
    così com'è. Caddy è legato a 127.0.0.1 (solo cloudflared lo raggiunge),
    per cui da fuori l'intestazione non si può falsificare.

    L'intestazione si accetta solo se la connessione arriva da un proxy fidato
    (``TRUSTED_PROXY_NETWORKS``) e contiene un IP valido; allora va in
    ``REMOTE_ADDR`` e in ``X-Forwarded-For``, così i limiti di DRF
    (``NUM_PROXIES=0`` → ``REMOTE_ADDR``) e chiunque legga l'IP lo vedono.
    Un container sulla stessa rete Docker potrebbe falsare il proprio IP:
    l'IP serve per limiti e log, mai per concedere permessi.
    """

    def __init__(self, get_response):
        import ipaddress

        from django.conf import settings

        self.get_response = get_response
        header = (getattr(settings, "REAL_IP_HEADER", "") or "").strip()
        self.meta_key = "HTTP_" + header.upper().replace("-", "_") if header else ""
        raw = getattr(settings, "TRUSTED_PROXY_NETWORKS", None) or DEFAULT_TRUSTED_PROXY_NETWORKS
        self.trusted = tuple(ipaddress.ip_network(n.strip(), strict=False) for n in raw if n.strip())

    def real_ip(self, meta):
        if not self.meta_key:
            return None
        value = (meta.get(self.meta_key) or "").strip()
        if not value:
            return None
        peer = _parse_ip(meta.get("REMOTE_ADDR"))
        if peer is None or not any(peer in net for net in self.trusted):
            return None
        ip = _parse_ip(value)
        return str(ip) if ip is not None else None

    def __call__(self, request):
        ip = self.real_ip(request.META)
        if ip:
            request.META["REMOTE_ADDR"] = ip
            request.META["HTTP_X_FORWARDED_FOR"] = ip
        return self.get_response(request)

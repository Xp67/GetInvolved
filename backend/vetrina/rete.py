"""Richieste HTTP verso l'esterno per i font della vetrina, con le difese contro SSRF.

Le usano il catalogo di Google Fonts (``google_fonts.py``) e il download dei font
scelti dall'admin (``font_caricati.py``). L'indirizzo lo può scrivere l'admin,
quindi ogni richiesta:

- solo ``https://`` sulla porta 443, niente credenziali nell'URL;
- il nome si risolve qui e **tutti** gli indirizzi devono essere pubblici
  (niente loopback, reti private, link-local, multicast, riservati, CGNAT…);
  la connessione va all'IP controllato (il certificato si verifica sul nome),
  così una seconda risoluzione DNS non può portare altrove;
- redirect seguiti a mano, al massimo ``MAX_REDIRECTS``, ognuno ricontrollato;
- timeout di connessione e di lettura più una scadenza totale;
- limite di byte: si legge a pezzi e ci si ferma appena si supera.

Niente ``Accept-Encoding``: il server manda il corpo così com'è e il limite vale
sui byte veri.
"""
from __future__ import annotations

import http.client
import ipaddress
import socket
import ssl
import time
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

MAX_REDIRECTS = 3
CONNECT_TIMEOUT = 8
TOTAL_TIMEOUT = 25
CHUNK = 64 * 1024
USER_AGENT = (
    # Google Fonts manda i .woff2 solo ai browser che li capiscono: si presenta
    # come un Chrome recente. Per gli altri siti è un browser qualsiasi.
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/124.0 Safari/537.36'
)


class FetchError(Exception):
    """Richiesta rifiutata o fallita; ``message`` è per l'admin (in italiano)."""

    def __init__(self, message: str, code: str = 'rete'):
        super().__init__(message)
        self.message = message
        self.code = code


@dataclass
class Fetched:
    url: str
    status: int
    content_type: str
    body: bytes


# ─── controlli ───────────────────────────────────────────────────────────────

def check_url(url: str) -> tuple[str, int, str]:
    """``(host, porta, percorso)`` se l'URL si può chiedere, altrimenti FetchError."""
    if not isinstance(url, str) or len(url) > 2048:
        raise FetchError('Indirizzo non valido.', 'url_non_valido')
    try:
        parts = urlsplit(url.strip())
        port = parts.port
    except ValueError:
        raise FetchError('Indirizzo non valido.', 'url_non_valido')
    if parts.scheme.lower() != 'https':
        raise FetchError('Serve un indirizzo https://.', 'solo_https')
    if not parts.hostname:
        raise FetchError('Indirizzo non valido.', 'url_non_valido')
    if parts.username or parts.password:
        raise FetchError('Niente nome utente o password nell\'indirizzo.', 'url_non_valido')
    if port not in (None, 443):
        raise FetchError('Solo la porta standard di https (443).', 'porta_non_ammessa')
    host = parts.hostname.rstrip('.').lower()
    path = parts.path or '/'
    if parts.query:
        path += '?' + parts.query
    return host, 443, path


def is_public_ip(value: str) -> bool:
    try:
        ip = ipaddress.ip_address(value.split('%', 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return bool(
        ip.is_global and not (
            ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
            or ip.is_reserved or ip.is_unspecified
        )
    )


def _resolve(host: str, port: int) -> list[str]:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(info[4][0] for info in infos))


def resolve_public(host: str, port: int) -> str:
    """Il primo IP di ``host``, se tutti quelli che risolve sono pubblici."""
    try:
        ipaddress.ip_address(host.strip('[]'))
        addresses = [host.strip('[]')]
    except ValueError:
        try:
            addresses = _resolve(host, port)
        except (OSError, UnicodeError):
            raise FetchError(f'Il nome {host} non si risolve.', 'dns')
    if not addresses:
        raise FetchError(f'Il nome {host} non si risolve.', 'dns')
    if not all(is_public_ip(a) for a in addresses):
        raise FetchError('Indirizzo non ammesso: punta a una rete interna.', 'rete_interna')
    return addresses[0]


# ─── trasporto ───────────────────────────────────────────────────────────────

class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS verso un IP già controllato, con SNI e certificato sul nome."""

    def __init__(self, host: str, ip: str, port: int, timeout: float):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self._ip = ip

    def connect(self):
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def _request(host: str, ip: str, port: int, path: str, headers: dict, timeout: float):
    """La risposta (``http.client.HTTPResponse`` o simile: status, getheader, read)."""
    conn = _PinnedHTTPSConnection(host, ip, port, timeout)
    conn.request('GET', path, headers=headers)
    return conn.getresponse()


def fetch(url: str, max_bytes: int, accept: str = '*/*') -> Fetched:
    """GET sicuro di ``url`` (vedi il modulo); FetchError se rifiutato o fallito."""
    deadline = time.monotonic() + TOTAL_TIMEOUT
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        host, port, path = check_url(current)
        ip = resolve_public(host, port)
        headers = {'Host': host, 'User-Agent': USER_AGENT, 'Accept': accept, 'Accept-Encoding': 'identity'}
        try:
            response = _request(host, ip, port, path, headers, CONNECT_TIMEOUT)
        except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
            raise FetchError(f'{host} non risponde ({exc.__class__.__name__}).', 'rete')
        status = int(getattr(response, 'status', 0) or 0)
        if status in (301, 302, 303, 307, 308):
            location = response.getheader('Location')
            if not location:
                raise FetchError('Redirect senza destinazione.', 'rete')
            current = urljoin(current, location)
            continue
        if status != 200:
            raise FetchError(f'{host} ha risposto {status}.', 'http')
        declared = response.getheader('Content-Length')
        if declared and declared.isdigit() and int(declared) > max_bytes:
            raise FetchError(_too_big(max_bytes), 'troppo_grande')
        chunks: list[bytes] = []
        size = 0
        while True:
            if time.monotonic() > deadline:
                raise FetchError(f'{host} è troppo lento.', 'timeout')
            try:
                chunk = response.read(CHUNK)
            except (OSError, http.client.HTTPException) as exc:
                raise FetchError(f'Download interrotto ({exc.__class__.__name__}).', 'rete')
            if not chunk:
                break
            size += len(chunk)
            if size > max_bytes:
                raise FetchError(_too_big(max_bytes), 'troppo_grande')
            chunks.append(chunk)
        content_type = (response.getheader('Content-Type') or '').split(';', 1)[0].strip().lower()
        return Fetched(url=current, status=status, content_type=content_type, body=b''.join(chunks))
    raise FetchError('Troppi redirect.', 'redirect')


def _too_big(max_bytes: int) -> str:
    return f'File troppo grande (massimo {max_bytes // 1024} kB).'

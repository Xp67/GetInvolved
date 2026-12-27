"""L'evento di cui il sito mostra giochi, classifiche e obiettivi.

I giochi sono dell'evento (``Gioco.evento``): le API pubbliche leggono quelli dell'evento in
vetrina (``vetrina.services.showcase_event``, pubblicato o concluso). Lo staff
(``User.is_staff_member``) può chiedere un altro evento con ``?evento=<id>``, per le anteprime
del pannello; per tutti gli altri il parametro non conta.
"""

from api.models import Event


def staff(utente):
    return bool(utente and utente.is_authenticated and utente.is_staff_member)


def evento_della_richiesta(request):
    """L'evento da leggere: quello in vetrina, o ``?evento=<id>`` per lo staff. ``None`` se non c'è."""
    richiesto = request.query_params.get("evento")
    if richiesto and staff(request.user):
        try:
            return Event.objects.filter(pk=int(richiesto)).first()
        except (TypeError, ValueError):
            return None
    from vetrina.services import showcase_event

    return showcase_event()


def riassunto(evento):
    """Quello che il sito mostra dell'evento accanto ai giochi: id, titolo e data."""
    if evento is None:
        return None
    return {"id": evento.pk, "titolo": evento.title, "data": evento.date.isoformat() if evento.date else None}

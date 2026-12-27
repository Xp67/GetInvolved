// Biglietti (/biglietti): l'acquisto per l'evento in vetrina. Fasce (in vendita,
// prossime, esaurite), quantità, codice PR (anche da `?pr=`, salvato da main.tsx),
// nomi sui biglietti, poi checkout e pagina d'ordine (/ordini/:id) per pagare.
// Il blocco d'acquisto è TicketPurchase: a sinistra le fasce, i nomi e il codice PR,
// a destra il riepilogo come un biglietto fermo scorrendo (docs/tavole/Biglietti-*).
// In fondo "Come funziona" e condizioni di vendita e rimborsi, in due colonne.
//
// Layout: apertura centrata e menu fermo in cima; telefono e tablet = una colonna
// (sul telefono la barra fissa in basso con totale e "Vai al pagamento");
// da 1024px due colonne (scelta | riepilogo).

import { useEffect, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Apertura } from '../components/SiteMenu';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import TicketPurchase from '../components/biglietteria/TicketPurchase';
import { useBiglietteriaConfig } from '../biglietteria/hooks';
import EventMuiTheme from '../vetrina/EventMuiTheme';
import { PreviewBanner, ShowcaseFallback, SiteFooter } from '../vetrina/ShowcaseView';
import { siteName, useSiteEvent } from '../vetrina/SiteEvent';
import { formatEventDate } from '../vetrina/format';
import { themeToCssVars } from '../vetrina/theme';
import '../vetrina/vetrina.css';

export default function Biglietti() {
    const { state, reload } = useSiteEvent();
    const config = useBiglietteriaConfig();
    const event = state.kind === 'ready' ? state.data.event : null;

    useEffect(() => {
        document.title = event?.title ? `Biglietti, ${event.title}` : 'Biglietti';
    }, [event?.title]);

    const fallback = ShowcaseFallback({ state, adminUrl: ADMIN_BASE_URL, siteName: siteName(), onRetry: reload });
    if (fallback || state.kind !== 'ready' || !event) return fallback;

    const { theme, preview } = state.data;
    const when = formatEventDate(event.date);
    const minutes = config?.reservation_minutes ?? 30;

    let body;
    if (event.status === 'PUBLISHED') {
        body = (
            <EventMuiTheme theme={theme}>
                <TicketPurchase key={event.id} eventId={event.id} returnPath="/biglietti" />
            </EventMuiTheme>
        );
    } else if (event.status === 'CONCLUDED') {
        body = <p className="biglietti-stato">La festa è finita: le vendite sono chiuse. Il prossimo evento arriva presto.</p>;
    } else if (preview && event.status === 'DRAFT') {
        body = <p className="biglietti-stato">Il blocco d'acquisto compare quando l'evento è pubblicato.</p>;
    } else {
        body = <p className="biglietti-stato">La vendita dei biglietti è chiusa.</p>;
    }

    const contesto = [event.title, when, event.location].filter(Boolean).join(', ');

    return (
        <div className={`vetrina sito-biglietti${event.status === 'PUBLISHED' ? ' gi-con-barra' : ''}`} style={themeToCssVars(theme, API_BASE_URL) as CSSProperties} data-testid="pagina-biglietti">
            {preview && <PreviewBanner event={event} adminUrl={ADMIN_BASE_URL} />}

            <Apertura contesto={<Link to="/" className="biglietti-evento">{contesto}</Link>} titolo="Biglietti" />

            <div className="biglietti-corpo">
                {body}
            </div>

            <div className="biglietti-info">
                <section aria-labelledby="biglietti-come-titolo">
                    <h2 id="biglietti-come-titolo" className="vetrina-sottotitolo">Come funziona</h2>
                    <ol className="biglietti-passi">
                        <li>Scegli fascia e quantità, e scrivi un nome per ogni biglietto: il prezzo sale a fasce, quando una finisce apre la successiva.</li>
                        <li>Paga entro {minutes} minuti: nel frattempo i posti restano prenotati per te.</li>
                        <li>Ricevi i biglietti per email e li ritrovi nel <Link to="/profile">tuo profilo</Link>.</li>
                        <li>All'ingresso mostri il QR, uno per persona.</li>
                    </ol>
                    <p className="biglietti-nota">
                        Hai un codice da un PR? Scrivilo nel campo del codice: lo sconto si vede prima di pagare.
                    </p>
                </section>

                <section aria-labelledby="biglietti-condizioni-titolo">
                    <h2 id="biglietti-condizioni-titolo" className="vetrina-sottotitolo">Condizioni e rimborsi</h2>
                    {event.ticket_clauses && <p className="biglietti-clausole">{String(event.ticket_clauses)}</p>}
                    <p>I biglietti sono nominativi e valgono per una sola entrata. Se la festa viene annullata, i biglietti vengono rimborsati con lo stesso metodo di pagamento.</p>
                </section>
            </div>

            <SiteFooter adminUrl={ADMIN_BASE_URL} siteName={siteName()} />
        </div>
    );
}

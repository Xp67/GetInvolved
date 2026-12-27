// Biglietti (/biglietti): l'acquisto per l'evento in vetrina. Fasce (in vendita,
// prossime, esaurite), quantità, codice PR (anche da `?pr=`, salvato da main.tsx),
// nomi sui biglietti, poi checkout e pagina d'ordine (/ordini/:id) per pagare.
// Il blocco d'acquisto è TicketPurchase così com'è, dentro il biglietto (.gi-stub).
// In fondo condizioni di vendita e rimborsi.
//
// Layout: telefono e tablet = una colonna (biglietto, come funziona, condizioni);
// desktop = biglietto a sinistra e "come funziona" sticky a destra.

import { useEffect, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import TicketPurchase from '../components/biglietteria/TicketPurchase';
import { useBiglietteriaConfig } from '../biglietteria/hooks';
import EventMuiTheme from '../vetrina/EventMuiTheme';
import { PreviewBanner, ShowcaseFallback, SiteFooter } from '../vetrina/ShowcaseView';
import { siteName, useSiteEvent } from '../vetrina/SiteEvent';
import { formatEventDate, formatTimeRange } from '../vetrina/format';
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
    const hours = formatTimeRange(event.start_time, event.end_time);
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

    return (
        <div className="vetrina sito-biglietti" style={themeToCssVars(theme, API_BASE_URL) as CSSProperties} data-testid="pagina-biglietti">
            {preview && <PreviewBanner event={event} adminUrl={ADMIN_BASE_URL} />}

            <header className="biglietti-testa">
                <h1 className="vetrina-titolo biglietti-titolo">Biglietti</h1>
                <p className="biglietti-evento">
                    <Link to="/">{event.title}</Link>
                </p>
                <p className="biglietti-quando">
                    {[when && (hours ? `${when}, ${hours}` : when), event.location].filter(Boolean).join('. ')}
                </p>
            </header>

            <div className="biglietti-griglia">
                <section className="gi-stub biglietti-stub" aria-labelledby="biglietti-scegli">
                    <div className="gi-stub__main">
                        <h2 id="biglietti-scegli" className="vetrina-stub-titolo">Scegli i biglietti</h2>
                        <p className="vetrina-stub-meta">Ogni biglietto è nominativo: serve il nome di chi entra.</p>
                    </div>
                    <div className="gi-stub__tear" aria-hidden="true"></div>
                    <div className="gi-stub__foot vetrina-acquisto">{body}</div>
                </section>

                <aside className="biglietti-come" aria-labelledby="biglietti-come-titolo">
                    <h2 id="biglietti-come-titolo" className="vetrina-sottotitolo">Come funziona</h2>
                    <ol className="biglietti-passi">
                        <li>
                            <strong>Scegli fascia e quantità.</strong> Il prezzo sale a fasce: quando una finisce, apre la successiva.
                        </li>
                        <li>
                            <strong>Scrivi i nomi.</strong> Uno per biglietto, quello di chi entrerà alla festa.
                        </li>
                        <li>
                            <strong>Paga entro {minutes} minuti.</strong> Nel frattempo i posti restano prenotati per te.
                        </li>
                        <li>
                            <strong>Ricevi i biglietti.</strong> Arrivano per email e li ritrovi nel tuo profilo, con il QR per l'ingresso.
                        </li>
                    </ol>
                    <p className="biglietti-nota">
                        Hai un codice da un PR? Scrivilo nel campo del codice: lo sconto si vede prima di pagare.
                    </p>
                </aside>
            </div>

            <section className="biglietti-condizioni" aria-labelledby="biglietti-condizioni-titolo">
                <h2 id="biglietti-condizioni-titolo" className="vetrina-sottotitolo">Condizioni di vendita e rimborsi</h2>
                {event.ticket_clauses && <p className="biglietti-clausole">{String(event.ticket_clauses)}</p>}
                <p>I biglietti sono nominativi e valgono per una sola entrata. Se la festa viene annullata, i biglietti vengono rimborsati con lo stesso metodo di pagamento.</p>
                <p>I tuoi ordini e i biglietti già comprati sono nel <Link to="/profile">tuo profilo</Link>.</p>
            </section>

            <SiteFooter adminUrl={ADMIN_BASE_URL} siteName={siteName()} />
        </div>
    );
}

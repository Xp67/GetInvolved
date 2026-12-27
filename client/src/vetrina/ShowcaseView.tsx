// Pagina Evento (/): la vetrina dell'evento con il suo allestimento, oppure la
// pagina neutra "prossimo evento in arrivo". Componente di sola presentazione
// (niente richieste, niente Material UI): Home.tsx carica i dati.
//
// Qui non si compra: il riquadro d'acquisto riassume la fascia in vendita e porta
// a /biglietti.
//
// Impaginazione (docs/DESIGN.md, tavole docs/tavole/Evento-*.dc.html): apertura
// centrata (data e luogo, nome enorme, conto alla rovescia), menu fermo in cima,
// foto dell'evento in una fascia orizzontale, poi due colonne da 1024px: a sinistra
// il riquadro d'acquisto fermo e il luogo, a destra "La notte, ora per ora" con la
// descrizione e il programma. Sul telefono una colonna e la barra d'acquisto fissa
// in basso (prezzo + "Compra il biglietto").

import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ProgramItem, ShowcaseEvent, ShowcaseResponse } from './api';
import { Apertura, SiteMenu } from '../components/SiteMenu';
import { countdown, countdownText, type CountdownState } from './countdown';
import { DEFAULT_THEME, resolveMediaUrl, themeToCssVars } from './theme';
import { formatEventDate, formatTimeRange } from './format';
import './vetrina.css';
import AvvisiEvento from '../comunicazione/AvvisiEvento';

export type ShowcaseState =
    | { kind: 'loading' }
    | { kind: 'ready'; data: ShowcaseResponse }
    | { kind: 'preview-denied'; loggedIn: boolean; loginHref: string }
    | { kind: 'error' };

/** Riassunto dell'offerta per il biglietto della pagina Evento. */
export type TicketTeaser =
    | { kind: 'loading' }
    | { kind: 'on-sale'; tierName: string; priceFrom: string; lastFew?: boolean; remaining?: number }
    | { kind: 'sold-out' }
    | { kind: 'not-open' }
    | { kind: 'closed' }
    | { kind: 'draft' };

interface Props {
    state: ShowcaseState;
    apiBase?: string;
    adminUrl?: string;
    siteName?: string;
    teaser?: TicketTeaser;
    onRetry?: () => void;
    /** Solo per i test: l'istante del conto alla rovescia. */
    now?: number;
}

const STATUS_LABEL: Record<string, string> = {
    DRAFT: 'in bozza',
    PUBLISHED: 'pubblicato',
    TO_BE_REFUNDED: 'da rimborsare',
    CONCLUDED: 'concluso',
    ARCHIVED: 'archiviato',
};

// Riapre il banner dei cookie di ELEFIX (window.ElefixConsent, guida §38).
function apriPreferenzeCookie(e: MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    (window as unknown as { ElefixConsent?: { open: () => void } }).ElefixConsent?.open();
}

export function SiteFooter({ adminUrl, siteName }: { adminUrl?: string; siteName?: string }) {
    return (
        <footer className="vetrina-footer">
            <span>© {new Date().getFullYear()} {siteName}</span>
            {adminUrl && <a href={adminUrl}>Area organizzatori</a>}
            <a href="#" data-elefix-consent-open onClick={apriPreferenzeCookie}>Preferenze cookie</a>
        </footer>
    );
}

export function NeutralPage({ title, children, adminUrl, siteName, busy }: {
    title?: string; children: ReactNode; adminUrl?: string; siteName?: string; busy?: boolean;
}) {
    return (
        <div className="vetrina vetrina-neutra" style={themeToCssVars(DEFAULT_THEME) as CSSProperties} aria-busy={busy || undefined}>
            <SiteMenu />
            <div className="vetrina-neutra-corpo">
                {title && <h1 className="vetrina-titolo">{title}</h1>}
                {children}
            </div>
            {!busy && <SiteFooter adminUrl={adminUrl} siteName={siteName} />}
        </div>
    );
}

/** Stati comuni alle pagine dell'evento: caricamento, errore, anteprima negata, nessun evento. */
export function ShowcaseFallback({ state, adminUrl, siteName, onRetry }: Omit<Props, 'teaser' | 'apiBase' | 'now'>): ReactNode {
    if (state.kind === 'loading') {
        return <NeutralPage busy><p className="vetrina-attesa">Caricamento…</p></NeutralPage>;
    }
    if (state.kind === 'error') {
        return (
            <NeutralPage title="Pagina non disponibile" adminUrl={adminUrl} siteName={siteName}>
                <p>Non riusciamo a caricare l'evento. Controlla la connessione e riprova.</p>
                {onRetry && <button type="button" className="vetrina-cta" onClick={onRetry}>Riprova</button>}
            </NeutralPage>
        );
    }
    if (state.kind === 'preview-denied') {
        return (
            <NeutralPage title="Anteprima riservata" adminUrl={adminUrl} siteName={siteName}>
                <p>L'anteprima dell'allestimento è solo per gli admin che gestiscono la vetrina.</p>
                {!state.loggedIn && <a className="vetrina-cta" href={state.loginHref}>Accedi</a>}
                <p><Link to="/">Vai al sito</Link></p>
            </NeutralPage>
        );
    }
    if (!state.data.event) {
        return (
            <NeutralPage title="Il prossimo evento è in arrivo" adminUrl={adminUrl} siteName={siteName}>
                <p>Stiamo preparando la prossima festa. Torna presto: qui troverai data, luogo e biglietti.</p>
            </NeutralPage>
        );
    }
    return null;
}

/** Striscia dell'anteprima (solo admin). */
export function PreviewBanner({ event, adminUrl }: { event: ShowcaseEvent; adminUrl?: string }) {
    return (
        <div className="vetrina-anteprima" role="status">
            <strong>Anteprima dell'allestimento</strong>
            <span>Evento {STATUS_LABEL[event.status] ?? event.status}: il pubblico non vede questa pagina finché non va in vetrina.</span>
            {adminUrl && <a href={`${adminUrl.replace(/\/+$/, '')}/dashboard?section=vetrina`}>Torna al pannello</a>}
        </div>
    );
}

function mapsUrl(event: ShowcaseEvent): string | null {
    const lat = Number(event.latitude);
    const lng = Number(event.longitude);
    if (event.latitude != null && event.longitude != null && Number.isFinite(lat) && Number.isFinite(lng)) {
        return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    }
    if (event.location) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}`;
    return null;
}

/** Riquadro d'acquisto: la fascia in vendita, il prezzo e "Compra il biglietto". */
function TeaserBox({ teaser }: { teaser: TicketTeaser }) {
    switch (teaser.kind) {
        case 'loading':
            return <p className="evento-acquisto__stato" aria-busy="true">Controllo i biglietti…</p>;
        case 'on-sale':
            return (
                <>
                    <p className="evento-acquisto__fascia">
                        {teaser.tierName}, in vendita ora
                        {teaser.lastFew && <span className="vetrina-stub-ultimi">Ultimi posti</span>}
                    </p>
                    <p className="evento-acquisto__prezzo">{teaser.priceFrom}</p>
                    <Link className="vetrina-cta vetrina-cta-larga evento-acquisto__cta" to="/biglietti">Compra il biglietto</Link>
                    {teaser.remaining != null && teaser.remaining > 0 && (
                        <p className="evento-acquisto__restano">
                            {teaser.remaining === 1 ? 'Resta 1 biglietto' : `Restano ${teaser.remaining} biglietti`}
                        </p>
                    )}
                </>
            );
        case 'sold-out':
            return (
                <>
                    <p className="evento-acquisto__stato"><strong>Sold out.</strong> I biglietti sono finiti.</p>
                    <Link className="vetrina-link-forte" to="/biglietti">Vedi le fasce</Link>
                </>
            );
        case 'not-open':
            return (
                <>
                    <p className="evento-acquisto__stato">La vendita non è ancora aperta.</p>
                    <Link className="vetrina-link-forte" to="/biglietti">Vedi i biglietti</Link>
                </>
            );
        case 'draft':
            return <p className="evento-acquisto__stato">Il blocco d'acquisto compare quando l'evento è pubblicato.</p>;
        default:
            return <p className="evento-acquisto__stato">La vendita dei biglietti è chiusa.</p>;
    }
}

/** Il conto alla rovescia, aggiornato a ogni minuto (nessuna animazione). */
export function Countdown({ event, now: fixedNow }: { event: ShowcaseEvent; now?: number }) {
    const [now, setNow] = useState(() => fixedNow ?? Date.now());
    useEffect(() => {
        if (fixedNow != null) return undefined;
        let interval: ReturnType<typeof setInterval> | undefined;
        const tick = () => setNow(Date.now());
        // il primo aggiornamento allo scoccare del minuto, poi ogni 60 secondi
        const first = setTimeout(() => { tick(); interval = setInterval(tick, 60_000); }, 60_000 - (Date.now() % 60_000) + 50);
        return () => { clearTimeout(first); if (interval) clearInterval(interval); };
    }, [fixedNow]);
    const s: CountdownState = countdown(event, now);
    if (s.kind === 'nessuna-data') return null;
    if (s.kind === 'in-corso') return <p className="evento-conto evento-conto--messaggio">La festa è iniziata: ci vediamo dentro!</p>;
    if (s.kind === 'finita') return <p className="evento-conto evento-conto--messaggio">La festa è finita: grazie a chi c'era! Il prossimo evento arriva presto.</p>;
    const unita: [number, string, string][] = [[s.giorni, 'giorno', 'giorni'], [s.ore, 'ora', 'ore'], [s.minuti, 'minuto', 'minuti']];
    return (
        <p className="evento-conto" role="timer" aria-label={`Mancano ${countdownText(s)}`}>
            {unita.map(([v, uno, tanti]) => (
                <span key={tanti} className="evento-conto__unita" aria-hidden="true">
                    <span className="evento-conto__num">{v}</span>
                    <span className="evento-conto__lab">{v === 1 ? uno : tanti}</span>
                </span>
            ))}
        </p>
    );
}

/** Il programma della serata: righe con ora, titolo e testo (docs/VETRINA.md). */
export function Programma({ items }: { items: ProgramItem[] }) {
    if (items.length === 0) return null;
    return (
        <ol className="evento-programma">
            {items.map((r, i) => (
                <li key={r.id ?? i} className="evento-programma__riga">
                    <span className="evento-programma__ora">{r.time}</span>
                    <p className="evento-programma__testo">
                        <strong>{r.title}</strong>{r.text ? <> {r.text}</> : null}
                    </p>
                </li>
            ))}
        </ol>
    );
}

export default function ShowcaseView({ state, apiBase = '', adminUrl, siteName, teaser = { kind: 'loading' }, onRetry, now }: Props) {
    const fallback = ShowcaseFallback({ state, adminUrl, siteName, onRetry });
    if (fallback || state.kind !== 'ready' || !state.data.event) return fallback;

    const { event, theme, preview } = state.data;
    const vars = themeToCssVars(theme, apiBase) as CSSProperties;
    const logo = resolveMediaUrl(theme?.logo, apiBase);
    const hero = resolveMediaUrl(theme?.hero_image, apiBase);
    const poster = resolveMediaUrl(theme?.poster_image, apiBase);
    const when = formatEventDate(event.date);
    const hours = formatTimeRange(event.start_time, event.end_time);
    const concluded = event.status === 'CONCLUDED';
    const map = mapsUrl(event);
    const program = Array.isArray(event.program) ? event.program : [];
    const [place, ...address] = (event.location || '').split(',').map((x) => x.trim()).filter(Boolean);
    const contesto = [when && when.charAt(0).toUpperCase() + when.slice(1), event.location].filter(Boolean).join(', ');
    const barra = !concluded && teaser.kind === 'on-sale';

    return (
        <div className={`vetrina pagina-evento${barra ? ' gi-con-barra' : ''}`} style={vars} data-font={theme?.heading_font ?? 'sistema'} data-testid="vetrina">
            {preview && <PreviewBanner event={event} adminUrl={adminUrl} />}
            <Apertura
                variante="evento"
                contesto={contesto || undefined}
                titolo={event.title}
                sopra={logo ? <img className="gi-apertura__logo" src={logo} alt="" /> : undefined}
            >
                <Countdown event={event} now={now} />
            </Apertura>

            {/* --- comunicazione --- avvisi dello staff: il canale che c'è sempre */}
            {!preview && <AvvisiEvento eventoId={event.id} />}
            {hero && <img className="evento-fascia" src={hero} alt="" data-testid="evento-fascia" />}

            <div className="evento-griglia">
                <aside className="evento-lato" aria-label="Biglietti e luogo">
                    {!concluded && (
                        <section id="biglietti" className="evento-acquisto" aria-labelledby="evento-acquisto-titolo">
                            <h2 id="evento-acquisto-titolo" className="sr-only">Biglietti</h2>
                            <TeaserBox teaser={teaser} />
                        </section>
                    )}
                    {(event.location || hours) && (
                        <div className="evento-luogo">
                            {place && <strong>{place}</strong>}
                            {address.length > 0 && <span>{address.join(', ')}</span>}
                            {hours && <span className="evento-luogo__ore">{hours}</span>}
                            {map && <a href={map} target="_blank" rel="noreferrer">Apri la mappa</a>}
                        </div>
                    )}
                    {event.organizer_name && <p className="evento-organizza">Organizza {event.organizer_name}</p>}
                </aside>

                <section className="evento-notte" aria-labelledby="evento-notte-titolo">
                    <h2 id="evento-notte-titolo" className="vetrina-sottotitolo evento-notte__titolo">La notte, ora per ora</h2>
                    {event.description && <p className="vetrina-descrizione evento-notte__descrizione">{event.description}</p>}
                    <Programma items={program} />
                    {concluded && <p className="vetrina-nota">La festa è finita: grazie a chi c'era! Il prossimo evento arriva presto.</p>}
                    {poster && <img className="vetrina-locandina" src={poster} alt={`Locandina di ${event.title}`} />}
                </section>
            </div>

            {barra && teaser.kind === 'on-sale' && (
                <div className="gi-barra-acquisto" data-testid="barra-acquisto">
                    <div className="gi-barra-acquisto__testo">
                        <span className="gi-barra-acquisto__etichetta">{teaser.tierName}</span>
                        <span className="gi-barra-acquisto__prezzo">{teaser.priceFrom}</span>
                    </div>
                    <Link className="vetrina-cta gi-barra-acquisto__azione" to="/biglietti">Compra il biglietto</Link>
                </div>
            )}

            <SiteFooter adminUrl={adminUrl} siteName={siteName} />
        </div>
    );
}

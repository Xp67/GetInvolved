// La home del sito: la pagina dell'evento in vetrina con il suo allestimento,
// oppure la pagina neutra "prossimo evento in arrivo". Componente di sola
// presentazione (niente richieste, niente Material UI): Home.tsx carica i dati
// e passa il blocco d'acquisto in `purchase`.
//
// Layout (docs/DESIGN.md): telefono = copertina a tutta pagina e barra d'acquisto
// fissa in basso; tablet = copertina e poi due colonne; desktop = contenuti a
// sinistra (max 68ch) e biglietto sticky di 380px a destra.

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { ShowcaseResponse } from './api';
import { DEFAULT_THEME, resolveMediaUrl, themeToCssVars } from './theme';
import { formatEventDate, formatTimeRange } from './format';
import './vetrina.css';

export type ShowcaseState =
    | { kind: 'loading' }
    | { kind: 'ready'; data: ShowcaseResponse }
    | { kind: 'preview-denied'; loggedIn: boolean; loginHref: string }
    | { kind: 'error' };

interface Props {
    state: ShowcaseState;
    apiBase?: string;
    adminUrl?: string;
    siteName?: string;
    purchase?: ReactNode;
    /** Prezzo più basso in vendita, già formattato ("15,00 €"), per la barra del telefono. */
    priceFrom?: string;
    /** Contenuto in più sotto il biglietto (per esempio i biglietti già comprati). */
    extra?: ReactNode;
    onRetry?: () => void;
}

const STATUS_LABEL: Record<string, string> = {
    DRAFT: 'in bozza',
    PUBLISHED: 'pubblicato',
    TO_BE_REFUNDED: 'da rimborsare',
    CONCLUDED: 'concluso',
    ARCHIVED: 'archiviato',
};

function Footer({ adminUrl, siteName }: { adminUrl?: string; siteName?: string }) {
    return (
        <footer className="vetrina-footer">
            <span>© {new Date().getFullYear()} {siteName || 'GetInvolved'}</span>
            {adminUrl && <a href={adminUrl}>Area organizzatori</a>}
        </footer>
    );
}

function Neutral({ title, children, adminUrl, siteName }: {
    title: string; children: ReactNode; adminUrl?: string; siteName?: string;
}) {
    return (
        <div className="vetrina vetrina-neutra" style={themeToCssVars(DEFAULT_THEME) as CSSProperties}>
            <div className="vetrina-neutra-corpo">
                <h1 className="vetrina-titolo">{title}</h1>
                {children}
            </div>
            <Footer adminUrl={adminUrl} siteName={siteName} />
        </div>
    );
}

/** Barra d'acquisto del telefono: sparisce quando il biglietto è già sullo schermo. */
function BuyBar({ priceFrom }: { priceFrom?: string }) {
    const [hidden, setHidden] = useState(false);
    useEffect(() => {
        const target = document.getElementById('biglietti');
        if (!target || typeof IntersectionObserver === 'undefined') return undefined;
        const io = new IntersectionObserver(([entry]) => setHidden(entry.isIntersecting), { threshold: 0.05 });
        io.observe(target);
        return () => io.disconnect();
    }, []);
    return (
        <div className={`vetrina-barra${hidden ? ' vetrina-barra-nascosta' : ''}`}>
            {priceFrom && (
                <p className="vetrina-barra-prezzo"><span>da</span> <strong>{priceFrom}</strong></p>
            )}
            <a className="vetrina-cta" href="#biglietti" tabIndex={hidden ? -1 : undefined}>Compra il biglietto</a>
        </div>
    );
}

export default function ShowcaseView({ state, apiBase = '', adminUrl, siteName, purchase, priceFrom, extra, onRetry }: Props) {
    if (state.kind === 'loading') {
        return (
            <div className="vetrina vetrina-neutra" style={themeToCssVars(DEFAULT_THEME) as CSSProperties} aria-busy="true">
                <div className="vetrina-neutra-corpo"><p className="vetrina-attesa">Caricamento…</p></div>
            </div>
        );
    }
    if (state.kind === 'error') {
        return (
            <Neutral title="Pagina non disponibile" adminUrl={adminUrl} siteName={siteName}>
                <p>Non riusciamo a caricare l'evento. Controlla la connessione e riprova.</p>
                {onRetry && <button type="button" className="vetrina-cta" onClick={onRetry}>Riprova</button>}
            </Neutral>
        );
    }
    if (state.kind === 'preview-denied') {
        return (
            <Neutral title="Anteprima riservata" adminUrl={adminUrl} siteName={siteName}>
                <p>L'anteprima dell'allestimento è solo per gli admin che gestiscono la vetrina.</p>
                {!state.loggedIn && (
                    <a className="vetrina-cta" href={state.loginHref}>Accedi</a>
                )}
                <p><a href="/">Vai al sito</a></p>
            </Neutral>
        );
    }

    const { event, theme, preview } = state.data;
    if (!event) {
        return (
            <Neutral title="Il prossimo evento è in arrivo" adminUrl={adminUrl} siteName={siteName}>
                <p>Stiamo preparando la prossima festa. Torna presto: qui troverai data, luogo e biglietti.</p>
            </Neutral>
        );
    }

    const vars = themeToCssVars(theme, apiBase) as CSSProperties;
    const logo = resolveMediaUrl(theme?.logo, apiBase);
    const poster = resolveMediaUrl(theme?.poster_image, apiBase);
    const hasHero = Boolean(theme?.hero_image);
    const when = formatEventDate(event.date);
    const hours = formatTimeRange(event.start_time, event.end_time);
    const concluded = event.status === 'CONCLUDED';

    return (
        <div className="vetrina" style={vars} data-font={theme?.heading_font ?? 'sistema'} data-testid="vetrina">
            {preview && (
                <div className="vetrina-anteprima" role="status">
                    <strong>Anteprima dell'allestimento</strong>
                    <span>Evento {STATUS_LABEL[event.status] ?? event.status}: il pubblico non vede questa pagina finché non va in vetrina.</span>
                    {adminUrl && <a href={`${adminUrl.replace(/\/+$/, '')}/dashboard?section=vetrina`}>Torna al pannello</a>}
                </div>
            )}
            <header className={`vetrina-hero${hasHero ? ' vetrina-hero-immagine' : ''}`}>
                <div className="vetrina-hero-testo">
                    {logo && <img className="vetrina-logo" src={logo} alt="" />}
                    <h1 className="vetrina-titolo">{event.title}</h1>
                    <div className="vetrina-quando">
                        {when && <p className="vetrina-data">{when}</p>}
                        {hours && <p className="vetrina-ore">{hours}</p>}
                        {event.location && <p className="vetrina-luogo">{event.location}</p>}
                    </div>
                    {concluded && (
                        <p className="vetrina-nota">La festa è finita: grazie a chi c'era! Il prossimo evento arriva presto.</p>
                    )}
                </div>
            </header>

            <div className="vetrina-griglia">
                <div className="vetrina-corpo">
                    {event.description && (
                        <section className="vetrina-sezione" aria-labelledby="vetrina-info-titolo">
                            <h2 id="vetrina-info-titolo" className="vetrina-sottotitolo">La serata</h2>
                            <p className="vetrina-descrizione">{event.description}</p>
                        </section>
                    )}
                    {poster && (
                        <img className="vetrina-locandina" src={poster} alt={`Locandina di ${event.title}`} />
                    )}
                    {event.ticket_clauses && (
                        <details className="vetrina-clausole">
                            <summary>Condizioni dei biglietti</summary>
                            <p>{String(event.ticket_clauses)}</p>
                        </details>
                    )}
                </div>

                {!concluded && (
                    <aside id="biglietti" className="vetrina-biglietti" aria-labelledby="vetrina-biglietti-titolo">
                        <div className="gi-stub">
                            <div className="gi-stub__main vetrina-stub-testa">
                                <h2 id="vetrina-biglietti-titolo" className="vetrina-stub-titolo">Biglietti</h2>
                                <p className="vetrina-stub-evento">{event.title}</p>
                                {when && <p className="vetrina-stub-meta">{when}{hours ? `, ${hours}` : ''}</p>}
                            </div>
                            <div className="gi-stub__tear" aria-hidden="true"></div>
                            <div className="gi-stub__foot vetrina-acquisto">{purchase}</div>
                        </div>
                        {extra}
                    </aside>
                )}
            </div>

            {!concluded && <BuyBar priceFrom={priceFrom} />}
            <Footer adminUrl={adminUrl} siteName={siteName} />
        </div>
    );
}

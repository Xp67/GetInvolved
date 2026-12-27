// La home del sito: la pagina dell'evento in vetrina con il suo allestimento,
// oppure la pagina neutra "prossimo evento in arrivo". Componente di sola
// presentazione (niente richieste, niente Material UI): Home.tsx carica i dati
// e passa il blocco d'acquisto in `purchase`.

import type { CSSProperties, ReactNode } from 'react';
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
            <main className="vetrina-neutra-corpo">
                <h1 className="vetrina-titolo">{title}</h1>
                {children}
            </main>
            <Footer adminUrl={adminUrl} siteName={siteName} />
        </div>
    );
}

export default function ShowcaseView({ state, apiBase = '', adminUrl, siteName, purchase, onRetry }: Props) {
    if (state.kind === 'loading') {
        return (
            <div className="vetrina vetrina-neutra" style={themeToCssVars(DEFAULT_THEME) as CSSProperties} aria-busy="true">
                <main className="vetrina-neutra-corpo"><p className="vetrina-attesa">Caricamento…</p></main>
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
                    {when && <p className="vetrina-data">{when}</p>}
                    <h1 className="vetrina-titolo">{event.title}</h1>
                    {(event.location || hours) && (
                        <p className="vetrina-luogo">{[event.location, hours].filter(Boolean).join(' · ')}</p>
                    )}
                    {concluded
                        ? <p className="vetrina-nota">La festa è finita: grazie a chi c'era! Il prossimo evento arriva presto.</p>
                        : <a className="vetrina-cta" href="#biglietti">Biglietti</a>}
                </div>
            </header>

            <main className="vetrina-corpo">
                {(event.description || poster) && (
                    <section className="vetrina-info" aria-label="L'evento">
                        {poster && <img className="vetrina-locandina" src={poster} alt={`Locandina di ${event.title}`} />}
                        {event.description && <p className="vetrina-descrizione">{event.description}</p>}
                    </section>
                )}

                <section id="biglietti" className="vetrina-biglietti" aria-labelledby="vetrina-biglietti-titolo">
                    <h2 id="vetrina-biglietti-titolo" className="vetrina-sottotitolo">Biglietti</h2>
                    {purchase}
                </section>

                {event.ticket_clauses && (
                    <details className="vetrina-clausole">
                        <summary>Condizioni dei biglietti</summary>
                        <p>{String(event.ticket_clauses)}</p>
                    </details>
                )}
            </main>
            <Footer adminUrl={adminUrl} siteName={siteName} />
        </div>
    );
}

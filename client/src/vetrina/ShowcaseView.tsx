// Pagina Evento (/): la vetrina dell'evento con il suo allestimento, oppure la
// pagina neutra "prossimo evento in arrivo". Componente di sola presentazione
// (niente richieste, niente Material UI): Home.tsx carica i dati.
//
// Qui non si compra: il biglietto a lato (o sotto, sul telefono) riassume la
// fascia in vendita e porta a /biglietti.
//
// Layout (docs/DESIGN.md): telefono = copertina a tutta pagina con "Compra il
// biglietto" subito sotto la data; tablet = copertina e poi due colonne
// (info | biglietto); desktop = contenuti a sinistra (max 68ch) e biglietto
// sticky di 380px a destra, che sale accanto al titolo.

import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ShowcaseEvent, ShowcaseResponse } from './api';
import { DEFAULT_THEME, resolveMediaUrl, themeToCssVars } from './theme';
import { formatEventDate, formatTimeRange } from './format';
import './vetrina.css';

export type ShowcaseState =
    | { kind: 'loading' }
    | { kind: 'ready'; data: ShowcaseResponse }
    | { kind: 'preview-denied'; loggedIn: boolean; loginHref: string }
    | { kind: 'error' };

/** Riassunto dell'offerta per il biglietto della pagina Evento. */
export type TicketTeaser =
    | { kind: 'loading' }
    | { kind: 'on-sale'; tierName: string; priceFrom: string; lastFew?: boolean }
    | { kind: 'sold-out' }
    | { kind: 'not-open' }
    | { kind: 'closed' }
    | { kind: 'draft' };

export interface GamePreview { slug: string; nome: string }

interface Props {
    state: ShowcaseState;
    apiBase?: string;
    adminUrl?: string;
    siteName?: string;
    teaser?: TicketTeaser;
    games?: GamePreview[];
    onRetry?: () => void;
}

const STATUS_LABEL: Record<string, string> = {
    DRAFT: 'in bozza',
    PUBLISHED: 'pubblicato',
    TO_BE_REFUNDED: 'da rimborsare',
    CONCLUDED: 'concluso',
    ARCHIVED: 'archiviato',
};

export function SiteFooter({ adminUrl, siteName }: { adminUrl?: string; siteName?: string }) {
    return (
        <footer className="vetrina-footer">
            <span>© {new Date().getFullYear()} {siteName || 'GetInvolved'}</span>
            {adminUrl && <a href={adminUrl}>Area organizzatori</a>}
        </footer>
    );
}

export function NeutralPage({ title, children, adminUrl, siteName, busy }: {
    title?: string; children: ReactNode; adminUrl?: string; siteName?: string; busy?: boolean;
}) {
    return (
        <div className="vetrina vetrina-neutra" style={themeToCssVars(DEFAULT_THEME) as CSSProperties} aria-busy={busy || undefined}>
            <div className="vetrina-neutra-corpo">
                {title && <h1 className="vetrina-titolo">{title}</h1>}
                {children}
            </div>
            {!busy && <SiteFooter adminUrl={adminUrl} siteName={siteName} />}
        </div>
    );
}

/** Stati comuni alle pagine dell'evento: caricamento, errore, anteprima negata, nessun evento. */
export function ShowcaseFallback({ state, adminUrl, siteName, onRetry }: Omit<Props, 'teaser' | 'games' | 'apiBase'>): ReactNode {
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

function TeaserFoot({ teaser }: { teaser: TicketTeaser }) {
    switch (teaser.kind) {
        case 'loading':
            return <p className="vetrina-stub-stato" aria-busy="true">Controllo i biglietti…</p>;
        case 'on-sale':
            return (
                <>
                    <p className="vetrina-stub-fascia">
                        In vendita ora: <strong>{teaser.tierName}</strong>
                        {teaser.lastFew && <span className="vetrina-stub-ultimi">Ultimi posti</span>}
                    </p>
                    <p className="vetrina-stub-prezzo"><span>da</span> {teaser.priceFrom}</p>
                    <Link className="vetrina-cta vetrina-cta-larga" to="/biglietti">Compra il biglietto</Link>
                </>
            );
        case 'sold-out':
            return (
                <>
                    <p className="vetrina-stub-stato"><strong>Sold out.</strong> I biglietti sono finiti.</p>
                    <Link className="vetrina-link-forte" to="/biglietti">Vedi le fasce</Link>
                </>
            );
        case 'not-open':
            return (
                <>
                    <p className="vetrina-stub-stato">La vendita non è ancora aperta.</p>
                    <Link className="vetrina-link-forte" to="/biglietti">Vedi i biglietti</Link>
                </>
            );
        case 'draft':
            return <p className="vetrina-stub-stato">Il blocco d'acquisto compare quando l'evento è pubblicato.</p>;
        default:
            return <p className="vetrina-stub-stato">La vendita dei biglietti è chiusa.</p>;
    }
}

export default function ShowcaseView({ state, apiBase = '', adminUrl, siteName, teaser = { kind: 'loading' }, games = [], onRetry }: Props) {
    const fallback = ShowcaseFallback({ state, adminUrl, siteName, onRetry });
    if (fallback || state.kind !== 'ready' || !state.data.event) return fallback;

    const { event, theme, preview } = state.data;
    const vars = themeToCssVars(theme, apiBase) as CSSProperties;
    const logo = resolveMediaUrl(theme?.logo, apiBase);
    const poster = resolveMediaUrl(theme?.poster_image, apiBase);
    const hasHero = Boolean(theme?.hero_image);
    const when = formatEventDate(event.date);
    const hours = formatTimeRange(event.start_time, event.end_time);
    const concluded = event.status === 'CONCLUDED';
    const map = mapsUrl(event);
    const buyNow = teaser.kind === 'on-sale';

    return (
        <div className="vetrina" style={vars} data-font={theme?.heading_font ?? 'sistema'} data-testid="vetrina">
            {preview && <PreviewBanner event={event} adminUrl={adminUrl} />}
            <header className={`vetrina-hero${hasHero ? ' vetrina-hero-immagine' : ''}`}>
                <div className="vetrina-hero-testo">
                    {logo && <img className="vetrina-logo" src={logo} alt="" />}
                    <h1 className="vetrina-titolo">{event.title}</h1>
                    <div className="vetrina-quando">
                        {when && <p className="vetrina-data">{when}</p>}
                        {hours && <p className="vetrina-ore">{hours}</p>}
                        {event.location && <p className="vetrina-luogo">{event.location}</p>}
                    </div>
                    {concluded ? (
                        <p className="vetrina-nota">La festa è finita: grazie a chi c'era! Il prossimo evento arriva presto.</p>
                    ) : buyNow && (
                        <Link className="vetrina-cta vetrina-hero-cta" to="/biglietti">Compra il biglietto</Link>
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

                    {(when || event.location) && (
                        <section className="vetrina-sezione vetrina-dettagli" aria-labelledby="vetrina-dove-titolo">
                            <h2 id="vetrina-dove-titolo" className="vetrina-sottotitolo">Quando e dove</h2>
                            <dl className="vetrina-dl">
                                {when && (<><dt>Quando</dt><dd>{when}{hours ? `, ${hours}` : ''}</dd></>)}
                                {event.location && (
                                    <>
                                        <dt>Dove</dt>
                                        <dd>
                                            {event.location}
                                            {map && <> <a href={map} target="_blank" rel="noreferrer">Apri la mappa</a></>}
                                        </dd>
                                    </>
                                )}
                                {event.organizer_name && (<><dt>Organizza</dt><dd>{event.organizer_name}</dd></>)}
                            </dl>
                        </section>
                    )}

                    {poster && (
                        <img className="vetrina-locandina" src={poster} alt={`Locandina di ${event.title}`} />
                    )}

                    <section className="vetrina-sezione vetrina-giochi" aria-labelledby="vetrina-giochi-titolo">
                        <h2 id="vetrina-giochi-titolo" className="vetrina-sottotitolo">Giochi</h2>
                        <p>Giochi da fare dal telefono, classifiche e un obiettivo da raggiungere tutti insieme prima della festa.</p>
                        {games.length > 0 && (
                            <ul className="vetrina-giochi-lista">
                                {games.slice(0, 3).map((g) => (
                                    <li key={g.slug}><Link to="/giochi">{g.nome}</Link></li>
                                ))}
                            </ul>
                        )}
                        <Link className="vetrina-link-forte" to="/giochi">Vai ai giochi</Link>
                    </section>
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
                            <div className="gi-stub__foot vetrina-acquisto"><TeaserFoot teaser={teaser} /></div>
                        </div>
                    </aside>
                )}
            </div>

            <SiteFooter adminUrl={adminUrl} siteName={siteName} />
        </div>
    );
}

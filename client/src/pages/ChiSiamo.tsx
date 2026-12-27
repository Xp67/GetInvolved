// Chi siamo (/chi-siamo): la storia del gruppo come linea del tempo verticale.
// Contenuto dal pannello (GET /api/chi-siamo/). Due tipi di tappa, distinti da
// forma, etichetta e carattere (non solo dal colore):
// - "evento": una festa fatta. Nodo pieno, titolo col font dei titoli dell'evento.
// - "brand": una trasformazione del marchio. Nodo a rombo vuoto, titolo in Archivo largo.
// Impaginazione (docs/tavole/ChiSiamo-*.dc.html): apertura centrata e menu fermo in
// cima; poi testo e foto del gruppo in due colonne (sul telefono la foto prima, a
// tutta larghezza); poi "La nostra storia" con la legenda e una riga per anno: anno
// grande, segno (pallino o rombo), testo, foto a destra se c'è. Sul telefono e sul
// tablet linea del tempo verticale, con i segni sulla linea.

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ADMIN_BASE_URL, API_BASE_URL } from '@shared/env';
import { fetchChiSiamo, formatTappaDate, groupByYear, paragraphs } from '../chisiamo/api';
import type { ChiSiamo as ChiSiamoData, Tappa } from '../chisiamo/types';
import { Apertura } from '../components/SiteMenu';
import { SiteFooter } from '../vetrina/ShowcaseView';
import { siteName, useSiteEvent } from '../vetrina/SiteEvent';
import { resolveMediaUrl, themeToCssVars } from '../vetrina/theme';
import '../vetrina/vetrina.css';
import '../chisiamo/chisiamo.css';

type State =
    | { kind: 'loading' }
    | { kind: 'ready'; data: ChiSiamoData }
    | { kind: 'not-found' }
    | { kind: 'error' };

const TIPO_LABEL: Record<Tappa['tipo'], string> = { evento: 'Evento', brand: 'Il marchio' };

function TappaItem({ t }: { t: Tappa }) {
    const img = resolveMediaUrl(t.immagine, API_BASE_URL);
    const meta = [formatTappaDate(t.data), t.luogo].filter(Boolean).join(', ');
    return (
        <li className={`storia-tappa storia-tappa--${t.tipo}`}>
            <span className="storia-nodo" aria-hidden="true"></span>
            <div className="storia-tappa-corpo">
                <p className="storia-tipo">{TIPO_LABEL[t.tipo]}</p>
                <h4 className="storia-tappa-titolo">{t.titolo}</h4>
                {meta && <p className="storia-meta">{meta}</p>}
                {paragraphs(t.testo).map((p, i) => <p key={i} className="storia-testo">{p}</p>)}
            </div>
            {img && <img className="storia-img" src={img} alt="" loading="lazy" />}
        </li>
    );
}

export function ChiSiamoView({ state, onRetry, contesto }: { state: State; onRetry?: () => void; contesto?: string }) {
    const apertura = <Apertura contesto={contesto} titolo="Chi siamo" />;
    if (state.kind === 'loading') {
        return <>{apertura}<div className="chisiamo-corpo" aria-busy="true"><p className="vetrina-attesa">Caricamento…</p></div></>;
    }
    if (state.kind === 'not-found' || state.kind === 'error') {
        return (
            <>
                {apertura}
                <div className="chisiamo-corpo chisiamo-avviso">
                    {state.kind === 'not-found' ? (
                        <p>Questa pagina non è ancora pronta. Torna presto.</p>
                    ) : (
                        <>
                            <p role="alert">Non riusciamo a caricare la nostra storia. Controlla la connessione e riprova.</p>
                            {onRetry && <button type="button" className="vetrina-cta" onClick={onRetry}>Riprova</button>}
                        </>
                    )}
                </div>
            </>
        );
    }

    const { intro, tappe } = state.data;
    const introImg = resolveMediaUrl(intro.immagine, API_BASE_URL);
    const groups = groupByYear(tappe);
    const testo = paragraphs(intro.testo);
    // il titolo dell'introduzione diventa il titolo della sezione, se non ripete "Chi siamo"
    const introTitolo = intro.titolo && intro.titolo.trim().toLowerCase() !== 'chi siamo' ? intro.titolo : '';

    return (
        <>
            {apertura}
            <div className="chisiamo-corpo">
                {(testo.length > 0 || introTitolo || introImg) && (
                    <section className={`chisiamo-intro${introImg ? ' chisiamo-intro--immagine' : ''}`} aria-label={introTitolo ? undefined : 'Chi siamo'}
                        aria-labelledby={introTitolo ? 'chisiamo-intro-titolo' : undefined}>
                        <div className="chisiamo-intro-testo">
                            {introTitolo && <h2 id="chisiamo-intro-titolo" className="vetrina-sottotitolo chisiamo-intro-titolo">{introTitolo}</h2>}
                            {testo.map((p, i) => <p key={i}>{p}</p>)}
                        </div>
                        {introImg && <img className="chisiamo-intro-img" src={introImg} alt="" />}
                    </section>
                )}

                <section className="storia" aria-labelledby="storia-titolo">
                    <div className="storia-testa">
                        <h2 id="storia-titolo" className="vetrina-sottotitolo">La nostra storia</h2>
                        {groups.length > 0 && (
                            <ul className="storia-legenda" aria-label="Legenda">
                                <li className="storia-legenda--evento"><span className="storia-nodo" aria-hidden="true"></span>Le feste fatte</li>
                                <li className="storia-legenda--brand"><span className="storia-nodo" aria-hidden="true"></span>Le tappe del marchio</li>
                            </ul>
                        )}
                    </div>
                    {groups.length === 0 ? (
                        <p className="storia-vuota">La nostra storia arriva presto.</p>
                    ) : (
                        <ol className="storia-linea">
                            {groups.map((g) => (
                                <li key={g.anno} className="storia-anno">
                                    <h3 className="storia-anno-num">{g.anno}</h3>
                                    <ol className="storia-tappe">
                                        {g.tappe.map((t) => <TappaItem key={t.id} t={t} />)}
                                    </ol>
                                </li>
                            ))}
                        </ol>
                    )}
                </section>
            </div>
        </>
    );
}

export default function ChiSiamo() {
    const { state: site } = useSiteEvent();
    const [state, setState] = useState<State>({ kind: 'loading' });

    const load = useCallback(() => {
        let cancelled = false;
        setState({ kind: 'loading' });
        fetchChiSiamo()
            .then((data) => { if (!cancelled) setState({ kind: 'ready', data }); })
            .catch((err) => {
                if (!cancelled) setState(err?.response?.status === 404 ? { kind: 'not-found' } : { kind: 'error' });
            });
        return () => { cancelled = true; };
    }, []);

    useEffect(() => load(), [load]);
    useEffect(() => { document.title = 'Chi siamo'; }, []);

    const theme = site.kind === 'ready' && site.data.event ? site.data.theme : null;
    const organizzatore = (site.kind === 'ready' && site.data.event?.organizer_name) || siteName() || 'la festa';

    return (
        <div className="vetrina sito-chisiamo" style={themeToCssVars(theme, API_BASE_URL) as CSSProperties} data-testid="pagina-chi-siamo">
            <ChiSiamoView state={state} onRetry={load} contesto={`Chi organizza ${organizzatore}`} />
            <SiteFooter adminUrl={ADMIN_BASE_URL} siteName={siteName()} />
        </div>
    );
}

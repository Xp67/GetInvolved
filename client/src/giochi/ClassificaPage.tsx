// Rotta da aggiungere in client/src/App.tsx (accanto a /giochi/:slug, prima di essa o dopo: è più specifica):
//   const ClassificaPage = lazy(() => import('./giochi/ClassificaPage'));
//   <Route path="/giochi/:slug/classifica" element={<Suspense fallback={<p className="gi-attesa" aria-busy="true">Caricamento…</p>}><ClassificaPage /></Suspense>} />
//
// La classifica completa di un gioco, di sempre: schede Generale e Amici (?ambito=amici), 50 posizioni per
// pagina con "Carica altri", la propria posizione evidenziata e "Vai alla mia posizione", che carica la
// pagina intorno se non è già in elenco ("Carica i precedenti" per risalire). Una pagina e non un dialog:
// sul telefono è già a tutto schermo, ha un indirizzo da condividere e il tasto Indietro funziona.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../api';
import { ACCESS_TOKEN } from '../constants';
import { codiceErrore, leggiClassifica, type Ambito, type ClientGiochi } from './api';
import { trovaGioco } from './catalogo';
import {
    PAGINA, altriDopo, altriPrima, contiene, daPagina, idPosizione, paginaDopo, paginaIntorno, paginaPrima,
    unisciDopo, unisciPrima, type Finestra,
} from './classificaCompleta';
import { AmiciSenzaAccesso, AmiciVuota, SchedeAmbito, Voce, n } from './GiochiView';
import { useTemaEvento } from './tema';
import './giochi.css';

export type Caricamento = 'dopo' | 'prima' | 'mia' | null;

export interface ClassificaCompletaProps {
    slug: string;
    titolo: string;
    ambito: Ambito;
    loggato: boolean;
    loginHref: string;
    /** `nessun_evento`: non c'è un evento in vetrina, quindi nessuna classifica. */
    stato: 'loading' | 'error' | 'ready' | 'nessun_evento';
    finestra: Finestra | null;
    /** Il nome dell'evento della classifica (le classifiche sono per evento). */
    evento?: string | null;
    caricando?: Caricamento;
    onAmbito?: (a: Ambito) => void;
    onAltri?: () => void;
    onPrecedenti?: () => void;
    onMia?: () => void;
    onRiprova?: () => void;
}

const giocatori = (q: number) => (q === 1 ? '1 giocatore' : `${n(q)} giocatori`);

export function ClassificaCompletaView({
    slug, titolo, ambito, loggato, loginHref, stato, finestra: f, evento = null, caricando = null,
    onAmbito, onAltri, onPrecedenti, onMia, onRiprova,
}: ClassificaCompletaProps) {
    const id = `classifica-completa-${slug}`;
    const pochiAmici = ambito === 'amici' && !!f && f.partecipanti <= 1;
    let corpo;
    if (stato === 'nessun_evento') {
        corpo = <p className="gch-vuota">Nessuna festa in vetrina, per ora: le classifiche ripartono da zero con la prossima.</p>;
    } else if (ambito === 'amici' && !loggato) corpo = <AmiciSenzaAccesso loginHref={loginHref} />;
    else if (stato === 'loading' || (!f && stato !== 'error')) corpo = <p className="gch-muted" role="status">Carico la classifica…</p>;
    else if (stato === 'error' || !f) {
        corpo = (
            <div className="gch-vuota gch-amici-invito">
                <p className="gch-errore" role="alert">La classifica non si è caricata. Controlla la connessione e riprova.</p>
                {onRiprova && <button type="button" className="gch-btn gch-btn--ghost" onClick={onRiprova}>Riprova</button>}
            </div>
        );
    } else if (f.voci.length === 0 && !pochiAmici) {
        corpo = <p className="gch-vuota">Nessuno in classifica per ora. La prima partita può essere la tua.</p>;
    } else {
        corpo = (
            <>
                {altriPrima(f) && (
                    <button type="button" className="gch-btn gch-btn--ghost gch-carica" onClick={onPrecedenti} disabled={!!caricando}>
                        {caricando === 'prima' ? 'Carico…' : `Carica i precedenti (dalla posizione ${n(Math.max(1, f.inizio - PAGINA + 1))})`}
                    </button>
                )}
                {f.voci.length > 0 && (
                    <ol className="gch-voci" start={f.inizio + 1} aria-label={`Posizioni da ${f.inizio + 1} a ${f.inizio + f.voci.length}`}>
                        {f.voci.map((v) => (
                            <Voce key={v.posizione} v={v} tua={f.tua?.posizione === v.posizione} id={idPosizione(v.posizione)} />
                        ))}
                    </ol>
                )}
                {pochiAmici && <AmiciVuota c={{ gioco: slug, partecipanti: f.partecipanti, voci: f.voci, tua: f.tua }} />}
                {altriDopo(f) && (
                    <button type="button" className="gch-btn gch-btn--ghost gch-carica" onClick={onAltri} disabled={!!caricando}>
                        {caricando === 'dopo' ? 'Carico…' : 'Carica altri'}
                    </button>
                )}
            </>
        );
    }

    const tua = f?.tua ?? null;
    return (
        <div className="gch-pagina">
            <div className="gch-in gch-in--stretto">
                <header className="gch-intro">
                    <Link className="gch-indietro" to="/giochi">Torna ai giochi</Link>
                    <h1 className="gch-h1">{titolo}</h1>
                    <p className="gch-lead">
                        {ambito === 'amici' ? 'Classifica fra te e i tuoi amici' : 'Classifica generale'}
                        {evento ? ` di ${evento}` : ''}
                        {f && stato === 'ready' ? `: ${giocatori(f.partecipanti)}.` : '.'}
                    </p>
                </header>

                <section className="gch-classifica gch-classifica--completa" aria-labelledby={`${id}-titolo`}>
                    <h2 id={`${id}-titolo`} className="gch-nascosto">{ambito === 'amici' ? 'Classifica degli amici' : 'Classifica generale'}</h2>
                    <SchedeAmbito id={id} ambito={ambito} onAmbito={onAmbito} />
                    <div id={`${id}-pannello`} role="tabpanel" aria-labelledby={`${id}-scheda-${ambito}`} className="gch-classifica__corpo">
                        {corpo}
                    </div>
                </section>

                {stato === 'ready' && f && (tua || (loggato && ambito === 'generale')) && (
                    <div className="gch-mia">
                        {tua ? (
                            <>
                                <p>Sei in posizione <strong className="gch-num">{n(tua.posizione)}</strong> con <strong className="gch-num">{n(tua.punteggio)}</strong> punti.</p>
                                <button type="button" className="gch-btn" onClick={onMia} disabled={caricando === 'mia'}>
                                    {caricando === 'mia' ? 'Carico…' : 'Vai alla mia posizione'}
                                </button>
                            </>
                        ) : (
                            <>
                                <p>Non sei ancora in classifica.</p>
                                <Link className="gch-btn" to={`/giochi/${slug}`}>Gioca a {titolo}</Link>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

export default function ClassificaPage({ client = api as unknown as ClientGiochi }: { client?: ClientGiochi }) {
    const { slug = '' } = useParams();
    const [cerca, setCerca] = useSearchParams();
    const ambito: Ambito = cerca.get('ambito') === 'amici' ? 'amici' : 'generale';
    const gioco = trovaGioco(slug);
    const titolo = gioco?.titolo ?? slug;
    const loggato = !!localStorage.getItem(ACCESS_TOKEN);
    useTemaEvento(`Classifica: ${titolo}`);

    const [stato, setStato] = useState<ClassificaCompletaProps['stato']>('loading');
    const [finestra, setFinestra] = useState<Finestra | null>(null);
    const [evento, setEvento] = useState<string | null>(null);
    const [caricando, setCaricando] = useState<Caricamento>(null);
    const [scorriA, setScorriA] = useState<number | null>(null);
    const giro = useRef(0);

    const carica = useCallback(() => {
        const mio = ++giro.current;
        setStato('loading');
        setFinestra(null);
        if (ambito === 'amici' && !loggato) { setStato('ready'); return; }
        leggiClassifica(client, slug, { ambito, n: PAGINA })
            .then((c) => { if (mio === giro.current) { setFinestra(daPagina(c)); setEvento(c.evento?.titolo ?? null); setStato('ready'); } })
            .catch((e) => { if (mio === giro.current) setStato(codiceErrore(e) === 'nessun_evento' ? 'nessun_evento' : 'error'); });
    }, [client, slug, ambito, loggato]);

    useEffect(() => { carica(); }, [carica]);

    // Dopo "Vai alla mia posizione": porta la riga in vista e le dà il focus.
    useEffect(() => {
        if (scorriA === null || !finestra || !contiene(finestra, scorriA)) return;
        const riga = document.getElementById(idPosizione(scorriA));
        if (riga) {
            const piano = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            riga.setAttribute('tabindex', '-1');
            riga.scrollIntoView({ block: 'center', behavior: piano ? 'auto' : 'smooth' });
            riga.focus({ preventScroll: true });
        }
        setScorriA(null);
    }, [scorriA, finestra]);

    const pagina = (quale: Exclude<Caricamento, null>, offset: number, quante: number, unisci: (f: Finestra, c: Parameters<typeof daPagina>[0]) => Finestra) => {
        const mio = giro.current;
        setCaricando(quale);
        return leggiClassifica(client, slug, { ambito, n: quante, offset })
            .then((c) => { if (mio === giro.current) setFinestra((f) => (f ? unisci(f, c) : daPagina(c))); })
            .catch(() => undefined)
            .finally(() => setCaricando(null));
    };

    const onAltri = () => { if (finestra) { const p = paginaDopo(finestra); pagina('dopo', p.offset, p.n, unisciDopo); } };
    const onPrecedenti = () => { if (finestra) { const p = paginaPrima(finestra); pagina('prima', p.offset, p.n, unisciPrima); } };
    const onMia = () => {
        const tua = finestra?.tua;
        if (!tua) return;
        if (finestra && contiene(finestra, tua.posizione)) { setScorriA(tua.posizione); return; }
        const p = paginaIntorno(tua.posizione);
        pagina('mia', p.offset, p.n, (_f, c) => daPagina(c)).then(() => setScorriA(tua.posizione));
    };
    const onAmbito = (a: Ambito) => setCerca(a === 'amici' ? { ambito: 'amici' } : {}, { replace: true });

    const ritorno = encodeURIComponent(`/giochi/${slug}/classifica${ambito === 'amici' ? '?ambito=amici' : ''}`);
    if (!gioco || gioco.stato !== 'giocabile') {
        return (
            <div className="gch"><div className="gch-pagina"><div className="gch-in gch-in--stretto">
                <h1 className="gch-h1">Classifica non trovata</h1>
                <p className="gch-muted">Questo gioco non ha una classifica.</p>
                <div><Link className="gch-btn" to="/giochi">Torna ai giochi</Link></div>
            </div></div></div>
        );
    }
    return (
        <div className="gch">
            <ClassificaCompletaView slug={slug} titolo={titolo} ambito={ambito} loggato={loggato} loginHref={`/login?redirect=${ritorno}`}
                stato={stato} finestra={finestra} evento={evento} caricando={caricando}
                onAmbito={onAmbito} onAltri={onAltri} onPrecedenti={onPrecedenti} onMia={onMia} onRiprova={carica} />
        </div>
    );
}

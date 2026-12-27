// La pagina /giochi senza stato (la carica GiochiPage): obiettivo di comunità, giochi, classifiche, premi.
// Si può rendere anche sul server (test con renderToStaticMarkup).
// Impaginazione (docs/tavole/Giochi-*.dc.html): apertura centrata e menu fermo in cima, il cesto della
// comunità a tutta larghezza, poi da 1024px due colonne: i giochi a sinistra, classifica e premi a destra.

import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Apertura } from '../components/SiteMenu';
import type { Ambito, Classifica, DatiGiochi, Metrica, Obiettivo, SchedaGioco, VoceClassifica } from './api';

export type StatoGiochi =
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'ready'; dati: DatiGiochi };

export interface GiochiViewProps {
    stato: StatoGiochi;
    loginHref: string;
    registerHref: string;
    /** La scheda aperta di ogni classifica, per slug (predefinita: generale). */
    ambiti?: Record<string, Ambito>;
    /** La classifica degli amici di ogni gioco, per slug: undefined mentre si carica, null se non risponde. */
    amici?: Record<string, Classifica | null | undefined>;
    onAmbito?: (slug: string, ambito: Ambito) => void;
    onNickname?: (nickname: string) => Promise<string | null>;
    onRiprova?: () => void;
}

const numero = new Intl.NumberFormat('it-IT');
export const n = (v: number) => numero.format(v);

const giorno = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'Europe/Rome' });
const data = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : giorno.format(d);
};

const UNITA: Record<Metrica, [string, string]> = {
    caramelle: ['caramella', 'caramelle'],
    partite: ['partita', 'partite'],
    punti: ['punto', 'punti'],
    giocatori: ['giocatore', 'giocatori'],
};
export const unita = (metrica: Metrica, quanti: number) => (UNITA[metrica] ?? UNITA.punti)[quanti === 1 ? 0 : 1];

/** Quanto manca alla soglia, a parole. */
export function quantoManca(o: Obiettivo): string {
    if (o.raggiunto) return 'Obiettivo raggiunto.';
    const manca = Math.max(0, o.soglia - o.valore);
    return `${manca === 1 ? 'Manca' : 'Mancano'} ${n(manca)} ${unita(o.metrica, manca)}.`;
}

function fase(o: Obiettivo): string {
    if (o.fase === 'in_arrivo') return `Parte il ${data(o.inizio)}.`;
    if (o.fase === 'concluso') return `Si è chiuso il ${data(o.fine)}.`;
    return `Fino al ${data(o.fine)}.`;
}

function Cesto({ o, grande }: { o: Obiettivo; grande: boolean }) {
    const pct = Math.max(0, Math.min(100, o.percentuale));
    const Titolo = grande ? 'h2' : 'h3';
    return (
        <section className={`gch-cesto${grande ? ' gch-cesto--grande' : ''}${o.raggiunto ? ' gch-cesto--pieno' : ''}`}
            aria-labelledby={`obiettivo-${o.id}`}>
            <div className="gch-cesto__testa">
                <Titolo id={`obiettivo-${o.id}`} className="gch-cesto__titolo">{o.titolo}</Titolo>
                {o.raggiunto && <span className="gch-stato gch-stato--ok">Raggiunto</span>}
            </div>
            {o.descrizione && <p className="gch-muted">{o.descrizione}</p>}
            <p className="gch-cesto__conto">
                <strong className="gch-cesto__valore">{n(o.valore)}</strong>
                <span> di {n(o.soglia)} {unita(o.metrica, o.soglia)}</span>
            </p>
            <div className="gch-barra" role="progressbar" aria-label={`${o.titolo}: avanzamento`}
                aria-valuemin={0} aria-valuemax={o.soglia} aria-valuenow={Math.min(o.valore, o.soglia)}
                aria-valuetext={`${n(o.valore)} di ${n(o.soglia)} ${unita(o.metrica, o.soglia)}`}>
                <div className="gch-barra__pieno" style={{ width: `${pct}%` }} />
                {o.traguardi.map((t) => (
                    <span key={t.soglia} className={`gch-barra__tacca${t.raggiunto ? ' gch-barra__tacca--presa' : ''}`}
                        style={{ left: `${Math.min(100, (100 * t.soglia) / o.soglia)}%` }} aria-hidden="true" />
                ))}
            </div>
            <p className="gch-cesto__manca">
                <strong>{quantoManca(o)}</strong> <span className="gch-muted">{fase(o)}</span>
            </p>
            {o.premio && (
                <p className="gch-cesto__premio">
                    {o.raggiunto ? 'Premio sbloccato: ' : 'In palio: '}<strong>{o.premio}</strong>
                </p>
            )}
            {o.traguardi.length > 0 && (
                <ol className="gch-traguardi">
                    {o.traguardi.map((t) => (
                        <li key={t.soglia} className={t.raggiunto ? 'gch-traguardi__preso' : undefined}>
                            <span className="gch-num">{n(t.soglia)}</span>
                            <span>{t.premio ?? (t.raggiunto ? 'Traguardo raggiunto' : 'Premio a sorpresa')}</span>
                            {t.raggiunto && <span className="gch-stato gch-stato--ok">Preso</span>}
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
}

function Invito({ loginHref, registerHref }: { loginHref: string; registerHref: string }) {
    return (
        <div className="gch-invito">
            <div>
                <h2 className="gch-h3">Accedi per giocare in classifica</h2>
                <p className="gch-muted">Senza accesso si gioca lo stesso, ma i punti non entrano in classifica e le caramelle non vanno nel cesto.</p>
            </div>
            <div className="gch-azioni">
                <Link className="gch-btn" to={loginHref}>Accedi</Link>
                <Link className="gch-btn gch-btn--ghost" to={registerHref}>Registrati</Link>
            </div>
        </div>
    );
}

export function ModuloNickname({ onNickname }: { onNickname?: (nickname: string) => Promise<string | null> }) {
    const [valore, setValore] = useState('');
    const [errore, setErrore] = useState<string | null>(null);
    const [invio, setInvio] = useState(false);
    const invia = async (e: FormEvent) => {
        e.preventDefault();
        if (!onNickname) return;
        setInvio(true);
        setErrore(await onNickname(valore.trim()));
        setInvio(false);
    };
    return (
        <form className="gch-invito" onSubmit={invia}>
            <div>
                <h2 className="gch-h3">Scegli il tuo nickname</h2>
                <p className="gch-muted">È l'unico dato che compare in classifica. Da 3 a 16 caratteri.</p>
            </div>
            <div className="gch-nick">
                <label className="gch-nick__label" htmlFor="gch-nickname">Nickname</label>
                <input id="gch-nickname" className="gch-nick__campo" value={valore} minLength={3} maxLength={16} required
                    autoComplete="nickname" aria-invalid={errore ? true : undefined}
                    aria-describedby={errore ? 'gch-nickname-errore' : undefined}
                    onChange={(e) => setValore(e.target.value)} />
                <button className="gch-btn" type="submit" disabled={invio}>Salva il nickname</button>
                {errore && <p id="gch-nickname-errore" className="gch-errore" role="alert">{errore}</p>}
            </div>
        </form>
    );
}

function SchedaGiocoView({ g }: { g: SchedaGioco }) {
    const giocabile = g.stato === 'giocabile' && !!g.percorso;
    return (
        <article className={`gch-gioco${giocabile ? '' : ' gch-gioco--arrivo'}`}>
            {/* la copertina: l'immagine del gioco se c'è, altrimenti il nome col font dei titoli */}
            {g.immagine ? (
                <img className="gch-gioco__copertina" src={g.immagine} alt="" loading="lazy" />
            ) : (
                <div className="gch-gioco__copertina gch-gioco__copertina--nome" aria-hidden="true">
                    <span>{giocabile ? g.titolo : 'In arrivo'}</span>
                </div>
            )}
            <div className="gch-gioco__corpo">
                <div className="gch-gioco__testa">
                    <h3 className="gch-gioco__titolo">{g.titolo}</h3>
                    {!giocabile && <span className="gch-stato">In arrivo</span>}
                </div>
                <p>{g.descrizione}</p>
                <p className="gch-muted gch-small">Partita: {g.durata.charAt(0).toLowerCase() + g.durata.slice(1)}</p>
                {giocabile && (
                    <div className="gch-gioco__piede">
                        <Link className="gch-btn" to={`/giochi/${g.slug}`}>Gioca a {g.titolo}</Link>
                        {!g.attivoSulServer && <p className="gch-muted gch-small">Classifica non ancora aperta.</p>}
                    </div>
                )}
            </div>
        </article>
    );
}

/** Il link alla classifica completa di un gioco, con la scheda aperta. */
export const hrefClassifica = (slug: string, ambito: Ambito = 'generale') =>
    `/giochi/${slug}/classifica${ambito === 'amici' ? '?ambito=amici' : ''}`;

export const HREF_AMICI = '/profile?sezione=amici';

/** Le due schede Generale / Amici di una classifica. */
export function SchedeAmbito({ id, ambito, onAmbito }: { id: string; ambito: Ambito; onAmbito?: (a: Ambito) => void }) {
    return (
        <div className="gch-schede" role="tablist" aria-label="Quale classifica">
            {(['generale', 'amici'] as const).map((a) => (
                <button key={a} type="button" role="tab" id={`${id}-scheda-${a}`} aria-controls={`${id}-pannello`}
                    aria-selected={ambito === a} tabIndex={ambito === a ? 0 : -1} className="gch-scheda"
                    onClick={() => onAmbito?.(a)}>
                    {a === 'generale' ? 'Generale' : 'Amici'}
                </button>
            ))}
        </div>
    );
}

/** Una riga di classifica; `tua` la evidenzia. */
export function Voce({ v, tua, id, fuori = false }: { v: VoceClassifica; tua: boolean; id?: string; fuori?: boolean }) {
    const Tag = fuori ? 'div' : 'li';
    return (
        <Tag id={id} className={`gch-voce${tua ? ' gch-voce--tua' : ''}${fuori ? ' gch-voce--fuori' : ''}`}
            aria-current={tua ? 'true' : undefined}>
            <span className="gch-voce__pos gch-num">{v.posizione}</span>
            <span className="gch-voce__nome">{v.nickname}{tua && <span className="gch-voce__tu">Tu</span>}</span>
            <span className="gch-voce__punti gch-num">{n(v.punteggio)}</span>
        </Tag>
    );
}

/** Senza accesso la scheda Amici invita ad accedere. */
export function AmiciSenzaAccesso({ loginHref }: { loginHref: string }) {
    return (
        <div className="gch-vuota gch-amici-invito">
            <p>Accedi per vedere come vanno i tuoi amici.</p>
            <Link className="gch-btn gch-btn--ghost" to={loginHref}>Accedi</Link>
        </div>
    );
}

/** Nella classifica degli amici ci sei solo tu (o nessuno). */
export function AmiciVuota({ c }: { c: Classifica }) {
    return (
        <div className="gch-vuota gch-amici-invito">
            <p>{c.voci.length === 0 ? 'Nessuno dei tuoi amici ha ancora giocato.' : 'Per ora in questa classifica ci sei solo tu.'}{' '}
                Aggiungi amici dal profilo per sfidarli.</p>
            <Link className="gch-btn gch-btn--ghost" to={HREF_AMICI}>Aggiungi amici</Link>
        </div>
    );
}

function ClassificaView({ g, ambito, cAmici, loggato, loginHref, onAmbito }: {
    g: SchedaGioco; ambito: Ambito; cAmici: Classifica | null | undefined; loggato: boolean; loginHref: string;
    onAmbito?: (slug: string, ambito: Ambito) => void;
}) {
    const id = `classifica-${g.slug}`;
    const c = ambito === 'amici' ? cAmici : g.classifica;
    const tuaInElenco = !!c?.tua && c.voci.some((v) => v.posizione === c.tua?.posizione);
    const pochiAmici = ambito === 'amici' && !!c && c.partecipanti <= 1;
    let corpo;
    if (ambito === 'amici' && !loggato) corpo = <AmiciSenzaAccesso loginHref={loginHref} />;
    else if (c === undefined) corpo = <p className="gch-muted" role="status">Carico la classifica dei tuoi amici…</p>;
    else if (!c) corpo = <p className="gch-muted">Classifica non raggiungibile, riprova tra poco.</p>;
    else if (c.voci.length === 0 && !pochiAmici) corpo = <p className="gch-vuota">Nessuno in classifica per ora. La prima partita può essere la tua.</p>;
    else {
        corpo = (
            <>
                {c.voci.length > 0 && (
                    <ol className="gch-voci">
                        {c.voci.map((v) => <Voce key={v.posizione} v={v} tua={c.tua?.posizione === v.posizione} />)}
                    </ol>
                )}
                {c.tua && !tuaInElenco && <Voce v={c.tua} tua fuori />}
                {pochiAmici && <AmiciVuota c={c} />}
                {!pochiAmici && (
                    <div className="gch-classifica__piede">
                        <p className="gch-muted gch-small">
                            {c.partecipanti === 1 ? '1 giocatore' : `${n(c.partecipanti)} giocatori`}
                            {ambito === 'amici' ? ' fra te e i tuoi amici.' : ' in classifica.'}
                        </p>
                        <Link className="gch-btn gch-btn--ghost" to={hrefClassifica(g.slug, ambito)}>Vedi la classifica completa</Link>
                    </div>
                )}
            </>
        );
    }
    return (
        <section className="gch-classifica" aria-labelledby={id}>
            <div className="gch-classifica__testa">
                <h3 id={id} className="gch-h3">{g.titolo}</h3>
                <SchedeAmbito id={id} ambito={ambito} onAmbito={(a) => onAmbito?.(g.slug, a)} />
            </div>
            <div id={`${id}-pannello`} role="tabpanel" aria-labelledby={`${id}-scheda-${ambito}`} className="gch-classifica__corpo">
                {corpo}
                {ambito === 'generale' && c && !c.tua && loggato && <p className="gch-muted gch-small">Non sei ancora in classifica: gioca una partita.</p>}
            </div>
        </section>
    );
}

interface Premio { chiave: string; testo: string; dove: string }

/** I premi degli obiettivi: sbloccati (da ritirare alla festa) e ancora in palio. */
export function premiDi(obiettivi: Obiettivo[]): { sbloccati: Premio[]; inPalio: Premio[] } {
    const sbloccati: Premio[] = [];
    const inPalio: Premio[] = [];
    for (const o of obiettivi) {
        for (const t of o.traguardi) {
            if (!t.premio) continue;
            const p = { chiave: `${o.id}-${t.soglia}`, testo: t.premio, dove: `${o.titolo}, a ${n(t.soglia)} ${unita(o.metrica, t.soglia)}` };
            (t.raggiunto ? sbloccati : inPalio).push(p);
        }
        if (o.premio) {
            const p = { chiave: `${o.id}`, testo: o.premio, dove: `${o.titolo}, a ${n(o.soglia)} ${unita(o.metrica, o.soglia)}` };
            (o.raggiunto ? sbloccati : inPalio).push(p);
        }
    }
    return { sbloccati, inPalio };
}

function Premi({ obiettivi }: { obiettivi: Obiettivo[] }) {
    const { sbloccati, inPalio } = premiDi(obiettivi);
    return (
        <section className="gch-sezione" aria-labelledby="gch-premi">
            <h2 id="gch-premi" className="gch-h2">Premi</h2>
            {sbloccati.length > 0 && (
                <div className="gch-premi gch-premi--sbloccati">
                    <h3 className="gch-h3">Da ritirare alla festa</h3>
                    <p className="gch-muted">La comunità li ha sbloccati: si ritirano alla festa.</p>
                    <ul className="gch-premi__lista">
                        {sbloccati.map((p) => <li key={p.chiave}><strong>{p.testo}</strong><span className="gch-muted">{p.dove}</span></li>)}
                    </ul>
                </div>
            )}
            {inPalio.length > 0 && (
                <div className="gch-premi">
                    <h3 className="gch-h3">In palio</h3>
                    <ul className="gch-premi__lista">
                        {inPalio.map((p) => <li key={p.chiave}><strong>{p.testo}</strong><span className="gch-muted">{p.dove}</span></li>)}
                    </ul>
                </div>
            )}
            {!sbloccati.length && !inPalio.length && <p className="gch-muted">I premi saranno annunciati presto.</p>}
        </section>
    );
}

const CONTESTO = 'Gioca prima della festa, ritira i premi alla festa';

export default function GiochiView({ stato, loginHref, registerHref, ambiti = {}, amici = {}, onAmbito, onNickname, onRiprova }: GiochiViewProps) {
    if (stato.kind === 'loading') {
        return (
            <div className="gch-pagina">
                <Apertura contesto={CONTESTO} titolo="Giochi" />
                <div className="gch-in"><p className="gch-muted" role="status">Carico i giochi…</p></div>
            </div>
        );
    }
    if (stato.kind === 'error') {
        return (
            <div className="gch-pagina">
                <Apertura contesto={CONTESTO} titolo="Giochi" />
                <div className="gch-in">
                    <p className="gch-errore" role="alert">I giochi non si sono caricati. Controlla la connessione e riprova.</p>
                    {onRiprova && <button type="button" className="gch-btn gch-riprova" onClick={onRiprova}>Riprova</button>}
                </div>
            </div>
        );
    }
    const { evento, obiettivi, giochi, loggato, nickname } = stato.dati;
    if (evento === null) {
        return (
            <div className="gch-pagina">
                <Apertura contesto={CONTESTO} titolo="Giochi" />
                <div className="gch-in">
                    <div className="gch-vuota gch-nessun-evento" role="status">
                        <h2 className="gch-h3">Nessuna festa in programma, per ora</h2>
                        <p className="gch-muted">I giochi e le classifiche sono di ogni festa: tornano, da zero, con la prossima.</p>
                        <Link className="gch-btn gch-btn--ghost" to="/chi-siamo">Scopri chi siamo</Link>
                    </div>
                </div>
            </div>
        );
    }
    const [principale, ...altri] = obiettivi;
    const conClassifica = giochi.filter((g) => g.stato === 'giocabile' && g.attivoSulServer);
    return (
        <div className="gch-pagina">
            <Apertura contesto={CONTESTO} titolo="Giochi" />
            <div className="gch-in">
                {principale && (
                    <div className="gch-obiettivi">
                        <Cesto o={principale} grande />
                        {altri.length > 0 && <div className="gch-obiettivi__altri">{altri.map((o) => <Cesto key={o.id} o={o} grande={false} />)}</div>}
                    </div>
                )}

                {!loggato && <Invito loginHref={loginHref} registerHref={registerHref} />}
                {loggato && nickname === '' && <ModuloNickname onNickname={onNickname} />}
                {loggato && nickname && <p className="gch-muted">In classifica sei <strong className="gch-nickname">{nickname}</strong>.</p>}

                <div className="gch-colonne">
                    <section className="gch-sezione" aria-labelledby="gch-elenco">
                        <h2 id="gch-elenco" className="gch-h2">I giochi</h2>
                        <div className="gch-giochi">{giochi.map((g) => <SchedaGiocoView key={g.slug} g={g} />)}</div>
                    </section>

                    <div className="gch-lato">
                        {conClassifica.length > 0 && (
                            <section className="gch-sezione" aria-labelledby="gch-classifiche">
                                <h2 id="gch-classifiche" className="gch-h2">{conClassifica.length === 1 ? 'Classifica' : 'Classifiche'}</h2>
                                {evento && <p className="gch-muted gch-small">Le classifiche di {evento.titolo}: ogni festa riparte da zero.</p>}
                                <div className="gch-classifiche">
                                    {conClassifica.map((g) => (
                                        <ClassificaView key={g.slug} g={g} ambito={ambiti[g.slug] ?? 'generale'} cAmici={amici[g.slug]}
                                            loggato={loggato} loginHref={loginHref} onAmbito={onAmbito} />
                                    ))}
                                </div>
                            </section>
                        )}

                        <Premi obiettivi={obiettivi} />
                    </div>
                </div>
            </div>
        </div>
    );
}

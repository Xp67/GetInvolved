// La pagina /giochi senza stato (la carica GiochiPage): obiettivo di comunità, giochi, classifiche, premi.
// Si può rendere anche sul server (test con renderToStaticMarkup).

import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Classifica, DatiGiochi, Metrica, Obiettivo, Periodo, SchedaGioco } from './api';

export type StatoGiochi =
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'ready'; dati: DatiGiochi };

export interface GiochiViewProps {
    stato: StatoGiochi;
    loginHref: string;
    registerHref: string;
    /** Il periodo mostrato da ogni classifica, per slug (predefinito: sempre). */
    periodi?: Record<string, Periodo>;
    onPeriodo?: (slug: string, periodo: Periodo) => void;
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
        </article>
    );
}

function ClassificaView({ g, c, periodo, loggato, onPeriodo }: {
    g: SchedaGioco; c: Classifica | null; periodo: Periodo; loggato: boolean;
    onPeriodo?: (slug: string, periodo: Periodo) => void;
}) {
    const tuaInElenco = !!c?.tua && c.voci.some((v) => v.posizione === c.tua?.posizione);
    return (
        <section className="gch-classifica" aria-labelledby={`classifica-${g.slug}`}>
            <div className="gch-classifica__testa">
                <h3 id={`classifica-${g.slug}`} className="gch-h3">{g.titolo}</h3>
                <div className="gch-periodi" role="group" aria-label="Periodo della classifica">
                    {(['sempre', 'settimana'] as const).map((p) => (
                        <button key={p} type="button" className="gch-periodo" aria-pressed={periodo === p}
                            onClick={() => onPeriodo?.(g.slug, p)}>
                            {p === 'sempre' ? 'Di sempre' : 'Questa settimana'}
                        </button>
                    ))}
                </div>
            </div>
            {!c ? (
                <p className="gch-muted">Classifica non raggiungibile, riprova tra poco.</p>
            ) : c.voci.length === 0 ? (
                <p className="gch-vuota">
                    {periodo === 'settimana' ? 'Nessuno in classifica questa settimana.' : 'Nessuno in classifica per ora.'}{' '}
                    La prima partita può essere la tua.
                </p>
            ) : (
                <>
                    <ol className="gch-voci">
                        {c.voci.map((v) => {
                            const tua = c.tua?.posizione === v.posizione;
                            return (
                                <li key={v.posizione} className={`gch-voce${tua ? ' gch-voce--tua' : ''}`}
                                    aria-current={tua ? 'true' : undefined}>
                                    <span className="gch-voce__pos gch-num">{v.posizione}</span>
                                    <span className="gch-voce__nome">{v.nickname}{tua && <span className="gch-voce__tu">Tu</span>}</span>
                                    <span className="gch-voce__punti gch-num">{n(v.punteggio)}</span>
                                </li>
                            );
                        })}
                    </ol>
                    <p className="gch-muted gch-small">{c.partecipanti === 1 ? '1 giocatore' : `${n(c.partecipanti)} giocatori`} in classifica.</p>
                </>
            )}
            {c?.tua && !tuaInElenco && (
                <div className="gch-voce gch-voce--tua gch-voce--fuori" aria-current="true">
                    <span className="gch-voce__pos gch-num">{c.tua.posizione}</span>
                    <span className="gch-voce__nome">{c.tua.nickname}<span className="gch-voce__tu">Tu</span></span>
                    <span className="gch-voce__punti gch-num">{n(c.tua.punteggio)}</span>
                </div>
            )}
            {c && !c.tua && loggato && <p className="gch-muted gch-small">Non sei ancora in classifica: gioca una partita.</p>}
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

export default function GiochiView({ stato, loginHref, registerHref, periodi = {}, onPeriodo, onNickname, onRiprova }: GiochiViewProps) {
    if (stato.kind === 'loading') {
        return <div className="gch-pagina"><div className="gch-in"><p className="gch-muted" role="status">Carico i giochi…</p></div></div>;
    }
    if (stato.kind === 'error') {
        return (
            <div className="gch-pagina"><div className="gch-in">
                <h1 className="gch-h1">Giochi</h1>
                <p className="gch-errore" role="alert">I giochi non si sono caricati. Controlla la connessione e riprova.</p>
                {onRiprova && <button type="button" className="gch-btn" onClick={onRiprova}>Riprova</button>}
            </div></div>
        );
    }
    const { obiettivi, giochi, loggato, nickname } = stato.dati;
    const [principale, ...altri] = obiettivi;
    const conClassifica = giochi.filter((g) => g.stato === 'giocabile' && g.attivoSulServer);
    return (
        <div className="gch-pagina">
            <div className="gch-in">
                <header className="gch-intro">
                    <h1 className="gch-h1">Giochi</h1>
                    <p className="gch-lead">Gioca, riempi il cesto della comunità e scala la classifica. I premi si ritirano alla festa.</p>
                </header>

                {principale && (
                    <div className="gch-obiettivi">
                        <Cesto o={principale} grande />
                        {altri.length > 0 && <div className="gch-obiettivi__altri">{altri.map((o) => <Cesto key={o.id} o={o} grande={false} />)}</div>}
                    </div>
                )}

                {!loggato && <Invito loginHref={loginHref} registerHref={registerHref} />}
                {loggato && nickname === '' && <ModuloNickname onNickname={onNickname} />}
                {loggato && nickname && <p className="gch-muted">In classifica sei <strong className="gch-nickname">{nickname}</strong>.</p>}

                <section className="gch-sezione" aria-labelledby="gch-elenco">
                    <h2 id="gch-elenco" className="gch-h2">I giochi</h2>
                    <div className="gch-giochi">{giochi.map((g) => <SchedaGiocoView key={g.slug} g={g} />)}</div>
                </section>

                {conClassifica.length > 0 && (
                    <section className="gch-sezione" aria-labelledby="gch-classifiche">
                        <h2 id="gch-classifiche" className="gch-h2">Classifiche</h2>
                        <div className="gch-classifiche">
                            {conClassifica.map((g) => (
                                <ClassificaView key={g.slug} g={g} c={g.classifica} periodo={periodi[g.slug] ?? 'sempre'}
                                    loggato={loggato} onPeriodo={onPeriodo} />
                            ))}
                        </div>
                    </section>
                )}

                <Premi obiettivi={obiettivi} />
            </div>
        </div>
    );
}

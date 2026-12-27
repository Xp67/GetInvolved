// La sezione "Amici" del profilo senza stato (la carica pages/sections/Amici.tsx): richieste ricevute,
// ricerca per nickname, link d'invito, amici, richieste inviate. Si può rendere sul server (test).

import { useState, type FormEvent, type ReactNode } from 'react';
import Field from '../components/form/Field';
import Avatar from './Avatar';
import type { Persona, Riepilogo, Trovato } from './api';
import './amici.css';

export interface StatoRicerca {
    testo: string;
    /** null finché non si è cercato. */
    risultati: Trovato[] | null;
    cercando: boolean;
    errore: string | null;
}

export interface AmiciViewProps {
    stato: 'loading' | 'error' | 'ready';
    dati: Riepilogo | null;
    /** Il link d'invito completo. */
    link: string | null;
    /** Il browser sa condividere (navigator.share, di solito il telefono). */
    puoCondividere?: boolean;
    ricerca: StatoRicerca;
    /** L'azione in corso, es. "accetta-3", "aggiungi-Zucchino": disattiva i pulsanti. */
    occupato?: string | null;
    /** L'amicizia di cui si sta chiedendo conferma per toglierla. */
    daTogliere?: number | null;
    onNickname?: (nickname: string) => Promise<string | null>;
    onAccetta?: (id: number) => void;
    onRifiuta?: (id: number) => void;
    onAnnulla?: (id: number) => void;
    onChiediTogli?: (id: number | null) => void;
    onTogli?: (id: number) => void;
    onTesto?: (testo: string) => void;
    onCerca?: (testo: string) => void;
    onAggiungi?: (nickname: string) => void;
    onCopia?: () => void;
    onCondividi?: () => void;
    onRigenera?: () => void;
    onRiprova?: () => void;
}

/** Una persona in elenco. `inline`: una sola azione, accanto al nome anche sul telefono. */
function Riga({ p, children, nota, inline = false }: { p: Persona; children?: ReactNode; nota?: string; inline?: boolean }) {
    return (
        <li className={`ami-riga${inline ? ' ami-riga--inline' : ''}`}>
            <Avatar p={p} />
            <span className="ami-riga__nome">
                <strong>{p.nickname}</strong>
                {nota && <span className="acc-muted acc-small">{nota}</span>}
            </span>
            {children && <span className="ami-riga__azioni">{children}</span>}
        </li>
    );
}

export function SceltaNickname({ onNickname }: { onNickname?: (nickname: string) => Promise<string | null> }) {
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
        <form className="acc-panel acc-stack ami-nickname" onSubmit={invia}>
            <div>
                <h2 className="acc-h2">Prima scegli il tuo nickname</h2>
                <p className="acc-muted" style={{ marginTop: 'var(--s-1)' }}>
                    Gli amici ti trovano con il nickname, lo stesso delle classifiche dei giochi. È l'unico nome che vedono di te.
                </p>
            </div>
            <Field label="Nickname" value={valore} minLength={3} maxLength={16} required autoComplete="nickname"
                hint="Da 3 a 16 caratteri." error={errore ?? undefined} onChange={(e) => setValore(e.target.value)} />
            <div><button type="submit" className="acc-btn" disabled={invio}>{invio ? 'Salvo…' : 'Salva il nickname'}</button></div>
        </form>
    );
}

const AZIONE_TROVATO: Record<Trovato['relazione'], string | null> = {
    nessuna: null, amico: 'Siete amici', inviata: 'Richiesta inviata', ricevuta: null, tu: 'Sei tu',
};

function Ricerca({ r, occupato, onTesto, onCerca, onAggiungi }: Pick<AmiciViewProps, 'occupato' | 'onTesto' | 'onCerca' | 'onAggiungi'> & { r: StatoRicerca }) {
    const invia = (e: FormEvent) => { e.preventDefault(); onCerca?.(r.testo.trim()); };
    return (
        <section className="acc-panel acc-stack" aria-labelledby="ami-cerca">
            <h2 id="ami-cerca" className="acc-h2">Aggiungi per nickname</h2>
            <form className="ami-cerca" onSubmit={invia} role="search">
                <Field label="Nickname" value={r.testo} maxLength={16} autoComplete="off" enterKeyHint="search"
                    hint="Il nickname intero, o almeno le prime 3 lettere." onChange={(e) => onTesto?.(e.target.value)} />
                <button type="submit" className="acc-btn" disabled={r.cercando || !r.testo.trim()}>{r.cercando ? 'Cerco…' : 'Cerca'}</button>
            </form>
            {r.errore && <p className="acc-note acc-note--error" role="alert">{r.errore}</p>}
            {r.risultati && (
                r.risultati.length === 0 ? (
                    <p className="acc-muted" role="status">Nessun giocatore con questo nickname.</p>
                ) : (
                    <ul className="ami-lista" aria-label="Risultati della ricerca">
                        {r.risultati.map((t) => {
                            const fatto = AZIONE_TROVATO[t.relazione];
                            return (
                                <Riga key={t.nickname} p={t} inline nota={t.relazione === 'ricevuta' ? 'Ti ha mandato una richiesta' : undefined}>
                                    {fatto ? <span className="acc-muted acc-small">{fatto}</span> : (
                                        <button type="button" className="acc-btn acc-btn--small" disabled={occupato === `aggiungi-${t.nickname}`}
                                            onClick={() => onAggiungi?.(t.nickname)}>
                                            {t.relazione === 'ricevuta' ? 'Accetta' : 'Aggiungi'}
                                        </button>
                                    )}
                                </Riga>
                            );
                        })}
                    </ul>
                )
            )}
        </section>
    );
}

function LinkInvito({ link, puoCondividere, occupato, onCopia, onCondividi, onRigenera }: Pick<AmiciViewProps, 'puoCondividere' | 'occupato' | 'onCopia' | 'onCondividi' | 'onRigenera'> & { link: string }) {
    return (
        <section className="acc-panel acc-stack" aria-labelledby="ami-link">
            <div>
                <h2 id="ami-link" className="acc-h2">Il tuo link d'invito</h2>
                <p className="acc-muted" style={{ marginTop: 'var(--s-1)' }}>Chi lo apre diventa tuo amico con un clic. Mandalo solo a chi conosci.</p>
            </div>
            <p className="acc-pr-link ami-link">{link}</p>
            <div className="acc-actions">
                {puoCondividere && <button type="button" className="acc-btn" onClick={onCondividi}>Condividi il link</button>}
                <button type="button" className={`acc-btn${puoCondividere ? ' acc-btn--ghost' : ''}`} onClick={onCopia}>Copia il link</button>
            </div>
            <div className="ami-rigenera">
                <p className="acc-small acc-muted">Lo hai mandato a chi non dovevi? Con un link nuovo quello di adesso smette di funzionare.</p>
                <button type="button" className="acc-btn acc-btn--text acc-btn--small" onClick={onRigenera} disabled={occupato === 'rigenera'}>Crea un link nuovo</button>
            </div>
        </section>
    );
}

export default function AmiciView(props: AmiciViewProps) {
    const { stato, dati, link, ricerca, occupato = null, daTogliere = null } = props;
    const testa = (
        <header className="acc-section-head">
            <h1 className="acc-h1">Amici</h1>
            <p className="acc-lead">Sfida i tuoi amici nella classifica dei giochi. Gli altri vedono solo il tuo nickname e la tua foto.</p>
        </header>
    );
    if (stato === 'loading') return <div>{testa}<p className="acc-muted" role="status">Carico i tuoi amici…</p></div>;
    if (stato === 'error' || !dati) {
        return (
            <div>{testa}
                <div className="acc-note acc-note--error acc-note__row" role="alert">
                    <span>Non riesco a caricare i tuoi amici. Controlla la connessione.</span>
                    {props.onRiprova && <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" onClick={props.onRiprova}>Riprova</button>}
                </div>
            </div>
        );
    }
    if (!dati.nickname) return <div>{testa}<SceltaNickname onNickname={props.onNickname} /></div>;

    const occ = (chiave: string) => occupato === chiave;
    return (
        <div>
            {testa}
            <div className="ami-griglia">
                <div className="ami-colonna">
                    {dati.ricevute.length > 0 && (
                        <section className="acc-panel acc-stack ami-ricevute" aria-labelledby="ami-ricevute">
                            <h2 id="ami-ricevute" className="acc-h2">
                                {dati.ricevute.length === 1 ? '1 richiesta di amicizia' : `${dati.ricevute.length} richieste di amicizia`}
                            </h2>
                            <ul className="ami-lista">
                                {dati.ricevute.map((r) => (
                                    <Riga key={r.id} p={r}>
                                        <button type="button" className="acc-btn acc-btn--small" disabled={occ(`accetta-${r.id}`)}
                                            onClick={() => props.onAccetta?.(r.id)}>Accetta</button>
                                        <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" disabled={occ(`rifiuta-${r.id}`)}
                                            onClick={() => props.onRifiuta?.(r.id)}>Rifiuta</button>
                                    </Riga>
                                ))}
                            </ul>
                        </section>
                    )}

                    <section className="acc-panel acc-stack" aria-labelledby="ami-elenco">
                        <h2 id="ami-elenco" className="acc-h2">
                            {dati.amici.length === 0 ? 'I tuoi amici' : dati.amici.length === 1 ? '1 amico' : `${dati.amici.length} amici`}
                        </h2>
                        {dati.amici.length === 0 ? (
                            <p className="acc-muted">Non hai ancora amici. Cercali per nickname o mandagli il tuo link d'invito.</p>
                        ) : (
                            <ul className="ami-lista">
                                {dati.amici.map((a) => daTogliere === a.id ? (
                                    <li key={a.id} className="ami-riga ami-riga--conferma">
                                        <Avatar p={a} />
                                        <span className="ami-riga__nome" role="alert">Togliere <strong>{a.nickname}</strong> dagli amici?</span>
                                        <span className="ami-riga__azioni">
                                            <button type="button" className="acc-btn acc-btn--small ami-pericolo" disabled={occ(`togli-${a.id}`)}
                                                onClick={() => props.onTogli?.(a.id)}>Togli</button>
                                            <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" onClick={() => props.onChiediTogli?.(null)}>Annulla</button>
                                        </span>
                                    </li>
                                ) : (
                                    <Riga key={a.id} p={a} inline>
                                        <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" onClick={() => props.onChiediTogli?.(a.id)}>
                                            Togli dagli amici
                                        </button>
                                    </Riga>
                                ))}
                            </ul>
                        )}
                    </section>

                    {dati.inviate.length > 0 && (
                        <section className="acc-panel acc-stack" aria-labelledby="ami-inviate">
                            <h2 id="ami-inviate" className="acc-h2">Richieste inviate</h2>
                            <ul className="ami-lista">
                                {dati.inviate.map((r) => (
                                    <Riga key={r.id} p={r} inline nota="In attesa di risposta">
                                        <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" disabled={occ(`annulla-${r.id}`)}
                                            onClick={() => props.onAnnulla?.(r.id)}>Annulla</button>
                                    </Riga>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>

                <div className="ami-colonna">
                    <Ricerca r={ricerca} occupato={occupato} onTesto={props.onTesto} onCerca={props.onCerca} onAggiungi={props.onAggiungi} />
                    {link && <LinkInvito link={link} puoCondividere={props.puoCondividere} occupato={occupato}
                        onCopia={props.onCopia} onCondividi={props.onCondividi} onRigenera={props.onRigenera} />}
                </div>
            </div>
        </div>
    );
}

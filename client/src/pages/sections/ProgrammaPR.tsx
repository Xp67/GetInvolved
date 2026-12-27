// Programma PR: la pagina del PR nel profilo del sito.
// Diventa PR, scegli il codice, copia link e QR, guarda i tuoi numeri.
// I PR vedono solo numeri: l'API non manda mai dati dei clienti (docs/PROGRAMMA_PR.md).
import { useCallback, useEffect, useState } from 'react';
import { CircularProgress, Dialog } from '@mui/material';
import api from '@shared/apiClient';
import { APP_BASE_PATH } from '@shared/env';
import Field from '../../components/form/Field';

type Msg = { type: 'success' | 'error'; text: string };

interface Props {
    setMessage: (m: Msg) => void;
    setOpenSnackbar: (v: boolean) => void;
    isMobile?: boolean;
    [key: string]: unknown;
}

interface Discount { type: 'percent' | 'fixed'; value: string; label: string; categories: number[] | null }
interface EventRow {
    event: { id: number; title: string; date: string | null };
    programme_open: boolean;
    rules: { discount: Discount | null; commission_cents: number;
             commission_levels: { from_ticket: number; commission_cents: number }[] } | null;
    tickets_sold: number;
    commission_accrued_cents: number;
    commission_payable_cents: number;
    commission_paid_cents: number;
    rank: number | null;
    participants: number;
}
interface Me {
    is_pr: boolean;
    nickname: string | null;
    payout_threshold_cents: number;
    code_rules: { min_length: number; max_length: number; max_changes: number };
    profile: null | {
        status: 'active' | 'suspended'; suspended_reason: string; code: string; share_path: string;
        code_changes_left: number; show_in_leaderboard: boolean; terms_outdated: boolean;
    };
    totals?: {
        tickets_sold: number; commission_accrued_cents: number; commission_payable_cents: number;
        commission_paid_cents: number; clicks_total: number; clicks_30d: number;
    };
    events?: EventRow[];
    payout?: {
        payable_cents: number; can_request: boolean; open_request: { requested_at: string } | null;
        details: { full_name: string; fiscal_code: string; iban: string } | null;
        history: { amount_cents: number; paid_at: string; reference: string }[];
    };
}
interface Board { top: { rank: number; nickname: string; tickets: number; is_me: boolean }[];
                  me: { rank: number } | null; participants: number }

const euro = (cents: number) => (cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });

function apiError(e: any, fallback: string): string {
    const d = e?.response?.data;
    if (!d) return fallback;
    if (typeof d.detail === 'string') return d.detail;
    const first = Object.values(d)[0];
    return Array.isArray(first) ? String(first[0]) : fallback;
}

function Stat({ label, value }: { label: string; value: string | number }) {
    return (
        <div className="acc-stat">
            <span className="acc-stat__label">{label}</span>
            <span className="acc-stat__value">{value}</span>
        </div>
    );
}

const dateIt = (iso: string, long = false) => new Date(iso).toLocaleDateString('it-IT',
    long ? { day: 'numeric', month: 'long', year: 'numeric' } : undefined);

export default function ProgrammaPR({ setMessage, setOpenSnackbar }: Props) {

    const [me, setMe] = useState<Me | null>(null);
    const [loading, setLoading] = useState(true);
    const [qr, setQr] = useState<string>('');
    const [boards, setBoards] = useState<Record<number, Board>>({});

    // Diventa PR
    const [accept, setAccept] = useState(false);
    const [nickname, setNickname] = useState('');
    const [joinError, setJoinError] = useState('');

    // Cambio codice
    const [codeOpen, setCodeOpen] = useState(false);
    const [newCode, setNewCode] = useState('');
    const [codeError, setCodeError] = useState('');

    // Richiesta di pagamento
    const [payOpen, setPayOpen] = useState(false);
    const [pay, setPay] = useState({ full_name: '', fiscal_code: '', address: '', iban: '', accept_occasional: false });
    const [payErrors, setPayErrors] = useState<Record<string, string>>({});

    const notify = (type: Msg['type'], text: string) => { setMessage({ type, text }); setOpenSnackbar(true); };

    const load = useCallback(() => {
        api.get('/api/pr/me/')
            .then((res: any) => setMe(res.data))
            .catch(() => setMe(null))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => { load(); }, [load]);

    const code = me?.profile?.code;
    useEffect(() => {
        if (!code) return;
        api.get('/api/pr/me/qr/', { params: { origin: window.location.origin } })
            .then((res: any) => setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(res.data.svg)}`))
            .catch(() => setQr(''));
    }, [code]);

    if (loading) return (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--s-9) 0' }} role="status" aria-label="Caricamento area PR">
            <CircularProgress sx={{ color: 'var(--a-ink)' }} />
        </div>
    );
    if (!me) return <div className="acc-note acc-note--error" role="alert">Non riesco a caricare l'area PR. Riprova tra poco.</div>;

    const shareLink = me.profile
        ? `${window.location.origin}${APP_BASE_PATH.replace(/\/+$/, '')}${me.profile.share_path}`
        : '';

    const copy = (text: string, what: string) => {
        navigator.clipboard.writeText(text).then(() => notify('success', `${what} copiato!`))
            .catch(() => notify('error', 'Copia non riuscita.'));
    };

    const join = () => {
        setJoinError('');
        api.post('/api/pr/join/', { accept_terms: accept, nickname })
            .then(() => { notify('success', 'Ora sei un PR!'); load(); })
            .catch((e: any) => setJoinError(apiError(e, 'Non è stato possibile completare l\'iscrizione.')));
    };

    const saveCode = () => {
        setCodeError('');
        api.post('/api/pr/me/code/', { code: newCode })
            .then(() => { setCodeOpen(false); notify('success', 'Codice aggiornato!'); load(); })
            .catch((e: any) => setCodeError(apiError(e, 'Codice non valido.')));
    };

    const toggleBoard = (eventId: number) => {
        if (boards[eventId]) {
            const next = { ...boards };
            delete next[eventId];
            setBoards(next);
            return;
        }
        api.get('/api/pr/leaderboard/', { params: { event: eventId } })
            .then((res: any) => setBoards({ ...boards, [eventId]: res.data }))
            .catch(() => notify('error', 'Classifica non disponibile.'));
    };

    const setLeaderboardVisible = (visible: boolean) => {
        api.patch('/api/pr/me/', { show_in_leaderboard: visible }).then(load)
            .catch(() => notify('error', 'Impostazione non salvata.'));
    };

    const requestPayout = () => {
        setPayErrors({});
        api.post('/api/pr/me/payout-request/', pay)
            .then(() => { setPayOpen(false); notify('success', 'Richiesta di pagamento inviata.'); load(); })
            .catch((e: any) => {
                const d = e?.response?.data || {};
                if (d.detail) setPayErrors({ _: d.detail });
                else setPayErrors(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v)])));
            });
    };

    const downloadQr = () => {
        const a = document.createElement('a');
        a.href = qr;
        a.download = `qr-pr-${code}.svg`;
        a.click();
    };

    const title = (
        <header className="acc-section-head">
            <h1 className="acc-h1">Area PR</h1>
            <p className="acc-lead">Porta gente alla festa con il tuo link e il tuo codice: per ogni biglietto pagato maturi una provvigione.</p>
        </header>
    );

    // --- non ancora PR ------------------------------------------------------
    if (!me.is_pr || !me.profile) {
        return (
            <div>
                {title}
                <section className="acc-panel acc-stack" style={{ maxWidth: 640 }} aria-labelledby="pr-join">
                    <h2 className="acc-h2" id="pr-join">Diventa PR</h2>
                    <p>
                        Ricevi un link personale e un codice sconto che puoi scegliere tu.
                        Per ogni biglietto pagato con il tuo link o il tuo codice maturi una provvigione,
                        che paghiamo dopo la festa, a rimborsi chiusi.
                    </p>
                    <p className="acc-muted acc-small">
                        Vedrai solo numeri (clic, biglietti, provvigioni): mai i dati delle persone che comprano.
                        Nella classifica dei PR compare solo il tuo nickname.
                    </p>
                    {!me.nickname && (
                        <Field label="Nickname pubblico" value={nickname}
                            hint="Compare nella classifica dei PR. Non usare nome, cognome o email."
                            onChange={(e) => setNickname(e.target.value)} />
                    )}
                    {/* TODO legale: link al testo del regolamento PR quando sarà scritto (05_Biglietteria). */}
                    <label className="acc-check">
                        <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
                        <span>Ho letto e accetto il regolamento PR</span>
                    </label>
                    {joinError && <div className="acc-note acc-note--error" role="alert">{joinError}</div>}
                    <div>
                        <button type="button" className="acc-btn" disabled={!accept || (!me.nickname && !nickname.trim())} onClick={join}>
                            Diventa PR
                        </button>
                    </div>
                </section>
            </div>
        );
    }

    const p = me.profile;
    const t = me.totals!;
    const payout = me.payout!;
    const canChangeCode = p.code_changes_left > 0 && p.status === 'active';

    // --- area del PR --------------------------------------------------------
    return (
        <div className="acc-stack-lg">
            {title}

            {p.status === 'suspended' && (
                <div className="acc-note acc-note--warn" role="alert">
                    Il tuo profilo PR è sospeso: link e codice non funzionano.
                    {p.suspended_reason ? ` Motivo: ${p.suspended_reason}.` : ''} Per chiarimenti scrivici.
                </div>
            )}

            <section className="acc-panel acc-pr-share" aria-label="Il tuo link e il tuo codice">
                <div>
                    <h2 className="acc-h3">Il tuo codice sconto</h2>
                    <p className="acc-pr-code">{p.code}</p>
                    <div className="acc-actions">
                        <button type="button" className="acc-btn acc-btn--small" onClick={() => copy(p.code, 'Codice')}>Copia il codice</button>
                        <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" disabled={!canChangeCode}
                            onClick={() => { setNewCode(p.code); setCodeError(''); setCodeOpen(true); }}>
                            Cambia il codice
                        </button>
                    </div>
                    <p className="acc-muted acc-small" style={{ marginTop: 'var(--s-2)' }}>
                        {p.code_changes_left > 0
                            ? `Puoi cambiarlo ancora ${p.code_changes_left} ${p.code_changes_left === 1 ? 'volta' : 'volte'}.`
                            : 'Hai finito i cambi di codice.'}
                    </p>

                    <h2 className="acc-h3" style={{ marginTop: 'var(--s-6)' }}>Il tuo link</h2>
                    <p className="acc-pr-link">{shareLink}</p>
                    <button type="button" className="acc-btn acc-btn--small" onClick={() => copy(shareLink, 'Link')}>Copia il link</button>
                    <p className="acc-muted acc-small" style={{ marginTop: 'var(--s-2)' }}>
                        Chi apre il link viene ricordato per 30 giorni. Se poi usa il codice di un altro PR, vale il codice.
                    </p>

                    <label className="acc-check" style={{ marginTop: 'var(--s-4)' }}>
                        <input type="checkbox" checked={p.show_in_leaderboard} onChange={(e) => setLeaderboardVisible(e.target.checked)} />
                        <span>Mostrami nella classifica dei PR{me.nickname ? ` come "${me.nickname}"` : ''}</span>
                    </label>
                </div>
                <div className="acc-pr-qr">
                    {qr ? <img src={qr} alt={`QR del link ${shareLink}`} /> : <CircularProgress sx={{ color: 'var(--a-ink)' }} />}
                    <p className="acc-muted acc-small" style={{ textAlign: 'center' }}>Fallo inquadrare: apre il tuo link.</p>
                    <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" disabled={!qr} onClick={downloadQr}>Scarica il QR</button>
                </div>
            </section>

            <section aria-labelledby="pr-numeri">
                <h2 className="acc-h2" id="pr-numeri" style={{ marginBottom: 'var(--s-4)' }}>I tuoi numeri</h2>
                <div className="acc-stats">
                    <Stat label="Clic sul link (30 giorni)" value={t.clicks_30d} />
                    <Stat label="Biglietti venduti" value={t.tickets_sold} />
                    <Stat label="Provvigione maturata" value={euro(t.commission_accrued_cents)} />
                    <Stat label="Provvigione pagata" value={euro(t.commission_paid_cents)} />
                </div>
            </section>

            <section aria-labelledby="pr-eventi" className="acc-stack">
                <h2 className="acc-h2" id="pr-eventi">Vendite per evento</h2>
                {(me.events || []).length === 0 && (
                    <p className="acc-muted">Per ora nessun evento ha il programma PR aperto.</p>
                )}
                {(me.events || []).map((row) => {
                    const board = boards[row.event.id];
                    return (
                        <article key={row.event.id} className="acc-panel">
                            <div className="acc-event-head">
                                <div>
                                    <h3 className="acc-h2">{row.event.title}</h3>
                                    {row.event.date && <p className="acc-muted acc-small">{dateIt(row.event.date, true)}</p>}
                                    <ul className="acc-rules">
                                        {!row.programme_open && <li><span className="acc-pill acc-pill--used">Programma chiuso</span></li>}
                                        {row.rules?.discount && <li>Sconto per chi compra: <b>{row.rules.discount.label}</b></li>}
                                        {row.rules && !row.rules.discount && <li>Nessuno sconto per chi compra</li>}
                                        {row.rules && row.rules.commission_cents > 0 && (
                                            <li>Provvigione: <b>{euro(row.rules.commission_cents)}</b> a biglietto</li>
                                        )}
                                    </ul>
                                </div>
                                <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" aria-expanded={!!board}
                                    onClick={() => toggleBoard(row.event.id)}>
                                    {board ? 'Nascondi la classifica' : 'Vedi la classifica'}
                                </button>
                            </div>
                            <div className="acc-stats">
                                <Stat label="Biglietti" value={row.tickets_sold} />
                                <Stat label="Maturata" value={euro(row.commission_accrued_cents)} />
                                <Stat label="Pagata" value={euro(row.commission_paid_cents)} />
                                <Stat label="Posizione" value={row.rank ? `${row.rank}ª su ${row.participants}` : '-'} />
                            </div>
                            {row.rules && row.rules.commission_levels.length > 0 && (
                                <table className="acc-table">
                                    <caption className="acc-h3" style={{ textAlign: 'left', paddingBottom: 'var(--s-2)' }}>Livelli di provvigione</caption>
                                    <thead><tr><th>Da quale biglietto</th><th className="r">Provvigione a biglietto</th></tr></thead>
                                    <tbody>
                                        {row.rules.commission_levels.map((l) => (
                                            <tr key={l.from_ticket}>
                                                <td>dal {l.from_ticket}° biglietto</td>
                                                <td className="r">{euro(l.commission_cents)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                            {board && (
                                <table className="acc-table">
                                    <caption className="acc-h3" style={{ textAlign: 'left', paddingBottom: 'var(--s-2)' }}>
                                        Classifica ({board.participants} PR)
                                    </caption>
                                    <thead><tr><th>#</th><th>PR</th><th className="r">Biglietti</th></tr></thead>
                                    <tbody>
                                        {board.top.length === 0 && <tr><td colSpan={3}>Ancora nessuna vendita.</td></tr>}
                                        {board.top.map((x, i) => (
                                            <tr key={i} className={x.is_me ? 'is-me' : ''}>
                                                <td>{x.rank}</td>
                                                <td>{x.nickname}{x.is_me ? ' (tu)' : ''}</td>
                                                <td className="r">{x.tickets}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </article>
                    );
                })}
            </section>

            <section aria-labelledby="pr-pagamento" className="acc-panel acc-stack">
                <h2 className="acc-h2" id="pr-pagamento">Pagamento delle provvigioni</h2>
                <div>
                    <span className="acc-muted acc-small">Da pagare ora</span>
                    <p className="acc-payable">{euro(payout.payable_cents)}</p>
                </div>
                <p className="acc-muted acc-small">
                    Le provvigioni si pagano dopo la festa, a rimborsi chiusi, con bonifico. Puoi chiedere il pagamento
                    da {euro(me.payout_threshold_cents)}. Se un biglietto viene rimborsato, la sua provvigione si annulla.
                </p>
                {payout.open_request && (
                    <div className="acc-note acc-note--info">
                        Richiesta inviata il {dateIt(payout.open_request.requested_at)}: ti paghiamo appena possibile.
                    </div>
                )}
                {payout.details && (
                    <p className="acc-muted acc-small">
                        Dati salvati: {payout.details.full_name}, CF {payout.details.fiscal_code}, IBAN {payout.details.iban}
                    </p>
                )}
                <div>
                    <button type="button" className="acc-btn" disabled={!payout.can_request} onClick={() => { setPayErrors({}); setPayOpen(true); }}>
                        {payout.open_request ? 'Aggiorna la richiesta' : 'Chiedi il pagamento'}
                    </button>
                </div>
                {payout.history.length > 0 && (
                    <table className="acc-table">
                        <caption className="acc-h3" style={{ textAlign: 'left', paddingBottom: 'var(--s-2)' }}>Pagamenti ricevuti</caption>
                        <thead><tr><th>Pagato il</th><th>Riferimento</th><th className="r">Importo</th></tr></thead>
                        <tbody>
                            {payout.history.map((h, i) => (
                                <tr key={i}>
                                    <td>{dateIt(h.paid_at)}</td>
                                    <td>{h.reference || '-'}</td>
                                    <td className="r">{euro(h.amount_cents)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </section>

            <Dialog open={codeOpen} onClose={() => setCodeOpen(false)} fullWidth maxWidth="xs"
                PaperProps={{ className: 'acc-dialog', 'aria-labelledby': 'pr-code-title' } as any}>
                <form className="acc-dialog__body" noValidate onSubmit={(e) => { e.preventDefault(); saveCode(); }}>
                    <h2 className="acc-h2" id="pr-code-title">Cambia il tuo codice</h2>
                    <p className="acc-muted acc-small">
                        Solo lettere e numeri, da {me.code_rules.min_length} a {me.code_rules.max_length} caratteri.
                        Le vendite fatte restano tue; il vecchio codice smette di funzionare e nessun altro potrà prenderlo.
                        Puoi cambiarlo ancora {p.code_changes_left} {p.code_changes_left === 1 ? 'volta' : 'volte'}.
                    </p>
                    <Field autoFocus label="Nuovo codice" value={newCode} error={codeError || undefined}
                        autoCapitalize="characters" style={{ letterSpacing: 1 }}
                        onChange={(e) => {
                            const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                            if (v.length <= me.code_rules.max_length) { setNewCode(v); setCodeError(''); }
                        }} />
                    <div className="acc-dialog__actions">
                        <button type="button" className="acc-btn acc-btn--text" onClick={() => setCodeOpen(false)}>Annulla</button>
                        <button type="submit" className="acc-btn" disabled={newCode.length < me.code_rules.min_length || newCode === p.code}>
                            Salva il codice
                        </button>
                    </div>
                </form>
            </Dialog>

            <Dialog open={payOpen} onClose={() => setPayOpen(false)} fullWidth maxWidth="sm"
                PaperProps={{ className: 'acc-dialog', 'aria-labelledby': 'pr-pay-title' } as any}>
                <form className="acc-dialog__body" noValidate onSubmit={(e) => { e.preventDefault(); requestPayout(); }}>
                    <h2 className="acc-h2" id="pr-pay-title">Chiedi il pagamento</h2>
                    <p className="acc-muted acc-small">
                        Ci servono questi dati solo per pagarti e per gli obblighi fiscali. Li vede solo chi gestisce i pagamenti dei PR.
                    </p>
                    {payErrors._ && <div className="acc-note acc-note--error" role="alert">{payErrors._}</div>}
                    <Field label="Nome e cognome" autoComplete="name" value={pay.full_name} error={payErrors.full_name}
                        onChange={(e) => setPay({ ...pay, full_name: e.target.value })} />
                    <Field label="Codice fiscale" value={pay.fiscal_code} error={payErrors.fiscal_code} autoCapitalize="characters"
                        onChange={(e) => setPay({ ...pay, fiscal_code: e.target.value.toUpperCase() })} />
                    <Field label="Indirizzo di residenza" autoComplete="street-address" value={pay.address} error={payErrors.address}
                        onChange={(e) => setPay({ ...pay, address: e.target.value })} />
                    <Field label="IBAN" value={pay.iban} error={payErrors.iban} autoCapitalize="characters"
                        onChange={(e) => setPay({ ...pay, iban: e.target.value.toUpperCase() })} />
                    {/* TODO legale: testo della prestazione occasionale da confermare con il commercialista. */}
                    <label className="acc-check">
                        <input type="checkbox" checked={pay.accept_occasional} onChange={(e) => setPay({ ...pay, accept_occasional: e.target.checked })} />
                        <span>Confermo che si tratta di una prestazione occasionale e che riceverò una ricevuta da firmare.</span>
                    </label>
                    <div className="acc-dialog__actions">
                        <button type="button" className="acc-btn acc-btn--text" onClick={() => setPayOpen(false)}>Annulla</button>
                        <button type="submit" className="acc-btn" disabled={!pay.accept_occasional}>Invia la richiesta</button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}

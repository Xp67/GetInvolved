// Scanner all'ingresso a schermo intero, per telefono: una mano, poca luce, anche
// senza rete. Rotta `/scanner/:eventId` (fuori dal layout con la barra in alto).
// Stile in scanner.css (token --sc-*, vedi docs/DESIGN.md).

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import SearchIcon from '@mui/icons-material/Search';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import TuneIcon from '@mui/icons-material/Tune';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import HistoryIcon from '@mui/icons-material/History';
import MoneyOffIcon from '@mui/icons-material/MoneyOff';
import BlockIcon from '@mui/icons-material/Block';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import LockIcon from '@mui/icons-material/Lock';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import CloudDoneIcon from '@mui/icons-material/CloudDone';
import ScheduleSendIcon from '@mui/icons-material/ScheduleSend';
import CloseIcon from '@mui/icons-material/Close';
import '@shared/design/tokens.css';
import './scanner.css';
import QrCamera from './QrCamera';
import { registerScannerServiceWorker } from './registerScannerSw';
import { useScanner, useWakeLock } from './useScanner';
import { needsFiscal, parseTicketCode, type ScanAlert, type ScanOutcome } from './engine';
import type { ScannerTicket } from '../types';
import { formatDateTime, formatEuro, formatTime, TICKET_STATUS_LABELS } from '../format';

type Tab = 'scan' | 'search' | 'alerts' | 'more';
type Tone = 'ok' | 'ko' | 'warn';

/** Stessa lettura ripetuta dalla fotocamera: ignorata per qualche secondo. */
const SAME_CODE_MS = 3000;

function vibrate(pattern: number | number[]) {
    try { navigator.vibrate?.(pattern); } catch { /* non supportato */ }
}

/** Esito -> colore, parola grande, icona e dettaglio: il colore non è mai l'unico segnale. */
function resultView(o: ScanOutcome): { tone: Tone; word: string; detail: string; icon: ReactNode } {
    const t = o.ticket;
    const first = formatTime(o.first_checked_in_at || t?.checked_in_at);
    switch (o.result) {
        case 'ok': return { tone: 'ok', word: 'VALIDO', detail: 'Può entrare', icon: <CheckCircleIcon /> };
        case 'already_used':
        case 'conflict':
            return {
                tone: 'ko', word: 'GIÀ ENTRATO', icon: <HistoryIcon />,
                detail: first ? `Primo ingresso alle ${first}` : 'Biglietto già usato',
            };
        case 'refunded': return { tone: 'ko', word: 'RIMBORSATO', detail: 'Biglietto non valido: è stato rimborsato', icon: <MoneyOffIcon /> };
        case 'void': return { tone: 'ko', word: 'ANNULLATO', detail: 'Biglietto non valido: è stato annullato', icon: <BlockIcon /> };
        case 'wrong_event': return { tone: 'ko', word: 'ALTRO EVENTO', detail: 'Il biglietto è di un altro evento', icon: <EventBusyIcon /> };
        case 'forbidden': return { tone: 'warn', word: 'PERMESSO NEGATO', detail: 'Il tuo account non può usare lo scanner per questo evento', icon: <LockIcon /> };
        case 'invalid': return { tone: 'ko', word: 'QR NON VALIDO', detail: 'Codice non riconosciuto', icon: <HelpOutlineIcon /> };
        default:
            return {
                tone: 'ko', word: 'NON VALIDO', icon: <CancelIcon />,
                detail: o.source === 'offline' ? 'Non è nell\'elenco scaricato su questo telefono' : 'QR non riconosciuto',
            };
    }
}

function alertText(a: ScanAlert): { title: string; body: string } {
    const who = a.holder_name || 'Biglietto sconosciuto';
    switch (a.result) {
        case 'conflict':
            return { title: `Possibile QR condiviso: ${who}`, body: `Primo ingresso alle ${formatTime(a.first_checked_in_at)}; questo telefono (senza rete) l'ha fatto entrare di nuovo alle ${formatTime(a.scanned_at)}.` };
        case 'refunded':
            return { title: `Entrato con biglietto rimborsato: ${who}`, body: `Ingresso offline alle ${formatTime(a.scanned_at)}, ma il biglietto era stato rimborsato.` };
        case 'void':
            return { title: `Entrato con biglietto annullato: ${who}`, body: `Ingresso offline alle ${formatTime(a.scanned_at)}, ma il biglietto era stato annullato.` };
        case 'fiscal_rejected':
            return { title: `Titolo battuto non registrato: ${who}`, body: `Segnato offline alle ${formatTime(a.scanned_at)}, il server l'ha rifiutato (biglietto non più valido).` };
        default:
            return { title: `Biglietto non riconosciuto dal server`, body: `Ingresso offline alle ${formatTime(a.scanned_at)} (codice ${a.ticket_code.slice(0, 8)}…).` };
    }
}

export default function ScannerPage() {
    // Riapertura senza rete (service worker con scope /gestione/scanner/)
    useEffect(() => { registerScannerServiceWorker(); }, []);
    const { eventId } = useParams();
    const navigate = useNavigate();
    const scanner = useScanner(eventId);
    const { state } = scanner;
    const wake = useWakeLock(true);
    const [tab, setTab] = useState<Tab>('scan');
    const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
    const [busy, setBusy] = useState(false);
    const [fiscalBusy, setFiscalBusy] = useState(false);
    const [fiscalMsg, setFiscalMsg] = useState('');
    const [toast, setToast] = useState('');
    const lastRead = useRef<{ code: string; at: number }>({ code: '', at: 0 });
    const dismissTimer = useRef<number | undefined>(undefined);

    const registratore = state.fiscalMode === 'registratore';
    const unseen = state.alerts.filter(a => !a.seen).length;

    const dismiss = useCallback(() => {
        window.clearTimeout(dismissTimer.current);
        setOutcome(null);
        setFiscalMsg('');
        lastRead.current.at = Date.now();
    }, []);

    const runScan = useCallback(async (raw: string) => {
        if (busy) return;
        setBusy(true);
        try {
            const o = await scanner.scan(raw);
            if (!o) return;
            setOutcome(o);
            setFiscalMsg('');
            vibrate(o.ok ? 150 : [300, 120, 300]);
            window.clearTimeout(dismissTimer.current);
            // Verde senza scontrino da battere: si torna da soli alla fotocamera
            const fiscalPending = registratore && o.ok && o.ticket && needsFiscal(o.ticket);
            // "Da pagare all'ingresso": il risultato resta finché non si preme Avanti
            if (o.ok && !fiscalPending && !o.ticket?.pagamento_ingresso) dismissTimer.current = window.setTimeout(dismiss, 2500);
        } finally {
            setBusy(false);
        }
    }, [busy, scanner, registratore, dismiss]);

    const onDecode = useCallback((text: string) => {
        const code = parseTicketCode(text) || text;
        const now = Date.now();
        if (code === lastRead.current.code && now - lastRead.current.at < SAME_CODE_MS) return;
        lastRead.current = { code, at: now };
        runScan(text);
    }, [runScan]);

    const doFiscal = useCallback(async (code: string) => {
        setFiscalBusy(true);
        try {
            const r = await scanner.markFiscal(code);
            if (!r) return null;
            const msg = r.status === 'printed' ? 'Titolo battuto registrato'
                : r.status === 'queued' ? 'Titolo battuto segnato (senza rete: verrà inviato)'
                : r.status === 'already_printed' ? `Titolo già battuto${r.fiscal?.printed_at ? ` alle ${formatTime(r.fiscal.printed_at)}` : ''}${r.fiscal?.printed_by?.name ? ` da ${r.fiscal.printed_by.name}` : ''}`
                : (r.detail || 'Titolo non registrato');
            vibrate(r.ok ? 80 : [200, 100, 200]);
            return { ok: r.ok, msg };
        } finally {
            setFiscalBusy(false);
        }
    }, [scanner]);

    const fiscalFromOverlay = async () => {
        if (!outcome?.ticket) return;
        const r = await doFiscal(outcome.ticket.ticket_code);
        if (!r) return;
        setFiscalMsg(r.msg);
        if (r.ok) {
            setOutcome(o => o && o.ticket ? { ...o, ticket: { ...o.ticket, fiscal_status: 'printed' } } : o);
            dismissTimer.current = window.setTimeout(dismiss, 1200);
        }
    };

    // Avvisi nuovi dalla sincronizzazione: vibrazione e messaggio
    useEffect(() => {
        if (scanner.newAlerts.length) {
            vibrate([400, 150, 400, 150, 400]);
            setToast(`${scanner.newAlerts.length} avvis${scanner.newAlerts.length === 1 ? 'o' : 'i'} dalla sincronizzazione: apri "Avvisi"`);
        }
    }, [scanner.newAlerts]);

    useEffect(() => {
        if (!toast) return;
        const h = window.setTimeout(() => setToast(''), 4000);
        return () => window.clearTimeout(h);
    }, [toast]);

    useEffect(() => () => window.clearTimeout(dismissTimer.current), []);

    if (!state.ready) {
        return (
            <div className="sc sc-loading" role="status">
                <div className="sc-spinner" aria-hidden="true" />
                <p>Scarico l'elenco dei biglietti…</p>
            </div>
        );
    }

    const stats = state.stats;

    return (
        <div className="sc" data-testid="scanner-page">
            {/* Barra in alto: evento, rete, coda (sempre visibili) */}
            <header className="sc-top">
                <button type="button" className="sc-icon-btn" onClick={() => navigate(-1)} aria-label="Indietro"><ArrowBackIcon /></button>
                <h1 className="sc-title">{state.eventTitle || 'Scanner'}</h1>
                <div className="sc-pills" aria-live="polite">
                    {state.pending > 0 && (
                        <span className="sc-pill sc-pill--queue" data-testid="pending-chip"><ScheduleSendIcon aria-hidden="true" />{`In coda ${state.pending}`}</span>
                    )}
                    <span className={`sc-pill ${state.online ? 'sc-pill--online' : 'sc-pill--offline'}`} data-testid="network-chip">
                        {state.online ? <CloudDoneIcon aria-hidden="true" /> : <CloudOffIcon aria-hidden="true" />}
                        {state.online ? 'Online' : 'Offline'}
                    </span>
                </div>
            </header>

            {/* Contatori (8.6) */}
            <div className="sc-counters" data-testid="counters">
                <Counter label="Entrati" value={stats ? `${stats.checked_in}` : '–'} extra={stats ? `/ ${stats.sold}` : ''} main />
                <Counter label="Da entrare" value={stats ? `${stats.not_checked_in}` : '–'} />
                {registratore && (
                    <Counter label="Senza titolo" value={stats ? `${stats.checked_in_without_fiscal}` : '–'}
                        warn={!!stats && stats.checked_in_without_fiscal > 0} testId="without-fiscal" />
                )}
            </div>

            {state.loadError && <div className="sc-banner sc-banner--ko" role="alert"><WarningAmberIcon aria-hidden="true" />{state.loadError}</div>}
            {!state.persistent && (
                <div className="sc-banner sc-banner--warn"><WarningAmberIcon aria-hidden="true" />Questo browser non salva l'elenco: senza rete non ricaricare la pagina.</div>
            )}

            {/* Contenuto */}
            <main className="sc-main">
                {tab === 'scan' && (
                    <QrCamera onDecode={onDecode} paused={!!outcome || busy} />
                )}
                {tab === 'search' && (
                    <SearchPanel scanner={scanner} registratore={registratore} onCheckIn={runScan} onFiscal={doFiscal} />
                )}
                {tab === 'alerts' && (
                    <AlertsPanel alerts={state.alerts} onSeen={scanner.markAlertsSeen} />
                )}
                {tab === 'more' && (
                    <MorePanel state={state} wakeLocked={wake.locked} wakeSupported={wake.supported}
                        onRefresh={async () => { const ok = await scanner.refreshNow(); setToast(ok ? 'Elenco aggiornato' : 'Rete non disponibile: elenco non aggiornato'); }}
                        onSync={async () => { const r = await scanner.syncNow(); setToast(r && !r.error ? `Inviate ${r.sent} scansioni` : 'Rete non disponibile: la coda resta sul telefono'); }} />
                )}
                {busy && !outcome && (
                    <div className="sc-busy" role="status" aria-label="Verifica in corso"><div className="sc-spinner" /></div>
                )}
            </main>

            {/* Barra in basso, a portata di pollice */}
            <nav className="sc-nav" aria-label="Scanner">
                <NavButton active={tab === 'scan'} onClick={() => setTab('scan')} icon={<QrCodeScannerIcon />} label="Scansiona" />
                <NavButton active={tab === 'search'} onClick={() => setTab('search')} icon={<SearchIcon />} label="Cerca" />
                <NavButton active={tab === 'alerts'} onClick={() => setTab('alerts')} label="Avvisi"
                    icon={<span className="sc-nav__icon"><WarningAmberIcon />{unseen > 0 && <span className="sc-badge" data-testid="alerts-badge">{unseen}</span>}</span>} />
                <NavButton active={tab === 'more'} onClick={() => setTab('more')} icon={<TuneIcon />} label="Altro" />
            </nav>

            {/* Risposta grande */}
            {outcome && (
                <ResultOverlay outcome={outcome} registratore={registratore} fiscalBusy={fiscalBusy} fiscalMsg={fiscalMsg}
                    onFiscal={fiscalFromOverlay} onDismiss={dismiss} />
            )}

            {toast && <div className="sc-toast" role="status">{toast}</div>}
        </div>
    );
}

function Counter({ label, value, extra, main, warn, testId }: {
    label: string; value: string; extra?: string; main?: boolean; warn?: boolean; testId?: string;
}) {
    return (
        <div className={`sc-counter${main ? ' sc-counter--main' : ''}${warn ? ' sc-counter--warn' : ''}`} data-testid={testId}>
            <span className="sc-counter__label">{label}</span>
            <span className="sc-counter__value">{value}{extra && <span className="sc-counter__extra">{extra}</span>}</span>
        </div>
    );
}

function NavButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
    return (
        <button type="button" className="sc-nav__btn" onClick={onClick} aria-current={active ? 'page' : undefined}>
            {icon}
            <span>{label}</span>
        </button>
    );
}

function ResultOverlay({ outcome, registratore, fiscalBusy, fiscalMsg, onFiscal, onDismiss }: {
    outcome: ScanOutcome; registratore: boolean; fiscalBusy: boolean; fiscalMsg: string;
    onFiscal: () => void; onDismiss: () => void;
}) {
    const view = resultView(outcome);
    const t = outcome.ticket;
    const showFiscal = registratore && !!t && (t.status === 'used' || t.status === 'valid') && outcome.result === 'ok';
    const fiscalDone = !!t && !needsFiscal(t);
    const nextRef = useRef<HTMLButtonElement>(null);
    useEffect(() => { nextRef.current?.focus({ preventScroll: true }); }, []);
    return (
        <div role="alert" data-testid="scan-result" data-result={outcome.result} onClick={onDismiss}
            className={`sc-result sc-result--${view.tone}`}>
            <div className="sc-result__body">
                <span className="sc-result__icon" aria-hidden="true">{view.icon}</span>
                <p className="sc-result__word">{view.word}</p>
                <p className="sc-result__detail">{view.detail}</p>
                {t && (
                    <div className="sc-result__who">
                        <p className="sc-result__name" data-testid="result-holder">{t.holder_name}</p>
                        <p className="sc-result__meta">{[t.category, t.order_reference].filter(Boolean).join(', ')}</p>
                    </div>
                )}
                {t?.pagamento_ingresso && outcome.result === 'ok' && (
                    <p className="sc-result__due" data-testid="result-due">
                        Da pagare all'ingresso: {formatEuro(t.da_pagare_cents ?? 0)}
                    </p>
                )}
                {outcome.source === 'offline' && (
                    <span className="sc-result__offline"><CloudOffIcon aria-hidden="true" />Deciso senza rete</span>
                )}
            </div>
            <div className="sc-result__actions" onClick={e => e.stopPropagation()}>
                {showFiscal && (fiscalDone ? (
                    <div className="sc-fiscal-done"><ReceiptLongIcon aria-hidden="true" />Titolo battuto ✓</div>
                ) : (
                    <button type="button" className="sc-btn sc-btn--block sc-fiscal" disabled={fiscalBusy} onClick={onFiscal} data-testid="fiscal-button">
                        <ReceiptLongIcon aria-hidden="true" />Titolo battuto
                    </button>
                ))}
                {fiscalMsg && <p className="sc-result__msg">{fiscalMsg}</p>}
                <button type="button" ref={nextRef} className="sc-btn sc-btn--block sc-next" onClick={onDismiss} data-testid="result-next">
                    Avanti
                </button>
            </div>
        </div>
    );
}

function StatusPill({ status }: { status: ScannerTicket['status'] }) {
    const cls = status === 'valid' ? 'valid' : status === 'used' ? 'used' : 'bad';
    const icon = status === 'valid' ? <CheckCircleIcon /> : status === 'used' ? <HistoryIcon /> : <CloseIcon />;
    return <span className={`sc-status sc-status--${cls}`}>{icon}{TICKET_STATUS_LABELS[status] || status}</span>;
}

function TicketRow({ t, registratore, onCheckIn, onFiscal }: {
    t: ScannerTicket; registratore: boolean; onCheckIn: (code: string) => void; onFiscal: (code: string) => void;
}) {
    const meta = [t.category, t.order_reference, t.status === 'used' && t.checked_in_at ? `entrato alle ${formatTime(t.checked_in_at)}` : '',
        t.pagamento_ingresso && t.status === 'valid' ? `da pagare all'ingresso ${formatEuro(t.da_pagare_cents ?? 0)}` : '']
        .filter(Boolean).join(', ');
    const fiscal = registratore && needsFiscal(t);
    return (
        <li className="sc-row" data-testid="search-result">
            <div className="sc-row__top">
                <div className="sc-row__who">
                    <p className="sc-row__name">{t.holder_name || '—'}</p>
                    <p className="sc-row__meta">{meta}</p>
                </div>
                <StatusPill status={t.status} />
            </div>
            {(t.status === 'valid' || fiscal) && (
                <div className="sc-row__actions">
                    {t.status === 'valid' && (
                        <button type="button" className="sc-btn sc-btn--ok" onClick={() => onCheckIn(t.ticket_code)}>Fai entrare</button>
                    )}
                    {fiscal && (
                        <button type="button" className="sc-btn sc-btn--line" onClick={() => onFiscal(t.ticket_code)}>
                            <ReceiptLongIcon aria-hidden="true" />Titolo battuto
                        </button>
                    )}
                </div>
            )}
        </li>
    );
}

function SearchPanel({ scanner, registratore, onCheckIn, onFiscal }: {
    scanner: ReturnType<typeof useScanner>; registratore: boolean;
    onCheckIn: (code: string) => Promise<void>; onFiscal: (code: string) => Promise<{ ok: boolean; msg: string } | null>;
}) {
    const [q, setQ] = useState('');
    const [results, setResults] = useState<ScannerTicket[]>([]);
    const [source, setSource] = useState<'online' | 'offline'>('offline');
    const [msg, setMsg] = useState('');
    const seq = useRef(0);

    const run = useCallback(async (text: string) => {
        const mine = ++seq.current;
        if (text.trim().length < 2) { setResults([]); return; }
        const r = await scanner.search(text);
        if (mine === seq.current) { setResults(r.results); setSource(r.source); }
    }, [scanner]);

    useEffect(() => {
        const h = window.setTimeout(() => run(q), 250);
        return () => window.clearTimeout(h);
    }, [q, run]);

    const code = parseTicketCode(q);
    const searching = q.trim().length >= 2;
    return (
        <div className="sc-search">
            <div className="sc-search__head">
                <label className="sc-field">
                    <SearchIcon aria-hidden="true" />
                    <input type="search" autoFocus value={q} onChange={e => setQ(e.target.value)} aria-label="Cerca un biglietto"
                        placeholder="Nome, cognome, email o codice ordine" data-testid="search-input"
                        autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="search" />
                </label>
                <p className="sc-search__info" aria-live="polite">
                    {searching
                        ? <>{`${results.length} risultat${results.length === 1 ? 'o' : 'i'}, da `}<span>{source === 'online' ? 'server e copia locale' : 'copia locale (senza rete)'}</span></>
                        : 'Scrivi almeno 2 lettere'}
                </p>
                {code && (
                    <button type="button" className="sc-btn sc-btn--ok sc-btn--block" style={{ marginTop: 8 }} onClick={() => onCheckIn(code)}>
                        Verifica il codice {code.slice(0, 8)}…
                    </button>
                )}
                {msg && (
                    <div className="sc-search__note" role="status">
                        <span>{msg}</span>
                        <button type="button" className="sc-icon-btn" aria-label="Chiudi il messaggio" onClick={() => setMsg('')}><CloseIcon /></button>
                    </div>
                )}
            </div>
            <ul className="sc-list">
                {results.map(t => (
                    <TicketRow key={t.ticket_code} t={t} registratore={registratore}
                        onCheckIn={async c => { await onCheckIn(c); run(q); }}
                        onFiscal={async c => { const r = await onFiscal(c); if (r) { setMsg(r.msg); run(q); } }} />
                ))}
            </ul>
        </div>
    );
}

function AlertsPanel({ alerts, onSeen }: { alerts: ScanAlert[]; onSeen: () => void }) {
    return (
        <div className="sc-scroll" data-testid="alerts-panel">
            <div className="sc-pane">
                <div className="sc-pane__head">
                    <h2 className="sc-pane__title">Avvisi della sincronizzazione</h2>
                    {alerts.some(a => !a.seen) && <button type="button" className="sc-btn sc-btn--line" onClick={onSeen}>Segna come visti</button>}
                </div>
                {alerts.length === 0 && <p className="sc-empty">Nessun avviso. Qui compaiono gli ingressi fatti senza rete che il server ha respinto (per esempio lo stesso QR entrato da un altro telefono).</p>}
                {alerts.map(a => {
                    const txt = alertText(a);
                    return (
                        <div key={a.id} data-testid="alert-item" data-result={a.result} className={`sc-alert${a.seen ? '' : ' sc-alert--new'}`}>
                            <p className="sc-alert__title"><WarningAmberIcon aria-hidden="true" />{txt.title}</p>
                            <p className="sc-alert__body">{txt.body}</p>
                            <p className="sc-alert__meta">{a.category ? `${a.category}, ` : ''}rilevato {formatDateTime(a.detected_at)}</p>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function MorePanel({ state, wakeLocked, wakeSupported, onRefresh, onSync }: {
    state: ReturnType<typeof useScanner>['state']; wakeLocked: boolean; wakeSupported: boolean;
    onRefresh: () => void; onSync: () => void;
}) {
    const row = (k: string, v: string) => (
        <div className="sc-kv" key={k}><dt>{k}</dt><dd>{v}</dd></div>
    );
    return (
        <div className="sc-scroll">
            <div className="sc-pane">
                <dl className="sc-dl">
                    {row('Biglietti sul telefono', String(state.ticketCount))}
                    {row('Elenco aggiornato', state.lastRefreshAt ? formatDateTime(state.lastRefreshAt) : 'mai')}
                    {row('Ultima sincronizzazione', state.lastSyncAt ? formatDateTime(state.lastSyncAt) : '—')}
                    {row('Scansioni in coda', String(state.pending))}
                    {row('Contatori', state.statsSource === 'online' ? 'dal server (tutti i telefoni)' : 'da questo telefono')}
                    {row('Titolo fiscale', state.fiscalMode === 'registratore' ? 'registratore (piano B)' : state.fiscalMode || '—')}
                    {row('Schermo sempre acceso', wakeSupported ? (wakeLocked ? 'sì' : 'no') : 'non supportato')}
                    {row('Nome del telefono', state.deviceId)}
                </dl>
                <div className="sc-stack">
                    <button type="button" className="sc-btn sc-btn--light sc-btn--block" onClick={onSync}>Invia ora la coda</button>
                    <button type="button" className="sc-btn sc-btn--line sc-btn--block" onClick={onRefresh}>Aggiorna l'elenco</button>
                </div>
                <p className="sc-help">
                    Senza rete lo scanner decide sulla copia scaricata e mette in coda gli ingressi; li invia da solo quando la rete torna.
                    Non ricaricare la pagina finché sei senza rete.
                </p>
            </div>
        </div>
    );
}

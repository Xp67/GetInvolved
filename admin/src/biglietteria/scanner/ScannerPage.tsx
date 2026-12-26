// Scanner all'ingresso a schermo intero, per telefono: una mano, poca luce, anche
// senza rete. Rotta `/scanner/:eventId` (fuori dal layout con la barra in alto).

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
    Alert, Badge, Box, Button, Chip, CircularProgress, IconButton, InputAdornment, List, ListItem, Snackbar, Stack,
    TextField, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import SearchIcon from '@mui/icons-material/Search';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import TuneIcon from '@mui/icons-material/Tune';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import CloudDoneIcon from '@mui/icons-material/CloudDone';
import QrCamera from './QrCamera';
import { registerScannerServiceWorker } from './registerScannerSw';
import { useScanner, useWakeLock } from './useScanner';
import { needsFiscal, parseTicketCode, type ScanAlert, type ScanOutcome } from './engine';
import type { ScannerTicket } from '../types';
import { formatDateTime, formatTime, TICKET_STATUS_LABELS } from '../format';

type Tab = 'scan' | 'search' | 'alerts' | 'more';

const GREEN = '#0f7b34';
const RED = '#b3261e';
const AMBER = '#b26a00';
const BG = '#121212';
const PANEL = '#1e1e1e';
const TEXT = '#f2f2f2';
const MUTED = '#a8a8a8';

/** Stessa lettura ripetuta dalla fotocamera: ignorata per qualche secondo. */
const SAME_CODE_MS = 3000;

function vibrate(pattern: number | number[]) {
    try { navigator.vibrate?.(pattern); } catch { /* non supportato */ }
}

function resultView(o: ScanOutcome): { color: string; title: string; subtitle: string } {
    const t = o.ticket;
    switch (o.result) {
        case 'ok': return { color: GREEN, title: 'VALIDO', subtitle: 'Può entrare' };
        case 'already_used':
            return { color: RED, title: 'GIÀ ENTRATO', subtitle: o.first_checked_in_at ? `Primo ingresso alle ${formatTime(o.first_checked_in_at)}` : 'Biglietto già usato' };
        case 'conflict':
            return { color: RED, title: 'GIÀ ENTRATO', subtitle: `Primo ingresso alle ${formatTime(o.first_checked_in_at || t?.checked_in_at)}` };
        case 'refunded': return { color: RED, title: 'RIMBORSATO', subtitle: 'Biglietto non valido' };
        case 'void': return { color: RED, title: 'ANNULLATO', subtitle: 'Biglietto non valido' };
        case 'wrong_event': return { color: RED, title: 'ALTRO EVENTO', subtitle: 'Il biglietto è di un altro evento' };
        case 'forbidden': return { color: AMBER, title: 'PERMESSO NEGATO', subtitle: 'Il tuo account non può usare lo scanner per questo evento' };
        case 'invalid': return { color: RED, title: 'QR NON VALIDO', subtitle: 'Codice non riconosciuto' };
        default:
            return {
                color: RED, title: 'NON VALIDO',
                subtitle: o.source === 'offline' ? 'Non è nell\'elenco scaricato su questo telefono' : 'QR non riconosciuto',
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
            if (o.ok && !fiscalPending) dismissTimer.current = window.setTimeout(dismiss, 2500);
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

    useEffect(() => () => window.clearTimeout(dismissTimer.current), []);

    if (!state.ready) {
        return (
            <Box sx={{ minHeight: '100dvh', bgcolor: BG, color: TEXT, display: 'grid', placeItems: 'center' }}>
                <Stack alignItems="center" spacing={2}>
                    <CircularProgress color="inherit" />
                    <Typography>Scarico l'elenco dei biglietti…</Typography>
                </Stack>
            </Box>
        );
    }

    const stats = state.stats;

    return (
        <Box sx={{ height: '100dvh', bgcolor: BG, color: TEXT, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} data-testid="scanner-page">
            {/* Barra in alto: evento, rete, coda */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, bgcolor: PANEL }}>
                <IconButton onClick={() => navigate(-1)} sx={{ color: TEXT }} aria-label="Indietro"><ArrowBackIcon /></IconButton>
                <Typography noWrap sx={{ flex: 1, fontWeight: 600 }}>{state.eventTitle || 'Scanner'}</Typography>
                {state.pending > 0 && <Chip size="small" label={`In coda ${state.pending}`} sx={{ bgcolor: AMBER, color: '#fff' }} data-testid="pending-chip" />}
                <Chip size="small" data-testid="network-chip"
                    icon={state.online ? <CloudDoneIcon sx={{ color: '#fff !important' }} /> : <CloudOffIcon sx={{ color: '#fff !important' }} />}
                    label={state.online ? 'Online' : 'Offline'}
                    sx={{ bgcolor: state.online ? GREEN : AMBER, color: '#fff' }} />
            </Box>

            {/* Contatori (8.6) */}
            <Box sx={{ display: 'flex', px: 1.5, py: 1, gap: 1.5, bgcolor: PANEL, borderTop: '1px solid #2c2c2c' }} data-testid="counters">
                <Counter label="Entrati" value={stats ? `${stats.checked_in}` : '–'} extra={stats ? `/ ${stats.sold}` : ''} />
                <Counter label="Da entrare" value={stats ? `${stats.not_checked_in}` : '–'} />
                {registratore && (
                    <Counter label="Senza titolo" value={stats ? `${stats.checked_in_without_fiscal}` : '–'}
                        color={stats && stats.checked_in_without_fiscal > 0 ? '#ffb74d' : undefined} testId="without-fiscal" />
                )}
            </Box>

            {state.loadError && <Alert severity="error" sx={{ borderRadius: 0 }}>{state.loadError}</Alert>}
            {!state.persistent && (
                <Alert severity="warning" sx={{ borderRadius: 0 }}>Questo browser non salva l'elenco: senza rete non ricaricare la pagina.</Alert>
            )}

            {/* Contenuto */}
            <Box sx={{ flex: 1, minHeight: 0, position: 'relative' }}>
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
                    <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', bgcolor: 'rgba(0,0,0,0.4)' }}>
                        <CircularProgress color="inherit" />
                    </Box>
                )}
            </Box>

            {/* Barra in basso, a portata di pollice */}
            <Box sx={{ display: 'flex', bgcolor: PANEL, borderTop: '1px solid #2c2c2c', pb: 'env(safe-area-inset-bottom)' }}>
                <NavButton active={tab === 'scan'} onClick={() => setTab('scan')} icon={<QrCodeScannerIcon />} label="Scansiona" />
                <NavButton active={tab === 'search'} onClick={() => setTab('search')} icon={<SearchIcon />} label="Cerca" />
                <NavButton active={tab === 'alerts'} onClick={() => setTab('alerts')} label="Avvisi"
                    icon={<Badge badgeContent={unseen} color="error" data-testid="alerts-badge"><WarningAmberIcon /></Badge>} />
                <NavButton active={tab === 'more'} onClick={() => setTab('more')} icon={<TuneIcon />} label="Altro" />
            </Box>

            {/* Risposta grande */}
            {outcome && (
                <ResultOverlay outcome={outcome} registratore={registratore} fiscalBusy={fiscalBusy} fiscalMsg={fiscalMsg}
                    onFiscal={fiscalFromOverlay} onDismiss={dismiss} />
            )}

            <Snackbar open={!!toast} autoHideDuration={4000} onClose={() => setToast('')} message={toast}
                anchorOrigin={{ vertical: 'top', horizontal: 'center' }} />
        </Box>
    );
}

function Counter({ label, value, extra, color, testId }: { label: string; value: string; extra?: string; color?: string; testId?: string }) {
    return (
        <Box sx={{ flex: 1, minWidth: 0 }} data-testid={testId}>
            <Typography sx={{ fontSize: 12, color: MUTED, lineHeight: 1.2 }}>{label}</Typography>
            <Typography sx={{ fontSize: 26, fontWeight: 700, lineHeight: 1.1, color: color || TEXT }}>
                {value}<Typography component="span" sx={{ fontSize: 14, color: MUTED, ml: 0.5 }}>{extra}</Typography>
            </Typography>
        </Box>
    );
}

function NavButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
    return (
        <Button onClick={onClick} sx={{
            flex: 1, flexDirection: 'column', py: 1.2, minHeight: 64, borderRadius: 0, textTransform: 'none',
            color: active ? '#fff' : MUTED, bgcolor: active ? '#2b2b2b' : 'transparent', fontSize: 13,
        }}>
            {icon}
            <span>{label}</span>
        </Button>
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
    return (
        <Box role="alert" data-testid="scan-result" data-result={outcome.result} onClick={onDismiss}
            sx={{
                position: 'fixed', inset: 0, zIndex: 1400, bgcolor: view.color, color: '#fff',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                textAlign: 'center', px: 3, gap: 1.5,
            }}>
            {outcome.ok ? <CheckCircleIcon sx={{ fontSize: 120 }} /> : <CancelIcon sx={{ fontSize: 120 }} />}
            <Typography sx={{ fontSize: 44, fontWeight: 900, letterSpacing: 1, lineHeight: 1 }}>{view.title}</Typography>
            <Typography sx={{ fontSize: 22 }}>{view.subtitle}</Typography>
            {t && (
                <Box sx={{ mt: 1 }}>
                    <Typography sx={{ fontSize: 30, fontWeight: 700 }} data-testid="result-holder">{t.holder_name}</Typography>
                    <Typography sx={{ fontSize: 20, opacity: 0.9 }}>{t.category}{t.order_reference ? ` · ${t.order_reference}` : ''}</Typography>
                </Box>
            )}
            {outcome.source === 'offline' && (
                <Chip icon={<CloudOffIcon sx={{ color: '#fff !important' }} />} label="Deciso senza rete" sx={{ bgcolor: 'rgba(0,0,0,0.25)', color: '#fff', mt: 1 }} />
            )}
            {showFiscal && (
                <Box sx={{ mt: 2, width: '100%', maxWidth: 420 }} onClick={e => e.stopPropagation()}>
                    {fiscalDone ? (
                        <Typography sx={{ fontSize: 20, fontWeight: 600 }}>Titolo battuto ✓</Typography>
                    ) : (
                        <Button fullWidth size="large" variant="contained" disabled={fiscalBusy} onClick={onFiscal}
                            startIcon={<ReceiptLongIcon />} data-testid="fiscal-button"
                            sx={{ background: '#fff', backgroundImage: 'none', boxShadow: 3, color: GREEN, fontSize: 22, fontWeight: 800, py: 2, border: 'none', '&:hover': { background: '#eee', backgroundImage: 'none' } }}>
                            Titolo battuto
                        </Button>
                    )}
                    {fiscalMsg && <Typography sx={{ mt: 1, fontSize: 16 }}>{fiscalMsg}</Typography>}
                </Box>
            )}
            <Button size="large" variant="outlined" onClick={onDismiss} data-testid="result-next"
                sx={{ mt: 3, color: '#fff', background: 'transparent', backgroundImage: 'none', borderColor: 'rgba(255,255,255,0.8)', borderWidth: 2, fontSize: 20, px: 6, py: 1.5, '&:hover': { background: 'rgba(255,255,255,0.12)', borderWidth: 2 } }}>
                Avanti
            </Button>
        </Box>
    );
}

function TicketRow({ t, registratore, onCheckIn, onFiscal }: {
    t: ScannerTicket; registratore: boolean; onCheckIn: (code: string) => void; onFiscal: (code: string) => void;
}) {
    const statusColor = t.status === 'valid' ? GREEN : t.status === 'used' ? '#555' : RED;
    return (
        <ListItem sx={{ display: 'block', borderBottom: '1px solid #2c2c2c', py: 1.5 }} data-testid="search-result">
            <Stack direction="row" alignItems="center" spacing={1}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography noWrap sx={{ fontSize: 19, fontWeight: 600 }}>{t.holder_name || '—'}</Typography>
                    <Typography sx={{ fontSize: 14, color: MUTED }}>
                        {t.category} · {t.order_reference}
                        {t.status === 'used' && t.checked_in_at ? ` · entrato alle ${formatTime(t.checked_in_at)}` : ''}
                    </Typography>
                </Box>
                <Chip size="small" label={TICKET_STATUS_LABELS[t.status] || t.status} sx={{ bgcolor: statusColor, color: '#fff' }} />
            </Stack>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                {t.status === 'valid' && (
                    <Button variant="contained" onClick={() => onCheckIn(t.ticket_code)} sx={{ bgcolor: GREEN, flex: 1, py: 1.2 }}>Fai entrare</Button>
                )}
                {registratore && needsFiscal(t) && (
                    <Button variant="outlined" onClick={() => onFiscal(t.ticket_code)} startIcon={<ReceiptLongIcon />}
                        sx={{ color: TEXT, borderColor: '#777', flex: 1, py: 1.2 }}>Titolo battuto</Button>
                )}
            </Stack>
        </ListItem>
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
    return (
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ p: 1.5 }}>
                <TextField fullWidth autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Nome, cognome, email o codice ordine"
                    inputProps={{ 'data-testid': 'search-input', autoCapitalize: 'none', autoCorrect: 'off' }}
                    InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ color: MUTED }} /></InputAdornment> }}
                    sx={{ '& .MuiInputBase-root': { bgcolor: '#2a2a2a', color: TEXT, fontSize: 18 } }} />
                <Typography sx={{ mt: 0.5, fontSize: 12, color: MUTED }}>
                    {q.trim().length >= 2 ? `${results.length} risultat${results.length === 1 ? 'o' : 'i'} · ${source === 'online' ? 'server e copia locale' : 'copia locale (senza rete)'}` : 'Almeno 2 lettere'}
                </Typography>
                {code && (
                    <Button fullWidth variant="contained" sx={{ mt: 1, bgcolor: GREEN }} onClick={() => onCheckIn(code)}>Verifica il codice {code.slice(0, 8)}…</Button>
                )}
                {msg && <Alert severity="info" sx={{ mt: 1 }} onClose={() => setMsg('')}>{msg}</Alert>}
            </Box>
            <List sx={{ flex: 1, overflowY: 'auto', py: 0 }}>
                {results.map(t => (
                    <TicketRow key={t.ticket_code} t={t} registratore={registratore}
                        onCheckIn={async c => { await onCheckIn(c); run(q); }}
                        onFiscal={async c => { const r = await onFiscal(c); if (r) { setMsg(r.msg); run(q); } }} />
                ))}
            </List>
        </Box>
    );
}

function AlertsPanel({ alerts, onSeen }: { alerts: ScanAlert[]; onSeen: () => void }) {
    return (
        <Box sx={{ height: '100%', overflowY: 'auto', p: 1.5 }} data-testid="alerts-panel">
            <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
                <Typography sx={{ flex: 1, fontWeight: 700 }}>Avvisi della sincronizzazione</Typography>
                {alerts.some(a => !a.seen) && <Button onClick={onSeen} sx={{ color: TEXT }}>Segna come visti</Button>}
            </Stack>
            {alerts.length === 0 && <Typography sx={{ color: MUTED }}>Nessun avviso. Qui compaiono gli ingressi fatti senza rete che il server ha respinto (es. stesso QR entrato da un altro telefono).</Typography>}
            {alerts.map(a => {
                const txt = alertText(a);
                return (
                    <Box key={a.id} data-testid="alert-item" data-result={a.result}
                        sx={{ mb: 1, p: 1.5, borderRadius: 2, bgcolor: a.seen ? '#262626' : '#4a1512', borderLeft: `6px solid ${RED}` }}>
                        <Typography sx={{ fontWeight: 700 }}>{txt.title}</Typography>
                        <Typography sx={{ fontSize: 14, color: '#ddd' }}>{txt.body}</Typography>
                        <Typography sx={{ fontSize: 12, color: MUTED }}>{a.category}{a.category ? ' · ' : ''}rilevato {formatDateTime(a.detected_at)}</Typography>
                    </Box>
                );
            })}
        </Box>
    );
}

function MorePanel({ state, wakeLocked, wakeSupported, onRefresh, onSync }: {
    state: ReturnType<typeof useScanner>['state']; wakeLocked: boolean; wakeSupported: boolean;
    onRefresh: () => void; onSync: () => void;
}) {
    const row = (k: string, v: string) => (
        <Stack direction="row" sx={{ py: 0.75, borderBottom: '1px solid #2c2c2c' }}>
            <Typography sx={{ flex: 1, color: MUTED }}>{k}</Typography>
            <Typography sx={{ textAlign: 'right' }}>{v}</Typography>
        </Stack>
    );
    return (
        <Box sx={{ height: '100%', overflowY: 'auto', p: 2 }}>
            {row('Biglietti sul telefono', String(state.ticketCount))}
            {row('Elenco aggiornato', state.lastRefreshAt ? formatDateTime(state.lastRefreshAt) : 'mai')}
            {row('Ultima sincronizzazione', state.lastSyncAt ? formatDateTime(state.lastSyncAt) : '—')}
            {row('Scansioni in coda', String(state.pending))}
            {row('Contatori', state.statsSource === 'online' ? 'dal server (tutti i telefoni)' : 'da questo telefono')}
            {row('Titolo fiscale', state.fiscalMode === 'registratore' ? 'registratore (piano B)' : state.fiscalMode || '—')}
            {row('Schermo sempre acceso', wakeSupported ? (wakeLocked ? 'sì' : 'no') : 'non supportato')}
            {row('Nome del telefono', state.deviceId)}
            <Stack spacing={1.5} sx={{ mt: 3 }}>
                <Button variant="contained" size="large" onClick={onSync} sx={{ py: 1.5 }}>Invia ora la coda</Button>
                <Button variant="outlined" size="large" onClick={onRefresh} sx={{ py: 1.5, color: TEXT, borderColor: '#777' }}>Aggiorna l'elenco</Button>
            </Stack>
            <Typography sx={{ mt: 3, fontSize: 13, color: MUTED }}>
                Senza rete lo scanner decide sulla copia scaricata e mette in coda gli ingressi; li invia da solo quando la rete torna.
                Non ricaricare la pagina finché sei senza rete.
            </Typography>
        </Box>
    );
}

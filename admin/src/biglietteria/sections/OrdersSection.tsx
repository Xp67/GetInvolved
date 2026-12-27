// Ordini e rimborsi (docs/API_BIGLIETTERIA.md 7.1-7.5): elenco e ricerca, dettaglio,
// rimborso totale / di biglietti / di un importo, pagamenti doppi o tardivi da
// rimborsare, annullo senza rimborso. Ogni azione che sposta soldi chiede conferma.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
    IconButton, InputAdornment, MenuItem, Pagination, Paper, Snackbar, Stack, Table, TableBody, TableCell, TableHead,
    TableRow, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
    apiErrorMessage, getOrder, getPaymentIssues, listOrders, refundOrder, refundPayment, resendOrderEmail, voidTicket,
} from '../api';
import type { OrganizerOrder, OrderPayment, PaymentIssue } from '../types';
import { ConfirmDialog, EventScoped } from '../components/common';
import { formatDateTime, formatEuro, ORDER_STATUS_LABELS, parseEuroToCents, TICKET_STATUS_LABELS } from '../format';

const STATUS_FILTERS: { value: string; label: string }[] = [
    { value: '', label: 'Tutti' },
    { value: 'paid,partially_refunded', label: 'Pagati' },
    { value: 'needs_refund', label: 'Da rimborsare' },
    { value: 'refunded,partially_refunded', label: 'Rimborsati' },
    { value: 'pending', label: 'In attesa' },
    { value: 'expired,failed,cancelled', label: 'Non completati' },
];

const STATUS_COLOR: Record<string, 'default' | 'success' | 'warning' | 'error' | 'info'> = {
    paid: 'success', partially_refunded: 'info', refunded: 'default', needs_refund: 'error',
    pending: 'warning', expired: 'default', failed: 'default', cancelled: 'default',
};

const PAGE_SIZE = 25;

type Pending =
    | { kind: 'full'; order: OrganizerOrder; amount: number }
    | { kind: 'tickets'; order: OrganizerOrder; codes: string[]; amount: number }
    | { kind: 'amount'; order: OrganizerOrder; amount: number }
    | { kind: 'payment'; paymentId: number; reference: string; amount: number; label: string }
    | { kind: 'void'; order: OrganizerOrder; code: string; holder: string };

function refundable(o: OrganizerOrder) {
    return Math.max(0, o.total_cents - o.refunded_cents);
}

export function OrdersView({ eventId }: { eventId: number }) {
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
    const [q, setQ] = useState('');
    const [query, setQuery] = useState('');
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<{ count: number; results: OrganizerOrder[] } | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [issues, setIssues] = useState<PaymentIssue[]>([]);
    const [needsRefund, setNeedsRefund] = useState<OrganizerOrder[]>([]);
    const [issuesNote, setIssuesNote] = useState('');
    const [selected, setSelected] = useState<OrganizerOrder | null>(null);
    const [pending, setPending] = useState<Pending | null>(null);
    const [busy, setBusy] = useState(false);
    const [toast, setToast] = useState<{ msg: string; severity: 'success' | 'error' } | null>(null);

    useEffect(() => {
        const h = window.setTimeout(() => { setQuery(q.trim()); setPage(1); }, 300);
        return () => window.clearTimeout(h);
    }, [q]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await listOrders(eventId, { q: query, status, page, page_size: PAGE_SIZE });
            setData(res);
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Ordini non caricati.'));
        } finally {
            setLoading(false);
        }
    }, [eventId, query, status, page]);

    const loadIssues = useCallback(async () => {
        const [issuesRes, late] = await Promise.allSettled([
            getPaymentIssues(eventId),
            listOrders(eventId, { status: 'needs_refund', page_size: 200 }),
        ]);
        if (issuesRes.status === 'fulfilled') {
            setIssues(issuesRes.value || []);
            setIssuesNote('');
        } else {
            setIssues([]);
            // Rete o errore del server (con `tickets.refund` l'endpoint 7.7 risponde)
            setIssuesNote('Pagamenti doppi non caricati: qui sotto solo gli ordini da rimborsare. Riprova più tardi.');
        }
        setNeedsRefund(late.status === 'fulfilled' ? late.value.results : []);
    }, [eventId]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => { loadIssues(); }, [loadIssues]);

    const reloadAll = async (orderId?: string) => {
        await Promise.all([load(), loadIssues()]);
        if (orderId) {
            try { setSelected(await getOrder(orderId)); } catch { /* resta il vecchio */ }
        }
    };

    const confirm = async (reason: string) => {
        if (!pending) return;
        setBusy(true);
        try {
            let orderId: string | undefined;
            if (pending.kind === 'full') {
                await refundOrder(pending.order.id, { reason });
                orderId = pending.order.id;
            } else if (pending.kind === 'tickets') {
                await refundOrder(pending.order.id, { ticket_codes: pending.codes, reason });
                orderId = pending.order.id;
            } else if (pending.kind === 'amount') {
                await refundOrder(pending.order.id, { amount_cents: pending.amount, reason });
                orderId = pending.order.id;
            } else if (pending.kind === 'payment') {
                await refundPayment(pending.paymentId, reason);
                orderId = selected?.id;
            } else if (pending.kind === 'void') {
                await voidTicket(pending.code, reason);
                orderId = pending.order.id;
            }
            setToast({ msg: pending.kind === 'void' ? 'Biglietto annullato' : 'Rimborso eseguito', severity: 'success' });
            setPending(null);
            await reloadAll(orderId);
        } catch (e) {
            setToast({ msg: apiErrorMessage(e, 'Operazione non riuscita.'), severity: 'error' });
            setPending(null);
            await reloadAll(selected?.id);
        } finally {
            setBusy(false);
        }
    };

    const openOrder = async (id: string) => {
        try { setSelected(await getOrder(id)); } catch (e) { setToast({ msg: apiErrorMessage(e), severity: 'error' }); }
    };

    const issueOrders = useMemo(() => new Set(issues.map(i => i.order_id)), [issues]);
    const pages = data ? Math.max(1, Math.ceil(data.count / PAGE_SIZE)) : 1;

    return (
        <Box>
            {/* Pagamenti da rimborsare */}
            {(issues.length > 0 || needsRefund.some(o => !issueOrders.has(o.id)) || issuesNote) && (
                <Paper variant="outlined" sx={{ p: 2, mb: 3, borderColor: issues.length || needsRefund.length ? 'error.main' : 'divider', borderRadius: 3 }} data-testid="payment-issues">
                    <Typography variant="subtitle1" fontWeight="bold" gutterBottom>Pagamenti da rimborsare</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        Pagati due volte, o arrivati quando i posti erano finiti: nessun biglietto in più, il cliente va rimborsato.
                    </Typography>
                    {issuesNote && <Alert severity="info" sx={{ mb: 1 }}>{issuesNote}</Alert>}
                    <Stack spacing={1}>
                        {issues.map(i => (
                            <Stack key={i.payment_id} direction="row" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap' }}>
                                <Chip size="small" color="error" label={i.kind === 'duplicate' ? 'Doppio' : 'Tardivo'} />
                                <Button size="small" onClick={() => openOrder(i.order_id)}>{i.order_reference}</Button>
                                <Typography sx={{ flex: 1 }}>{formatEuro(i.amount_cents - i.refunded_cents)}</Typography>
                                <Button variant="contained" color="error" size="small" data-testid="refund-issue"
                                    onClick={() => setPending({ kind: 'payment', paymentId: i.payment_id, reference: i.order_reference, amount: i.amount_cents - i.refunded_cents, label: i.kind === 'duplicate' ? 'pagamento doppio' : 'pagamento tardivo' })}>
                                    Rimborsa
                                </Button>
                            </Stack>
                        ))}
                        {needsRefund.filter(o => !issueOrders.has(o.id)).map(o => (
                            <Stack key={o.id} direction="row" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap' }}>
                                <Chip size="small" color="error" label="Tardivo" />
                                <Button size="small" onClick={() => openOrder(o.id)}>{o.reference}</Button>
                                <Typography sx={{ flex: 1 }}>{o.buyer_email} · {formatEuro(refundable(o))}</Typography>
                                <Button variant="contained" color="error" size="small"
                                    onClick={() => setPending({ kind: 'full', order: o, amount: refundable(o) })}>Rimborsa</Button>
                            </Stack>
                        ))}
                        {!issues.length && !needsRefund.length && !issuesNote && <Typography color="text.secondary">Nessuno.</Typography>}
                    </Stack>
                </Paper>
            )}

            {/* Ricerca */}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
                <TextField fullWidth size="small" value={q} onChange={e => setQ(e.target.value)}
                    placeholder="Codice ordine, email o nome di un titolare"
                    inputProps={{ 'data-testid': 'orders-search' }}
                    InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }} />
                <TextField select size="small" label="Stato" value={status} sx={{ minWidth: 180 }}
                    onChange={e => { setStatus(e.target.value); setPage(1); }}>
                    {STATUS_FILTERS.map(f => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
                </TextField>
                <IconButton onClick={() => reloadAll()} aria-label="Aggiorna"><RefreshIcon /></IconButton>
            </Stack>

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {loading && !data && <CircularProgress />}

            {data && (
                <>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{data.count} ordin{data.count === 1 ? 'e' : 'i'}</Typography>
                    {isMobile ? (
                        <Stack spacing={1}>
                            {data.results.map(o => (
                                <Paper key={o.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2, cursor: 'pointer' }} onClick={() => setSelected(o)} data-testid="order-row">
                                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                                        <Typography fontWeight="bold">{o.reference}</Typography>
                                        <Chip size="small" color={STATUS_COLOR[o.status] || 'default'} label={ORDER_STATUS_LABELS[o.status] || o.status_label} />
                                    </Stack>
                                    <Typography variant="body2">{o.buyer?.name || o.buyer_email}</Typography>
                                    <Typography variant="body2" color="text.secondary">
                                        {o.tickets.length} bigliett{o.tickets.length === 1 ? 'o' : 'i'} · {formatEuro(o.total_cents)}
                                        {o.refunded_cents ? ` · rimborsati ${formatEuro(o.refunded_cents)}` : ''}
                                    </Typography>
                                </Paper>
                            ))}
                        </Stack>
                    ) : (
                        <Table size="small">
                            <TableHead>
                                <TableRow>
                                    <TableCell>Ordine</TableCell><TableCell>Cliente</TableCell><TableCell>Biglietti</TableCell>
                                    <TableCell align="right">Totale</TableCell><TableCell align="right">Rimborsato</TableCell>
                                    <TableCell>Stato</TableCell><TableCell>Data</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {data.results.map(o => (
                                    <TableRow key={o.id} hover sx={{ cursor: 'pointer' }} onClick={() => setSelected(o)} data-testid="order-row">
                                        <TableCell sx={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{o.reference}</TableCell>
                                        <TableCell>{o.buyer?.name || ''}<Typography variant="caption" display="block" color="text.secondary">{o.buyer_email}</Typography></TableCell>
                                        <TableCell>{o.tickets.map(t => t.holder_name).join(', ')}</TableCell>
                                        <TableCell align="right">{formatEuro(o.total_cents)}</TableCell>
                                        <TableCell align="right">{o.refunded_cents ? formatEuro(o.refunded_cents) : '—'}</TableCell>
                                        <TableCell><Chip size="small" color={STATUS_COLOR[o.status] || 'default'} label={ORDER_STATUS_LABELS[o.status] || o.status_label} /></TableCell>
                                        <TableCell>{formatDateTime(o.paid_at || o.created_at)}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                    {data.results.length === 0 && <Typography color="text.secondary" sx={{ py: 2 }}>Nessun ordine.</Typography>}
                    {pages > 1 && <Pagination sx={{ mt: 2 }} count={pages} page={page} onChange={(_, p) => setPage(p)} />}
                </>
            )}

            {selected && (
                <OrderDetail order={selected} fullScreen={isMobile} onClose={() => setSelected(null)}
                    onAsk={setPending}
                    onResend={async () => {
                        try { await resendOrderEmail(selected.id); setToast({ msg: 'Email rimessa in coda', severity: 'success' }); }
                        catch (e) { setToast({ msg: apiErrorMessage(e), severity: 'error' }); }
                    }} />
            )}

            <ConfirmDialog open={!!pending} busy={busy} withReason onClose={() => setPending(null)} onConfirm={confirm}
                title={pending?.kind === 'void' ? 'Annullare il biglietto?' : 'Confermi il rimborso?'}
                confirmLabel={pending?.kind === 'void' ? 'Annulla il biglietto' : `Rimborsa ${pending && 'amount' in pending ? formatEuro(pending.amount) : ''}`}>
                {pending && <PendingText p={pending} />}
            </ConfirmDialog>

            <Snackbar open={!!toast} autoHideDuration={5000} onClose={() => setToast(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
                {toast ? <Alert severity={toast.severity} onClose={() => setToast(null)} sx={{ width: '100%' }}>{toast.msg}</Alert> : undefined}
            </Snackbar>
        </Box>
    );
}

function PendingText({ p }: { p: Pending }) {
    switch (p.kind) {
        case 'full':
            return <Typography>Rimborso di <b>{formatEuro(p.amount)}</b> per l'ordine <b>{p.order.reference}</b>. Tutti i biglietti diventano non validi. Il rimborso non si può annullare.</Typography>;
        case 'tickets':
            return <Typography>Rimborso di <b>{formatEuro(p.amount)}</b> per {p.codes.length} bigliett{p.codes.length === 1 ? 'o' : 'i'} dell'ordine <b>{p.order.reference}</b>, che diventano non validi. Il rimborso non si può annullare.</Typography>;
        case 'amount':
            return <Typography>Restituisci <b>{formatEuro(p.amount)}</b> sull'ordine <b>{p.order.reference}</b>. I biglietti <b>restano validi</b>. Il rimborso non si può annullare.</Typography>;
        case 'payment':
            return <Typography>Rimborso del {p.label} di <b>{formatEuro(p.amount)}</b> (ordine <b>{p.reference}</b>). Il rimborso non si può annullare.</Typography>;
        case 'void':
            return <Typography>Il biglietto di <b>{p.holder}</b> (ordine {p.order.reference}) viene annullato <b>senza rimborso</b> e non potrà più entrare.</Typography>;
    }
}

function OrderDetail({ order, fullScreen, onClose, onAsk, onResend }: {
    order: OrganizerOrder; fullScreen: boolean; onClose: () => void; onAsk: (p: Pending) => void; onResend: () => void;
}) {
    const [codes, setCodes] = useState<string[]>([]);
    const [amountText, setAmountText] = useState('');
    useEffect(() => { setCodes([]); setAmountText(''); }, [order.id, order.refunded_cents]);

    const paid = ['paid', 'partially_refunded', 'needs_refund'].includes(order.status);
    const left = refundable(order);
    const activeTickets = order.tickets.filter(t => t.status === 'valid' || t.status === 'used');
    const selectedAmount = order.tickets.filter(t => codes.includes(t.ticket_code)).reduce((s, t) => s + t.unit_price_cents, 0);
    const amount = parseEuroToCents(amountText);
    const amountOk = amount !== null && amount > 0 && amount <= left;
    const extraPayments = order.payments.filter((p: OrderPayment) => p.kind !== 'primary');

    const toggle = (code: string) => setCodes(c => c.includes(code) ? c.filter(x => x !== code) : [...c, code]);

    return (
        <Dialog open onClose={onClose} fullWidth maxWidth="md" fullScreen={fullScreen} data-testid="order-detail">
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box sx={{ flex: 1 }}>
                    Ordine <span style={{ fontFamily: 'monospace' }}>{order.reference}</span>{' '}
                    <Chip size="small" color={STATUS_COLOR[order.status] || 'default'} label={ORDER_STATUS_LABELS[order.status] || order.status_label} />
                </Box>
                <IconButton onClick={onClose} aria-label="Chiudi"><CloseIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} sx={{ mb: 2 }}>
                    <Box sx={{ flex: 1 }}>
                        <Typography variant="body2" color="text.secondary">Cliente</Typography>
                        <Typography>{order.buyer?.name || '—'}</Typography>
                        <Typography variant="body2">{order.buyer_email}</Typography>
                    </Box>
                    <Box sx={{ flex: 1 }}>
                        <Typography variant="body2" color="text.secondary">Importi</Typography>
                        <Typography>Totale {formatEuro(order.total_cents)}{order.discount_cents ? ` (sconto ${formatEuro(order.discount_cents)})` : ''}</Typography>
                        <Typography variant="body2">Rimborsato {formatEuro(order.refunded_cents)} · rimborsabile {formatEuro(left)}</Typography>
                    </Box>
                    <Box sx={{ flex: 1 }}>
                        <Typography variant="body2" color="text.secondary">Date</Typography>
                        <Typography variant="body2">Creato {formatDateTime(order.created_at)}</Typography>
                        {order.paid_at && <Typography variant="body2">Pagato {formatDateTime(order.paid_at)}</Typography>}
                        {order.pr_reference && <Typography variant="body2">PR {order.pr_reference}</Typography>}
                    </Box>
                </Stack>

                <Typography variant="subtitle1" fontWeight="bold">Biglietti</Typography>
                <Table size="small" sx={{ mb: 2 }}>
                    <TableBody>
                        {order.tickets.map(t => {
                            const active = t.status === 'valid' || t.status === 'used';
                            return (
                                <TableRow key={t.ticket_code} data-testid="order-ticket">
                                    <TableCell padding="checkbox">
                                        <Checkbox disabled={!active || !paid} checked={codes.includes(t.ticket_code)} onChange={() => toggle(t.ticket_code)}
                                            inputProps={{ 'aria-label': `Seleziona ${t.holder_name}` }} />
                                    </TableCell>
                                    <TableCell>{t.holder_name}<Typography variant="caption" display="block" color="text.secondary">{t.category_name}</Typography></TableCell>
                                    <TableCell>{formatEuro(t.unit_price_cents)}</TableCell>
                                    <TableCell>
                                        {TICKET_STATUS_LABELS[t.status] || t.status}
                                        {t.checked_in_at && <Typography variant="caption" display="block" color="text.secondary">entrato {formatDateTime(t.checked_in_at)}</Typography>}
                                    </TableCell>
                                    <TableCell align="right">
                                        {t.status === 'valid' && (
                                            <Button size="small" color="warning" onClick={() => onAsk({ kind: 'void', order, code: t.ticket_code, holder: t.holder_name })}>
                                                Annulla senza rimborso
                                            </Button>
                                        )}
                                    </TableCell>
                                </TableRow>
                            );
                        })}
                        {order.tickets.length === 0 && <TableRow><TableCell colSpan={5}><Typography color="text.secondary">Nessun biglietto emesso.</Typography></TableCell></TableRow>}
                    </TableBody>
                </Table>

                {paid && left > 0 && (
                    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, mb: 2 }}>
                        <Typography variant="subtitle1" fontWeight="bold" gutterBottom>Rimborso</Typography>
                        <Stack spacing={1.5}>
                            <Button variant="contained" color="error" data-testid="refund-full"
                                onClick={() => onAsk({ kind: 'full', order, amount: left })}>
                                Rimborsa tutto ({formatEuro(left)})
                            </Button>
                            {activeTickets.length > 0 && (
                                <Button variant="outlined" color="error" disabled={!codes.length} data-testid="refund-tickets"
                                    onClick={() => onAsk({ kind: 'tickets', order, codes, amount: selectedAmount })}>
                                    Rimborsa i biglietti selezionati{codes.length ? ` (${codes.length}, ${formatEuro(selectedAmount)})` : ''}
                                </Button>
                            )}
                            <Stack direction="row" spacing={1} alignItems="flex-start">
                                <TextField size="small" label="Importo (€)" value={amountText} onChange={e => setAmountText(e.target.value)}
                                    error={!!amountText && !amountOk}
                                    helperText={amountText && !amountOk ? `Da 0,01 a ${formatEuro(left)}` : 'I biglietti restano validi'}
                                    inputProps={{ inputMode: 'decimal', 'data-testid': 'refund-amount' }} />
                                <Button variant="outlined" color="error" disabled={!amountOk}
                                    onClick={() => amount && onAsk({ kind: 'amount', order, amount })}>
                                    Rimborsa l'importo
                                </Button>
                            </Stack>
                        </Stack>
                    </Paper>
                )}

                {order.payments.length > 0 && (
                    <>
                        <Typography variant="subtitle1" fontWeight="bold">Pagamenti</Typography>
                        <Table size="small" sx={{ mb: 2 }}>
                            <TableBody>
                                {order.payments.map(p => (
                                    <TableRow key={p.id} sx={p.needs_refund ? { bgcolor: 'error.light' } : undefined}>
                                        <TableCell>{p.kind === 'primary' ? 'Principale' : p.kind === 'duplicate' ? 'Doppio' : 'Tardivo'}</TableCell>
                                        <TableCell>{formatEuro(p.amount_cents)}</TableCell>
                                        <TableCell>{p.refunded_cents ? `rimborsati ${formatEuro(p.refunded_cents)}` : ''}</TableCell>
                                        <TableCell>{formatDateTime(p.created_at)}</TableCell>
                                        <TableCell align="right">
                                            {p.kind !== 'primary' && p.amount_cents > p.refunded_cents && (
                                                <Button size="small" variant="contained" color="error"
                                                    onClick={() => onAsk({ kind: 'payment', paymentId: p.id, reference: order.reference, amount: p.amount_cents - p.refunded_cents, label: p.kind === 'duplicate' ? 'pagamento doppio' : 'pagamento tardivo' })}>
                                                    Rimborsa
                                                </Button>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                        {extraPayments.some(p => p.needs_refund) && <Alert severity="error" sx={{ mb: 2 }}>Questo ordine ha un pagamento in più da rimborsare.</Alert>}
                    </>
                )}

                {order.refunds.length > 0 && (
                    <>
                        <Divider sx={{ my: 1 }} />
                        <Typography variant="subtitle1" fontWeight="bold">Rimborsi</Typography>
                        {order.refunds.map(r => (
                            <Typography key={r.id} variant="body2" color={r.status === 'failed' ? 'error' : undefined}>
                                {formatDateTime(r.created_at)} · {formatEuro(r.amount_cents)} · {r.status === 'succeeded' ? 'eseguito' : r.status === 'failed' ? `non riuscito${r.error ? `: ${r.error}` : ''}` : r.status}
                                {r.reason ? ` · ${r.reason}` : ''}
                            </Typography>
                        ))}
                    </>
                )}
            </DialogContent>
            <DialogActions>
                {order.tickets.some(t => t.status === 'valid' || t.status === 'used') && <Button onClick={onResend}>Reinvia email</Button>}
                <Button onClick={onClose}>Chiudi</Button>
            </DialogActions>
        </Dialog>
    );
}

export default function OrdersSection({ event }: { event?: { id: number; title?: string } | null }) {
    return (
        <EventScoped event={event} title="Ordini e rimborsi"
            intro="Cerca un ordine per codice, email o nome del titolare. Rimborsi e annulli chiedono sempre conferma e non si possono annullare.">
            {id => <OrdersView eventId={id} />}
        </EventScoped>
    );
}

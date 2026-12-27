// Ordini e rimborsi (docs/API_BIGLIETTERIA.md 7.1-7.5): elenco e ricerca, dettaglio,
// rimborso totale / di biglietti / di un importo, pagamenti doppi o tardivi da
// rimborsare, annullo senza rimborso. Ogni azione che sposta soldi chiede conferma.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
    IconButton, InputAdornment, MenuItem, Pagination, Paper, Snackbar, Stack, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
    apiErrorMessage, getOrder, getPaymentIssues, listOrders, refundOrder, refundPayment, resendOrderEmail, voidTicket,
} from '../api';
import type { OrganizerOrder, OrderPayment, PaymentIssue } from '../types';
import { BigNumber, ConfirmDialog, EventScoped } from '../components/common';
import { BlockTitle, DataTable, FilterBar, KpiGrid, RowCard, StatusPill, tabular, toneOf } from '../components/panel';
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
    const isMobile = useMediaQuery(theme.breakpoints.down('md'));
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
            {/* Indicatori */}
            {data && (
                <KpiGrid>
                    <BigNumber label="Ordini" value={data.count} hint={status ? 'con il filtro scelto' : 'in tutto'} />
                    <BigNumber label="Da rimborsare" value={issues.length + needsRefund.filter(o => !issueOrders.has(o.id)).length}
                        color={issues.length || needsRefund.length ? 'error.main' : undefined}
                        hint={formatEuro(issues.reduce((t, i) => t + i.amount_cents - i.refunded_cents, 0)
                            + needsRefund.filter(o => !issueOrders.has(o.id)).reduce((t, o) => t + refundable(o), 0))} />
                </KpiGrid>
            )}

            {/* Pagamenti da rimborsare */}
            {(issues.length > 0 || needsRefund.some(o => !issueOrders.has(o.id)) || issuesNote) && (
                <Paper sx={{ p: 2, mb: 3, borderColor: issues.length || needsRefund.length ? 'error.main' : 'divider' }} data-testid="payment-issues">
                    <BlockTitle>Pagamenti da rimborsare</BlockTitle>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: -1, mb: 1.5 }}>
                        Pagati due volte, o arrivati quando i posti erano finiti: nessun biglietto in più, il cliente va rimborsato.
                    </Typography>
                    {issuesNote && <Alert severity="info" sx={{ mb: 1 }}>{issuesNote}</Alert>}
                    <Stack divider={<Divider flexItem />} spacing={1}>
                        {issues.map(i => (
                            <Box key={i.payment_id} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                <StatusPill tone="danger" label={i.kind === 'duplicate' ? 'Doppio' : 'Tardivo'} />
                                <Button size="small" onClick={() => openOrder(i.order_id)} sx={{ fontFamily: 'monospace', minHeight: 32 }}>{i.order_reference}</Button>
                                <Typography sx={{ flex: '1 1 80px', fontWeight: 700, ...tabular }}>{formatEuro(i.amount_cents - i.refunded_cents)}</Typography>
                                <Button variant="contained" color="error" size="small" data-testid="refund-issue"
                                    onClick={() => setPending({ kind: 'payment', paymentId: i.payment_id, reference: i.order_reference, amount: i.amount_cents - i.refunded_cents, label: i.kind === 'duplicate' ? 'pagamento doppio' : 'pagamento tardivo' })}>
                                    Rimborsa {formatEuro(i.amount_cents - i.refunded_cents)}
                                </Button>
                            </Box>
                        ))}
                        {needsRefund.filter(o => !issueOrders.has(o.id)).map(o => (
                            <Box key={o.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                <StatusPill tone="danger" label="Tardivo" />
                                <Button size="small" onClick={() => openOrder(o.id)} sx={{ fontFamily: 'monospace', minHeight: 32 }}>{o.reference}</Button>
                                <Typography sx={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere', ...tabular }}>{o.buyer_email} <b>{formatEuro(refundable(o))}</b></Typography>
                                <Button variant="contained" color="error" size="small"
                                    onClick={() => setPending({ kind: 'full', order: o, amount: refundable(o) })}>Rimborsa {formatEuro(refundable(o))}</Button>
                            </Box>
                        ))}
                        {!issues.length && !needsRefund.length && !issuesNote && <Typography color="text.secondary">Nessuno.</Typography>}
                    </Stack>
                </Paper>
            )}

            {/* Ricerca */}
            <FilterBar>
                <TextField className="gi-grow" size="small" value={q} onChange={e => setQ(e.target.value)}
                    placeholder="Codice ordine, email o nome di un titolare" aria-label="Cerca un ordine"
                    inputProps={{ 'data-testid': 'orders-search' }}
                    InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }} />
                <TextField select size="small" label="Stato" value={status} sx={{ minWidth: 180 }}
                    onChange={e => { setStatus(e.target.value); setPage(1); }}>
                    {STATUS_FILTERS.map(f => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
                </TextField>
                <Button onClick={() => reloadAll()} startIcon={<RefreshIcon />} variant="outlined">Aggiorna</Button>
            </FilterBar>

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {loading && !data && <CircularProgress />}

            {data && (
                <>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1, ...tabular }}>{data.count} ordin{data.count === 1 ? 'e' : 'i'}</Typography>
                    <DataTable rows={data.results} rowKey={o => o.id} rowTestId="order-row" onRowClick={o => setSelected(o)}
                        empty="Nessun ordine." loading={loading} minWidth={760}
                        columns={[
                            { key: 'ref', label: 'Ordine', nowrap: true, render: o => <Box component="span" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{o.reference}</Box> },
                            { key: 'buyer', label: 'Cliente', render: o => <>{o.buyer?.name || ''}<Typography variant="caption" display="block" color="text.secondary">{o.buyer_email}</Typography></> },
                            { key: 'tickets', label: 'Biglietti', render: o => o.tickets.map(t => t.holder_name).join(', ') },
                            { key: 'total', label: 'Totale', numeric: true, render: o => formatEuro(o.total_cents) },
                            { key: 'refunded', label: 'Rimborsato', numeric: true, render: o => o.refunded_cents ? formatEuro(o.refunded_cents) : '—' },
                            { key: 'status', label: 'Stato', render: o => <StatusPill tone={toneOf(STATUS_COLOR[o.status])} label={ORDER_STATUS_LABELS[o.status] || o.status_label} /> },
                            { key: 'date', label: 'Data', nowrap: true, render: o => formatDateTime(o.paid_at || o.created_at) },
                        ]}
                        card={o => (
                            <RowCard
                                title={<Box component="span" sx={{ fontFamily: 'monospace' }}>{o.reference}</Box>}
                                status={<StatusPill tone={toneOf(STATUS_COLOR[o.status])} label={ORDER_STATUS_LABELS[o.status] || o.status_label} />}
                                lines={[
                                    o.buyer?.name || o.buyer_email,
                                    `${o.tickets.length} bigliett${o.tickets.length === 1 ? 'o' : 'i'} · ${formatDateTime(o.paid_at || o.created_at)}`,
                                    o.refunded_cents ? `Rimborsati ${formatEuro(o.refunded_cents)}` : null,
                                ]}
                                aside={formatEuro(o.total_cents)}
                                action={<Button variant="outlined" size="small" onClick={() => setSelected(o)} sx={{ minHeight: 44 }}>Apri l'ordine</Button>}
                            />
                        )} />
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
                title={pending?.kind === 'void' ? 'Annulla il biglietto senza rimborso?' : `Rimborsa ${pending && 'amount' in pending ? formatEuro(pending.amount) : ''}?`}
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
                    <StatusPill tone={toneOf(STATUS_COLOR[order.status])} label={ORDER_STATUS_LABELS[order.status] || order.status_label} />
                </Box>
                <IconButton onClick={onClose} aria-label="Chiudi"><CloseIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} sx={{ mb: 3, ...tabular }}>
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

                <BlockTitle>Biglietti</BlockTitle>
                <Stack divider={<Divider flexItem />} sx={{ mb: 3, border: '1px solid', borderColor: 'divider', borderRadius: '10px', ...tabular }}>
                    {order.tickets.map(t => {
                        const active = t.status === 'valid' || t.status === 'used';
                        return (
                            <Box key={t.ticket_code} data-testid="order-ticket" sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 1, py: 0.75 }}>
                                <Checkbox disabled={!active || !paid} checked={codes.includes(t.ticket_code)} onChange={() => toggle(t.ticket_code)}
                                    inputProps={{ 'aria-label': `Seleziona ${t.holder_name}` }} />
                                <Box sx={{ flex: '1 1 160px', minWidth: 0 }}>
                                    {t.holder_name}
                                    <Typography variant="caption" display="block" color="text.secondary">{t.category_name}</Typography>
                                </Box>
                                <Box sx={{ width: 90, textAlign: 'right' }}>{formatEuro(t.unit_price_cents)}</Box>
                                <Box sx={{ flex: '0 1 160px' }}>
                                    <StatusPill tone={t.status === 'valid' ? 'ok' : t.status === 'used' ? 'info' : 'neutral'} label={TICKET_STATUS_LABELS[t.status] || t.status} />
                                    {t.checked_in_at && <Typography variant="caption" display="block" color="text.secondary">entrato {formatDateTime(t.checked_in_at)}</Typography>}
                                </Box>
                                {t.status === 'valid' && (
                                    <Button size="small" color="warning" sx={{ ml: 'auto' }} onClick={() => onAsk({ kind: 'void', order, code: t.ticket_code, holder: t.holder_name })}>
                                        Annulla senza rimborso
                                    </Button>
                                )}
                            </Box>
                        );
                    })}
                    {order.tickets.length === 0 && <Typography color="text.secondary" sx={{ p: 2 }}>Nessun biglietto emesso.</Typography>}
                </Stack>

                {paid && left > 0 && (
                    <Paper sx={{ p: 2, mb: 3 }}>
                        <BlockTitle>Rimborso</BlockTitle>
                        <Stack spacing={1.5}>
                            <Button variant="contained" color="error" data-testid="refund-full"
                                onClick={() => onAsk({ kind: 'full', order, amount: left })}>
                                Rimborsa {formatEuro(left)}
                            </Button>
                            {activeTickets.length > 0 && (
                                <Button variant="outlined" color="error" disabled={!codes.length} data-testid="refund-tickets"
                                    onClick={() => onAsk({ kind: 'tickets', order, codes, amount: selectedAmount })}>
                                    Rimborsa i biglietti selezionati{codes.length ? ` (${codes.length}, ${formatEuro(selectedAmount)})` : ''}
                                </Button>
                            )}
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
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
                        <BlockTitle>Pagamenti</BlockTitle>
                        <Stack divider={<Divider flexItem />} sx={{ mb: 2, border: '1px solid', borderColor: 'divider', borderRadius: '10px', ...tabular }}>
                            {order.payments.map(p => (
                                <Box key={p.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', px: 1.5, py: 1, bgcolor: p.needs_refund ? '#f8e4e3' : undefined }}>
                                    <Box sx={{ width: 90, fontWeight: 600 }}>{p.kind === 'primary' ? 'Principale' : p.kind === 'duplicate' ? 'Doppio' : 'Tardivo'}</Box>
                                    <Box sx={{ width: 90, textAlign: 'right' }}>{formatEuro(p.amount_cents)}</Box>
                                    <Box sx={{ flex: '1 1 120px', color: 'text.secondary' }}>{p.refunded_cents ? `rimborsati ${formatEuro(p.refunded_cents)}` : ''}</Box>
                                    <Box sx={{ color: 'text.secondary' }}>{formatDateTime(p.created_at)}</Box>
                                    {p.kind !== 'primary' && p.amount_cents > p.refunded_cents && (
                                        <Button size="small" variant="contained" color="error" sx={{ ml: 'auto' }}
                                            onClick={() => onAsk({ kind: 'payment', paymentId: p.id, reference: order.reference, amount: p.amount_cents - p.refunded_cents, label: p.kind === 'duplicate' ? 'pagamento doppio' : 'pagamento tardivo' })}>
                                            Rimborsa {formatEuro(p.amount_cents - p.refunded_cents)}
                                        </Button>
                                    )}
                                </Box>
                            ))}
                        </Stack>
                        {extraPayments.some(p => p.needs_refund) && <Alert severity="error" sx={{ mb: 2 }}>Questo ordine ha un pagamento in più da rimborsare.</Alert>}
                    </>
                )}

                {order.refunds.length > 0 && (
                    <>
                        <Divider sx={{ my: 1 }} />
                        <BlockTitle>Rimborsi</BlockTitle>
                        {order.refunds.map(r => (
                            <Box key={r.id} sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', py: 0.5, ...tabular }}>
                                <Typography variant="body2" color="text.secondary">{formatDateTime(r.created_at)}</Typography>
                                <Typography variant="body2" fontWeight={700}>{formatEuro(r.amount_cents)}</Typography>
                                <StatusPill tone={r.status === 'succeeded' ? 'ok' : r.status === 'failed' ? 'danger' : 'warn'}
                                    label={r.status === 'succeeded' ? 'Eseguito' : r.status === 'failed' ? 'Non riuscito' : r.status} />
                                {(r.error || r.reason) && <Typography variant="body2" color={r.error ? 'error' : 'text.secondary'}>{[r.status === 'failed' ? r.error : '', r.reason].filter(Boolean).join(' — ')}</Typography>}
                            </Box>
                        ))}
                    </>
                )}
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5, gap: 1 }}>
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

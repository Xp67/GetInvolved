import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    Alert, AlertTitle, Box, Button, Chip, CircularProgress, Container, Dialog, DialogActions, DialogContent,
    DialogContentText, DialogTitle, Divider, Paper, Snackbar, Stack, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import ForwardToInboxIcon from '@mui/icons-material/ForwardToInbox';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
    cancelOrder, downloadOrderPdf, getMyOrders, getOrder, resendOrderEmail,
} from '../biglietteria/api';
import { toApiProblem, type ApiProblem } from '../biglietteria/errors';
import { formatCents, formatEventDateTime, isAppleMobile, UUID_RE } from '../biglietteria/format';
import { useBiglietteriaConfig } from '../biglietteria/hooks';
import { reservationOpen } from '../biglietteria/clock';
import { ORDER_STATUS } from '../biglietteria/labels';
import { pollOrderUntilFinal } from '../biglietteria/polling';
import type { CheckoutResponse, Order } from '../biglietteria/types';
import PaymentPanel from '../components/biglietteria/PaymentPanel';
import ReservationCountdown from '../components/biglietteria/ReservationCountdown';
import OrderTicketCard from '../components/biglietteria/OrderTicketCard';

type Phase = 'idle' | 'verifying' | 'verify_timeout';

const STRIPE_RETURN_PARAMS = ['payment_intent', 'payment_intent_client_secret', 'redirect_status', 'setup_intent', 'setup_intent_client_secret'];

export default function OrderPage() {
    const { orderId = '' } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const config = useBiglietteriaConfig();

    const checkoutState = (location.state as { checkout?: CheckoutResponse } | null)?.checkout;
    const initialFromState = checkoutState && checkoutState.order.id === orderId ? checkoutState : undefined;

    const [order, setOrder] = useState<Order | null>(initialFromState?.order ?? null);
    const [loadProblem, setLoadProblem] = useState<ApiProblem | null>(null);
    const [phase, setPhase] = useState<Phase>('idle');
    const [returnFailed, setReturnFailed] = useState(false);
    const [snack, setSnack] = useState<{ msg: string; severity: 'success' | 'error' | 'info' } | null>(null);
    const [pdfBusy, setPdfBusy] = useState(false);
    const [emailBusy, setEmailBusy] = useState(false);
    const [cancelOpen, setCancelOpen] = useState(false);
    const [cancelBusy, setCancelBusy] = useState(false);
    const pollAbort = useRef<AbortController | null>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);

    // Link con il codice breve (es. dall'assistenza): si cerca tra gli ordini dell'utente.
    useEffect(() => {
        if (!orderId || UUID_RE.test(orderId)) return;
        let alive = true;
        getMyOrders()
            .then((orders) => {
                if (!alive) return;
                const found = orders.find((o) => o.reference.toUpperCase() === orderId.toUpperCase());
                if (found) navigate(`/ordini/${found.id}`, { replace: true });
                else setLoadProblem({ status: 404, code: 'not_found', message: '', data: {} });
            })
            .catch((err) => { if (alive) setLoadProblem(toApiProblem(err)); });
        return () => { alive = false; };
    }, [orderId, navigate]);

    const reload = useCallback(async () => {
        try {
            const o = await getOrder(orderId);
            setOrder(o);
            setLoadProblem(null);
            return o;
        } catch (err) {
            setLoadProblem(toApiProblem(err));
            return null;
        }
    }, [orderId]);

    const startVerification = useCallback(() => {
        pollAbort.current?.abort();
        const ctrl = new AbortController();
        pollAbort.current = ctrl;
        setPhase('verifying');
        setReturnFailed(false);
        const startedError = order?.last_payment_error ?? '';
        pollOrderUntilFinal(() => getOrder(orderId), {
            signal: ctrl.signal,
            onUpdate: setOrder,
            // pagamento rifiutato: l'ordine resta pending con un errore nuovo
            stopWhen: (o) => !!o.last_payment_error && o.last_payment_error !== startedError,
        }).then((r) => {
            if (r.outcome === 'aborted') return;
            setPhase(r.outcome === 'timeout' ? 'verify_timeout' : 'idle');
            headingRef.current?.focus();
        });
    }, [orderId, order?.last_payment_error]);

    // Caricamento iniziale e ritorno da Stripe (?redirect_status=...).
    useEffect(() => {
        if (!UUID_RE.test(orderId)) return undefined;
        const redirectStatus = searchParams.get('redirect_status');
        if (STRIPE_RETURN_PARAMS.some((p) => searchParams.has(p))) {
            const next = new URLSearchParams(searchParams);
            STRIPE_RETURN_PARAMS.forEach((p) => next.delete(p));
            setSearchParams(next, { replace: true, state: location.state });
        }
        let cancelled = false;
        reload().then((o) => {
            if (cancelled || !o) return;
            if (o.status === 'pending' && redirectStatus && redirectStatus !== 'failed') startVerification();
            if (o.status === 'pending' && redirectStatus === 'failed') setReturnFailed(true);
        });
        return () => { cancelled = true; };
        // solo al cambio di ordine
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [orderId]);

    useEffect(() => () => pollAbort.current?.abort(), []);

    const handlePdf = async () => {
        if (!order) return;
        setPdfBusy(true);
        try {
            await downloadOrderPdf(order);
        } catch (err) {
            const p = toApiProblem(err);
            setSnack({ msg: p.code === 'no_tickets' || p.status === 404 ? 'Non ci sono biglietti validi da scaricare.' : 'Non riesco a scaricare il PDF. Riprova.', severity: 'error' });
        } finally {
            setPdfBusy(false);
        }
    };

    const handleResend = async () => {
        if (!order) return;
        setEmailBusy(true);
        try {
            await resendOrderEmail(order.id);
            setSnack({ msg: `Email in arrivo a ${order.buyer_email}. Controlla anche lo spam.`, severity: 'success' });
        } catch (err) {
            setSnack({ msg: toApiProblem(err).message, severity: 'error' });
        } finally {
            setEmailBusy(false);
        }
    };

    const handleCancel = async () => {
        if (!order) return;
        setCancelBusy(true);
        try {
            setOrder(await cancelOrder(order.id));
            setCancelOpen(false);
            setSnack({ msg: 'Ordine annullato. I posti sono stati liberati.', severity: 'info' });
        } catch (err) {
            const p = toApiProblem(err);
            setCancelOpen(false);
            if (p.code === 'not_pending') await reload();
            setSnack({ msg: p.message, severity: 'error' });
        } finally {
            setCancelBusy(false);
        }
    };

    if (loadProblem && !order) {
        const notFound = loadProblem.status === 404;
        return (
            <Container maxWidth="sm" sx={{ py: 6 }}>
                <Alert severity={notFound ? 'warning' : 'error'}
                    action={!notFound ? <Button color="inherit" onClick={reload} sx={{ minHeight: 44 }}>Riprova</Button> : undefined}>
                    <AlertTitle>{notFound ? 'Ordine non trovato' : 'Errore'}</AlertTitle>
                    {notFound
                        ? 'Questo ordine non esiste o appartiene a un altro account. Se hai più account, accedi con quello usato per l’acquisto.'
                        : loadProblem.message}
                </Alert>
                <Button component={RouterLink} to="/profile" sx={{ mt: 3, minHeight: 44 }}>Vai ai miei biglietti</Button>
            </Container>
        );
    }

    if (!order) {
        return (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }} role="status" aria-label="Caricamento ordine">
                <CircularProgress />
            </Box>
        );
    }

    const st = ORDER_STATUS[order.status] ?? { label: order.status_label, color: 'default' as const };
    const validTickets = order.tickets.filter((t) => t.status === 'valid' || t.status === 'used');
    const apple = isAppleMobile();
    const pending = order.status === 'pending';
    const reservationOver = pending && !reservationOpen(order);

    return (
        <Container maxWidth="md" sx={{ py: { xs: 2, md: 4 } }}>
            <Button component={RouterLink} to={`/event/${order.event.id}`} startIcon={<ArrowBackIcon />} sx={{ mb: 2, minHeight: 44, textTransform: 'none' }}>
                Torna all’evento
            </Button>

            <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3, mb: 3 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                    <Box>
                        <Typography variant="overline" color="text.secondary">Ordine {order.reference}</Typography>
                        <Typography variant="h5" component="h1" fontWeight={700} tabIndex={-1} ref={headingRef} sx={{ outline: 'none' }}>
                            {order.event.title}
                        </Typography>
                        {order.event.start && (
                            <Typography color="text.secondary">{formatEventDateTime(order.event.start)}</Typography>
                        )}
                        {order.event.location && <Typography color="text.secondary">{order.event.location}</Typography>}
                    </Box>
                    <Chip label={st.label} color={st.color} />
                </Stack>
                <Divider sx={{ my: 2 }} />
                <Stack spacing={0.5}>
                    {order.lines.map((l) => (
                        <Row key={l.category} label={`${l.quantity} × ${l.category_name}`} value={formatCents(l.unit_price_cents * l.quantity, order.currency)} />
                    ))}
                    {order.discount_cents > 0 && (
                        <Row label={`Sconto${order.codice_pr ? ` (codice ${order.codice_pr})` : ''}`} value={`−${formatCents(order.discount_cents, order.currency)}`} />
                    )}
                    <Row label="Totale" value={formatCents(order.total_cents, order.currency)} bold />
                    {order.refunded_cents > 0 && (
                        <Row label="Rimborsato" value={formatCents(order.refunded_cents, order.currency)} />
                    )}
                </Stack>
            </Paper>

            <Box aria-live="polite">
                <StatusMessage order={order} phase={phase} returnFailed={returnFailed} reservationOver={reservationOver}
                    onRefresh={() => startVerification()} />
            </Box>

            {pending && phase !== 'verifying' && !reservationOver && (
                <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3, mt: 3 }}>
                    <Typography variant="h6" component="h2" fontWeight={700} gutterBottom>Pagamento</Typography>
                    <Stack spacing={2}>
                        <ReservationCountdown
                            expiresAt={order.local_expires_ms ?? order.expires_at}
                            totalMinutes={config?.reservation_minutes ?? 30}
                            onExpire={() => { setTimeout(reload, 3000); }}
                        />
                        <PaymentPanel
                            order={order}
                            initialPayment={initialFromState?.payment}
                            onSubmitted={startVerification}
                            onNotPending={reload}
                        />
                        <Button color="inherit" onClick={() => setCancelOpen(true)} sx={{ minHeight: 44, textTransform: 'none', alignSelf: 'center' }}>
                            Annulla l’ordine e libera i posti
                        </Button>
                    </Stack>
                </Paper>
            )}

            {validTickets.length > 0 && (
                <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3, mt: 3 }}>
                    <Typography variant="h6" component="h2" fontWeight={700}>I tuoi biglietti</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        All’ingresso mostra il QR di ogni biglietto, dal telefono o stampato.
                    </Typography>
                    <Stack spacing={1.5} sx={{ mb: 3 }}>
                        <Button
                            variant="contained" size="large" onClick={handlePdf} disabled={pdfBusy}
                            startIcon={pdfBusy ? <CircularProgress size={18} color="inherit" /> : <PictureAsPdfIcon />}
                            sx={{ minHeight: 52, fontWeight: 700, textTransform: 'none' }}
                        >
                            {pdfBusy ? 'Preparo il PDF…' : `Scarica ${validTickets.length > 1 ? 'i biglietti' : 'il biglietto'} (PDF)`}
                        </Button>
                        {apple && (
                            <Typography variant="body2" color="text.secondary">
                                Su iPhone apri il PDF e salvalo in «File» o tra i preferiti: il QR si legge anche dallo schermo.
                            </Typography>
                        )}
                        <Button
                            variant="outlined" onClick={handleResend} disabled={emailBusy}
                            startIcon={emailBusy ? <CircularProgress size={18} color="inherit" /> : <ForwardToInboxIcon />}
                            sx={{ minHeight: 48, textTransform: 'none' }}
                        >
                            Reinviami l’email con i biglietti
                        </Button>
                    </Stack>
                </Paper>
            )}

            {order.tickets.length > 0 && (
                <Stack spacing={2} sx={{ mt: 3 }} component="section" aria-label="Elenco biglietti">
                    {order.tickets.map((t, i) => (
                        <OrderTicketCard key={t.id} ticket={t} index={i} currency={order.currency} />
                    ))}
                </Stack>
            )}

            <Dialog open={cancelOpen} onClose={() => !cancelBusy && setCancelOpen(false)} aria-labelledby="cancel-title">
                <DialogTitle id="cancel-title">Annullare l’ordine?</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        I posti prenotati verranno liberati e non ti sarà addebitato nulla. Potrai sempre fare un nuovo ordine, se ci sono ancora posti.
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ p: 2 }}>
                    <Button onClick={() => setCancelOpen(false)} disabled={cancelBusy} sx={{ minHeight: 44 }}>No, torna al pagamento</Button>
                    <Button onClick={handleCancel} color="error" variant="contained" disabled={cancelBusy} sx={{ minHeight: 44 }}>
                        {cancelBusy ? 'Annullo…' : 'Sì, annulla'}
                    </Button>
                </DialogActions>
            </Dialog>

            <Snackbar open={!!snack} autoHideDuration={6000} onClose={() => setSnack(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
                <Alert severity={snack?.severity ?? 'info'} onClose={() => setSnack(null)} variant="filled" sx={{ width: '100%' }}>
                    {snack?.msg}
                </Alert>
            </Snackbar>
        </Container>
    );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
            <Typography fontWeight={bold ? 700 : 400}>{label}</Typography>
            <Typography fontWeight={bold ? 700 : 400} sx={{ whiteSpace: 'nowrap' }}>{value}</Typography>
        </Box>
    );
}

function StatusMessage({ order, phase, returnFailed, reservationOver, onRefresh }: {
    order: Order; phase: Phase; returnFailed: boolean; reservationOver: boolean; onRefresh: () => void;
}) {
    const eventLink = (
        <Button component={RouterLink} to={`/event/${order.event.id}`} color="inherit" sx={{ minHeight: 44 }}>
            Torna all’evento
        </Button>
    );

    if (phase === 'verifying' && order.status === 'pending') {
        return (
            <Alert severity="info" icon={<CircularProgress size={20} />} role="status">
                <AlertTitle>Stiamo verificando il pagamento…</AlertTitle>
                Aspetta qualche secondo senza chiudere la pagina: i biglietti compaiono qui appena la banca conferma.
            </Alert>
        );
    }
    switch (order.status) {
        case 'paid':
            return (
                <Alert severity="success">
                    <AlertTitle>Pagamento confermato</AlertTitle>
                    I biglietti sono pronti. Ti abbiamo mandato anche un’email a {order.buyer_email}.
                </Alert>
            );
        case 'pending':
            if (phase === 'verify_timeout') {
                return (
                    <Alert severity="warning" action={<Button color="inherit" startIcon={<RefreshIcon />} onClick={onRefresh} sx={{ minHeight: 44 }}>Controlla di nuovo</Button>}>
                        <AlertTitle>Pagamento in verifica</AlertTitle>
                        La conferma della banca sta tardando. Non pagare di nuovo: appena arriva ricevi un’email a {order.buyer_email} e i biglietti compaiono su questa pagina.
                    </Alert>
                );
            }
            if (reservationOver) {
                return (
                    <Alert severity="error" action={eventLink}>
                        <AlertTitle>Prenotazione scaduta</AlertTitle>
                        Il tempo per pagare è finito e i posti sono stati liberati. Puoi fare un nuovo ordine dalla pagina dell’evento.
                    </Alert>
                );
            }
            if (returnFailed || order.last_payment_error) {
                return (
                    <Alert severity="error">
                        <AlertTitle>Pagamento non riuscito</AlertTitle>
                        {order.last_payment_error || 'Il pagamento non è andato a buon fine.'} Nessun addebito: l’ordine resta aperto, puoi riprovare qui sotto con un’altra carta o annullarlo.
                    </Alert>
                );
            }
            return null;
        case 'failed':
            return (
                <Alert severity="error" action={eventLink}>
                    <AlertTitle>Pagamento non riuscito</AlertTitle>
                    Il pagamento è stato annullato e i posti liberati. Nessun addebito. Puoi riprovare con un nuovo ordine.
                </Alert>
            );
        case 'expired':
            return (
                <Alert severity="warning" action={eventLink}>
                    <AlertTitle>Prenotazione scaduta</AlertTitle>
                    Il pagamento non è arrivato in tempo e i posti sono stati liberati. Nessun addebito.
                </Alert>
            );
        case 'cancelled':
            return (
                <Alert severity="info" action={eventLink}>
                    <AlertTitle>Ordine annullato</AlertTitle>
                    Hai annullato questo ordine. Nessun addebito.
                </Alert>
            );
        case 'refunded':
            return (
                <Alert severity="info">
                    <AlertTitle>Ordine rimborsato</AlertTitle>
                    Abbiamo rimborsato l’intero importo sul metodo di pagamento usato. I biglietti non sono più validi. L’accredito può richiedere qualche giorno lavorativo.
                </Alert>
            );
        case 'partially_refunded':
            return (
                <Alert severity="info">
                    <AlertTitle>Rimborso parziale</AlertTitle>
                    Una parte dell’importo ({formatCents(order.refunded_cents, order.currency)}) è stata rimborsata. Qui sotto vedi quali biglietti sono ancora validi.
                </Alert>
            );
        case 'needs_refund':
            return (
                <Alert severity="warning">
                    <AlertTitle>Pagamento da rimborsare</AlertTitle>
                    Il pagamento è arrivato dopo la scadenza della prenotazione e nel frattempo i posti sono finiti, quindi non è stato emesso nessun biglietto.
                    Ti rimborseremo l’intero importo: riceverai un’email a {order.buyer_email}. Non serve fare nulla.
                </Alert>
            );
        default:
            return <Alert severity="info">{order.status_label}</Alert>;
    }
}

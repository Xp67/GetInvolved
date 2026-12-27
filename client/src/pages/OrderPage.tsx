import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    Alert, AlertTitle, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
    DialogContentText, DialogTitle, Snackbar, Stack, Typography,
} from '@mui/material';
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
import type { BonificoInfo, CheckoutResponse, Order, PaymentInfo } from '../biglietteria/types';
import PaymentPanel from '../components/biglietteria/PaymentPanel';
import ReservationCountdown from '../components/biglietteria/ReservationCountdown';
import OrderTicketCard from '../components/biglietteria/OrderTicketCard';
// --- add-on documenti ---
import BonificoPanel, { scadenzaBonifico } from '../documenti/BonificoPanel';
import FatturaSection from '../documenti/FatturaSection';
import LiberatorieSection from '../documenti/LiberatorieSection';
// --- fine add-on documenti ---
import WhatsAppConsenso from '../comunicazione/WhatsAppConsenso';
import AvvisiEvento from '../comunicazione/AvvisiEvento';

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
            <div className="gi-ordine">
                <Alert severity={notFound ? 'warning' : 'error'}
                    action={!notFound ? <Button color="inherit" onClick={reload} sx={{ minHeight: 44 }}>Riprova</Button> : undefined}>
                    <AlertTitle>{notFound ? 'Ordine non trovato' : 'Errore'}</AlertTitle>
                    {notFound
                        ? 'Questo ordine non esiste o appartiene a un altro account. Se hai più account, accedi con quello usato per l’acquisto.'
                        : loadProblem.message}
                </Alert>
                <Button component={RouterLink} to="/profile" sx={{ alignSelf: 'flex-start', minHeight: 44 }}>Vai ai miei biglietti</Button>
            </div>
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
    // Abbonamento Booking ELEFIX: prenotazione da pagare all'ingresso
    const booked = order.status === 'booked';
    const reservationOver = pending && !reservationOpen(order);
    const bonifico = order.payment_provider === 'bonifico';
    const initialPayment = initialFromState?.payment;

    return (
        <div className="gi-ordine">
            <Button component={RouterLink} to="/" sx={{ alignSelf: 'flex-start', minHeight: 44, ml: -1 }}>
                Torna all’evento
            </Button>

            <section className="gi-stub" aria-label="Riepilogo dell’ordine">
                <div className="gi-stub__main">
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
                        <Box>
                            <p className="gi-ordine__rif">Ordine {order.reference}</p>
                            <h1 className="gi-ordine__titolo" tabIndex={-1} ref={headingRef}>
                                {order.event.title}
                            </h1>
                            {order.event.start && <p className="gi-ordine__meta">{formatEventDateTime(order.event.start)}</p>}
                            {order.event.location && <p className="gi-ordine__meta">{order.event.location}</p>}
                        </Box>
                        <Chip label={st.label} color={st.color} />
                    </Stack>
                </div>
                <div className="gi-stub__tear" aria-hidden="true"></div>
                <Stack spacing={0.5} className="gi-stub__foot">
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
            </section>

            <Box aria-live="polite">
                <StatusMessage order={order} phase={phase} returnFailed={returnFailed} reservationOver={reservationOver}
                    onRefresh={() => startVerification()} />
            </Box>

            {pending && phase !== 'verifying' && !reservationOver && (
                <section className="gi-stub" aria-labelledby="pagamento-titolo">
                    <div className="gi-stub__main">
                        <h2 id="pagamento-titolo" className="gi-ordine__sezione-titolo">{bonifico ? 'Pagamento con bonifico' : 'Pagamento'}</h2>
                        {bonifico ? (
                            order.expires_at && <p className="gi-ordine__meta">Posti tenuti fino a {scadenzaBonifico(order.expires_at)}</p>
                        ) : (
                            <ReservationCountdown
                                expiresAt={order.local_expires_ms ?? order.expires_at}
                                totalMinutes={config?.reservation_minutes ?? 30}
                                onExpire={() => { setTimeout(reload, 3000); }}
                            />
                        )}
                    </div>
                    <div className="gi-stub__tear" aria-hidden="true"></div>
                    <Stack spacing={2} className="gi-stub__foot">
                        {bonifico ? (
                            <BonificoPanel
                                order={order}
                                initial={initialPayment?.flow === 'bonifico' ? initialPayment as BonificoInfo : null}
                                onNotPending={reload}
                            />
                        ) : (
                            <PaymentPanel
                                order={order}
                                initialPayment={initialPayment?.flow === 'bonifico' ? null : initialPayment as PaymentInfo | null | undefined}
                                onSubmitted={startVerification}
                                onNotPending={reload}
                            />
                        )}
                        <Button color="inherit" onClick={() => setCancelOpen(true)} sx={{ minHeight: 44, alignSelf: 'center' }}>
                            Annulla l’ordine e libera i posti
                        </Button>
                    </Stack>
                </section>
            )}

            {booked && (
                <Button color="inherit" onClick={() => setCancelOpen(true)} sx={{ minHeight: 44, alignSelf: 'center' }}>
                    Annulla la prenotazione e libera i posti
                </Button>
            )}
            {/* --- comunicazione --- consenso WhatsApp (solo con l'add-on) e avvisi dell'evento */}
            {(pending || validTickets.length > 0) && <WhatsAppConsenso origine="ordine" />}
            {validTickets.length > 0 && <AvvisiEvento eventoId={order.event.id} />}

            {validTickets.length > 0 && (
                <section aria-labelledby="biglietti-titolo">
                    <h2 id="biglietti-titolo" className="gi-ordine__sezione-titolo">I tuoi biglietti</h2>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        All’ingresso mostra il QR di ogni biglietto, dal telefono o stampato.
                    </Typography>
                    <Stack spacing={1.5}>
                        <Button
                            variant="contained" size="large" onClick={handlePdf} disabled={pdfBusy}
                            startIcon={pdfBusy ? <CircularProgress size={18} color="inherit" /> : <PictureAsPdfIcon />}
                            sx={{ minHeight: 52, fontWeight: 700 }}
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
                            sx={{ minHeight: 48 }}
                        >
                            Reinviami l’email con i biglietti
                        </Button>
                    </Stack>
                </section>
            )}

            {/* --- add-on documenti --- */}
            <LiberatorieSection order={order} />
            <FatturaSection order={order} />
            {/* --- fine add-on documenti --- */}

            {order.tickets.length > 0 && (
                <Stack spacing={2.5} component="section" aria-label="Elenco biglietti">
                    {order.tickets.map((t, i) => (
                        <OrderTicketCard key={t.id} ticket={t} index={i} currency={order.currency} />
                    ))}
                </Stack>
            )}

            <Dialog open={cancelOpen} onClose={() => !cancelBusy && setCancelOpen(false)} aria-labelledby="cancel-title">
                <DialogTitle id="cancel-title">{booked ? 'Annullare la prenotazione?' : 'Annullare l’ordine?'}</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        I posti prenotati verranno liberati e non ti sarà addebitato nulla. Potrai sempre fare un nuovo ordine, se ci sono ancora posti.
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ p: 2 }}>
                    <Button onClick={() => setCancelOpen(false)} disabled={cancelBusy} sx={{ minHeight: 44 }}>
                        {booked ? 'No, la tengo' : 'No, torna al pagamento'}
                    </Button>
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
        </div>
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
        <Button component={RouterLink} to="/" color="inherit" sx={{ minHeight: 44 }}>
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
        case 'booked':
            return (
                <Alert severity="success">
                    <AlertTitle>Prenotazione confermata</AlertTitle>
                    Paghi {formatCents(order.total_cents, order.currency)} all’ingresso: mostra il QR e paga lì.
                    Ti abbiamo mandato anche un’email a {order.buyer_email}.
                </Alert>
            );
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
            if (order.payment_provider === 'bonifico') {
                return (
                    <Alert severity="warning" action={eventLink}>
                        <AlertTitle>Prenotazione scaduta</AlertTitle>
                        Il bonifico non è arrivato in tempo e i posti sono stati liberati. Se l’hai già fatto non preoccuparti:
                        quando arriva emettiamo i biglietti se ci sono ancora posti, altrimenti te lo restituiamo.
                    </Alert>
                );
            }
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
                    Hai annullato questo ordine: i posti sono liberi. Nessun addebito.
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

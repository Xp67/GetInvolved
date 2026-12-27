import { useEffect, useMemo, useState } from 'react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Alert, Box, Button, CircularProgress, Stack, Typography, useTheme } from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { CLIENT_BASE_URL, ROUTER_BASENAME } from '@shared/env';
import { resumePayment } from '../../biglietteria/api';
import { toApiProblem, type ApiProblem } from '../../biglietteria/errors';
import { formatCents } from '../../biglietteria/format';
import type { Order, PaymentInfo } from '../../biglietteria/types';

// Una sola istanza di Stripe.js per chiave e account collegato.
const stripeCache = new Map<string, Promise<Stripe | null>>();
function getStripe(pk: string, account: string | null): Promise<Stripe | null> {
    const key = `${pk}|${account ?? ''}`;
    let p = stripeCache.get(key);
    if (!p) {
        p = loadStripe(pk, account ? { stripeAccount: account } : undefined);
        p.catch(() => stripeCache.delete(key));
        stripeCache.set(key, p);
    }
    return p;
}

/** Pagina d'ordine a cui Stripe riporta il cliente dopo un pagamento con redirect (3-D Secure, ecc.). */
export function orderReturnUrl(orderId: string): string {
    const base = CLIENT_BASE_URL || `${window.location.origin}${ROUTER_BASENAME}`;
    return `${base.replace(/\/+$/, '')}/ordini/${orderId}`;
}

interface Props {
    order: Order;
    /** `payment` della risposta del checkout, se c'è; altrimenti si chiede a orders/<id>/payment/. */
    initialPayment?: PaymentInfo | null;
    /** Stripe ha accettato i dati: ora si aspetta la conferma del server. */
    onSubmitted: () => void;
    /** L'ordine non è più in attesa (409 not_pending): ricaricarlo. */
    onNotPending: () => void;
}

export default function PaymentPanel({ order, initialPayment, onSubmitted, onNotPending }: Props) {
    const theme = useTheme();
    const [payment, setPayment] = useState<PaymentInfo | null>(initialPayment ?? null);
    const [problem, setProblem] = useState<ApiProblem | null>(null);
    const [loading, setLoading] = useState(!initialPayment);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (payment) return undefined;
        let alive = true;
        setLoading(true);
        setProblem(null);
        resumePayment(order.id)
            .then((res) => {
                if (!alive) return;
                if (!res.payment) onNotPending();
                else setPayment(res.payment as PaymentInfo);
            })
            .catch((err) => {
                if (!alive) return;
                const p = toApiProblem(err);
                if (p.code === 'not_pending') onNotPending();
                else setProblem(p);
            })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [order.id, payment, attempt, onNotPending]);

    const stripePromise = useMemo(
        () => (payment ? getStripe(payment.publishable_key, payment.connected_account_id) : null),
        [payment],
    );
    // Stripe.js bloccato (estensioni, rete aziendale) o non caricato.
    const [stripeFailed, setStripeFailed] = useState(false);
    useEffect(() => {
        if (!stripePromise) return undefined;
        let alive = true;
        setStripeFailed(false);
        stripePromise.then((s) => { if (alive && !s) setStripeFailed(true); }).catch(() => { if (alive) setStripeFailed(true); });
        return () => { alive = false; };
    }, [stripePromise]);

    if (loading) {
        return (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 3 }} role="status">
                <CircularProgress size={24} />
                <Typography>Preparo il pagamento sicuro…</Typography>
            </Box>
        );
    }
    if (stripeFailed) {
        return (
            <Alert severity="error" action={<Button color="inherit" onClick={() => window.location.reload()} sx={{ minHeight: 44 }}>Ricarica</Button>}>
                Il modulo di pagamento non si è caricato. Controlla la connessione o disattiva i blocchi pubblicità per questa pagina, poi ricarica.
                L’ordine resta prenotato fino alla scadenza.
            </Alert>
        );
    }
    if (problem || !payment || !stripePromise) {
        return (
            <Alert
                severity="error"
                action={<Button color="inherit" onClick={() => { setPayment(null); setAttempt((a) => a + 1); }} sx={{ minHeight: 44 }}>Riprova</Button>}
            >
                {problem?.message ?? 'Non riesco a preparare il pagamento.'}
            </Alert>
        );
    }

    return (
        <Elements
            stripe={stripePromise}
            options={{
                clientSecret: payment.client_secret,
                locale: 'it',
                appearance: {
                    theme: theme.palette.mode === 'dark' ? 'night' : 'stripe',
                    variables: { colorPrimary: theme.palette.primary.main, borderRadius: '8px' },
                },
            }}
            key={payment.client_secret}
        >
            <PaymentForm order={order} amountCents={payment.amount_cents} onSubmitted={onSubmitted} />
        </Elements>
    );
}

function PaymentForm({ order, amountCents, onSubmitted }: { order: Order; amountCents: number; onSubmitted: () => void }) {
    const stripe = useStripe();
    const elements = useElements();
    const [ready, setReady] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [loadError, setLoadError] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!stripe || !elements || submitting) return;
        setSubmitting(true);
        setError('');
        try {
            // I dati della carta restano dentro Stripe: qui passa solo l'esito.
            const result = await stripe.confirmPayment({
                elements,
                confirmParams: { return_url: orderReturnUrl(order.id) },
                redirect: 'if_required',
            });
            if (result.error) {
                setError(result.error.message || 'Pagamento non riuscito. Controlla i dati o prova un altro metodo.');
            } else {
                onSubmitted();
            }
        } catch {
            setError('Il pagamento non è partito per un problema di connessione. Riprova.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Box component="form" onSubmit={handleSubmit} noValidate aria-label="Pagamento">
            <Stack spacing={2}>
                {loadError && <Alert severity="error">{loadError}</Alert>}
                {!ready && !loadError && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 2 }} role="status">
                        <CircularProgress size={20} />
                        <Typography variant="body2">Carico il modulo di pagamento…</Typography>
                    </Box>
                )}
                <Box id="payment-element">
                    <PaymentElement
                        options={{ layout: 'tabs' }}
                        onReady={() => setReady(true)}
                        onLoadError={() => setLoadError('Il modulo di pagamento non si è caricato. Ricarica la pagina.')}
                    />
                </Box>
                {error && <Alert severity="error" role="alert">{error}</Alert>}
                <Button
                    type="submit"
                    variant="contained"
                    size="large"
                    disabled={!stripe || !elements || !ready || submitting}
                    startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : <LockOutlinedIcon />}
                    sx={{ minHeight: 52, fontWeight: 700, textTransform: 'none', fontSize: '1.05rem' }}
                >
                    {submitting ? 'Pagamento in corso…' : `Paga ${formatCents(amountCents, order.currency)}`}
                </Button>
                <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
                    Pagamento sicuro gestito da Stripe. I dati della carta non passano dai nostri server.
                </Typography>
            </Stack>
        </Box>
    );
}

// Pagamenti: collegamento dell'account Stripe dell'organizzatore tramite ELEFIX
// (Stripe Connect, guida ELEFIX sezione 8). ELEFIX non offre un link ospitato:
// l'onboarding si fa con i Connect Embedded Components di Stripe, che chiedono una
// "account session" al backend (`/api/biglietteria/organizer/payments/...`).
//
// Senza ELEFIX (sviluppo, broker giù) la pagina mostra lo stato e cosa funziona
// comunque (biglietti gratuiti, QR, scanner): niente vicoli ciechi.
// `?stripe_surface=` arriva dal relay ELEFIX (link nelle email di Stripe) e apre
// direttamente la gestione dell'account.

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, AlertTitle, Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import { BlockTitle, SectionHeader, StatusPill, toneOf } from '../components/panel';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import HourglassTopIcon from '@mui/icons-material/HourglassTop';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import {
    apiErrorMessage, createAccountSession, getPaymentsAlerts, getPaymentsStatus, startPaymentsConnect,
} from '../api';
import type { PaymentsStatus, StripeAlert } from '../types';

type Embedded = 'onboarding' | 'management' | null;

const STATE_VIEW: Record<PaymentsStatus['state'], { label: string; color: 'success' | 'warning' | 'default' | 'error'; icon: ReactElement }> = {
    connected: { label: 'Collegato', color: 'success', icon: <CheckCircleIcon /> },
    incomplete: { label: 'Da completare', color: 'warning', icon: <HourglassTopIcon /> },
    not_connected: { label: 'Non collegato', color: 'default', icon: <LinkOffIcon /> },
    unavailable: { label: 'Non disponibile', color: 'error', icon: <CloudOffIcon /> },
};

/** Monta un componente Stripe Connect incorporato nel contenitore. */
function StripeEmbedded({ kind, publishableKey, onExit, onError }: {
    kind: 'onboarding' | 'management'; publishableKey: string; onExit: () => void; onError: (msg: string) => void;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [loading, setLoading] = useState(true);
    useEffect(() => {
        let disposed = false;
        const container = ref.current;
        (async () => {
            try {
                // Versione "pure": lo script di Stripe si carica solo qui, non in tutto il pannello
                const { loadConnectAndInitialize } = await import('@stripe/connect-js/pure');
                const components = kind === 'onboarding' ? ['account_onboarding'] : ['account_management', 'notification_banner'];
                const instance = loadConnectAndInitialize({
                    publishableKey,
                    locale: 'it-IT',
                    fetchClientSecret: async () => (await createAccountSession(components)).client_secret,
                });
                if (disposed || !container) return;
                if (kind === 'onboarding') {
                    const el = instance.create('account-onboarding');
                    el.setOnExit(() => onExit());
                    container.appendChild(el);
                } else {
                    container.appendChild(instance.create('notification-banner'));
                    container.appendChild(instance.create('account-management'));
                }
                setLoading(false);
            } catch (e) {
                if (!disposed) onError(apiErrorMessage(e, 'Componenti Stripe non caricati. Riprova tra qualche minuto.'));
            }
        })();
        return () => {
            disposed = true;
            if (container) container.innerHTML = '';
        };
    }, [kind, publishableKey, onExit, onError]);
    return (
        <Box>
            {loading && <CircularProgress size={24} />}
            <Box ref={ref} data-testid={`stripe-${kind}`} />
        </Box>
    );
}

export default function PaymentsSection() {
    const [params] = useSearchParams();
    const surface = params.get('stripe_surface');
    const [status, setStatus] = useState<PaymentsStatus | null>(null);
    const [alerts, setAlerts] = useState<StripeAlert[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [embedded, setEmbedded] = useState<Embedded>(null);

    const load = useCallback(async () => {
        try {
            const s = await getPaymentsStatus();
            setStatus(s);
            setError('');
            if (s.available) {
                getPaymentsAlerts().then(a => setAlerts(a.results || [])).catch(() => setAlerts([]));
            }
            return s;
        } catch (e) {
            setError(apiErrorMessage(e, 'Stato dei pagamenti non disponibile.'));
            return null;
        }
    }, []);

    useEffect(() => {
        load().then(s => {
            // Dal link nelle email di Stripe: apre subito la parte giusta
            if (s && surface && s.state === 'connected' && !s.platform_account) setEmbedded('management');
            if (s && surface && s.state === 'incomplete') setEmbedded('onboarding');
        });
    }, [load, surface]);

    const start = async () => {
        setBusy(true);
        setError('');
        try {
            await startPaymentsConnect();
            await load();
            setEmbedded('onboarding');
        } catch (e) {
            setError(apiErrorMessage(e, 'Collegamento non avviato.'));
            // ELEFIX può aver creato l'account anche se la risposta non è arrivata:
            // ricaricando lo stato compare "Completa il collegamento"
            await load();
        } finally {
            setBusy(false);
        }
    };

    const onExit = useCallback(() => { setEmbedded(null); load(); }, [load]);
    const onEmbedError = useCallback((msg: string) => { setEmbedded(null); setError(msg); }, []);

    if (!status && !error) return <CircularProgress />;
    const view = status ? STATE_VIEW[status.state] : STATE_VIEW.unavailable;
    const due = status?.requirements ? [...status.requirements.past_due, ...status.requirements.currently_due] : [];

    return (
        <Box data-testid="payments-section">
            <SectionHeader title="Pagamenti"
                intro="I biglietti si pagano online con Stripe, tramite ELEFIX. Per incassare serve collegare il tuo account Stripe: l'incasso arriva direttamente a te." />

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

            {status && (
                <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3, maxWidth: 760 }}>
                    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1.5, flexWrap: 'wrap' }}>
                        <Box sx={{ display: 'inline-flex', color: 'text.secondary' }}>{view.icon}</Box>
                        <Box sx={{ flex: 1, '& > div': { mb: 0 } }}><BlockTitle>Account Stripe</BlockTitle></Box>
                        <StatusPill tone={toneOf(view.color)} label={view.label} testId="payments-state" />
                    </Stack>

                    {status.state === 'connected' && status.platform_account && (
                        <Typography data-testid="payments-platform">
                            Pagamenti attivi sull'account Stripe di ELEFIX: niente da collegare e nessuna commissione
                            sulle vendite. Incassi, bonifici e rimborsi si vedono nella dashboard Stripe di ELEFIX.
                        </Typography>
                    )}

                    {status.state === 'connected' && !status.platform_account && (
                        <>
                            <Typography sx={{ mb: 2 }}>
                                Pagamenti attivi{status.payouts_enabled ? ' e bonifici abilitati' : ', bonifici non ancora abilitati'}.
                            </Typography>
                            {embedded !== 'management' && <Button variant="outlined" onClick={() => setEmbedded('management')}>Gestisci l'account Stripe</Button>}
                        </>
                    )}

                    {status.state === 'incomplete' && (
                        <>
                            <Typography sx={{ mb: 1 }}>Il collegamento è iniziato ma Stripe chiede ancora dei dati prima di poter incassare.</Typography>
                            {due.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Dati mancanti: {due.length}</Typography>}
                            {embedded !== 'onboarding' && <Button variant="contained" onClick={() => setEmbedded('onboarding')} data-testid="payments-continue">Completa il collegamento</Button>}
                        </>
                    )}

                    {status.state === 'not_connected' && (
                        <>
                            <Typography sx={{ mb: 2 }}>Nessun account Stripe collegato: le vendite online non sono ancora attive.</Typography>
                            <Button variant="contained" onClick={start} disabled={busy} data-testid="payments-start">
                                {busy ? 'Avvio…' : 'Collega Stripe'}
                            </Button>
                        </>
                    )}

                    {status.state === 'unavailable' && (
                        <Alert severity="info" data-testid="payments-unavailable">
                            <AlertTitle>{status.reason === 'not_configured' ? 'Pagamenti online non configurati' : 'Servizio pagamenti non raggiungibile'}</AlertTitle>
                            {status.detail || 'Riprova tra qualche minuto.'} Intanto biglietti gratuiti, QR e scanner funzionano;
                            le vendite online partono quando l'account Stripe è collegato.
                            <Box sx={{ mt: 1 }}><Button size="small" onClick={() => load()}>Riprova</Button></Box>
                        </Alert>
                    )}
                </Paper>
            )}

            {alerts.length > 0 && (
                <Stack spacing={1} sx={{ mb: 3 }}>
                    {alerts.map(a => (
                        <Alert key={a.id} severity={a.severity === 'critical' ? 'error' : a.severity === 'warning' ? 'warning' : 'info'}
                            action={<Button color="inherit" size="small" onClick={() => setEmbedded(status?.state === 'connected' ? 'management' : 'onboarding')}>Risolvi</Button>}>
                            <AlertTitle>{a.title}</AlertTitle>
                            <span style={{ whiteSpace: 'pre-line' }}>{a.body}</span>
                        </Alert>
                    ))}
                </Stack>
            )}

            {embedded && status?.publishable_key && (
                <Paper sx={{ p: { xs: 1, sm: 3 } }}>
                    <StripeEmbedded kind={embedded} publishableKey={status.publishable_key} onExit={onExit} onError={onEmbedError} />
                    <Button sx={{ mt: 2 }} onClick={onExit}>Chiudi</Button>
                </Paper>
            )}
            {embedded && !status?.publishable_key && (
                <Alert severity="warning">Chiave pubblica Stripe mancante su questa installazione (STRIPE_PUBLISHABLE_KEY): i componenti Stripe non si possono caricare.</Alert>
            )}
        </Box>
    );
}

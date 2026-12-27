import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Grid, Paper, Stack, Typography } from '@mui/material';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumber';
import TicketCard from '../../components/TicketCard';
import { getMyOrders, getMyTickets } from '../../biglietteria/api';
import { reservationOpen } from '../../biglietteria/clock';
import { formatCents } from '../../biglietteria/format';
import { ticketStatusOf } from '../../biglietteria/labels';
import type { MyTicket, Order } from '../../biglietteria/types';

/** "I miei biglietti": GET /api/tickets/my/ (sezione 5.8) più gli ordini ancora da pagare. */
export default function MyTickets() {
    const [tickets, setTickets] = useState<MyTicket[]>([]);
    const [pendingOrders, setPendingOrders] = useState<Order[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);

    const load = useCallback(() => {
        setLoading(true);
        setError(false);
        Promise.all([
            getMyTickets(),
            // gli ordini servono solo per "da completare": se non rispondono, pazienza
            getMyOrders().catch(() => [] as Order[]),
        ])
            .then(([t, o]) => {
                setTickets(t);
                setPendingOrders(o.filter((x) => x.status === 'pending' && reservationOpen(x)));
            })
            .catch(() => setError(true))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => { load(); }, [load]);

    // Prima i biglietti validi, poi usati, poi rimborsati/annullati.
    const rank = { valid: 0, used: 1, refunded: 2, void: 3 } as const;
    const sorted = [...tickets].sort((a, b) => rank[ticketStatusOf(a)] - rank[ticketStatusOf(b)]);

    return (
        <Box>
            <Typography variant="h4" component="h1" fontWeight="bold" sx={{ mb: 3 }}>I miei biglietti</Typography>

            {pendingOrders.length > 0 && (
                <Stack spacing={1.5} sx={{ mb: 3 }}>
                    {pendingOrders.map((o) => (
                        <Alert key={o.id} severity="warning"
                            action={<Button component={RouterLink} to={`/ordini/${o.id}`} color="inherit" sx={{ minHeight: 44 }}>Completa</Button>}>
                            Ordine {o.reference} per {o.event.title} ({formatCents(o.total_cents, o.currency)}) in attesa di pagamento.
                        </Alert>
                    ))}
                </Stack>
            )}

            {loading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }} role="status" aria-label="Caricamento biglietti"><CircularProgress /></Box>
            ) : error ? (
                <Alert severity="error" action={<Button color="inherit" onClick={load} sx={{ minHeight: 44 }}>Riprova</Button>}>
                    Non riesco a caricare i tuoi biglietti. Controlla la connessione.
                </Alert>
            ) : sorted.length === 0 ? (
                <Paper variant="outlined" sx={{ textAlign: 'center', py: 8, px: 2, borderRadius: 3 }}>
                    <ConfirmationNumberIcon sx={{ fontSize: 64, color: 'text.disabled', mb: 2 }} aria-hidden />
                    <Typography variant="h6" color="text.secondary">Non hai ancora biglietti.</Typography>
                    <Button component={RouterLink} to="/" variant="contained" sx={{ mt: 2, minHeight: 44, textTransform: 'none' }}>Scopri gli eventi</Button>
                </Paper>
            ) : (
                <Grid container spacing={2}>
                    {sorted.map((ticket) => (
                        <Grid size={{ xs: 12, sm: 6, lg: 4 }} key={ticket.id}>
                            <TicketCard ticket={ticket} />
                        </Grid>
                    ))}
                </Grid>
            )}
        </Box>
    );
}

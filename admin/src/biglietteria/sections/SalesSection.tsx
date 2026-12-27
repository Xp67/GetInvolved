// Vendite (docs/API_BIGLIETTERIA.md 7.6): per fascia venduti, prenotati, incasso,
// ingressi; totali con titoli battuti, entrati senza titolo e pagamenti da rimborsare.
// Si aggiorna da sola ogni 30 secondi. Barre semplici e numeri grandi.

import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Chip, Grid, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import { apiErrorMessage, getEventStats } from '../api';
import type { CategoryStats, EventStats } from '../types';
import { BigNumber, EventScoped } from '../components/common';
import { formatEuro, formatTime } from '../format';

const REFRESH_MS = 30_000;

function pct(n: number, d: number) {
    return d > 0 ? Math.min(100, Math.round((n / d) * 100)) : 0;
}

function CategoryRow({ c }: { c: CategoryStats }) {
    const total = c.total_quantity || 0;
    return (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }} data-testid="sales-category">
            <Stack direction="row" alignItems="baseline" spacing={1} sx={{ flexWrap: 'wrap' }}>
                <Typography fontWeight="bold" sx={{ fontSize: 18 }}>{c.name}</Typography>
                <Typography color="text.secondary">{formatEuro(c.price_cents)}</Typography>
                {c.tier_group && <Chip size="small" label={`fasce: ${c.tier_group} #${c.sort_order}`} />}
                <Box sx={{ flex: 1 }} />
                <Typography sx={{ fontSize: 22, fontWeight: 800 }}>{c.sold}<Typography component="span" color="text.secondary"> / {total || '∞'}</Typography></Typography>
            </Stack>
            {/* Barra: venduti + prenotati sul totale */}
            <Box sx={{ position: 'relative', mt: 1 }}>
                <LinearProgress variant="buffer" value={pct(c.sold, total)} valueBuffer={pct(c.sold + c.reserved, total)}
                    sx={{ height: 14, borderRadius: 7, '& .MuiLinearProgress-dashed': { display: 'none' } }} />
            </Box>
            <Stack direction="row" spacing={2} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
                <Typography variant="body2">Prenotati <b>{c.reserved}</b></Typography>
                <Typography variant="body2">Rimasti <b>{c.remaining}</b></Typography>
                <Typography variant="body2">Incasso <b>{formatEuro(c.revenue_cents)}</b></Typography>
                <Typography variant="body2">Entrati <b>{c.checked_in}</b>{c.sold ? ` (${pct(c.checked_in, c.sold)}%)` : ''}</Typography>
                {(c.refunded > 0 || c.void > 0) && <Typography variant="body2" color="text.secondary">Rimborsati {c.refunded} · annullati {c.void}</Typography>}
            </Stack>
        </Paper>
    );
}

export function SalesView({ eventId }: { eventId: number }) {
    const [stats, setStats] = useState<EventStats | null>(null);
    const [error, setError] = useState('');
    const [updatedAt, setUpdatedAt] = useState('');

    const load = useCallback(async () => {
        try {
            setStats(await getEventStats(eventId));
            setError('');
            setUpdatedAt(new Date().toISOString());
        } catch (e) {
            setError(apiErrorMessage(e, 'Statistiche non disponibili.'));
        }
    }, [eventId]);

    useEffect(() => {
        load();
        const t = window.setInterval(load, REFRESH_MS);
        return () => window.clearInterval(t);
    }, [load]);

    if (!stats) return error ? <Alert severity="error">{error}</Alert> : <LinearProgress />;
    const t = stats.totals;
    const capacity = stats.event.legal_capacity;
    const issuesCents = stats.payment_issues.reduce((s, i) => s + i.amount_cents - i.refunded_cents, 0);

    return (
        <Box data-testid="sales-view">
            {error && <Alert severity="warning" sx={{ mb: 2 }}>{error} (dati delle {formatTime(updatedAt)})</Alert>}
            <Typography variant="caption" color="text.secondary">Aggiornato alle {formatTime(updatedAt)} · si aggiorna ogni 30 secondi</Typography>

            <Grid container spacing={2} sx={{ mt: 0.5, mb: 3 }}>
                <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Venduti" value={t.sold} hint={capacity ? `capienza ${capacity}, restano ${t.capacity_remaining ?? '—'}` : `${t.orders_paid} ordini pagati`} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Prenotati ora" value={t.reserved} hint="in attesa di pagamento" /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Incasso netto" value={formatEuro(t.net_cents)} hint={`lordo ${formatEuro(t.gross_cents)}, rimborsi ${formatEuro(t.refunded_cents)}`} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Entrati" value={t.checked_in} hint={`${t.not_checked_in} da entrare`} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Titoli battuti" value={t.fiscal_printed + t.fiscal_issued} hint={`${t.fiscal_to_print} da battere${t.fiscal_errors ? `, ${t.fiscal_errors} in errore` : ''}`} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                    <BigNumber label="Entrati senza titolo" value={t.checked_in_without_fiscal} color={t.checked_in_without_fiscal ? 'warning.main' : undefined} hint="a fine serata deve essere 0" />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                    <BigNumber label="Pagamenti da rimborsare" value={stats.payment_issues.length} color={stats.payment_issues.length ? 'error.main' : undefined}
                        hint={stats.payment_issues.length ? `${formatEuro(issuesCents)} · vedi "Ordini e rimborsi"` : 'nessuno'} />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Rimborsati / annullati" value={`${t.refunded_tickets} / ${t.void_tickets}`} hint="biglietti" /></Grid>
            </Grid>

            {capacity > 0 && (
                <Box sx={{ mb: 3 }}>
                    <Typography variant="body2" sx={{ mb: 0.5 }}>Capienza legale: {t.sold + t.reserved} su {capacity}</Typography>
                    <LinearProgress variant="determinate" value={pct(t.sold + t.reserved, capacity)} color={pct(t.sold + t.reserved, capacity) >= 95 ? 'error' : 'primary'} sx={{ height: 14, borderRadius: 7 }} />
                </Box>
            )}

            <Typography variant="h6" fontWeight="bold" sx={{ mb: 1 }}>Per fascia</Typography>
            <Stack spacing={1.5}>
                {[...stats.categories].sort((a, b) => (a.tier_group || '~').localeCompare(b.tier_group || '~') || a.sort_order - b.sort_order)
                    .map(c => <CategoryRow key={c.id} c={c} />)}
                {stats.categories.length === 0 && <Typography color="text.secondary">Nessuna fascia.</Typography>}
            </Stack>
        </Box>
    );
}

export default function SalesSection({ event }: { event?: { id: number; title?: string } | null }) {
    return (
        <EventScoped event={event} title="Vendite">
            {id => <SalesView eventId={id} />}
        </EventScoped>
    );
}

import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Button, Stack, Typography } from '@mui/material';
import { cancelOrder } from '../../biglietteria/api';
import { toApiProblem } from '../../biglietteria/errors';
import { UUID_RE } from '../../biglietteria/format';

/** Id degli ordini aperti da `409 too_many_pending` (`pending_orders`), solo UUID validi. */
export function pendingOrderIds(data: Record<string, unknown>): string[] {
    const raw = Array.isArray(data.pending_orders) ? data.pending_orders : [];
    return raw.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)).slice(0, 5);
}

interface Props {
    orderIds: string[];
    /** Chiamata quando non resta nessun ordine aperto (si può riprovare l'acquisto). */
    onAllClosed: () => void;
}

/** Ordini già in attesa di pagamento: completarne uno o annullarlo per liberare i posti. */
export default function PendingOrdersNotice({ orderIds, onAllClosed }: Props) {
    const [open, setOpen] = useState(orderIds);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');

    const cancel = async (id: string) => {
        setBusy(id);
        setError('');
        try {
            await cancelOrder(id);
        } catch (err) {
            const p = toApiProblem(err);
            // già pagato, scaduto o annullato: comunque non è più "aperto"
            if (p.code !== 'not_pending') { setError(p.message); setBusy(null); return; }
        }
        const left = open.filter((x) => x !== id);
        setOpen(left);
        setBusy(null);
        if (!left.length) onAllClosed();
    };

    if (!open.length) return null;
    return (
        <Stack spacing={1} sx={{ mt: 1.5 }} data-testid="pending-orders">
            {open.map((id, i) => (
                <Stack key={id} direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 140 }}>
                        Ordine in attesa {open.length > 1 ? i + 1 : ''}
                    </Typography>
                    <Button component={RouterLink} to={`/ordini/${id}`} variant="contained" size="small" sx={{ minHeight: 44 }}>
                        Completa il pagamento
                    </Button>
                    <Button color="inherit" size="small" onClick={() => cancel(id)} disabled={busy === id} sx={{ minHeight: 44 }}>
                        Annulla
                    </Button>
                </Stack>
            ))}
            {error && <Typography variant="body2" color="error">{error}</Typography>}
        </Stack>
    );
}

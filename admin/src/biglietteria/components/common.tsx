import { useState, type ReactNode } from 'react';
import {
    Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography,
} from '@mui/material';
import EventPicker from './EventPicker';

/** Sezione legata a un evento: dall'editor dell'evento arriva `event`, dalla dashboard si sceglie. */
export function EventScoped({ event, title, intro, children }: {
    event?: { id: number; title?: string } | null;
    title: string;
    intro?: ReactNode;
    children: (eventId: number) => ReactNode;
}) {
    const [picked, setPicked] = useState<number | null>(null);
    const eventId = event?.id ?? picked;
    return (
        <Box>
            <Typography variant="h5" fontWeight="bold" gutterBottom>{title}</Typography>
            {intro && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{intro}</Typography>}
            {!event && <EventPicker value={picked} onChange={setPicked} />}
            {eventId ? <Box key={eventId}>{children(eventId)}</Box> : null}
        </Box>
    );
}

/**
 * Conferma prima di un'azione che sposta soldi o annulla biglietti.
 * Con `withReason` chiede anche il motivo (facoltativo).
 */
export function ConfirmDialog({ open, title, children, confirmLabel, danger = true, withReason = false, busy = false, onConfirm, onClose }: {
    open: boolean;
    title: string;
    children: ReactNode;
    confirmLabel: string;
    danger?: boolean;
    withReason?: boolean;
    busy?: boolean;
    onConfirm: (reason: string) => void;
    onClose: () => void;
}) {
    const [reason, setReason] = useState('');
    return (
        <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs"
            TransitionProps={{ onExited: () => setReason('') }}>
            <DialogTitle>{title}</DialogTitle>
            <DialogContent>
                <Box sx={{ mb: withReason ? 2 : 0 }}>{children}</Box>
                {withReason && (
                    <TextField fullWidth label="Motivo (facoltativo)" value={reason} onChange={e => setReason(e.target.value)}
                        inputProps={{ maxLength: 200, 'data-testid': 'confirm-reason' }} />
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} disabled={busy}>Annulla</Button>
                <Button variant="contained" color={danger ? 'error' : 'primary'} disabled={busy} data-testid="confirm-ok"
                    onClick={() => onConfirm(reason.trim())} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>
                    {confirmLabel}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

/** Numero grande con etichetta, per vendite e contatori. */
export function BigNumber({ label, value, hint, color }: { label: string; value: ReactNode; hint?: ReactNode; color?: string }) {
    return (
        <Box sx={{ p: 2, borderRadius: 3, border: '1px solid', borderColor: 'divider', minWidth: 0, height: '100%' }}>
            <Typography variant="body2" color="text.secondary">{label}</Typography>
            <Typography sx={{ fontSize: { xs: 26, sm: 32 }, fontWeight: 800, lineHeight: 1.15, color }}>{value}</Typography>
            {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
        </Box>
    );
}

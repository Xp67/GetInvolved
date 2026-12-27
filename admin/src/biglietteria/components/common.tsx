import { useState, type ReactNode } from 'react';
import {
    Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography,
} from '@mui/material';
import EventPicker from './EventPicker';
import { SectionHeader, tabular } from './panel';

/** Sezione legata a un evento: dall'editor dell'evento arriva `event`, dalla dashboard si sceglie. */
export function EventScoped({ event, title, intro, actions, children }: {
    event?: { id: number; title?: string } | null;
    title: string;
    intro?: ReactNode;
    actions?: ReactNode;
    children: (eventId: number) => ReactNode;
}) {
    const [picked, setPicked] = useState<number | null>(null);
    const eventId = event?.id ?? picked;
    return (
        <Box>
            <SectionHeader title={title} intro={intro} actions={actions ?? (!event ? <EventPicker value={picked} onChange={setPicked} /> : undefined)} />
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
            TransitionProps={{ onExited: () => setReason('') }} aria-labelledby="gi-confirm-title">
            <DialogTitle id="gi-confirm-title" sx={{ fontSize: '1.25rem', fontWeight: 700 }}>{title}</DialogTitle>
            <DialogContent>
                <Box sx={{ mb: withReason ? 2 : 0 }}>{children}</Box>
                {withReason && (
                    <TextField fullWidth label="Motivo (facoltativo)" value={reason} onChange={e => setReason(e.target.value)}
                        inputProps={{ maxLength: 200, 'data-testid': 'confirm-reason' }} />
                )}
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap', '& > .MuiButton-root': { minHeight: 44 } }}>
                <Button onClick={onClose} disabled={busy} color="inherit">Annulla</Button>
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
        <Box sx={{ p: 2, borderRadius: '10px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', minWidth: 0, height: '100%' }}>
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>{label}</Typography>
            <Typography sx={{ ...tabular, fontSize: { xs: '1.5625rem', md: '1.953rem' }, fontWeight: 720, fontStretch: '108%', lineHeight: 1.15, mt: 0.5, color, overflowWrap: 'anywhere' }}>{value}</Typography>
            {hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, ...tabular }}>{hint}</Typography>}
        </Box>
    );
}

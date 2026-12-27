import { useEffect, useRef, useState } from 'react';
import { Alert, Box, LinearProgress, Typography } from '@mui/material';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import { formatCountdown } from '../../biglietteria/format';
import { useCountdown } from '../../biglietteria/hooks';

interface Props {
    /** ISO del server, oppure epoch ms locale già corretto (clock.ts): preferito. */
    expiresAt: string | number | null;
    totalMinutes?: number;
    onExpire?: () => void;
}

/** Conto alla rovescia della prenotazione dei posti. */
export default function ReservationCountdown({ expiresAt, totalMinutes = 30, onExpire }: Props) {
    const left = useCountdown(expiresAt);
    const fired = useRef(false);
    const [announcement, setAnnouncement] = useState('');
    const lastAnnounced = useRef<number | null>(null);

    useEffect(() => {
        if (left === null) return;
        if (left <= 0 && !fired.current) {
            fired.current = true;
            onExpire?.();
        }
        // Annunci per i lettori di schermo solo a 5 e 1 minuto, non ogni secondo.
        const minutes = Math.ceil(left / 60000);
        if ((minutes === 5 || minutes === 1) && lastAnnounced.current !== minutes) {
            lastAnnounced.current = minutes;
            setAnnouncement(minutes === 1 ? 'Resta un minuto per completare il pagamento.' : 'Restano 5 minuti per completare il pagamento.');
        }
    }, [left, onExpire]);

    if (left === null) return null;
    const expired = left <= 0;
    const urgent = left < 5 * 60 * 1000;
    const pct = Math.max(0, Math.min(100, (left / (totalMinutes * 60 * 1000)) * 100));

    return (
        <Alert
            severity={expired ? 'error' : urgent ? 'warning' : 'info'}
            icon={<TimerOutlinedIcon />}
            sx={{ position: 'relative', alignItems: 'center', '& .MuiAlert-message': { width: '100%' } }}
        >
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="body2">
                    {expired ? 'La prenotazione dei posti è scaduta.' : 'Posti prenotati per te ancora per'}
                </Typography>
                {!expired && (
                    <Typography
                        role="timer"
                        aria-live="off"
                        aria-label={`${Math.ceil(left / 60000)} minuti rimasti`}
                        variant="h6"
                        component="span"
                        sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}
                    >
                        {formatCountdown(left)}
                    </Typography>
                )}
            </Box>
            {!expired && <LinearProgress variant="determinate" value={pct} color={urgent ? 'warning' : 'info'} sx={{ mt: 1 }} aria-hidden />}
            <Box component="span" aria-live="polite" sx={visuallyHidden}>{announcement}</Box>
        </Alert>
    );
}

export const visuallyHidden = {
    position: 'absolute', width: '1px', height: '1px', p: 0, m: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
} as const;

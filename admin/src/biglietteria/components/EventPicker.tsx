// Scelta dell'evento per le sezioni della biglietteria nella dashboard.
// Eventi dell'utente (`/api/event/`, se può vederli) più quello in vetrina
// (`/api/vetrina/`): chi ha solo `tickets.scan` vede comunque la festa.

import { useEffect, useState } from 'react';
import { Box, CircularProgress, MenuItem, TextField, Typography } from '@mui/material';
import api from '../../api';

export interface EventOption {
    id: number;
    title: string;
    date?: string | null;
    status?: string;
    organizer?: number | null;
}

const STORAGE_KEY = 'gi-biglietteria-event';

export function useEventOptions() {
    const [events, setEvents] = useState<EventOption[]>([]);
    const [loading, setLoading] = useState(true);
    useEffect(() => {
        let cancelled = false;
        (async () => {
            const [own, showcase] = await Promise.allSettled([api.get('/api/event/'), api.get('/api/vetrina/')]);
            const byId = new Map<number, EventOption>();
            for (const r of [own, showcase]) {
                if (r.status !== 'fulfilled') continue;
                const d = r.value.data;
                const data = Array.isArray(d) ? d : d?.results || (d?.event ? [d.event] : []);
                for (const e of data) byId.set(e.id, { id: e.id, title: e.title, date: e.date, status: e.status, organizer: e.organizer });
            }
            const list = [...byId.values()].filter(e => e.status !== 'ARCHIVED')
                .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
            if (!cancelled) { setEvents(list); setLoading(false); }
        })();
        return () => { cancelled = true; };
    }, []);
    return { events, loading };
}

interface EventPickerProps {
    value: number | null;
    onChange: (id: number | null) => void;
}

/** Selettore con l'ultimo evento scelto ricordato sul dispositivo. */
export default function EventPicker({ value, onChange }: EventPickerProps) {
    const { events, loading } = useEventOptions();

    useEffect(() => {
        if (loading || value !== null) return;
        const saved = Number(localStorage.getItem(STORAGE_KEY) || 0);
        const pick = events.find(e => e.id === saved) || events.find(e => e.status === 'PUBLISHED') || events[0];
        if (pick) onChange(pick.id);
    }, [loading, events, value, onChange]);

    if (loading) return <Box sx={{ py: 2 }}><CircularProgress size={24} /></Box>;
    if (!events.length) return <Typography color="text.secondary" sx={{ py: 2 }}>Nessun evento disponibile.</Typography>;

    return (
        <TextField select label="Evento" value={value ?? ''} size="small" sx={{ minWidth: { xs: '100%', sm: 260 } }}
            onChange={e => {
                const id = Number(e.target.value) || null;
                if (id) localStorage.setItem(STORAGE_KEY, String(id));
                onChange(id);
            }}>
            {events.map(e => (
                <MenuItem key={e.id} value={e.id}>
                    {e.title}{e.date ? ` · ${new Date(e.date + 'T12:00:00').toLocaleDateString('it-IT')}` : ''}
                </MenuItem>
            ))}
        </TextField>
    );
}

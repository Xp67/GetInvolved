// Abbonamento Booking ELEFIX (guida §17) nella fascia di biglietti: "prenota ora,
// paga all'ingresso". Senza abbonamento il pagamento resta solo online (fallback):
// l'interruttore è spento e c'è il link per attivarlo; in grace un avviso ambra.
// Il cliente può nascondere la sezione dal portale (ui-flags `booking_subscription`):
// resta visibile solo se la fascia è già "all'ingresso", per poterla rimettere online.

import { useEffect, useState } from 'react';
import { Alert, Box, Card, CardContent, FormControlLabel, Link, Switch, Typography } from '@mui/material';
import api from '../api';
import { sezioneVisibile, useAddons } from './addons';

interface BookingStato {
    attivo: boolean;
    stato: 'active' | 'grace' | 'locked';
    grace_until: string;
    subscribe_url: string;
}

export default function BookingModeCard({ value, onChange }: { value: string; onChange: (mode: 'online' | 'door') => void }) {
    const { flags } = useAddons();
    const [stato, setStato] = useState<BookingStato | null>(null);

    useEffect(() => {
        let alive = true;
        api.get('/api/biglietteria/organizer/booking/').then((r: { data: BookingStato }) => alive && setStato(r.data)).catch(() => alive && setStato(null));
        return () => { alive = false; };
    }, []);

    const door = value === 'door';
    if (!door && !sezioneVisibile(flags, 'booking_subscription')) return null;
    const attivo = !!stato?.attivo;
    const graceUntil = stato?.grace_until ? new Date(stato.grace_until).toLocaleDateString('it-IT', { dateStyle: 'medium' }) : '';

    return (
        <Card variant="outlined" sx={{ mb: 3, borderRadius: 3 }} data-testid="booking-mode">
            <CardContent>
                <Typography variant="h6" fontWeight="bold" gutterBottom>Pagamento</Typography>
                <Typography variant="body2" color="text.secondary" gutterBottom>
                    Di norma i biglietti si pagano online. Con l'Abbonamento Booking di ELEFIX una fascia si può prenotare
                    e pagare all'ingresso: il biglietto col QR arriva subito, il posto è tenuto e allo scanner compare
                    l'importo da incassare.
                </Typography>
                <FormControlLabel
                    control={<Switch checked={door} disabled={!door && !attivo}
                        onChange={(e) => onChange(e.target.checked ? 'door' : 'online')} />}
                    label="Prenota ora, paga all'ingresso"
                />
                {stato?.stato === 'grace' && (
                    <Alert severity="warning" sx={{ mt: 1 }}>
                        Pagamento dell'abbonamento non riuscito{graceUntil ? `: hai tempo fino al ${graceUntil}` : ''}. Poi le fasce
                        "all'ingresso" tornano a pagamento online.{' '}
                        {stato.subscribe_url && <Link href={stato.subscribe_url} target="_blank" rel="noopener noreferrer">Aggiorna il pagamento</Link>}
                    </Alert>
                )}
                {stato && !attivo && (
                    <Alert severity={door ? 'error' : 'info'} sx={{ mt: 1 }}>
                        {door
                            ? "Abbonamento Booking non attivo: questa fascia ora si vende online. Puoi lasciarla così o riattivare l'abbonamento."
                            : "Serve l'Abbonamento Booking di ELEFIX."}{' '}
                        {stato.subscribe_url && <Link href={stato.subscribe_url} target="_blank" rel="noopener noreferrer">Attiva l'abbonamento</Link>}
                    </Alert>
                )}
                {!stato && <Box sx={{ minHeight: 4 }} />}
            </CardContent>
        </Card>
    );
}

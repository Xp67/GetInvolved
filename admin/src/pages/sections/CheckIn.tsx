// Sezione "Scanner ingresso": contatori (8.6) e apertura dello scanner a schermo
// intero (`/scanner/:eventId`), pensato per il telefono e capace di lavorare senza rete.
// Le API sono quelle nuove della biglietteria (docs/API_BIGLIETTERIA.md, sezione 8).

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Box, Button, Grid, Typography } from "@mui/material";
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import { EventScoped, BigNumber } from "../../biglietteria/components/common";
import { apiErrorMessage, getScannerStats } from "../../biglietteria/api";
import type { ScannerStats } from "../../biglietteria/types";

function ScannerLauncher({ eventId }: { eventId: number }) {
    const navigate = useNavigate();
    const [stats, setStats] = useState<ScannerStats | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        let alive = true;
        const load = () => getScannerStats(eventId)
            .then((s: ScannerStats) => { if (alive) { setStats(s); setError(''); } })
            .catch((e: unknown) => { if (alive) setError(apiErrorMessage(e, 'Contatori non disponibili.')); });
        load();
        const t = window.setInterval(load, 30_000);
        return () => { alive = false; window.clearInterval(t); };
    }, [eventId]);

    return (
        <Box>
            <Button variant="contained" color="secondary" size="large" startIcon={<QrCodeScannerIcon />}
                onClick={() => navigate(`/scanner/${eventId}`)} data-testid="open-scanner"
                sx={{ py: 2, px: 4, fontSize: 18, borderRadius: 3, mb: 3, width: { xs: '100%', sm: 'auto' } }}>
                Apri lo scanner
            </Button>
            {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}
            {stats && (
                <Grid container spacing={2} sx={{ mb: 3 }}>
                    <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Entrati" value={stats.checked_in} hint={`su ${stats.sold} venduti`} /></Grid>
                    <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Da entrare" value={stats.not_checked_in} /></Grid>
                    <Grid size={{ xs: 6, md: 3 }}><BigNumber label="Titoli battuti" value={stats.fiscal_printed} hint={`${stats.fiscal_to_print} da battere`} /></Grid>
                    <Grid size={{ xs: 6, md: 3 }}>
                        <BigNumber label="Entrati senza titolo" value={stats.checked_in_without_fiscal}
                            color={stats.checked_in_without_fiscal > 0 ? 'warning.main' : undefined}
                            hint="a fine serata deve essere 0" />
                    </Grid>
                </Grid>
            )}
            <Typography variant="body2" color="text.secondary" component="div">
                <ul style={{ paddingLeft: 18, margin: 0 }}>
                    <li>Apri lo scanner sul telefono con la rete: scarica l'elenco dei biglietti e lo tiene sul telefono.</li>
                    <li>Se la rete cade continua a funzionare sulla copia locale e manda gli ingressi appena la rete torna; i casi dubbi (stesso QR entrato da due telefoni) compaiono in "Avvisi".</li>
                    <li>Con il registratore di cassa: scansione, verde, scontrino, poi "Titolo battuto".</li>
                    <li>La fotocamera richiede HTTPS. Chi ha il telefono scarico si trova con "Cerca".</li>
                </ul>
            </Typography>
        </Box>
    );
}

export default function CheckIn({ event }: { event?: { id: number; title?: string } | null }) {
    return (
        <EventScoped event={event} title="Scanner ingresso">
            {id => <ScannerLauncher eventId={id} />}
        </EventScoped>
    );
}

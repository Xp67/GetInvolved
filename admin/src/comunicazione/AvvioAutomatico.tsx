// Profilo del pannello, solo dentro l'app per Windows: "Apri l'app all'accensione del PC".
import { useEffect, useState } from 'react';
import { Alert, FormControlLabel, Paper, Switch, Typography } from '@mui/material';
import { avvioAutomaticoDisponibile, impostaAvvioAutomatico, leggiAvvioAutomatico } from '@shared/elefixApp/avvioAutomatico';

export default function AvvioAutomatico() {
    const [stato, setStato] = useState<boolean | null>(null);
    const [errore, setErrore] = useState('');
    const [disponibile, setDisponibile] = useState(false);

    useEffect(() => {
        const ok = avvioAutomaticoDisponibile();
        setDisponibile(ok);
        if (ok) void leggiAvvioAutomatico().then(setStato);
    }, []);

    if (!disponibile) return null;
    const cambia = async (attivo: boolean) => {
        setErrore('');
        try {
            setStato(await impostaAvvioAutomatico(attivo));
        } catch (e) {
            setErrore(e instanceof Error ? e.message : 'Non è stato possibile cambiare l\'avvio automatico.');
            setStato(await leggiAvvioAutomatico());
        }
    };
    return (
        <Paper sx={{ p: 2, mb: 3 }} data-testid="avvio-automatico">
            <FormControlLabel control={<Switch checked={!!stato} onChange={(e) => void cambia(e.target.checked)} />}
                label="Apri l'app all'accensione di questo PC" />
            <Typography variant="body2" color="text.secondary">
                Comodo per la cassa e lo scanner all'ingresso. Vale solo per questo computer; disinstallando l'app conviene spegnerlo prima.
            </Typography>
            {errore && <Alert severity="error" sx={{ mt: 1 }}>{errore}</Alert>}
        </Paper>
    );
}

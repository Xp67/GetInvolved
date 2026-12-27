import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { resumePayment } from '../biglietteria/api';
import { toApiProblem } from '../biglietteria/errors';
import { formatCents } from '../biglietteria/format';
import type { BonificoInfo, Order } from '../biglietteria/types';

/** IBAN in gruppi di 4, come lo stampa la banca. */
export const ibanLeggibile = (iban: string) => iban.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();

export function scadenzaBonifico(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

interface Props {
    order: Order;
    initial?: BonificoInfo | null;
    onNotPending: () => void;
}

/** Istruzioni per pagare un ordine con bonifico: IBAN, importo, causale e scadenza. */
export default function BonificoPanel({ order, initial, onNotPending }: Props) {
    const [info, setInfo] = useState<BonificoInfo | null>(initial ?? null);
    const [problem, setProblem] = useState('');
    const [copiato, setCopiato] = useState('');

    useEffect(() => {
        if (info) return;
        let alive = true;
        resumePayment(order.id)
            .then((r) => { if (alive && r.payment && r.payment.flow === 'bonifico') setInfo(r.payment as BonificoInfo); })
            .catch((err) => {
                if (!alive) return;
                const p = toApiProblem(err);
                if (p.code === 'not_pending') onNotPending();
                else setProblem(p.message || 'Non riesco a caricare i dati del bonifico. Riprova.');
            });
        return () => { alive = false; };
    }, [info, order.id, onNotPending]);

    const copia = async (etichetta: string, testo: string) => {
        try {
            await navigator.clipboard.writeText(testo);
            setCopiato(etichetta);
            setTimeout(() => setCopiato(''), 2500);
        } catch {
            setCopiato('');
        }
    };

    if (problem) return <Alert severity="error">{problem}</Alert>;
    if (!info) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}><CircularProgress size={24} aria-label="Carico i dati del bonifico" /></Box>;

    const righe: [string, string, boolean][] = [
        ['Intestato a', info.intestatario, false],
        ['IBAN', ibanLeggibile(info.iban), true],
        ...(info.banca ? [['Banca', info.banca, false] as [string, string, boolean]] : []),
        ['Importo', formatCents(info.amount_cents, info.currency), false],
        ['Causale', info.causale, true],
    ];
    return (
        <Stack spacing={2} data-testid="bonifico-panel">
            <Typography>
                Fai un bonifico con questi dati entro <strong>{scadenzaBonifico(info.expires_at)}</strong>.
                Fino ad allora i posti sono tuoi.
            </Typography>
            <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1.5 }}>
                {righe.map(([label, valore, copiabile]) => (
                    <Box key={label} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, justifyContent: 'space-between' }}>
                        <Box>
                            <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
                            <Typography component="dd" sx={{ m: 0, fontWeight: 700, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word' }}>
                                {valore}
                            </Typography>
                        </Box>
                        {copiabile && (
                            <Button size="small" startIcon={<ContentCopyIcon />} sx={{ minHeight: 44 }}
                                onClick={() => copia(label, label === 'IBAN' ? info.iban : valore)}>
                                {copiato === label ? 'Copiato' : `Copia ${label === 'IBAN' ? 'l’IBAN' : 'la causale'}`}
                            </Button>
                        )}
                    </Box>
                ))}
            </Box>
            <Alert severity="info">
                Scrivi la causale così com’è: è il modo in cui riconosciamo il tuo bonifico. Appena arriva, i biglietti
                compaiono qui e ti mandiamo un’email a {order.buyer_email}. Di solito ci vuole un giorno lavorativo.
            </Alert>
        </Stack>
    );
}

import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import { toApiProblem } from '../biglietteria/errors';
import type { Order } from '../biglietteria/types';
import FatturaForm from './FatturaForm';
import { getFattura, salvaFattura, scaricaCortesia, urlFatturaPdf, type RichiestaFattura } from './api';
import {
    STATO_FATTURA, erroriDalServer, fatturaVuota, haErrori, normalizzaFattura, validaFattura, type DatiFattura,
    type ErroriFattura,
} from './fattura';

const FATTURABILE = ['pending', 'paid', 'partially_refunded'];
const MODIFICABILE = ['richiesta', 'scartata'];

/** Fattura dell'ordine: si chiede o si corregge dalla pagina d'ordine; documento di cortesia sempre scaricabile. */
export default function FatturaSection({ order }: { order: Order }) {
    const [richiesta, setRichiesta] = useState<RichiestaFattura | null>(null);
    const [caricata, setCaricata] = useState(false);
    const [aperto, setAperto] = useState(false);
    const [dati, setDati] = useState<DatiFattura>(() => fatturaVuota());
    const [errori, setErrori] = useState<ErroriFattura>({});
    const [busy, setBusy] = useState(false);
    const [messaggio, setMessaggio] = useState<{ testo: string; tipo: 'success' | 'error' } | null>(null);

    useEffect(() => {
        let alive = true;
        getFattura(order.id)
            .then((r) => { if (alive) { setRichiesta(r); setCaricata(true); } })
            .catch(() => { if (alive) setCaricata(false); });
        return () => { alive = false; };
    }, [order.id]);

    if (!caricata || (!richiesta && !FATTURABILE.includes(order.status))) return null;

    const apri = () => {
        setDati(richiesta ? { ...fatturaVuota(), ...pick(richiesta) } : fatturaVuota());
        setErrori({});
        setAperto(true);
    };

    const salva = async () => {
        const e = validaFattura(dati);
        setErrori(e);
        if (haErrori(e)) { document.getElementById(`fattura-ordine-${Object.keys(e)[0]}`)?.focus(); return; }
        setBusy(true);
        setMessaggio(null);
        try {
            setRichiesta(await salvaFattura(order.id, normalizzaFattura(dati)));
            setAperto(false);
            setMessaggio({ testo: 'Richiesta salvata: la fattura arriva nel tuo cassetto fiscale.', tipo: 'success' });
        } catch (err) {
            const p = toApiProblem(err);
            const server = erroriDalServer(p.data);
            if (haErrori(server)) setErrori(server);
            else setMessaggio({ testo: p.message, tipo: 'error' });
        } finally {
            setBusy(false);
        }
    };

    const cortesia = async () => {
        try {
            await scaricaCortesia(order.id, order.reference);
        } catch {
            setMessaggio({ testo: 'Non riesco a scaricare il documento. Riprova.', tipo: 'error' });
        }
    };

    const fatturaPdf = async () => {
        // Finestra aperta subito (click dell'utente), indirizzo dopo: Safari blocca le finestre aperte dopo un await
        const w = window.open('', '_blank');
        try {
            const url = await urlFatturaPdf(order.id);
            if (w) w.location.href = url; else window.location.href = url;
        } catch {
            w?.close();
            setMessaggio({ testo: 'PDF della fattura non disponibile: scarica il documento di cortesia.', tipo: 'error' });
        }
    };

    const stato = richiesta ? STATO_FATTURA[richiesta.stato] ?? { label: richiesta.stato_label, color: 'default' as const } : null;
    return (
        <section className="gi-stub" aria-labelledby="fattura-titolo" data-testid="fattura-section">
            <div className="gi-stub__main">
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <h2 id="fattura-titolo" className="gi-ordine__sezione-titolo">Fattura</h2>
                    {stato && <Chip label={stato.label} color={stato.color} size="small" />}
                </Stack>
                {richiesta ? (
                    <Typography variant="body2" color="text.secondary">
                        Intestata a {richiesta.denominazione}
                        {richiesta.partita_iva ? `, P.IVA ${richiesta.partita_iva}` : richiesta.codice_fiscale ? `, C.F. ${richiesta.codice_fiscale}` : ''}
                        {richiesta.numero ? `. Numero ${richiesta.numero}.` : '.'}
                    </Typography>
                ) : (
                    <Typography variant="body2" color="text.secondary">
                        Ti serve la fattura, per esempio per la tua azienda? Chiedila qui.
                    </Typography>
                )}
            </div>
            <div className="gi-stub__tear" aria-hidden="true"></div>
            <Stack spacing={2} className="gi-stub__foot">
                {richiesta?.stato === 'scartata' && (
                    <Alert severity="error">Il Sistema di Interscambio ha rifiutato i dati della fattura: controllali e salva di nuovo.</Alert>
                )}
                {messaggio && <Alert severity={messaggio.tipo} onClose={() => setMessaggio(null)}>{messaggio.testo}</Alert>}
                {aperto ? (
                    <>
                        <FatturaForm idPrefix="fattura-ordine" value={dati} errors={errori} onChange={(next, campo) => {
                            setDati(next);
                            if (errori[campo]) setErrori((e) => { const n = { ...e }; delete n[campo]; return n; });
                        }} />
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                            <Button variant="contained" onClick={salva} disabled={busy} sx={{ minHeight: 48 }}
                                startIcon={busy ? <CircularProgress size={18} color="inherit" /> : undefined}>
                                {richiesta ? 'Salva i dati' : 'Chiedi la fattura'}
                            </Button>
                            <Button onClick={() => setAperto(false)} disabled={busy} sx={{ minHeight: 48 }}>Annulla</Button>
                        </Stack>
                    </>
                ) : (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
                        {(!richiesta || MODIFICABILE.includes(richiesta.stato)) && (
                            <Button variant={richiesta ? 'outlined' : 'contained'} onClick={apri} sx={{ minHeight: 48 }}>
                                {richiesta ? 'Correggi i dati' : 'Chiedi la fattura'}
                            </Button>
                        )}
                        {richiesta?.pdf_disponibile && (
                            <Button variant="contained" startIcon={<ReceiptLongIcon />} onClick={fatturaPdf} sx={{ minHeight: 48 }}>
                                Scarica la fattura (PDF)
                            </Button>
                        )}
                        {richiesta && order.paid_at && (
                            <Button variant="outlined" startIcon={<ReceiptLongIcon />} onClick={cortesia} sx={{ minHeight: 48 }}>
                                Scarica il documento di cortesia
                            </Button>
                        )}
                    </Box>
                )}
                {richiesta && (
                    <Typography variant="body2" color="text.secondary">
                        Il documento di cortesia è un riepilogo, non vale ai fini fiscali: la fattura vera è quella
                        elettronica, nel cassetto fiscale dell’Agenzia delle Entrate.
                    </Typography>
                )}
            </Stack>
        </section>
    );
}

function pick(r: RichiestaFattura): DatiFattura {
    const { tipo, denominazione, partita_iva, codice_fiscale, codice_destinatario, pec, indirizzo, cap, comune, provincia, nazione } = r;
    return { tipo, denominazione, partita_iva, codice_fiscale, codice_destinatario, pec, indirizzo, cap, comune, provincia, nazione };
}

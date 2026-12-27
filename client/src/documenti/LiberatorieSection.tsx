import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField,
    Typography,
} from '@mui/material';
import DrawIcon from '@mui/icons-material/Draw';
import { toApiProblem } from '../biglietteria/errors';
import type { Order, OrderTicket } from '../biglietteria/types';
import {
    aggiornaLiberatoria, caricaFirmata, getLiberatorie, preparaLiberatoria, scaricaDaFirmare, scaricaFirmata,
    type DatiFirma, type Liberatoria, type LiberatorieBiglietto, type TipoLiberatoria,
} from './api';

const STATO: Record<Liberatoria['stato'], { label: string; color: 'default' | 'success' | 'warning' | 'error' | 'info' }> = {
    da_firmare: { label: 'Da firmare', color: 'warning' },
    inviata: { label: 'In firma online', color: 'info' },
    caricata: { label: 'In verifica', color: 'info' },
    firmata: { label: 'Firmata', color: 'success' },
    rifiutata: { label: 'Da rifare', color: 'error' },
};

/** Nome e cognome dal nome sul biglietto: la prima parola è il nome, il resto il cognome. */
export function dividiNome(completo: string): { nome: string; cognome: string } {
    const parti = completo.trim().split(/\s+/).filter(Boolean);
    return { nome: parti[0] ?? '', cognome: parti.slice(1).join(' ') };
}

type Riga = { ticket: OrderTicket; dati: LiberatorieBiglietto };

/** Liberatorie dei biglietti dell'ordine (foto e video, consenso per i minori). Nascosta se l'evento non ne chiede. */
export default function LiberatorieSection({ order }: { order: Order }) {
    const [righe, setRighe] = useState<Riga[]>([]);
    const validi = order.tickets.filter((t) => t.status === 'valid' || t.status === 'used');
    const codici = validi.map((t) => t.ticket_code).join(',');

    const carica = useCallback(async () => {
        const out: Riga[] = [];
        for (const t of validi) {
            const dati = await getLiberatorie(t.ticket_code);
            if (dati && dati.richieste.length) out.push({ ticket: t, dati });
        }
        setRighe(out);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [codici]);

    useEffect(() => { carica(); }, [carica]);

    if (!righe.length) return null;
    return (
        <section aria-labelledby="liberatorie-titolo" data-testid="liberatorie-section">
            <h2 id="liberatorie-titolo" className="gi-ordine__sezione-titolo">Liberatorie</h2>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Alla festa si fanno foto e video, anche per il contest dei travestimenti: ogni titolare firma la sua liberatoria.
                {righe[0].dati.firma_online ? ' Si firma online con un codice che arriva per email.' : ' Scarica il PDF, firmalo e carica la foto o la scansione.'}
            </Typography>
            <Stack spacing={2}>
                {righe.map((r) => <BigliettoLiberatorie key={r.ticket.ticket_code} riga={r} order={order} onChange={carica} />)}
            </Stack>
        </section>
    );
}

function BigliettoLiberatorie({ riga, order, onChange }: { riga: Riga; order: Order; onChange: () => void }) {
    const { ticket, dati } = riga;
    const [modulo, setModulo] = useState<TipoLiberatoria | null>(null);
    const [avviso, setAvviso] = useState<{ testo: string; tipo: 'info' | 'error' | 'success' } | null>(null);
    const [busy, setBusy] = useState('');

    const esegui = async (chiave: string, fn: () => Promise<unknown>, ok?: string) => {
        setBusy(chiave);
        setAvviso(null);
        try {
            await fn();
            if (ok) setAvviso({ testo: ok, tipo: 'success' });
            onChange();
        } catch (err) {
            setAvviso({ testo: toApiProblem(err).message || 'Operazione non riuscita. Riprova.', tipo: 'error' });
        } finally {
            setBusy('');
        }
    };

    return (
        <Box className="gi-stub" data-testid={`liberatorie-${ticket.ticket_code}`}>
            <div className="gi-stub__main">
                <Typography fontWeight={700}>{ticket.holder_name}</Typography>
                <Typography variant="body2" color="text.secondary">{ticket.category_name}</Typography>
            </div>
            <div className="gi-stub__tear" aria-hidden="true"></div>
            <Stack spacing={1.5} className="gi-stub__foot">
                {avviso && <Alert severity={avviso.tipo} onClose={() => setAvviso(null)}>{avviso.testo}</Alert>}
                {dati.richieste.map((req) => {
                    const lib = req.liberatoria;
                    const st = lib ? STATO[lib.stato] : null;
                    return (
                        <Box key={req.tipo} sx={{ display: 'grid', gap: 1 }}>
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, justifyContent: 'space-between' }}>
                                <Typography>{req.titolo}{!req.obbligatoria && ' (solo se il titolare è minorenne)'}</Typography>
                                {st && <Chip size="small" label={st.label} color={st.color} />}
                            </Box>
                            {lib?.stato === 'rifiutata' && lib.nota_verifica && <Alert severity="warning">{lib.nota_verifica}</Alert>}
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                                {(!lib || lib.stato === 'rifiutata' || (lib.stato === 'da_firmare' && dati.firma_online)) && (
                                    <Button variant={req.obbligatoria ? 'contained' : 'outlined'} startIcon={<DrawIcon />}
                                        onClick={() => setModulo(req.tipo)} sx={{ minHeight: 44 }}>
                                        {lib ? 'Rifai la liberatoria' : 'Compila e firma'}
                                    </Button>
                                )}
                                {lib?.stato === 'inviata' && lib.signer_url && (
                                    <>
                                        <Button variant="contained" href={lib.signer_url} target="_blank" rel="noopener" sx={{ minHeight: 44 }}>
                                            Firma online
                                        </Button>
                                        <Button disabled={busy === `agg-${lib.id}`} sx={{ minHeight: 44 }}
                                            onClick={() => esegui(`agg-${lib.id}`, () => aggiornaLiberatoria(lib))}>
                                            Ho firmato: aggiorna
                                        </Button>
                                    </>
                                )}
                                {lib && (lib.stato === 'da_firmare' || lib.stato === 'rifiutata') && (
                                    <>
                                        <Button variant="outlined" sx={{ minHeight: 44 }} onClick={() => esegui(`pdf-${lib.id}`, () => scaricaDaFirmare(lib))}>
                                            Scarica il PDF da firmare
                                        </Button>
                                        <Button variant="outlined" component="label" sx={{ minHeight: 44 }} disabled={busy === `up-${lib.id}`}>
                                            Carica la copia firmata
                                            <input type="file" accept="application/pdf,image/jpeg,image/png" hidden
                                                onChange={(e) => {
                                                    const file = e.target.files?.[0];
                                                    e.target.value = '';
                                                    if (file) {
                                                        esegui(`up-${lib.id}`, () => caricaFirmata(lib, file),
                                                            'Copia caricata: la controlliamo noi, non serve altro.');
                                                    }
                                                }} />
                                        </Button>
                                    </>
                                )}
                                {lib?.ha_firmato && (
                                    <Button sx={{ minHeight: 44 }} onClick={() => esegui(`dl-${lib.id}`, () => scaricaFirmata(lib))}>
                                        Scarica la copia firmata
                                    </Button>
                                )}
                            </Box>
                        </Box>
                    );
                })}
            </Stack>
            {modulo && (
                <ModuloFirma tipo={modulo} ticket={ticket} order={order} onClose={() => setModulo(null)}
                    onDone={(lib, testo) => {
                        setModulo(null);
                        if (lib.signer_url) window.open(lib.signer_url, '_blank', 'noopener');
                        setAvviso(testo ? { testo, tipo: 'info' } : lib.metodo === 'manuale'
                            ? { testo: 'Scarica il PDF, firmalo e carica qui la foto o la scansione.', tipo: 'info' } : null);
                        onChange();
                    }} />
            )}
        </Box>
    );
}

function ModuloFirma({ tipo, ticket, order, onClose, onDone }: {
    tipo: TipoLiberatoria; ticket: OrderTicket; order: Order; onClose: () => void; onDone: (lib: Liberatoria, avviso: string) => void;
}) {
    const minore = tipo === 'minori';
    const [dati, setDati] = useState<DatiFirma>(() => ({
        ...(minore ? { nome: '', cognome: '' } : dividiNome(ticket.holder_name)),
        email: order.buyer_email, telefono: '', codice_fiscale: '',
        minore_nome: minore ? ticket.holder_name : '', minore_data_nascita: null,
    }));
    const [errori, setErrori] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const set = (k: keyof DatiFirma) => (e: { target: { value: string } }) => setDati((d) => ({ ...d, [k]: e.target.value }));

    const invia = async () => {
        setBusy(true);
        setErrori({});
        try {
            const r = await preparaLiberatoria(ticket.ticket_code, tipo, { ...dati, minore_data_nascita: dati.minore_data_nascita || null });
            onDone(r.liberatoria, r.avviso);
        } catch (err) {
            const p = toApiProblem(err);
            const e: Record<string, string> = {};
            for (const [k, v] of Object.entries(p.data ?? {})) if (Array.isArray(v) && typeof v[0] === 'string') e[k] = v[0];
            setErrori(Object.keys(e).length ? e : { generale: p.message });
        } finally {
            setBusy(false);
        }
    };

    const campo = (k: keyof DatiFirma, label: string, extra: Record<string, unknown> = {}) => (
        <TextField label={label} value={(dati[k] as string) ?? ''} onChange={set(k)} error={!!errori[k]} helperText={errori[k]}
            fullWidth {...extra} />
    );
    return (
        <Dialog open onClose={() => !busy && onClose()} aria-labelledby="firma-titolo" fullWidth maxWidth="sm">
            <DialogTitle id="firma-titolo">{minore ? 'Consenso del genitore' : 'Liberatoria foto e video'}</DialogTitle>
            <DialogContent>
                <Stack spacing={2} sx={{ pt: 1 }}>
                    <Typography variant="body2" color="text.secondary">
                        {minore ? 'Firma un genitore o chi ne fa le veci. ' : 'Firma il titolare del biglietto. '}
                        Prima di firmare puoi leggere tutto il testo nel PDF.
                    </Typography>
                    {errori.generale && <Alert severity="error">{errori.generale}</Alert>}
                    {minore && campo('minore_nome', 'Nome e cognome del minore')}
                    {minore && campo('minore_data_nascita', 'Data di nascita del minore', { type: 'date', slotProps: { inputLabel: { shrink: true } } })}
                    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                        {campo('nome', minore ? 'Nome del genitore' : 'Nome')}
                        {campo('cognome', minore ? 'Cognome del genitore' : 'Cognome')}
                    </Box>
                    {campo('email', 'Email per il codice di firma', { type: 'email' })}
                    {campo('telefono', 'Cellulare (facoltativo)', { type: 'tel' })}
                    {campo('codice_fiscale', 'Codice fiscale (facoltativo)', { slotProps: { htmlInput: { maxLength: 16 } } })}
                </Stack>
            </DialogContent>
            <DialogActions sx={{ p: 2 }}>
                <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>Annulla</Button>
                <Button variant="contained" onClick={invia} disabled={busy} sx={{ minHeight: 44 }}
                    startIcon={busy ? <CircularProgress size={18} color="inherit" /> : undefined}>
                    Prepara il documento
                </Button>
            </DialogActions>
        </Dialog>
    );
}

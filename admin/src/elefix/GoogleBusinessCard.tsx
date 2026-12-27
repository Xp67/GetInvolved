// Google Business Profile (add-on ELEFIX, guida §21): collegamento con l'OAuth bridge
// di ELEFIX, scheda pubblica dell'organizzatore (nome, descrizione, telefono, sito)
// sincronizzata con Google e risposte alle recensioni.
// Fallback del §21: senza add-on, o se il cliente l'ha nascosta dal portale, la scheda
// non compare (le recensioni si gestiscono su Google).

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Alert, Box, Button, CircularProgress, MenuItem, Paper, Rating, Stack, TextField, Typography,
} from '@mui/material';
import GoogleIcon from '@mui/icons-material/Google';
import { BlockTitle, StatusPill } from '../biglietteria/components/panel';
import { apiErrorMessage } from '../biglietteria/api';
import { gbpApi } from './api';
import type { GbpRecensione, GbpSede, GbpStato } from './types';

const VERIFICA: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
    VERIFIED: { label: 'Verificata', tone: 'ok' },
    UNVERIFIED: { label: 'Non verificata', tone: 'warn' },
    SUSPENDED: { label: 'Sospesa', tone: 'danger' },
    UNKNOWN: { label: 'Verifica sconosciuta', tone: 'neutral' },
};

const GRUPPI: Record<string, string> = { profilo: 'nome e descrizione', contatti: 'telefono e sito' };

function Recensione({ r, onChange }: { r: GbpRecensione; onChange: (r: GbpRecensione) => void }) {
    const [testo, setTesto] = useState('');
    const [aperta, setAperta] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const invia = async (cancella = false) => {
        setBusy(true);
        setError('');
        try {
            onChange(cancella ? await gbpApi.cancellaRisposta(r.id) : await gbpApi.rispondi(r.id, testo));
            setAperta(false);
            setTesto('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Risposta non inviata.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Box sx={{ py: 1.5, borderTop: '1px solid', borderColor: 'divider' }} data-testid={`recensione-${r.id}`}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography sx={{ fontWeight: 600 }}>{r.autore || 'Utente Google'}</Typography>
                {r.voto && <Rating value={r.voto} readOnly size="small" aria-label={`${r.voto} stelle su 5`} />}
                {r.creata_at && (
                    <Typography variant="caption" color="text.secondary">
                        {new Date(r.creata_at).toLocaleDateString('it-IT', { dateStyle: 'medium' })}
                    </Typography>
                )}
            </Box>
            {r.testo && <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-line' }}>{r.testo}</Typography>}
            {r.risposta ? (
                <Box sx={{ mt: 1, pl: 1.5, borderLeft: '3px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary">La tua risposta</Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>{r.risposta}</Typography>
                    <Button size="small" color="inherit" disabled={busy} onClick={() => invia(true)}>Cancella risposta</Button>
                </Box>
            ) : aperta ? (
                <Stack spacing={1} sx={{ mt: 1 }}>
                    <TextField label="Risposta" multiline minRows={2} value={testo} onChange={(e) => setTesto(e.target.value)}
                        inputProps={{ maxLength: 4096 }} />
                    <Box sx={{ display: 'flex', gap: 1 }}>
                        <Button variant="contained" disabled={busy || !testo.trim()} onClick={() => invia()}>Pubblica su Google</Button>
                        <Button onClick={() => setAperta(false)} disabled={busy}>Annulla</Button>
                    </Box>
                </Stack>
            ) : (
                <Button size="small" sx={{ mt: 0.5 }} onClick={() => setAperta(true)}>Rispondi</Button>
            )}
            {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
        </Box>
    );
}

export default function GoogleBusinessCard() {
    const [params] = useSearchParams();
    const [stato, setStato] = useState<GbpStato | null>(null);
    const [sedi, setSedi] = useState<GbpSede[] | null>(null);
    const [scelta, setScelta] = useState('');
    const [form, setForm] = useState({ nome: '', descrizione: '', telefono: '', sito: '' });
    const [recensioni, setRecensioni] = useState<GbpRecensione[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [info, setInfo] = useState('');

    const applica = useCallback((s: GbpStato) => {
        setStato(s);
        setForm({ nome: s.scheda.nome, descrizione: s.scheda.descrizione, telefono: s.scheda.telefono, sito: s.scheda.sito });
        if (s.collegato && s.sede?.location_id) gbpApi.recensioni().then(setRecensioni).catch(() => setRecensioni([]));
    }, []);

    useEffect(() => {
        gbpApi.stato().then(applica).catch(() => setStato(null));
        // Ritorno dal consenso Google passando da ELEFIX (?status=ok|error&reason=)
        if (params.get('google') === 'collegato') {
            if (params.get('status') === 'error') setError(`Collegamento a Google non riuscito (${params.get('reason') || 'errore'}).`);
            else if (params.get('status') === 'ok') setInfo('Account Google collegato.');
        }
    }, [applica, params]);

    useEffect(() => {
        if (stato?.collegato && !stato.sede?.location_id && sedi === null) {
            gbpApi.sedi().then((l) => { setSedi(l); if (l.length === 1) setScelta(l[0].location_id); })
                .catch((e) => { setSedi([]); setError(apiErrorMessage(e, 'Schede Google non lette.')); });
        }
    }, [stato, sedi]);

    // Fallback §21: niente add-on o sezione nascosta dal portale → nessuna scheda
    if (!stato || !stato.attivo || !stato.visibile) return null;

    const run = async (fn: () => Promise<GbpStato>, ok: (s: GbpStato) => string) => {
        setBusy(true);
        setError('');
        setInfo('');
        try {
            const s = await fn();
            applica(s);
            setInfo(ok(s));
        } catch (e) {
            setError(apiErrorMessage(e, 'Operazione non riuscita.'));
            const s = (e as { response?: { data?: GbpStato } })?.response?.data;
            if (s && 'scheda' in s) applica(s);
        } finally {
            setBusy(false);
        }
    };

    const conn = stato.sede;
    const verifica = VERIFICA[conn?.verificata || 'UNKNOWN'] ?? VERIFICA.UNKNOWN;
    const conflitto = stato.scheda.ultimo_conflitto;

    return (
        <Box component="section" sx={{ mb: 3 }} aria-label="Google Business Profile">
            <BlockTitle actions={conn?.location_id ? (
                <Button size="small" onClick={() => run(gbpApi.sincronizza, () => 'Dati aggiornati da Google.')} disabled={busy}>
                    Aggiorna da Google
                </Button>
            ) : undefined}>Google Business Profile</BlockTitle>
            <Paper variant="outlined" sx={{ p: 2 }}>
                {info && <Alert severity="success" sx={{ mb: 2 }}>{info}</Alert>}
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                {stato.in_sospeso && (
                    <Alert severity="warning" sx={{ mb: 2 }}>
                        Pagamento dell'add-on in sospeso: aggiornalo dal <a href={stato.link_portale} target="_blank" rel="noopener noreferrer">portale ELEFIX</a>.
                    </Alert>
                )}

                {!stato.collegato && (
                    <Stack spacing={1.5} alignItems="flex-start">
                        <Typography variant="body2">
                            Collega l'account Google che gestisce la scheda dell'organizzatore: da qui aggiorni nome,
                            descrizione e contatti e rispondi alle recensioni. Il consenso passa da ELEFIX.
                        </Typography>
                        <Button variant="contained" startIcon={<GoogleIcon />} disabled={!stato.connect_url}
                            onClick={() => { window.location.href = stato.connect_url; }}>
                            Connetti con Google
                        </Button>
                    </Stack>
                )}

                {stato.collegato && !conn?.location_id && (
                    <Stack spacing={1.5}>
                        <Typography variant="body2">Scegli la scheda Google da collegare a questo sito.</Typography>
                        {sedi === null ? <CircularProgress size={20} /> : sedi.length === 0 ? (
                            <Typography variant="body2" color="text.secondary">Nessuna scheda trovata per questo account Google.</Typography>
                        ) : (
                            <TextField select label="Scheda Google" value={scelta} onChange={(e) => setScelta(e.target.value)}>
                                {sedi.map((s) => (
                                    <MenuItem key={s.location_id} value={s.location_id}>
                                        {s.titolo}{s.indirizzo ? ` · ${s.indirizzo}` : ''}
                                    </MenuItem>
                                ))}
                            </TextField>
                        )}
                        <Box>
                            <Button variant="contained" disabled={busy || !scelta} onClick={() => {
                                const s = sedi?.find((x) => x.location_id === scelta);
                                if (s) run(() => gbpApi.scegliSede(s), () => 'Scheda collegata e letta da Google.');
                            }}>Usa questa scheda</Button>
                        </Box>
                    </Stack>
                )}

                {conn?.location_id && (
                    <Stack spacing={2}>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                            <Typography sx={{ fontWeight: 700 }}>{conn.titolo || conn.location_id}</Typography>
                            <StatusPill label={verifica.label} tone={verifica.tone} testId="gbp-verifica" />
                            {conn.ultimo_pull && (
                                <Typography variant="caption" color="text.secondary">
                                    Letta da Google il {new Date(conn.ultimo_pull).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })}
                                </Typography>
                            )}
                        </Box>
                        {conn.errore && <Alert severity="warning">{conn.errore}</Alert>}
                        {conn.verificata !== 'VERIFIED' && (
                            <Alert severity="info">
                                Google accetta modifiche solo sulle schede verificate: finché non lo è, le modifiche restano qui e partono dopo la verifica.
                            </Alert>
                        )}
                        {conflitto && (
                            <Alert severity="info">
                                Su Google erano cambiati anche {Object.keys(conflitto.gruppi).map((g) => GRUPPI[g] || g).join(' e ')}:
                                vale la versione di Google. Quella del pannello era: {Object.values(conflitto.gruppi)
                                    .flatMap((v) => Object.values(v)).filter(Boolean).join(' · ') || '(vuota)'}.
                            </Alert>
                        )}
                        <Box component="form" onSubmit={(e) => { e.preventDefault(); run(() => gbpApi.salvaScheda(form), (s) =>
                            s.esito?.in_pausa || (s.esito?.spinti?.length ? 'Salvato e inviato a Google.' : 'Salvato.')); }}
                            sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
                            <TextField label="Nome" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })}
                                inputProps={{ maxLength: 100 }} />
                            <TextField label="Telefono" value={form.telefono} onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                                inputProps={{ maxLength: 30 }} />
                            <TextField label="Descrizione" multiline minRows={3} value={form.descrizione}
                                onChange={(e) => setForm({ ...form, descrizione: e.target.value })}
                                inputProps={{ maxLength: 750 }} helperText={`${form.descrizione.length}/750`} sx={{ gridColumn: { md: '1 / -1' } }} />
                            <TextField label="Sito" type="url" value={form.sito} onChange={(e) => setForm({ ...form, sito: e.target.value })}
                                sx={{ gridColumn: { md: '1 / -1' } }} />
                            <Box sx={{ gridColumn: { md: '1 / -1' } }}>
                                <Button type="submit" variant="contained" disabled={busy}>Salva la scheda</Button>
                            </Box>
                        </Box>

                        <Box>
                            <Typography sx={{ fontWeight: 700 }}>
                                Recensioni{stato.recensioni.media !== null ? ` · ${stato.recensioni.media.toString().replace('.', ',')} su 5` : ''}
                                {' '}({stato.recensioni.totale}, {stato.recensioni.senza_risposta} senza risposta)
                            </Typography>
                            {recensioni.length === 0 && (
                                <Typography variant="body2" color="text.secondary">Nessuna recensione letta da Google.</Typography>
                            )}
                            {recensioni.map((r) => (
                                <Recensione key={r.id} r={r} onChange={(nuova) => setRecensioni((l) => l.map((x) => (x.id === nuova.id ? nuova : x)))} />
                            ))}
                        </Box>
                    </Stack>
                )}

                {stato.collegato && (
                    <Box sx={{ mt: 2 }}>
                        <Button color="inherit" size="small" disabled={busy}
                            onClick={() => run(gbpApi.scollega, () => 'Account Google scollegato. Scheda e recensioni restano qui.')}>
                            Scollega Google
                        </Button>
                    </Box>
                )}
            </Paper>
        </Box>
    );
}

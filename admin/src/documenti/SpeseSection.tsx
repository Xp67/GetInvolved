// Spese dell'evento (add-on AI, guida ELEFIX §30, modalità assistiva): ogni spesa con
// la foto dello scontrino. Con l'add-on l'importo si legge dalla foto e si propone; lo
// staff lo controlla e lo conferma. Senza add-on tutto uguale, importo scritto a mano.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Snackbar,
    Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import EventPicker from '../biglietteria/components/EventPicker';
import { BigNumber, ConfirmDialog } from '../biglietteria/components/common';
import { BlockTitle, DataTable, FilterBar, KpiGrid, RowCard, SectionHeader, StatusPill } from '../biglietteria/components/panel';
import {
    analizzaScontrino, apiErrorMessage, creaSpesa, eliminaSpesa, fotoSpesaUrl, getRiepilogoSpese, listSpese, modificaSpesa, openBlob,
} from './api';
import { centsToInput, euroToCents, formatDate, formatEuro } from './helpers';
import { CATEGORIE_SPESA, type RiepilogoSpese, type Spesa, type SpeseAddon } from './types';

export default function SpeseSection() {
    const [eventId, setEventId] = useState<number | null>(null);
    const [spese, setSpese] = useState<Spesa[]>([]);
    const [addon, setAddon] = useState<SpeseAddon | null>(null);
    const [riepilogo, setRiepilogo] = useState<RiepilogoSpese | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [snack, setSnack] = useState('');
    const [form, setForm] = useState<Spesa | 'nuova' | null>(null);
    const [elimina, setElimina] = useState<Spesa | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        if (!eventId) return;
        setLoading(true);
        try {
            const [l, r] = await Promise.all([listSpese(eventId), getRiepilogoSpese(eventId)]);
            setSpese(l.spese);
            setAddon(l.addon);
            setRiepilogo(r);
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Spese non disponibili.'));
        } finally {
            setLoading(false);
        }
    }, [eventId]);
    useEffect(() => { load(); }, [load]);

    const conferma = async () => {
        if (!elimina) return;
        setBusy(true);
        try { await eliminaSpesa(elimina.id); setElimina(null); setSnack('Spesa eliminata.'); load(); }
        catch (e) { setSnack(apiErrorMessage(e)); } finally { setBusy(false); }
    };
    const foto = (s: Spesa) => openBlob(fotoSpesaUrl(s.id)).catch(e => setSnack(apiErrorMessage(e, 'Foto non disponibile.')));
    const azioni = (s: Spesa) => (
        <>
            {s.ha_foto && <Button size="small" onClick={() => foto(s)}>Scontrino</Button>}
            <Button size="small" onClick={() => setForm(s)}>Modifica</Button>
            <Button size="small" color="error" onClick={() => setElimina(s)}>Elimina</Button>
        </>
    );
    const ai = (s: Spesa) => s.letta_da_ai ? (
        <StatusPill tone="info" label={s.importo_proposto_cents !== null && s.importo_proposto_cents !== s.importo_cents
            ? `Letto dallo scontrino: ${formatEuro(s.importo_proposto_cents, s.valuta)}` : 'Letto dallo scontrino'} />
    ) : null;

    return (
        <Box data-testid="spese-section">
            <SectionHeader title="Spese dell'evento" intro="Quanto è costata la festa, scontrino per scontrino, accanto a quanto ha incassato."
                actions={eventId ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => setForm('nuova')}>Aggiungi spesa</Button> : undefined} />
            <FilterBar><EventPicker value={eventId} onChange={setEventId} /></FilterBar>
            {addon && !addon.ai_attiva && (
                <Alert severity="info" sx={{ mb: 2 }} data-testid="spese-fallback"
                    action={addon.subscribe_url ? <Button color="inherit" href={addon.subscribe_url} target="_blank" rel="noopener">Attiva la lettura</Button> : undefined}>
                    Lettura automatica degli scontrini non attiva: scrivi l'importo a mano.
                </Alert>
            )}
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {riepilogo && (
                <KpiGrid>
                    <BigNumber label="Incassi netti" value={formatEuro(riepilogo.incassi_netti_cents)} hint="Biglietti pagati meno i rimborsi" />
                    <BigNumber label="Spese" value={formatEuro(riepilogo.spese_cents)} hint={`${riepilogo.numero_spese} ${riepilogo.numero_spese === 1 ? 'spesa' : 'spese'}`} />
                    <BigNumber label="Margine" value={<span data-testid="margine">{formatEuro(riepilogo.margine_cents)}</span>}
                        color={riepilogo.margine_cents < 0 ? '#b3302f' : undefined} />
                </KpiGrid>
            )}
            {riepilogo && riepilogo.per_categoria.length > 0 && (
                <Paper sx={{ p: 2, mb: 3, maxWidth: 520 }}>
                    <BlockTitle>Per voce</BlockTitle>
                    {riepilogo.per_categoria.map(c => (
                        <Box key={c.categoria} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.25 }}>
                            <Typography variant="body2">{c.label}</Typography>
                            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatEuro(c.importo_cents)}</Typography>
                        </Box>
                    ))}
                </Paper>
            )}
            <DataTable<Spesa>
                rows={spese} loading={loading} rowKey={s => s.id} rowTestId="spesa-row" empty="Nessuna spesa registrata."
                columns={[
                    { key: 'data', label: 'Data', nowrap: true, render: s => formatDate(s.data || s.creata_il) },
                    { key: 'desc', label: 'Spesa', render: s => <>{s.descrizione}<Typography variant="caption" display="block" color="text.secondary">{s.categoria_label}{s.esercente ? ` · ${s.esercente}` : ''}</Typography></> },
                    { key: 'ai', label: '', render: ai },
                    { key: 'imp', label: 'Importo', numeric: true, render: s => formatEuro(s.importo_cents, s.valuta) },
                    { key: 'az', label: '', align: 'right', render: s => <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }}>{azioni(s)}</Box> },
                ]}
                card={s => <RowCard title={s.descrizione} status={ai(s)}
                    lines={[`${s.categoria_label}${s.esercente ? ` · ${s.esercente}` : ''}`, formatDate(s.data || s.creata_il)]}
                    aside={formatEuro(s.importo_cents, s.valuta)} action={azioni(s)} />}
            />
            {form && eventId && <SpesaDialog eventId={eventId} spesa={form === 'nuova' ? null : form} aiAttiva={!!addon?.ai_attiva}
                onClose={() => setForm(null)} onSaved={(m) => { setForm(null); setSnack(m); load(); }} />}
            <ConfirmDialog open={!!elimina} busy={busy} title="Eliminare la spesa?" confirmLabel="Elimina" onClose={() => setElimina(null)} onConfirm={conferma}>
                {elimina && `${elimina.descrizione}, ${formatEuro(elimina.importo_cents, elimina.valuta)}. Anche la foto dello scontrino viene cancellata.`}
            </ConfirmDialog>
            <Snackbar open={!!snack} autoHideDuration={5000} onClose={() => setSnack('')} message={snack} />
        </Box>
    );
}

function SpesaDialog({ eventId, spesa, aiAttiva, onClose, onSaved }: {
    eventId: number; spesa: Spesa | null; aiAttiva: boolean; onClose: () => void; onSaved: (msg: string) => void;
}) {
    const [descrizione, setDescrizione] = useState(spesa?.descrizione ?? '');
    const [categoria, setCategoria] = useState(spesa?.categoria ?? 'altro');
    const [importo, setImporto] = useState(centsToInput(spesa?.importo_cents));
    const [data, setData] = useState(spesa?.data ?? '');
    const [esercente, setEsercente] = useState(spesa?.esercente ?? '');
    const [file, setFile] = useState<File | null>(null);
    const [proposta, setProposta] = useState('');
    const [lettura, setLettura] = useState<'' | 'in_corso' | 'ok' | 'errore'>('');
    const [letturaMsg, setLetturaMsg] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const cents = euroToCents(importo);

    const scegliFoto = async (f: File | null) => {
        setFile(f);
        setProposta('');
        setLettura('');
        if (!f || !aiAttiva) return;
        setLettura('in_corso');
        try {
            const r = await analizzaScontrino(f);
            setImporto(centsToInput(r.importo_cents));
            if (r.esercente && !esercente) setEsercente(r.esercente);
            if (r.data && !data) setData(r.data);
            setProposta(r.proposta);
            setLettura('ok');
        } catch (e) {
            setLettura('errore');
            setLetturaMsg(apiErrorMessage(e, 'Non riesco a leggere lo scontrino: inserisci l\'importo a mano.'));
        }
    };

    const save = async () => {
        if (!cents || !descrizione.trim()) return;
        setBusy(true);
        setError('');
        try {
            if (spesa) {
                await modificaSpesa(spesa.id, { descrizione: descrizione.trim(), categoria, importo_cents: cents, data: data || null, esercente });
                onSaved('Spesa aggiornata.');
            } else {
                await creaSpesa({ evento: eventId, descrizione: descrizione.trim(), categoria, importo_cents: cents, data: data || undefined,
                    esercente, foto: file, proposta: proposta || undefined });
                onSaved('Spesa aggiunta.');
            }
        } catch (e) {
            setError(apiErrorMessage(e, 'Spesa non salvata.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="spesa-title">
            <DialogTitle id="spesa-title" sx={{ fontWeight: 700 }}>{spesa ? 'Modifica la spesa' : 'Aggiungi spesa'}</DialogTitle>
            <DialogContent>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                <Stack spacing={2} sx={{ pt: 1 }}>
                    {!spesa && (
                        <Box>
                            <Button component="label" variant="outlined" startIcon={<PhotoCameraIcon />} sx={{ minHeight: 44 }}>
                                {file ? 'Cambia foto' : 'Foto dello scontrino'}
                                <input hidden type="file" accept="image/*" capture="environment" data-testid="foto-input"
                                    onChange={e => scegliFoto(e.target.files?.[0] ?? null)} />
                            </Button>
                            {file && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{file.name}</Typography>}
                            {lettura === 'in_corso' && <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                                <CircularProgress size={16} /><Typography variant="body2">Leggo l'importo dallo scontrino…</Typography></Stack>}
                            {lettura === 'ok' && <Alert severity="warning" sx={{ mt: 1 }} data-testid="lettura-ok">Importo letto dallo scontrino: controllalo.</Alert>}
                            {lettura === 'errore' && <Alert severity="info" sx={{ mt: 1 }}>{letturaMsg}</Alert>}
                        </Box>
                    )}
                    <TextField label="Descrizione" value={descrizione} onChange={e => setDescrizione(e.target.value)} inputProps={{ maxLength: 200 }} required />
                    <TextField select label="Voce" value={categoria} onChange={e => setCategoria(e.target.value)}>
                        {CATEGORIE_SPESA.map(c => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
                    </TextField>
                    <TextField label="Importo (€)" value={importo} onChange={e => setImporto(e.target.value)} required
                        error={!!importo && cents === null} helperText={!!importo && cents === null ? 'Scrivi un importo, es. 23,40' : undefined}
                        inputProps={{ inputMode: 'decimal', 'data-testid': 'importo' }} />
                    <TextField label="Data" type="date" value={data} onChange={e => setData(e.target.value)} InputLabelProps={{ shrink: true }} />
                    <TextField label="Negozio o fornitore" value={esercente} onChange={e => setEsercente(e.target.value)} inputProps={{ maxLength: 120 }} />
                </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
                <Button onClick={onClose} disabled={busy} color="inherit">Annulla</Button>
                <Button variant="contained" onClick={save} disabled={busy || !cents || !descrizione.trim() || lettura === 'in_corso'}>
                    {spesa ? 'Salva' : 'Aggiungi spesa'}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

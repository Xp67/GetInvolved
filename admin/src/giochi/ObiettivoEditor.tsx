// Crea o modifica un obiettivo di comunità dell'evento, con i suoi traguardi
// (dialog, a tutto schermo sul telefono). Logica del modulo in obiettivi.ts.

import { useMemo, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid,
    IconButton, MenuItem, Stack, Switch, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { BlockTitle, tabular } from '../biglietteria/components/panel';
import { creaObiettivo, salvaObiettivo } from './api';
import {
    METRICHE, TITOLO_MAX, aggiungiTraguardo, cambiaTraguardo, messaggioErrore, moduloDa, moduloVuoto, payloadDa,
    togliTraguardo, validaObiettivo, type GiocoEvento, type Metrica, type ObiettivoApi, type ObiettivoForm,
} from './obiettivi';

export default function ObiettivoEditor({ eventoId, dataEvento, giochi, obiettivo, onClose }: {
    eventoId: number;
    dataEvento?: string | null;
    giochi: GiocoEvento[];
    /** null = nuovo obiettivo. */
    obiettivo: ObiettivoApi | null;
    onClose: (salvato: ObiettivoApi | null) => void;
}) {
    const theme = useTheme();
    const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
    const [form, setForm] = useState<ObiettivoForm>(() => (obiettivo ? moduloDa(obiettivo) : moduloVuoto(dataEvento)));
    const [touched, setTouched] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const errors = useMemo(() => validaObiettivo(form), [form]);
    const valid = Object.keys(errors).length === 0;
    const set = <K extends keyof ObiettivoForm>(key: K, value: ObiettivoForm[K]) => setForm((f) => ({ ...f, [key]: value }));
    const err = (key: keyof typeof errors) => (touched ? errors[key] : undefined);

    const save = async () => {
        setTouched(true);
        if (!valid) return;
        setSaving(true);
        setError('');
        try {
            const dati = payloadDa(form);
            onClose(obiettivo ? await salvaObiettivo(obiettivo.id, dati) : await creaObiettivo(eventoId, dati));
        } catch (e) {
            setError(messaggioErrore(e, 'Obiettivo non salvato.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open onClose={() => !saving && onClose(null)} fullScreen={fullScreen} maxWidth="md" fullWidth aria-labelledby="obiettivo-titolo">
            <DialogTitle id="obiettivo-titolo" sx={{ fontSize: '1.25rem', fontWeight: 700 }}>
                {obiettivo ? "Modifica l'obiettivo" : 'Nuovo obiettivo di comunità'}
            </DialogTitle>
            <DialogContent dividers>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                <Grid container spacing={2}>
                    <Grid size={{ xs: 12, md: 7 }}>
                        <Stack spacing={2}>
                            <TextField label="Titolo" required value={form.titolo} onChange={(e) => set('titolo', e.target.value)}
                                error={!!err('titolo')} helperText={err('titolo') ?? 'Per esempio "Il cesto della comunità".'}
                                inputProps={{ maxLength: TITOLO_MAX }} autoFocus={!obiettivo} />
                            <TextField label="Descrizione (facoltativa)" multiline minRows={2} value={form.descrizione}
                                onChange={(e) => set('descrizione', e.target.value)} />
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                                <TextField select label="Cosa conta" value={form.metrica} sx={{ flex: 1.3 }}
                                    onChange={(e) => set('metrica', e.target.value as Metrica)}>
                                    {METRICHE.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                                </TextField>
                                <TextField label="Soglia" required value={form.soglia} sx={{ flex: 1, ...tabular }}
                                    onChange={(e) => set('soglia', e.target.value.replace(/\D/g, ''))}
                                    error={!!err('soglia')} helperText={err('soglia') ?? ' '} inputProps={{ inputMode: 'numeric' }} />
                            </Stack>
                            <TextField select label="Giochi" value={form.gioco} onChange={(e) => set('gioco', e.target.value)}
                                helperText="Un obiettivo di tutti i giochi somma le partite di ogni gioco dell'evento.">
                                <MenuItem value="">Tutti i giochi dell'evento</MenuItem>
                                {giochi.map((g) => <MenuItem key={g.id} value={String(g.id)}>{g.nome}</MenuItem>)}
                            </TextField>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                                <TextField label="Inizio" type="datetime-local" required value={form.inizio} sx={{ flex: 1, ...tabular }}
                                    onChange={(e) => set('inizio', e.target.value)} error={!!err('inizio')} helperText={err('inizio') ?? ' '}
                                    slotProps={{ inputLabel: { shrink: true } }} />
                                <TextField label="Fine" type="datetime-local" required value={form.fine} sx={{ flex: 1, ...tabular }}
                                    onChange={(e) => set('fine', e.target.value)} error={!!err('fine')} helperText={err('fine') ?? ' '}
                                    slotProps={{ inputLabel: { shrink: true } }} />
                            </Stack>
                        </Stack>
                    </Grid>
                    <Grid size={{ xs: 12, md: 5 }}>
                        <Stack spacing={2}>
                            <TextField label="Premio" required multiline minRows={2} value={form.premio}
                                onChange={(e) => set('premio', e.target.value)} error={!!err('premio')}
                                helperText={err('premio') ?? 'Si ritira alla festa. Per esempio "Shot per tutti a mezzanotte".'} />
                            <FormControlLabel control={<Switch checked={form.premio_nascosto} onChange={(e) => set('premio_nascosto', e.target.checked)} />}
                                label={form.premio_nascosto ? 'Premio a sorpresa: si svela a obiettivo raggiunto' : 'Premio visibile da subito'} />
                            <FormControlLabel control={<Switch checked={form.attivo} onChange={(e) => set('attivo', e.target.checked)} />}
                                label={form.attivo ? 'Acceso: si vede sul sito' : 'Spento: non si vede sul sito'} />
                            <TextField label="Ordine" value={form.ordine} onChange={(e) => set('ordine', e.target.value.replace(/\D/g, ''))}
                                helperText="Più basso viene prima. Il primo è il cesto grande della pagina Giochi." inputProps={{ inputMode: 'numeric' }} />
                        </Stack>
                    </Grid>
                </Grid>

                <Box sx={{ mt: 3 }}>
                    <BlockTitle actions={
                        <Button size="small" startIcon={<AddIcon />} onClick={() => setForm(aggiungiTraguardo)} sx={{ minHeight: 44 }}>
                            Aggiungi un traguardo
                        </Button>
                    }>Traguardi intermedi</BlockTitle>
                    {err('traguardi') && <Alert severity="error" sx={{ mb: 1.5 }}>{err('traguardi')}</Alert>}
                    {form.traguardi.length === 0 && (
                        <Typography variant="body2" color="text.secondary">
                            Nessun traguardo: solo il premio finale. I traguardi danno premi più piccoli lungo la strada (per esempio al 25%, 50%, 75%).
                        </Typography>
                    )}
                    <Stack component="ol" spacing={1.5} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label="Traguardi">
                        {form.traguardi.map((t, i) => (
                            <Box component="li" key={t.key} sx={{
                                display: 'grid', gap: 1.5, alignItems: 'center', p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: '4px',
                                gridTemplateColumns: { xs: '1fr', md: '140px minmax(0, 1fr) auto auto' },
                            }}>
                                <TextField label="Soglia" size="small" value={t.soglia} sx={tabular}
                                    onChange={(e) => setForm((f) => cambiaTraguardo(f, i, { soglia: e.target.value.replace(/\D/g, '') }))}
                                    inputProps={{ inputMode: 'numeric', 'aria-label': `Soglia del traguardo ${i + 1}` }} />
                                <TextField label="Premio" size="small" value={t.premio}
                                    onChange={(e) => setForm((f) => cambiaTraguardo(f, i, { premio: e.target.value }))} />
                                <FormControlLabel label="A sorpresa" control={
                                    <Switch checked={t.premio_nascosto} onChange={(e) => setForm((f) => cambiaTraguardo(f, i, { premio_nascosto: e.target.checked }))} />
                                } />
                                <Tooltip title="Togli il traguardo">
                                    <IconButton aria-label={`Togli il traguardo ${i + 1}`} color="error" sx={{ width: 44, height: 44, justifySelf: { xs: 'end', md: 'auto' } }}
                                        onClick={() => setForm((f) => togliTraguardo(f, i))}><DeleteOutlineIcon /></IconButton>
                                </Tooltip>
                            </Box>
                        ))}
                    </Stack>
                </Box>
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1, px: 3, py: 1.5, '& > .MuiButton-root': { flex: { xs: '1 1 100%', sm: '0 0 auto' }, m: 0 } }}>
                <Button onClick={() => onClose(null)} disabled={saving} color="inherit" sx={{ minHeight: 44 }}>Annulla</Button>
                <Button variant="contained" onClick={save} disabled={saving || (touched && !valid)} sx={{ minHeight: 44 }}
                    startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}>
                    {obiettivo ? "Salva l'obiettivo" : "Crea l'obiettivo"}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

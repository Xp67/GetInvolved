// Aggiungi o modifica una tappa della storia (dialog, a tutto schermo sul telefono).

import { useState } from 'react';
import {
    Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Switch,
    TextField, useMediaQuery, useTheme,
} from '@mui/material';
import { apiErrorMessage } from '../biglietteria/api';
import { createTappa, updateTappa } from './api';
import ImagePicker from './ImagePicker';
import { validateTappa, type TappaForm } from './timeline';
import type { Tappa, TappaUpdate } from './types';

const emptyForm = (): TappaForm => ({
    anno: String(new Date().getFullYear()), data: '', titolo: '', testo: '', tipo: 'evento', luogo: '', pubblicata: true, ordine: '0',
});

const formOf = (t: Tappa): TappaForm => ({
    anno: String(t.anno), data: t.data ?? '', titolo: t.titolo, testo: t.testo, tipo: t.tipo, luogo: t.luogo,
    pubblicata: t.pubblicata, ordine: String(t.ordine),
});

export default function TappaEditor({ tappa, onClose }: { tappa: Tappa | null; onClose: (saved: Tappa | null) => void }) {
    const theme = useTheme();
    const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
    const [form, setForm] = useState<TappaForm>(() => (tappa ? formOf(tappa) : emptyForm()));
    const [file, setFile] = useState<File | null>(null);
    const [removeImage, setRemoveImage] = useState(false);
    const [touched, setTouched] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const errors = validateTappa(form);
    const valid = Object.keys(errors).length === 0;
    const set = <K extends keyof TappaForm>(key: K, value: TappaForm[K]) => setForm((f) => ({ ...f, [key]: value }));
    const err = (key: keyof TappaForm) => (touched ? errors[key] : undefined);

    const save = async () => {
        setTouched(true);
        if (!valid) return;
        const update: TappaUpdate = {
            anno: form.anno.trim() ? Number(form.anno) : Number(form.data.slice(0, 4)),
            data: form.data || null,
            titolo: form.titolo.trim(), testo: form.testo, tipo: form.tipo, luogo: form.luogo.trim(),
            pubblicata: form.pubblicata, ordine: Number(form.ordine || 0),
        };
        if (file) update.immagine = file; else if (removeImage) update.remove_immagine = true;
        setSaving(true);
        setError('');
        try {
            onClose(tappa ? await updateTappa(tappa.id, update) : await createTappa(update));
        } catch (e) {
            setError(apiErrorMessage(e, 'Tappa non salvata.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open onClose={() => !saving && onClose(null)} fullScreen={fullScreen} maxWidth="md" fullWidth>
            <DialogTitle sx={{ fontSize: '1.25rem', fontWeight: 700 }}>{tappa ? 'Modifica la tappa' : 'Nuova tappa'}</DialogTitle>
            <DialogContent dividers>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                <Grid container spacing={2}>
                    <Grid size={{ xs: 12, md: 7 }}>
                        <Stack spacing={2}>
                            <TextField label="Titolo" required value={form.titolo} onChange={(e) => set('titolo', e.target.value)}
                                error={!!err('titolo')} helperText={err('titolo') ?? 'Per esempio "Halloween sul bus" o "Nuovo logo".'}
                                inputProps={{ maxLength: 200 }} autoFocus={!tappa} />
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                                <TextField label="Anno" required value={form.anno} onChange={(e) => set('anno', e.target.value.replace(/\D/g, '').slice(0, 4))}
                                    error={!!err('anno')} helperText={err('anno') ?? ' '} inputProps={{ inputMode: 'numeric' }} sx={{ flex: 1 }} />
                                <TextField label="Data (facoltativa)" type="date" value={form.data}
                                    onChange={(e) => {
                                        const v = e.target.value;
                                        setForm((f) => ({ ...f, data: v, anno: v ? v.slice(0, 4) : f.anno }));
                                    }}
                                    error={!!err('data')} helperText={err('data') ?? 'Se la metti, l\'anno la segue.'}
                                    slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1.4 }} />
                            </Stack>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                                <TextField select label="Tipo" value={form.tipo} onChange={(e) => set('tipo', e.target.value as TappaForm['tipo'])} sx={{ flex: 1 }}>
                                    <MenuItem value="evento">Evento fatto</MenuItem>
                                    <MenuItem value="brand">Trasformazione del brand</MenuItem>
                                </TextField>
                                <TextField label="Luogo (facoltativo)" value={form.luogo} onChange={(e) => set('luogo', e.target.value)}
                                    inputProps={{ maxLength: 200 }} sx={{ flex: 1.4 }} />
                            </Stack>
                            <TextField label="Racconto" multiline minRows={5} value={form.testo} onChange={(e) => set('testo', e.target.value)}
                                helperText="Cosa è successo, chi c'era, cosa è cambiato. Gli a capo restano." />
                        </Stack>
                    </Grid>
                    <Grid size={{ xs: 12, md: 5 }}>
                        <Stack spacing={2}>
                            <ImagePicker label="Immagine" help="Facoltativa. JPG, PNG, WebP o GIF, al massimo 5 MB."
                                current={tappa?.immagine ?? null} file={file} removed={removeImage}
                                onFile={(f) => { setFile(f); setRemoveImage(false); setError(''); }}
                                onRemove={() => { setFile(null); setRemoveImage(true); }}
                                onError={setError} />
                            <FormControlLabel control={<Switch checked={form.pubblicata} onChange={(e) => set('pubblicata', e.target.checked)} />}
                                label={form.pubblicata ? 'Pubblicata: si vede sul sito' : 'Nascosta: non si vede sul sito'} />
                            <TextField label="Ordine nello stesso anno o giorno" value={form.ordine}
                                onChange={(e) => set('ordine', e.target.value.replace(/\D/g, ''))}
                                error={!!err('ordine')} helperText={err('ordine') ?? 'Più basso viene prima. Di solito 0.'}
                                inputProps={{ inputMode: 'numeric' }} />
                        </Stack>
                    </Grid>
                </Grid>
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1, px: 3, py: 1.5, '& > .MuiButton-root': { flex: { xs: '1 1 100%', sm: '0 0 auto' }, m: 0 } }}>
                <Button onClick={() => onClose(null)} disabled={saving} color="inherit" sx={{ minHeight: 44 }}>Annulla</Button>
                <Button variant="contained" onClick={save} disabled={saving || (touched && !valid)} sx={{ minHeight: 44 }}>
                    {tappa ? 'Salva la tappa' : 'Aggiungi la tappa'}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

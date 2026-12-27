// Allestimento di un evento: colori, font dei titoli, immagine di sfondo e
// immagine per le anteprime social. Hero, locandina e logo si caricano
// dall'editor dell'evento (qui si vedono soltanto).

import { useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, Grid,
    InputLabel, MenuItem, Select, Stack, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { apiErrorMessage } from '../biglietteria/api';
import { getEventTheme, saveEventTheme } from './api';
import { contrastColor, contrastWarnings, isHexColor } from './colors';
import type { EventTheme, ShowcaseEventRow, ThemeUpdate } from './types';

const COLOR_FIELDS = [
    { key: 'background_color', label: 'Sfondo della pagina' },
    { key: 'surface_color', label: 'Riquadri' },
    { key: 'text_color', label: 'Testo' },
    { key: 'primary_color', label: 'Primario (pulsanti)' },
    { key: 'accent_color', label: 'Accento (data, dettagli)' },
] as const;
type ColorKey = typeof COLOR_FIELDS[number]['key'];
type Colors = Record<ColorKey, string>;

const FONT_PREVIEW: Record<string, string> = {
    sistema: 'system-ui, sans-serif',
    roboto: 'Roboto, sans-serif',
    serif: 'Georgia, serif',
    oswald: 'Oswald, "Arial Narrow", sans-serif',
    creepster: 'Creepster, Impact, sans-serif',
};

function ImageField({ label, help, current, file, removed, onFile, onRemove }: {
    label: string; help: string; current: string | null; file: File | null; removed: boolean;
    onFile: (f: File | null) => void; onRemove: () => void;
}) {
    const [blobUrl, setBlobUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!file) { setBlobUrl(null); return; }
        const url = URL.createObjectURL(file);
        setBlobUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);
    const shown = blobUrl ?? (removed ? null : current);
    return (
        <Box>
            <Typography variant="subtitle2" fontWeight="bold">{label}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>{help}</Typography>
            {shown && <Box component="img" src={shown} alt="" sx={{ maxWidth: '100%', maxHeight: 120, borderRadius: '4px', display: 'block', mb: 1, border: '1px solid', borderColor: 'divider' }} />}
            <Stack direction="row" spacing={1}>
                <Button component="label" variant="outlined" size="small" sx={{ minHeight: 40 }}>
                    {shown ? 'Cambia' : 'Carica'}
                    <input hidden type="file" accept="image/*" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
                </Button>
                {shown && <Button size="small" color="error" onClick={onRemove} sx={{ minHeight: 40 }}>Togli</Button>}
            </Stack>
        </Box>
    );
}

export default function ThemeEditor({ event, fonts, previewHref, onClose }: {
    event: ShowcaseEventRow;
    fonts: { value: string; label: string }[];
    previewHref: string;
    onClose: (saved: boolean) => void;
}) {
    const muiTheme = useTheme();
    const fullScreen = useMediaQuery(muiTheme.breakpoints.down('md'));
    const [theme, setTheme] = useState<EventTheme | null>(null);
    const [colors, setColors] = useState<Colors | null>(null);
    const [font, setFont] = useState('sistema');
    const [bgFile, setBgFile] = useState<File | null>(null);
    const [ogFile, setOgFile] = useState<File | null>(null);
    const [removeBg, setRemoveBg] = useState(false);
    const [removeOg, setRemoveOg] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [savedOnce, setSavedOnce] = useState(false);

    useEffect(() => {
        getEventTheme(event.id)
            .then((t) => {
                setTheme(t);
                setColors({
                    background_color: t.background_color, surface_color: t.surface_color, text_color: t.text_color,
                    primary_color: t.primary_color, accent_color: t.accent_color,
                });
                setFont(t.heading_font);
            })
            .catch((e) => setError(apiErrorMessage(e, 'Allestimento non caricato.')));
    }, [event.id]);

    const invalid = useMemo(
        () => (colors ? COLOR_FIELDS.filter((f) => !isHexColor(colors[f.key])).map((f) => f.key) : []),
        [colors],
    );
    const warnings = colors && invalid.length === 0 ? contrastWarnings(colors) : [];

    const save = async (thenPreview = false) => {
        if (!colors || invalid.length) return;
        const update: ThemeUpdate = { ...colors, heading_font: font };
        if (bgFile) update.background_image = bgFile; else if (removeBg) update.remove_background_image = true;
        if (ogFile) update.og_image = ogFile; else if (removeOg) update.remove_og_image = true;
        // La scheda dell'anteprima si apre subito (clic dell'utente), altrimenti il browser la blocca
        const tab = thenPreview ? window.open('', '_blank') : null;
        if (tab) tab.opener = null;
        setSaving(true);
        setError('');
        try {
            const t = await saveEventTheme(event.id, update);
            setTheme(t);
            setBgFile(null); setOgFile(null); setRemoveBg(false); setRemoveOg(false);
            setSavedOnce(true);
            if (tab) tab.location.href = previewHref;
            else if (thenPreview) window.open(previewHref, '_blank', 'noopener');
            else onClose(true);
        } catch (e) {
            tab?.close();
            setError(apiErrorMessage(e, 'Allestimento non salvato.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open onClose={() => !saving && onClose(savedOnce)} fullScreen={fullScreen} maxWidth="lg" fullWidth>
            <DialogTitle sx={{ fontSize: '1.25rem', fontWeight: 700 }}>Allestimento di "{event.title}"</DialogTitle>
            <DialogContent dividers>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                {!colors || !theme ? (
                    !error && <CircularProgress />
                ) : (
                    <Grid container spacing={3}>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <Stack spacing={2}>
                                <Typography component="h3" sx={{ fontSize: '1rem', fontWeight: 700 }}>Colori e font</Typography>
                                {COLOR_FIELDS.map((f) => (
                                    <Stack key={f.key} direction="row" spacing={1.5} alignItems="flex-start">
                                        <input
                                            type="color"
                                            aria-label={f.label}
                                            value={isHexColor(colors[f.key]) ? colors[f.key] : '#000000'}
                                            onChange={(e) => setColors({ ...colors, [f.key]: e.target.value.toUpperCase() })}
                                            style={{ width: 48, height: 40, border: 'none', padding: 0, cursor: 'pointer', background: 'none' }}
                                        />
                                        <TextField
                                            size="small"
                                            label={f.label}
                                            value={colors[f.key]}
                                            onChange={(e) => setColors({ ...colors, [f.key]: e.target.value.trim().toUpperCase() })}
                                            error={invalid.includes(f.key)}
                                            helperText={invalid.includes(f.key) ? 'Formato #RRGGBB' : ' '}
                                            inputProps={{ maxLength: 7, spellCheck: false }}
                                            sx={{ flexGrow: 1 }}
                                        />
                                    </Stack>
                                ))}
                                <FormControl size="small">
                                    <InputLabel id="vetrina-font">Font dei titoli</InputLabel>
                                    <Select labelId="vetrina-font" label="Font dei titoli" value={font} onChange={(e) => setFont(e.target.value)}>
                                        {fonts.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
                                    </Select>
                                </FormControl>
                            </Stack>
                        </Grid>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <Stack spacing={2} sx={{ position: { md: 'sticky' }, top: { md: 0 } }}>
                                <Typography component="h3" sx={{ fontSize: '1rem', fontWeight: 700 }}>Anteprima</Typography>
                                {/* Anteprima rapida dei colori; quella vera è sul sito (?anteprima=) */}
                                <Box data-testid="theme-preview" sx={{ borderRadius: '10px', p: { xs: 2, md: 3 }, bgcolor: colors.background_color, color: colors.text_color, border: '1px solid', borderColor: 'divider' }}>
                                    <Typography variant="body2" sx={{ color: colors.accent_color, fontWeight: 700 }}>
                                        domenica 31 ottobre
                                    </Typography>
                                    <Typography sx={{ fontFamily: FONT_PREVIEW[font] ?? FONT_PREVIEW.sistema, fontSize: 28, lineHeight: 1.1, fontWeight: 600 }}>
                                        {event.title}
                                    </Typography>
                                    <Box sx={{ mt: 1.5, p: 1.5, borderRadius: '10px', bgcolor: colors.surface_color }}>
                                        <Typography variant="body2">Riquadro con il testo dell'evento.</Typography>
                                        <Box component="span" sx={{
                                            display: 'inline-block', mt: 1, px: 2, py: 0.75, borderRadius: '4px', fontWeight: 700,
                                            bgcolor: colors.primary_color, color: contrastColor(colors.primary_color),
                                        }}>
                                            Compra il biglietto
                                        </Box>
                                    </Box>
                                </Box>
                                {warnings.length > 0 && (
                                    <Alert severity="warning">
                                        Poco leggibile:
                                        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                                    </Alert>
                                )}
                                <ImageField
                                    label="Immagine di sfondo"
                                    help="Dietro tutta la pagina, sopra il colore di sfondo. Facoltativa."
                                    current={theme.background_image}
                                    file={bgFile}
                                    removed={removeBg}
                                    onFile={(f) => { setBgFile(f); setRemoveBg(false); }}
                                    onRemove={() => { setBgFile(null); setRemoveBg(true); }}
                                />
                                <ImageField
                                    label="Immagine per i social"
                                    help="Anteprima quando si condivide il sito (1200×630). Senza, si usa la hero o la locandina."
                                    current={theme.og_image}
                                    file={ogFile}
                                    removed={removeOg}
                                    onFile={(f) => { setOgFile(f); setRemoveOg(false); }}
                                    onRemove={() => { setOgFile(null); setRemoveOg(true); }}
                                />
                                <Typography variant="caption" color="text.secondary">
                                    Hero, locandina e logo: {[theme.hero_image && 'hero', theme.poster_image && 'locandina', theme.logo && 'logo'].filter(Boolean).join(', ') || 'nessuna caricata'}.
                                    Si cambiano dall'editor dell'evento (sezione Eventi).
                                </Typography>
                            </Stack>
                        </Grid>
                    </Grid>
                )}
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1, px: 3, py: 1.5, '& > .MuiButton-root': { flex: { xs: '1 1 100%', sm: '0 0 auto' }, m: 0 } }}>
                <Button onClick={() => onClose(savedOnce)} disabled={saving} color="inherit" sx={{ minHeight: 44 }}>Chiudi</Button>
                <Button startIcon={<VisibilityIcon />} onClick={() => save(true)} disabled={saving || !colors || invalid.length > 0} sx={{ minHeight: 44 }}>
                    Salva e guarda l'anteprima
                </Button>
                <Button variant="contained" onClick={() => save(false)} disabled={saving || !colors || invalid.length > 0} sx={{ minHeight: 44 }}>
                    Salva
                </Button>
            </DialogActions>
        </Dialog>
    );
}

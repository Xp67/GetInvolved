// Allestimento di un evento: colori, font dei titoli e del testo, logo, immagine di
// sfondo e immagine per le anteprime social. I font si scelgono da campioni
// scritti nel font stesso; l'anteprima a destra si aggiorna subito, quella vera
// si apre in popup (utils/anteprimaPopup.ts) e si ricarica a ogni salvataggio. Hero e locandina si caricano
// dall'editor dell'evento (qui si vedono soltanto).

import { useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid,
    Stack, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { bodyFontFamily, headingFontFamily } from '@shared/vetrina/fonts';
import AnteprimaButtons, { usePreviewPopup } from '../components/AnteprimaButtons';
import { reloadPreview } from '../utils/anteprimaPopup';
import { loadEditorFonts } from './fontLoader';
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

type FontChoice = { value: string; label: string };

/** Griglia di campioni: ogni font scritto in sé stesso, scelta come gruppo di radio. */
function FontPicker({ id, label, fonts, value, onChange, family, sample, sampleSize }: {
    id: string; label: string; fonts: FontChoice[]; value: string; onChange: (v: string) => void;
    family: (key: string) => string; sample: string; sampleSize: number;
}) {
    return (
        <Box>
            <Typography id={id} variant="subtitle2" fontWeight="bold" sx={{ mb: 1 }}>{label}</Typography>
            <Box role="radiogroup" aria-labelledby={id} data-testid={id}
                sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1 }}>
                {fonts.map((f) => {
                    const selected = f.value === value;
                    return (
                        <ButtonBase key={f.value} role="radio" aria-checked={selected} onClick={() => onChange(f.value)}
                            sx={{
                                display: 'block', textAlign: 'left', p: 1.25, minHeight: 72, borderRadius: '4px',
                                border: '1px solid', borderColor: selected ? 'primary.main' : 'divider',
                                boxShadow: selected ? (t) => `inset 0 0 0 1px ${t.palette.primary.main}` : 'none',
                                bgcolor: selected ? 'action.selected' : 'background.paper',
                                '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
                            }}>
                            <Box component="span" sx={{ display: 'block', fontFamily: family(f.value), fontSize: sampleSize, lineHeight: 1.15, fontSynthesis: 'none', fontVariantNumeric: 'normal', overflow: 'hidden' }}>
                                {sample}
                            </Box>
                            <Box component="span" sx={{ display: 'block', mt: 0.5, fontSize: 12, color: 'text.secondary' }}>
                                {f.label}
                            </Box>
                        </ButtonBase>
                    );
                })}
            </Box>
        </Box>
    );
}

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

export default function ThemeEditor({ event, fonts, bodyFonts, previewHref, onClose }: {
    event: ShowcaseEventRow;
    fonts: FontChoice[];
    bodyFonts: FontChoice[];
    previewHref: string;
    onClose: (saved: boolean) => void;
}) {
    const muiTheme = useTheme();
    const fullScreen = useMediaQuery(muiTheme.breakpoints.down('md'));
    const [theme, setTheme] = useState<EventTheme | null>(null);
    const [colors, setColors] = useState<Colors | null>(null);
    const [font, setFont] = useState('sistema');
    const [bodyFont, setBodyFont] = useState('archivo');
    const preview = usePreviewPopup();
    const [bgFile, setBgFile] = useState<File | null>(null);
    const [ogFile, setOgFile] = useState<File | null>(null);
    const [removeBg, setRemoveBg] = useState(false);
    const [removeOg, setRemoveOg] = useState(false);
    const [logoFile, setLogoFile] = useState<File | null>(null);
    const [removeLogo, setRemoveLogo] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [savedOnce, setSavedOnce] = useState(false);

    useEffect(() => { loadEditorFonts().catch(() => undefined); }, []);

    useEffect(() => {
        getEventTheme(event.id)
            .then((t) => {
                setTheme(t);
                setColors({
                    background_color: t.background_color, surface_color: t.surface_color, text_color: t.text_color,
                    primary_color: t.primary_color, accent_color: t.accent_color,
                });
                setFont(t.heading_font);
                setBodyFont(t.body_font || 'archivo');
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
        const update: ThemeUpdate = { ...colors, heading_font: font, body_font: bodyFont };
        if (bgFile) update.background_image = bgFile; else if (removeBg) update.remove_background_image = true;
        if (ogFile) update.og_image = ogFile; else if (removeOg) update.remove_og_image = true;
        if (logoFile) update.logo = logoFile; else if (removeLogo) update.remove_logo = true;
        // Il popup si apre subito (clic dell'utente), altrimenti il browser lo blocca;
        // a salvataggio fatto si ricarica con l'allestimento nuovo
        if (thenPreview) preview.open(previewHref);
        setSaving(true);
        setError('');
        try {
            const t = await saveEventTheme(event.id, update);
            setTheme(t);
            setBgFile(null); setOgFile(null); setRemoveBg(false); setRemoveOg(false);
            setLogoFile(null); setRemoveLogo(false);
            setSavedOnce(true);
            reloadPreview();
            if (!thenPreview) onClose(true);
        } catch (e) {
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
                                <FontPicker id="vetrina-font-titoli" label="Font dei titoli" fonts={fonts} value={font} onChange={setFont}
                                    family={headingFontFamily} sample="Halloween 2027" sampleSize={20} />
                                {bodyFonts.length > 0 && (
                                    <FontPicker id="vetrina-font-testo" label="Font del testo" fonts={bodyFonts} value={bodyFont} onChange={setBodyFont}
                                        family={bodyFontFamily} sample="La notte più paurosa è già qui." sampleSize={15} />
                                )}
                            </Stack>
                        </Grid>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <Stack spacing={2} sx={{ position: { md: 'sticky' }, top: { md: 0 } }}>
                                <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
                                    <Typography component="h3" sx={{ fontSize: '1rem', fontWeight: 700 }}>Anteprima</Typography>
                                    <AnteprimaButtons url={previewHref} label="Sul sito (salvato)" />
                                </Stack>
                                {/* Anteprima rapida di colori e font; quella vera è sul sito (?anteprima=) */}
                                <Box data-testid="theme-preview" sx={{ borderRadius: '10px', p: { xs: 2, md: 3 }, bgcolor: colors.background_color, color: colors.text_color, border: '1px solid', borderColor: 'divider', fontFamily: bodyFontFamily(bodyFont), '& .MuiTypography-root': { fontFamily: 'inherit' }, fontSynthesis: 'none',
                                    // come sul sito: numeri tabellari solo con Archivo (negli altri font allargano gli spazi)
                                    fontVariantNumeric: bodyFont === 'archivo' ? 'tabular-nums' : 'normal' }}>
                                    <Typography variant="body2" sx={{ color: colors.accent_color, fontWeight: 700 }}>
                                        domenica 31 ottobre
                                    </Typography>
                                    <Box data-testid="theme-preview-title" sx={{ fontFamily: headingFontFamily(font), fontSize: 30, lineHeight: 1.1, fontWeight: 700, overflowWrap: 'anywhere' }}>
                                        {event.title}
                                    </Box>
                                    <Box sx={{ mt: 1.5, p: 1.5, borderRadius: '10px', bgcolor: colors.surface_color }}>
                                        <Typography variant="body2">La notte più paurosa dell'anno: musica, costumi e città dei morti. Entrata dalle 22.</Typography>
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
                                    label="Logo dell'evento"
                                    help="In cima alla home, sopra la data. Meglio un PNG o SVG con lo sfondo trasparente. Facoltativo."
                                    current={theme.logo}
                                    file={logoFile}
                                    removed={removeLogo}
                                    onFile={(f) => { setLogoFile(f); setRemoveLogo(false); }}
                                    onRemove={() => { setLogoFile(null); setRemoveLogo(true); }}
                                />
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
                                    Hero e locandina: {[theme.hero_image && 'hero', theme.poster_image && 'locandina'].filter(Boolean).join(', ') || 'nessuna caricata'}.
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
            {preview.notice}
        </Dialog>
    );
}

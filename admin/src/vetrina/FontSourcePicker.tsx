// Scelta del font di un uso (titoli o testo) dell'allestimento, da tre fonti:
// "Consigliati" (i font in bundle, campioni scritti nel font stesso), "Google
// Fonts" (ricerca nel catalogo in cache sul server, anteprima col titolo
// dell'evento) e "Da indirizzo" (CSS con @font-face o file woff2/woff/ttf/otf).
// Scegliendo da Google o da un indirizzo il SERVER scarica i file nei media:
// il sito pubblico non contatta mai Google. Solo qui, nel pannello dello staff,
// le anteprime del catalogo vengono da fonts.googleapis.com (fontPicker.ts).
// Il font scelto si salva col resto dell'allestimento.

import { useEffect, useState } from 'react';
import {
    Alert, Box, Button, ButtonBase, Chip, CircularProgress, InputAdornment, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { apiErrorMessage } from '../biglietteria/api';
import { downloadGoogleFont, fontFromUrl, searchGoogleFonts } from './api';
import {
    CATEGORY_CHIPS, LICENSE_NOTE, checkFontUrl, currentChoice, formatSize, initialTab, previewCssUrl, previewFamily,
    type FontKind, type PickerTab,
} from './fontPicker';
import type { FontSummary, GoogleFontEntry } from './types';

type FontChoice = { value: string; label: string };

const PER_PAGE = 12;
const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(CATEGORY_CHIPS.filter((c) => c.value).map((c) => [c.value, c.label]));

const previewLinks = new Set<string>();

/** CSS di anteprima di Google (solo pannello), una volta per URL. */
function ensurePreviewCss(href: string) {
    if (previewLinks.has(href) || typeof document === 'undefined') return;
    previewLinks.add(href);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
}

const cardSx = (selected: boolean) => ({
    display: 'block', textAlign: 'left', p: 1.25, minHeight: 72, borderRadius: '4px', width: '100%',
    border: '1px solid', borderColor: selected ? 'primary.main' : 'divider',
    boxShadow: selected ? (t: { palette: { primary: { main: string } } }) => `inset 0 0 0 1px ${t.palette.primary.main}` : 'none',
    bgcolor: selected ? 'action.selected' : 'background.paper',
    '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
});

const sampleSx = (family: string, size: number) => ({
    display: 'block', fontFamily: family, fontSize: size, lineHeight: 1.15, fontSynthesis: 'none',
    fontVariantNumeric: 'normal', overflow: 'hidden', overflowWrap: 'anywhere',
});

function BundledGrid({ id, fonts, value, active, onPick, family, sample, sampleSize }: {
    id: string; fonts: FontChoice[]; value: string; active: boolean; onPick: (v: string) => void;
    family: (key: string) => string; sample: string; sampleSize: number;
}) {
    return (
        <Box role="radiogroup" aria-labelledby={id} data-testid={id}
            sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1 }}>
            {fonts.map((f) => {
                const selected = active && f.value === value;
                return (
                    <ButtonBase key={f.value} role="radio" aria-checked={selected} onClick={() => onPick(f.value)} sx={cardSx(selected)}>
                        <Box component="span" sx={sampleSx(family(f.value), sampleSize)}>{sample}</Box>
                        <Box component="span" sx={{ display: 'block', mt: 0.5, fontSize: 12, color: 'text.secondary' }}>{f.label}</Box>
                    </ButtonBase>
                );
            })}
        </Box>
    );
}

function GoogleTab({ kind, custom, onDownloaded, sample, sampleSize }: {
    kind: FontKind; custom: FontSummary | null; onDownloaded: (f: FontSummary) => void; sample: string; sampleSize: number;
}) {
    const [q, setQ] = useState('');
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState(kind === 'heading' ? 'display' : '');
    const [rows, setRows] = useState<GoogleFontEntry[]>([]);
    const [page, setPage] = useState(1);
    const [pages, setPages] = useState(1);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [downloadError, setDownloadError] = useState('');

    // 300 ms dopo l'ultimo tasto
    useEffect(() => {
        const t = setTimeout(() => {
            const next = q.trim();
            setQuery((prev) => {
                if (prev !== next) setPage(1);
                return next;
            });
        }, 300);
        return () => clearTimeout(t);
    }, [q]);

    useEffect(() => {
        const ctrl = new AbortController();
        setLoading(true);
        setError('');
        searchGoogleFonts({ q: query, categoria: category, pagina: page, per_pagina: PER_PAGE }, ctrl.signal)
            .then((data) => {
                setRows((prev) => (page === 1 ? data.risultati : [...prev, ...data.risultati]));
                setPages(data.pagine);
                setTotal(data.totale);
            })
            .catch((e) => { if (!ctrl.signal.aborted) setError(apiErrorMessage(e, 'Catalogo di Google Fonts non disponibile.')); })
            .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
        return () => ctrl.abort();
    }, [query, category, page]);

    useEffect(() => { rows.forEach((r) => ensurePreviewCss(previewCssUrl(r, sample))); }, [rows, sample]);

    const choose = async (entry: GoogleFontEntry) => {
        setBusy(entry.family);
        setDownloadError('');
        try {
            onDownloaded(await downloadGoogleFont(entry.family, kind));
        } catch (e) {
            setDownloadError(apiErrorMessage(e, 'Font non scaricato.'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <Stack spacing={1.5}>
            <TextField size="small" label="Cerca per nome" value={q} onChange={(e) => setQ(e.target.value)}
                inputProps={{ maxLength: 80, 'aria-label': 'Cerca in Google Fonts' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            <Stack direction="row" flexWrap="wrap" gap={0.75} role="group" aria-label="Categoria">
                {CATEGORY_CHIPS.map((c) => (
                    <Chip key={c.value || 'tutte'} label={c.label} clickable size="medium"
                        color={category === c.value ? 'primary' : 'default'} variant={category === c.value ? 'filled' : 'outlined'}
                        aria-pressed={category === c.value} onClick={() => { setCategory(c.value); setPage(1); }} sx={{ minHeight: 36 }} />
                ))}
            </Stack>
            {error && <Alert severity="error">{error}</Alert>}
            {downloadError && <Alert severity="error" onClose={() => setDownloadError('')}>{downloadError}</Alert>}
            <Box data-testid={`google-fonts-${kind}`} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1 }}>
                {rows.map((r) => {
                    const selected = custom?.source === 'google' && custom.family === r.family;
                    const downloading = busy === r.family;
                    return (
                        <ButtonBase key={r.family} onClick={() => !busy && choose(r)} disabled={!!busy && !downloading}
                            aria-label={`Usa ${r.family}`} aria-pressed={selected} sx={cardSx(selected)}>
                            <Box component="span" sx={sampleSx(previewFamily(r.family, kind), sampleSize)}>{sample}</Box>
                            <Stack component="span" direction="row" alignItems="center" spacing={1} sx={{ mt: 0.5 }}>
                                <Box component="span" sx={{ fontSize: 12, color: 'text.secondary', flexGrow: 1, minWidth: 0 }}>
                                    {r.family} · {CATEGORY_LABEL[r.category] ?? r.category}
                                </Box>
                                {downloading && <CircularProgress size={16} aria-label="Scarico il font" />}
                                {selected && !downloading && <Box component="span" sx={{ fontSize: 12, fontWeight: 700, color: 'primary.main' }}>Scelto</Box>}
                            </Stack>
                        </ButtonBase>
                    );
                })}
            </Box>
            {loading && <CircularProgress size={24} />}
            {!loading && !error && rows.length === 0 && <Typography variant="body2" color="text.secondary">Nessun font trovato.</Typography>}
            {!loading && page < pages && (
                <Button onClick={() => setPage((p) => p + 1)} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
                    Mostra altri ({total - rows.length})
                </Button>
            )}
            {busy && <Typography variant="caption" role="status">Scarico {busy} sul server…</Typography>}
            <Typography variant="caption" color="text.secondary">
                Le anteprime arrivano da Google Fonts solo qui nel pannello. Scelto un font, il server lo scarica una volta
                (latin e latin-ext) e il sito lo serve da sé: i visitatori non contattano Google.
            </Typography>
        </Stack>
    );
}

function UrlTab({ kind, onDownloaded }: { kind: FontKind; onDownloaded: (f: FontSummary) => void }) {
    const [url, setUrl] = useState('');
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const load = async () => {
        const problem = checkFontUrl(url);
        if (problem) { setError(problem); return; }
        setBusy(true);
        setError('');
        try {
            onDownloaded(await fontFromUrl(url.trim(), kind, name.trim() || undefined));
            setUrl(''); setName('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Font non caricato.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Stack spacing={1.5} component="form" onSubmit={(e) => { e.preventDefault(); load(); }}>
            <TextField size="small" label="Indirizzo del font o del CSS" value={url} onChange={(e) => setUrl(e.target.value)}
                placeholder="https://fonts.googleapis.com/css2?family=…" inputProps={{ spellCheck: false, inputMode: 'url' }}
                helperText="Un CSS di Google Fonts, un CSS con @font-face o un file .woff2, .woff, .ttf, .otf (https)." />
            <TextField size="small" label="Nome del font (facoltativo)" value={name} onChange={(e) => setName(e.target.value)}
                inputProps={{ maxLength: 80 }} />
            <Alert severity="info">{LICENSE_NOTE} Il server scarica i file una volta e il sito li serve da sé.</Alert>
            {error && <Alert severity="error">{error}</Alert>}
            <Button type="submit" variant="outlined" disabled={busy} sx={{ alignSelf: 'flex-start', minHeight: 44 }}
                startIcon={busy ? <CircularProgress size={16} /> : undefined}>
                {busy ? 'Carico…' : 'Carica'}
            </Button>
        </Stack>
    );
}

export default function FontSourcePicker({ id, kind, label, fonts, value, onChange, custom, onCustomChange, family, sample, sampleSize }: {
    id: string; kind: FontKind; label: string; fonts: FontChoice[]; value: string; onChange: (v: string) => void;
    custom: FontSummary | null; onCustomChange: (f: FontSummary | null) => void;
    family: (key: string) => string; sample: string; sampleSize: number;
}) {
    const [tab, setTab] = useState<PickerTab>(() => initialTab(custom));
    const [opened, setOpened] = useState<Set<PickerTab>>(() => new Set([initialTab(custom)]));
    const choice = currentChoice(value, fonts.find((f) => f.value === value)?.label, custom);

    const pickBundled = (key: string) => { onChange(key); onCustomChange(null); };

    return (
        <Box>
            <Typography id={id} variant="subtitle2" fontWeight="bold">{label}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" data-testid={`${id}-scelto`} sx={{ mb: 0.5 }}>
                Scelto: <strong>{choice.name}</strong> · {choice.sourceLabel}
                {choice.license && ` · ${choice.license}`}
                {custom?.size ? ` · ${formatSize(custom.size)}` : ''}
            </Typography>
            <Tabs value={tab} onChange={(_, v: PickerTab) => { setTab(v); setOpened((s) => new Set(s).add(v)); }}
                variant="scrollable" allowScrollButtonsMobile aria-label={`Fonte del ${label.toLowerCase()}`}
                sx={{ mb: 1.5, minHeight: 44, '& .MuiTab-root': { minHeight: 44, textTransform: 'none', fontWeight: 600 } }}>
                <Tab value="consigliati" label="Consigliati" id={`${id}-tab-consigliati`} />
                <Tab value="google" label="Google Fonts" id={`${id}-tab-google`} />
                <Tab value="indirizzo" label="Da indirizzo" id={`${id}-tab-indirizzo`} />
            </Tabs>
            <Box hidden={tab !== 'consigliati'}>
                <BundledGrid id={id} fonts={fonts} value={value} active={!custom} onPick={pickBundled}
                    family={family} sample={sample} sampleSize={sampleSize} />
            </Box>
            {/* il catalogo si chiede solo quando si apre la scheda */}
            {opened.has('google') && (
                <Box hidden={tab !== 'google'}>
                    <GoogleTab kind={kind} custom={custom} onDownloaded={onCustomChange} sample={sample} sampleSize={sampleSize} />
                </Box>
            )}
            {opened.has('indirizzo') && (
                <Box hidden={tab !== 'indirizzo'}>
                    {custom?.source === 'indirizzo' && (
                        <Box sx={{ ...cardSx(true), mb: 1.5 }}>
                            <Box component="span" sx={sampleSx(custom.descriptor?.family ?? 'inherit', sampleSize)}>{sample}</Box>
                            <Box component="span" sx={{ display: 'block', mt: 0.5, fontSize: 12, color: 'text.secondary', overflowWrap: 'anywhere' }}>
                                {custom.family} · {custom.source_url}
                            </Box>
                        </Box>
                    )}
                    <UrlTab kind={kind} onDownloaded={onCustomChange} />
                </Box>
            )}
        </Box>
    );
}

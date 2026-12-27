// Sezione "Vetrina del sito" (permesso site.showcase_manage): quale evento mostra
// la home del sito e l'allestimento di ogni evento (colori, font, sfondo,
// immagine social). L'allestimento appartiene all'evento: si prepara quello del
// prossimo evento, lo si guarda in anteprima, poi lo si mette in vetrina.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
    Paper, Stack, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import StorefrontIcon from '@mui/icons-material/Storefront';
import PaletteIcon from '@mui/icons-material/Palette';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { CLIENT_BASE_URL } from '@shared/env';
import { apiErrorMessage } from '../biglietteria/api';
import { getShowcaseSettings, setShowcaseEvent } from './api';
import type { ShowcaseEventRow, ShowcaseSettings } from './types';
import ThemeEditor from './ThemeEditor';

const STATUS: Record<string, { label: string; color: 'default' | 'success' | 'warning' | 'info' | 'error' }> = {
    DRAFT: { label: 'Bozza', color: 'default' },
    PUBLISHED: { label: 'Pubblicato', color: 'success' },
    TO_BE_REFUNDED: { label: 'Da rimborsare', color: 'error' },
    CONCLUDED: { label: 'Concluso', color: 'info' },
    ARCHIVED: { label: 'Archiviato', color: 'default' },
};

const siteBase = CLIENT_BASE_URL.replace(/\/+$/, '');
export const previewUrl = (eventId: number) => `${siteBase}/?anteprima=${eventId}`;

function formatDate(date: string | null): string {
    if (!date) return 'senza data';
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

type Pending = { event: ShowcaseEventRow | null } | null;

export default function VetrinaSection() {
    const theme = useTheme();
    const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
    const [settings, setSettings] = useState<ShowcaseSettings | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [pending, setPending] = useState<Pending>(null);
    const [saving, setSaving] = useState(false);
    const [editing, setEditing] = useState<ShowcaseEventRow | null>(null);

    const load = useCallback(async () => {
        try {
            setSettings(await getShowcaseSettings());
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Impostazioni della vetrina non caricate.'));
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const confirm = async () => {
        if (!pending) return;
        setSaving(true);
        try {
            const next = await setShowcaseEvent(pending.event?.id ?? null);
            setSettings(next);
            setNotice(pending.event
                ? `"${pending.event.title}" è in vetrina: la home del sito ora mostra questo evento.`
                : 'Nessun evento in vetrina: la home mostra "prossimo evento in arrivo".');
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Evento in vetrina non cambiato.'));
        } finally {
            setSaving(false);
            setPending(null);
        }
    };

    if (!settings && !error) return <CircularProgress />;

    const current = settings?.showcase_event_details ?? null;

    return (
        <Box>
            <Typography variant="h4" fontWeight="bold" gutterBottom>Vetrina del sito</Typography>
            <Typography color="text.secondary" sx={{ mb: 3 }}>
                La home del sito mostra un evento alla volta, con il suo allestimento. Prepara colori e immagini
                del prossimo evento e guardali in anteprima: il pubblico continua a vedere quello in vetrina.
            </Typography>

            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
            {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}

            {settings && (
                <>
                    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 }, mb: 3, borderRadius: 3 }}>
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                            <StorefrontIcon color="primary" sx={{ fontSize: 40 }} />
                            <Box sx={{ flexGrow: 1 }}>
                                <Typography variant="overline" color="text.secondary">In vetrina ora</Typography>
                                {current ? (
                                    <>
                                        <Typography variant="h6" fontWeight="bold">{current.title}</Typography>
                                        <Typography variant="body2" color="text.secondary">
                                            {formatDate(current.date)} · {STATUS[current.status]?.label ?? current.status}
                                            {settings.updated_by_name && ` · scelto da ${settings.updated_by_name}`}
                                        </Typography>
                                        {current.status !== 'PUBLISHED' && (
                                            <Typography variant="body2" color="warning.main">
                                                {current.status === 'CONCLUDED'
                                                    ? 'Evento concluso: la home lo mostra con le vendite chiuse finché non metti in vetrina il prossimo.'
                                                    : 'Evento non più pubblicato: il pubblico vede la pagina "prossimo evento in arrivo".'}
                                            </Typography>
                                        )}
                                    </>
                                ) : (
                                    <Typography variant="h6">Nessun evento: il sito mostra "prossimo evento in arrivo"</Typography>
                                )}
                            </Box>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                                <Button variant="outlined" href={`${siteBase}/`} target="_blank" rel="noopener" sx={{ minHeight: 44 }}>
                                    Apri il sito
                                </Button>
                                {current && (
                                    <Button color="error" onClick={() => setPending({ event: null })} sx={{ minHeight: 44 }}>
                                        Togli dalla vetrina
                                    </Button>
                                )}
                            </Stack>
                        </Stack>
                    </Paper>

                    <Typography variant="h6" fontWeight="bold" sx={{ mb: 1.5 }}>Eventi e allestimenti</Typography>
                    {settings.events.length === 0 && <Typography color="text.secondary">Nessun evento: crealo dalla sezione Eventi.</Typography>}
                    <Stack spacing={1.5}>
                        {settings.events.map((ev) => (
                            <Paper key={ev.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }} data-testid={`vetrina-evento-${ev.id}`}>
                                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
                                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                            <Typography fontWeight="bold" noWrap>{ev.title}</Typography>
                                            <Chip size="small" label={STATUS[ev.status]?.label ?? ev.status} color={STATUS[ev.status]?.color ?? 'default'} />
                                            {ev.is_showcase && <Chip size="small" color="primary" icon={<StorefrontIcon />} label="In vetrina" />}
                                        </Stack>
                                        <Typography variant="body2" color="text.secondary">
                                            {formatDate(ev.date)} · {ev.theme_updated_at ? 'allestimento personalizzato' : 'allestimento predefinito'}
                                        </Typography>
                                    </Box>
                                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                                        <Button startIcon={<PaletteIcon />} onClick={() => setEditing(ev)} sx={{ minHeight: 44 }}>
                                            Allestimento
                                        </Button>
                                        <Button startIcon={<VisibilityIcon />} href={previewUrl(ev.id)} target="_blank" rel="noopener" sx={{ minHeight: 44 }}>
                                            Anteprima
                                        </Button>
                                        {!ev.is_showcase && (
                                            <Button
                                                variant="contained"
                                                disabled={!ev.can_showcase}
                                                title={ev.can_showcase ? '' : 'Solo gli eventi pubblicati possono andare in vetrina'}
                                                onClick={() => setPending({ event: ev })}
                                                sx={{ minHeight: 44 }}
                                            >
                                                Metti in vetrina
                                            </Button>
                                        )}
                                    </Stack>
                                </Stack>
                                {!ev.can_showcase && !ev.is_showcase && (
                                    <Typography variant="caption" color="text.secondary">
                                        Va in vetrina solo quando è pubblicato.
                                    </Typography>
                                )}
                            </Paper>
                        ))}
                    </Stack>
                </>
            )}

            <Dialog open={!!pending} onClose={() => !saving && setPending(null)} fullScreen={fullScreen}>
                <DialogTitle>{pending?.event ? 'Cambiare evento in vetrina?' : 'Togliere l\'evento dalla vetrina?'}</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        {pending?.event ? (
                            <>
                                La home del sito mostrerà subito <strong>{pending.event.title}</strong> con il suo allestimento
                                {current ? <> al posto di <strong>{current.title}</strong></> : null}, per tutti i visitatori.
                                Le anteprime sui social si aggiornano alla prossima condivisione.
                            </>
                        ) : (
                            <>La home del sito mostrerà la pagina "prossimo evento in arrivo" finché non scegli un altro evento.</>
                        )}
                    </DialogContentText>
                    {pending?.event && (
                        <Button href={previewUrl(pending.event.id)} target="_blank" rel="noopener" startIcon={<VisibilityIcon />} sx={{ mt: 2 }}>
                            Guarda prima l'anteprima
                        </Button>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPending(null)} disabled={saving} sx={{ minHeight: 44 }}>Annulla</Button>
                    <Button
                        variant="contained"
                        color={pending?.event ? 'primary' : 'error'}
                        onClick={confirm}
                        disabled={saving}
                        sx={{ minHeight: 44 }}
                    >
                        {pending?.event ? 'Sì, metti in vetrina' : 'Sì, togli'}
                    </Button>
                </DialogActions>
            </Dialog>

            {editing && settings && (
                <ThemeEditor
                    event={editing}
                    fonts={settings.fonts}
                    previewHref={previewUrl(editing.id)}
                    onClose={(saved) => {
                        setEditing(null);
                        if (saved) {
                            setNotice(`Allestimento di "${editing.title}" salvato.`);
                            load();
                        }
                    }}
                />
            )}
        </Box>
    );
}

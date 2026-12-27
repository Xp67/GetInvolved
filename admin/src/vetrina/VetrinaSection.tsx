// Sezione "Vetrina del sito" (permesso site.showcase_manage): quale evento mostra
// la home del sito e l'allestimento di ogni evento (colori, font, sfondo,
// immagine social). L'allestimento appartiene all'evento: si prepara quello del
// prossimo evento, lo si guarda in anteprima, poi lo si mette in vetrina.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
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
import { BlockTitle, DataTable, RowCard, SectionHeader, StatusPill, toneOf } from '../biglietteria/components/panel';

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

function VetrinaPills({ ev }: { ev: ShowcaseEventRow }) {
    return (
        <Box sx={{ display: 'inline-flex', gap: 0.5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {ev.is_showcase && <StatusPill tone="info" label="In vetrina" />}
            <StatusPill tone={toneOf(STATUS[ev.status]?.color)} label={STATUS[ev.status]?.label ?? ev.status} />
        </Box>
    );
}

function VetrinaActions({ ev, phone, onEdit, onShowcase }: {
    ev: ShowcaseEventRow; phone: boolean; onEdit: (ev: ShowcaseEventRow) => void; onShowcase: (ev: ShowcaseEventRow) => void;
}) {
    const h = phone ? 44 : 36;
    return (
        <Box sx={{ display: 'inline-flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end', width: phone ? '100%' : undefined, '& > *': phone ? { flex: '1 1 auto' } : {} }}>
            <Button size="small" startIcon={<PaletteIcon />} onClick={() => onEdit(ev)} sx={{ minHeight: h }}>Allestimento</Button>
            <Button size="small" startIcon={<VisibilityIcon />} href={previewUrl(ev.id)} target="_blank" rel="noopener" sx={{ minHeight: h }}>Anteprima</Button>
            {!ev.is_showcase && (
                <Button size="small" variant="contained" disabled={!ev.can_showcase} sx={{ minHeight: h }}
                    title={ev.can_showcase ? '' : 'Solo gli eventi pubblicati possono andare in vetrina'}
                    onClick={() => onShowcase(ev)}>
                    Metti in vetrina
                </Button>
            )}
        </Box>
    );
}

export default function VetrinaSection() {
    const theme = useTheme();
    const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
    const phone = useMediaQuery(theme.breakpoints.down('md'));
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
            <SectionHeader title="Vetrina del sito"
                intro="La home del sito mostra un evento alla volta, con il suo allestimento. Prepara colori e immagini del prossimo evento e guardali in anteprima: il pubblico continua a vedere quello in vetrina."
                actions={<Button variant="outlined" href={`${siteBase}/`} target="_blank" rel="noopener" sx={{ minHeight: 44 }}>Apri il sito</Button>} />

            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
            {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}

            {settings && (
                <>
                    <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3, borderColor: current ? 'primary.main' : 'divider' }} data-testid="vetrina-corrente">
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                            <StorefrontIcon color="primary" sx={{ fontSize: 32, display: { xs: 'none', sm: 'block' } }} />
                            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>In vetrina ora</Typography>
                                {current ? (
                                    <>
                                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                            <Typography sx={{ fontSize: '1.25rem', fontWeight: 700 }}>{current.title}</Typography>
                                            <StatusPill tone={toneOf(STATUS[current.status]?.color)} label={STATUS[current.status]?.label ?? current.status} />
                                        </Stack>
                                        <Typography variant="body2" color="text.secondary">
                                            {formatDate(current.date)}
                                            {settings.updated_by_name && `, scelto da ${settings.updated_by_name}`}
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
                                    <Typography sx={{ fontSize: '1.25rem', fontWeight: 700 }}>Nessun evento: il sito mostra "prossimo evento in arrivo"</Typography>
                                )}
                            </Box>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                                {current && (
                                    <Button color="error" onClick={() => setPending({ event: null })} sx={{ minHeight: 44 }}>
                                        Togli dalla vetrina
                                    </Button>
                                )}
                            </Stack>
                        </Stack>
                    </Paper>

                    <BlockTitle>Eventi e allestimenti</BlockTitle>
                    <DataTable rows={settings.events} rowKey={(ev) => ev.id} rowTestId={(ev) => `vetrina-evento-${ev.id}`}
                        empty="Nessun evento: crealo dalla sezione Eventi." minWidth={720}
                        columns={[
                            { key: 'title', label: 'Evento', render: (ev) => <Typography variant="body2" fontWeight={700}>{ev.title}</Typography> },
                            { key: 'date', label: 'Data', nowrap: true, render: (ev) => formatDate(ev.date) },
                            { key: 'status', label: 'Stato', render: (ev) => <VetrinaPills ev={ev} /> },
                            { key: 'theme', label: 'Allestimento', render: (ev) => ev.theme_updated_at ? 'Personalizzato' : 'Predefinito' },
                            { key: 'act', label: 'Azioni', align: 'right', nowrap: true, render: (ev) => <VetrinaActions ev={ev} phone={phone} onEdit={setEditing} onShowcase={(e) => setPending({ event: e })} /> },
                        ]}
                        card={(ev) => (
                            <RowCard title={ev.title} status={<VetrinaPills ev={ev} />}
                                lines={[formatDate(ev.date), ev.theme_updated_at ? 'Allestimento personalizzato' : 'Allestimento predefinito',
                                    !ev.can_showcase && !ev.is_showcase ? 'Va in vetrina solo quando è pubblicato.' : null]}
                                action={<VetrinaActions ev={ev} phone={phone} onEdit={setEditing} onShowcase={(e) => setPending({ event: e })} />} />
                        )} />
                </>
            )}

            <Dialog open={!!pending} onClose={() => !saving && setPending(null)} fullScreen={fullScreen}>
                <DialogTitle>{pending?.event ? `Metti in vetrina "${pending.event.title}"?` : 'Togli dalla vetrina?'}</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        {pending?.event ? (
                            <>
                                Metti in vetrina <strong>{pending.event.title}</strong>: la home del sito lo mostrerà subito con il suo allestimento
                                {current ? <> al posto di <strong>{current.title}</strong></> : null}, per tutti i visitatori.
                                Le anteprime sui social si aggiornano alla prossima condivisione.
                            </>
                        ) : (
                            <>Togli dalla vetrina <strong>{current?.title}</strong>: la home del sito mostrerà la pagina "prossimo evento in arrivo" finché non scegli un altro evento.</>
                        )}
                    </DialogContentText>
                    {pending?.event && (
                        <Button href={previewUrl(pending.event.id)} target="_blank" rel="noopener" startIcon={<VisibilityIcon />} sx={{ mt: 2 }}>
                            Guarda prima l'anteprima
                        </Button>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPending(null)} disabled={saving} color="inherit" sx={{ minHeight: 44 }}>Annulla</Button>
                    <Button
                        variant="contained"
                        color={pending?.event ? 'primary' : 'error'}
                        onClick={confirm}
                        disabled={saving}
                        sx={{ minHeight: 44 }}
                    >
                        {pending?.event ? 'Metti in vetrina' : 'Togli dalla vetrina'}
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

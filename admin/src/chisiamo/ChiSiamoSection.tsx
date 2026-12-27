// Sezione "Chi siamo" (permesso site.about_manage, docs/CHI_SIAMO.md): l'apertura
// della pagina pubblica /chi-siamo e la linea del tempo del gruppo, cioè gli
// eventi fatti e le trasformazioni del brand. Le tappe nascoste restano qui.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
    IconButton, Paper, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { CLIENT_BASE_URL } from '@shared/env';
import { apiErrorMessage } from '../biglietteria/api';
import { BlockTitle, DataTable, RowCard, SectionHeader, StatusPill } from '../biglietteria/components/panel';
import { deleteTappa, getIntro, listTappe, saveIntro, updateTappa } from './api';
import AnteprimaButtons from '../components/AnteprimaButtons';
import { reloadPreview } from '../utils/anteprimaPopup';
import ImagePicker from './ImagePicker';
import TappaEditor from './TappaEditor';
import { quandoLabel, sortTappe } from './timeline';
import type { Intro, IntroUpdate, Tappa } from './types';

const siteBase = CLIENT_BASE_URL.replace(/\/+$/, '');
export const aboutUrl = `${siteBase}/chi-siamo`;

function TipoPill({ t }: { t: Tappa }) {
    return t.tipo === 'brand' ? <StatusPill tone="warn" label="Brand" /> : <StatusPill tone="info" label="Evento" />;
}

function StatoPill({ t }: { t: Tappa }) {
    return t.pubblicata ? <StatusPill tone="ok" label="Pubblicata" /> : <StatusPill tone="neutral" label="Nascosta" />;
}

function IntroEditor({ intro, onSaved, onError }: { intro: Intro; onSaved: (i: Intro) => void; onError: (m: string) => void }) {
    const [titolo, setTitolo] = useState(intro.titolo);
    const [testo, setTesto] = useState(intro.testo);
    const [file, setFile] = useState<File | null>(null);
    const [remove, setRemove] = useState(false);
    const [saving, setSaving] = useState(false);
    const dirty = titolo !== intro.titolo || testo !== intro.testo || !!file || remove;

    const save = async () => {
        const update: IntroUpdate = { titolo: titolo.trim(), testo };
        if (file) update.immagine = file; else if (remove) update.remove_immagine = true;
        setSaving(true);
        try {
            const next = await saveIntro(update);
            setFile(null); setRemove(false); setTitolo(next.titolo); setTesto(next.testo);
            onSaved(next);
            reloadPreview();
        } catch (e) {
            onError(apiErrorMessage(e, 'Apertura non salvata.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3 }} data-testid="chisiamo-intro">
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
                <Stack spacing={2} sx={{ flex: 2, minWidth: 0 }}>
                    <TextField label="Titolo" value={titolo} onChange={(e) => setTitolo(e.target.value)} inputProps={{ maxLength: 200 }}
                        placeholder="Per esempio: Da un bus a una festa" />
                    <TextField label="Testo" multiline minRows={4} value={testo} onChange={(e) => setTesto(e.target.value)}
                        helperText="Chi siete e come avete iniziato. Gli a capo restano." />
                </Stack>
                <Stack spacing={2} sx={{ flex: 1, minWidth: 0 }}>
                    <ImagePicker label="Immagine d'apertura" help="Facoltativa. JPG, PNG, WebP o GIF, al massimo 5 MB."
                        current={intro.immagine} file={file} removed={remove}
                        onFile={(f) => { setFile(f); setRemove(false); }} onRemove={() => { setFile(null); setRemove(true); }}
                        onError={onError} />
                </Stack>
            </Stack>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
                <Button variant="contained" onClick={save} disabled={!dirty || saving} sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}>
                    Salva l'apertura
                </Button>
            </Box>
        </Paper>
    );
}

function TappaActions({ t, phone, busy, onEdit, onToggle, onDelete }: {
    t: Tappa; phone: boolean; busy: boolean;
    onEdit: (t: Tappa) => void; onToggle: (t: Tappa) => void; onDelete: (t: Tappa) => void;
}) {
    const h = phone ? 44 : 36;
    return (
        <Box sx={{ display: 'inline-flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center',
            width: phone ? '100%' : undefined, '& > .MuiButton-root': phone ? { flex: '1 1 auto' } : {} }}>
            <Button size="small" startIcon={<EditOutlinedIcon />} onClick={() => onEdit(t)} sx={{ minHeight: h }}>Modifica</Button>
            <Button size="small" onClick={() => onToggle(t)} disabled={busy} sx={{ minHeight: h }}>
                {t.pubblicata ? 'Nascondi' : 'Pubblica'}
            </Button>
            <Tooltip title="Elimina la tappa">
                <IconButton aria-label={`Elimina la tappa ${t.titolo}`} color="error" onClick={() => onDelete(t)}
                    sx={{ width: phone ? 44 : 36, height: phone ? 44 : 36 }}>
                    <DeleteOutlineIcon fontSize="small" />
                </IconButton>
            </Tooltip>
        </Box>
    );
}

export default function ChiSiamoSection() {
    const theme = useTheme();
    const phone = useMediaQuery(theme.breakpoints.down('md'));
    const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
    const [intro, setIntro] = useState<Intro | null>(null);
    const [tappe, setTappe] = useState<Tappa[] | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [editing, setEditing] = useState<Tappa | 'new' | null>(null);
    const [deleting, setDeleting] = useState<Tappa | null>(null);
    const [busyId, setBusyId] = useState<number | null>(null);

    const load = useCallback(async () => {
        try {
            const [i, t] = await Promise.all([getIntro(), listTappe()]);
            setIntro(i);
            setTappe(sortTappe(t));
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Chi siamo non caricato.'));
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const replace = (t: Tappa) => setTappe((list) => sortTappe([...(list ?? []).filter((x) => x.id !== t.id), t]));

    const toggle = async (t: Tappa) => {
        setBusyId(t.id);
        try {
            const next = await updateTappa(t.id, { pubblicata: !t.pubblicata });
            replace(next);
            reloadPreview();
            setNotice(next.pubblicata ? `"${next.titolo}" ora si vede sul sito.` : `"${next.titolo}" è nascosta: sul sito non si vede più.`);
        } catch (e) {
            setError(apiErrorMessage(e, 'Tappa non aggiornata.'));
        } finally {
            setBusyId(null);
        }
    };

    const confirmDelete = async () => {
        if (!deleting) return;
        const t = deleting;
        setBusyId(t.id);
        try {
            await deleteTappa(t.id);
            setTappe((list) => (list ?? []).filter((x) => x.id !== t.id));
            reloadPreview();
            setNotice(`Tappa "${t.titolo}" eliminata.`);
        } catch (e) {
            setError(apiErrorMessage(e, 'Tappa non eliminata.'));
        } finally {
            setBusyId(null);
            setDeleting(null);
        }
    };

    if ((!intro || !tappe) && !error) return <CircularProgress />;

    const actions = (t: Tappa) => (
        <TappaActions t={t} phone={phone} busy={busyId === t.id} onEdit={setEditing} onToggle={toggle} onDelete={setDeleting} />
    );
    const visibili = (tappe ?? []).filter((t) => t.pubblicata).length;

    return (
        <Box>
            <SectionHeader title="Chi siamo"
                intro="La pagina del sito che racconta il gruppo: come avete iniziato, gli eventi che avete fatto e come è cambiato il brand. Le tappe nascoste restano qui e non si vedono sul sito."
                actions={<>
                    <AnteprimaButtons url={aboutUrl} label="Anteprima del sito" minHeight={44} />
                    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ minHeight: 44 }}>
                        Aggiungi una tappa
                    </Button>
                </>} />

            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
            {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}

            {intro && (
                <>
                    <BlockTitle>Apertura della pagina</BlockTitle>
                    <IntroEditor intro={intro} onError={setError}
                        onSaved={(i) => { setIntro(i); setNotice('Apertura salvata: l\'anteprima aperta si ricarica, sul sito si vede entro mezzo minuto.'); }} />
                </>
            )}

            {tappe && (
                <>
                    <BlockTitle actions={<Typography variant="body2" color="text.secondary">
                        {tappe.length ? `${visibili} di ${tappe.length} sul sito` : null}
                    </Typography>}>Linea del tempo</BlockTitle>
                    <DataTable rows={tappe} rowKey={(t) => t.id} rowTestId={(t) => `chisiamo-tappa-${t.id}`} minWidth={760}
                        empty="Nessuna tappa: aggiungi la prima, per esempio la festa con cui avete iniziato."
                        rowSx={(t) => (t.pubblicata ? undefined : { '& td, & > *': { color: 'text.secondary' } })}
                        columns={[
                            { key: 'quando', label: 'Quando', nowrap: true, width: 150, render: (t) => quandoLabel(t) },
                            {
                                key: 'tappa', label: 'Tappa', render: (t) => (
                                    <Box sx={{ minWidth: 0 }}>
                                        <Typography variant="body2" fontWeight={700}>{t.titolo}</Typography>
                                        {t.luogo && <Typography variant="body2" color="text.secondary">{t.luogo}</Typography>}
                                    </Box>
                                ),
                            },
                            { key: 'tipo', label: 'Tipo', render: (t) => <TipoPill t={t} /> },
                            { key: 'stato', label: 'Sul sito', render: (t) => <StatoPill t={t} /> },
                            { key: 'act', label: 'Azioni', align: 'right', nowrap: true, render: actions },
                        ]}
                        card={(t) => (
                            <RowCard title={t.titolo}
                                status={<Box sx={{ display: 'inline-flex', gap: 0.5 }}><TipoPill t={t} /><StatoPill t={t} /></Box>}
                                lines={[quandoLabel(t), t.luogo || null]}
                                action={actions(t)} />
                        )} />
                </>
            )}

            {editing && (
                <TappaEditor tappa={editing === 'new' ? null : editing}
                    onClose={(saved) => {
                        const isNew = editing === 'new';
                        setEditing(null);
                        if (saved) {
                            reloadPreview();
                            replace(saved);
                            setNotice(isNew ? `Tappa "${saved.titolo}" aggiunta.` : `Tappa "${saved.titolo}" salvata.`);
                        }
                    }} />
            )}

            <Dialog open={!!deleting} onClose={() => busyId === null && setDeleting(null)} fullScreen={fullScreen}>
                <DialogTitle>Elimina la tappa</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        Elimini <strong>{deleting?.titolo}</strong> ({deleting ? quandoLabel(deleting) : ''}) dalla storia, con la sua immagine.
                        Non si può annullare. Se vuoi solo toglierla dal sito, nascondila.
                    </DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDeleting(null)} disabled={busyId !== null} color="inherit" sx={{ minHeight: 44 }}>Annulla</Button>
                    <Button variant="contained" color="error" onClick={confirmDelete} disabled={busyId !== null} sx={{ minHeight: 44 }}>
                        Elimina la tappa
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

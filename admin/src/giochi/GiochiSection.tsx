// Gestione evento, sezione "Giochi" (permesso `games.manage`, docs/API_GIOCHI.md): i giochi di
// questo evento, da aggiungere dal catalogo del sito e da accendere o spegnere, e gli obiettivi
// di comunità (il cesto delle caramelle e gli altri), con i loro traguardi.
// Ogni evento ha i suoi giochi: classifiche e cesto ripartono da zero; quelli degli eventi
// passati restano come erano.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, MenuItem, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { ConfirmDialog } from '../biglietteria/components/common';
import { BlockTitle, DataTable, RowCard, SectionHeader, StatusPill, tabular, type Column } from '../biglietteria/components/panel';
import { aggiungiGioco, cambiaGioco, eliminaObiettivo, leggiCatalogo, leggiGiochi, leggiObiettivi } from './api';
import ObiettivoEditor from './ObiettivoEditor';
import {
    METRICHE, avanzamento, daAggiungere, messaggioErrore, type GiocoEvento, type ObiettivoApi, type VoceCatalogo,
} from './obiettivi';

interface Props {
    event: { id: number; title?: string; date?: string | null; status?: string } | null;
}

const numero = new Intl.NumberFormat('it-IT');
const quando = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const data = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : quando.format(d);
};

// Testo solo per i lettori di schermo (intestazione della colonna delle azioni).
const visuallyHidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const;

const sulSito = (g: { sul_sito: string }) => (g.sul_sito === 'giocabile' ? 'Giocabile' : 'In arrivo');

export default function GiochiSection({ event }: Props) {
    const eventoId = event?.id ?? null;
    const [catalogo, setCatalogo] = useState<VoceCatalogo[] | null>(null);
    const [giochi, setGiochi] = useState<GiocoEvento[] | null>(null);
    const [obiettivi, setObiettivi] = useState<ObiettivoApi[] | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [scelto, setScelto] = useState('');
    const [aggiungo, setAggiungo] = useState(false);
    const [busyId, setBusyId] = useState<number | null>(null);
    const [editing, setEditing] = useState<ObiettivoApi | 'nuovo' | null>(null);
    const [deleting, setDeleting] = useState<ObiettivoApi | null>(null);

    const load = useCallback(async () => {
        if (!eventoId) return;
        try {
            const [c, g, o] = await Promise.all([leggiCatalogo(), leggiGiochi(eventoId), leggiObiettivi(eventoId)]);
            setCatalogo(c);
            setGiochi(g);
            setObiettivi(o);
            setError('');
        } catch (e) {
            setError(messaggioErrore(e, 'Giochi non caricati.'));
        }
    }, [eventoId]);

    useEffect(() => { load(); }, [load]);

    const mancanti = useMemo(() => daAggiungere(catalogo ?? [], giochi ?? []), [catalogo, giochi]);
    useEffect(() => {
        if (!mancanti.some((v) => v.slug === scelto)) setScelto(mancanti[0]?.slug ?? '');
    }, [mancanti, scelto]);

    const nomeGioco = (id: number | null) => (id === null ? 'Tutti i giochi' : giochi?.find((g) => g.id === id)?.nome ?? 'Gioco');

    const aggiungi = async () => {
        if (!eventoId || !scelto) return;
        setAggiungo(true);
        try {
            const g = await aggiungiGioco(eventoId, scelto);
            setGiochi((l) => [...(l ?? []), g].sort((a, b) => a.nome.localeCompare(b.nome, 'it')));
            setNotice(g.attivo
                ? `"${g.nome}" aggiunto e acceso: la sua classifica parte da zero.`
                : `"${g.nome}" aggiunto, spento: accendilo quando è pronto.`);
        } catch (e) {
            setError(messaggioErrore(e, 'Gioco non aggiunto.'));
        } finally {
            setAggiungo(false);
        }
    };

    const accendi = async (g: GiocoEvento) => {
        setBusyId(g.id);
        try {
            const nuovo = await cambiaGioco(g.id, { attivo: !g.attivo });
            setGiochi((l) => (l ?? []).map((x) => (x.id === nuovo.id ? nuovo : x)));
            setNotice(nuovo.attivo
                ? `"${nuovo.nome}" acceso: si gioca in classifica.`
                : `"${nuovo.nome}" spento: niente partite nuove, la classifica resta com'è.`);
        } catch (e) {
            setError(messaggioErrore(e, 'Gioco non aggiornato.'));
        } finally {
            setBusyId(null);
        }
    };

    const elimina = async () => {
        if (!deleting) return;
        const o = deleting;
        setBusyId(o.id);
        try {
            await eliminaObiettivo(o.id);
            setObiettivi((l) => (l ?? []).filter((x) => x.id !== o.id));
            setNotice(`Obiettivo "${o.titolo}" eliminato.`);
        } catch (e) {
            setError(messaggioErrore(e, 'Obiettivo non eliminato.'));
        } finally {
            setBusyId(null);
            setDeleting(null);
        }
    };

    const chiudiEditor = (salvato: ObiettivoApi | null) => {
        const era = editing;
        setEditing(null);
        if (!salvato) return;
        setObiettivi((l) => {
            const altri = (l ?? []).filter((x) => x.id !== salvato.id);
            return [...altri, salvato].sort((a, b) => a.ordine - b.ordine || a.inizio.localeCompare(b.inizio));
        });
        setNotice(era === 'nuovo' ? `Obiettivo "${salvato.titolo}" creato.` : `Obiettivo "${salvato.titolo}" salvato.`);
    };

    if (!eventoId) return null;
    if ((!catalogo || !giochi || !obiettivi) && !error) return <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>;

    const interruttore = (g: GiocoEvento) => (
        <Stack direction="row" alignItems="center" spacing={0.5}>
            <Switch checked={g.attivo} disabled={busyId === g.id} onChange={() => accendi(g)}
                inputProps={{ 'aria-label': g.attivo ? `Spegni ${g.nome}` : `Accendi ${g.nome}` }} data-testid={`gioco-attivo-${g.slug}`} />
            <Typography variant="body2">{g.attivo ? 'Acceso' : 'Spento'}</Typography>
        </Stack>
    );

    const colonneGiochi: Column<GiocoEvento>[] = [
        { key: 'nome', label: 'Gioco', render: (g) => <Box><Box sx={{ fontWeight: 650 }}>{g.nome}</Box><Typography variant="caption" color="text.secondary">{g.slug}</Typography></Box> },
        { key: 'sito', label: 'Sul sito', render: (g) => <StatusPill label={sulSito(g)} tone={g.sul_sito === 'giocabile' ? 'info' : 'neutral'} /> },
        { key: 'partite', label: 'Partite valide', numeric: true, render: (g) => numero.format(g.partite_valide) },
        { key: 'giocatori', label: 'Giocatori', numeric: true, render: (g) => numero.format(g.giocatori) },
        { key: 'attivo', label: 'Stato', render: interruttore, width: 140 },
    ];

    const colonneObiettivi: Column<ObiettivoApi>[] = [
        { key: 'titolo', label: 'Obiettivo', render: (o) => <Box><Box sx={{ fontWeight: 650 }}>{o.titolo}</Box><Typography variant="caption" color="text.secondary">{nomeGioco(o.gioco)}</Typography></Box> },
        { key: 'avanzamento', label: 'Avanzamento', render: (o) => <Box sx={tabular}>{avanzamento(o)}</Box> },
        { key: 'periodo', label: 'Periodo', nowrap: true, render: (o) => <Box sx={tabular}>{data(o.inizio)} – {data(o.fine)}</Box> },
        { key: 'stato', label: 'Stato', render: (o) => <StatusPill label={o.attivo ? 'Acceso' : 'Spento'} tone={o.attivo ? 'ok' : 'neutral'} /> },
        { key: 'azioni', label: <Box component="span" sx={visuallyHidden}>Azioni</Box>, align: 'right', render: (o) => azioniObiettivo(o) },
    ];

    function azioniObiettivo(o: ObiettivoApi) {
        return (
            <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button size="small" startIcon={<EditOutlinedIcon />} onClick={() => setEditing(o)} sx={{ minHeight: 44 }}>Modifica</Button>
                <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} onClick={() => setDeleting(o)} disabled={busyId === o.id} sx={{ minHeight: 44 }}>
                    Elimina
                </Button>
            </Stack>
        );
    }

    return (
        <Box>
            <SectionHeader title="Giochi"
                intro={`I giochi e gli obiettivi di comunità di ${event?.title || 'questo evento'}. Ogni evento ha i suoi: classifiche e cesto partono da zero, quelli degli eventi passati restano com'erano. Il sito mostra quelli dell'evento in vetrina.`} />

            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
            {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')} role="status">{notice}</Alert>}

            {giochi && (
                <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3 }}>
                    <BlockTitle actions={<Typography variant="body2" color="text.secondary" sx={tabular}>
                        {giochi.length ? `${giochi.filter((g) => g.attivo).length} di ${giochi.length} accesi` : null}
                    </Typography>}>Giochi dell'evento</BlockTitle>
                    <DataTable rows={giochi} columns={colonneGiochi} rowKey={(g) => g.id} rowTestId={(g) => `gioco-${g.slug}`} minWidth={640}
                        empty="Nessun gioco in questo evento: aggiungine uno dal catalogo qui sotto."
                        card={(g) => (
                            <RowCard title={g.nome} status={<StatusPill label={sulSito(g)} tone={g.sul_sito === 'giocabile' ? 'info' : 'neutral'} />}
                                lines={[`${numero.format(g.partite_valide)} partite valide, ${numero.format(g.giocatori)} giocatori`]}
                                action={interruttore(g)} />
                        )} />

                    {catalogo && (
                        mancanti.length > 0 ? (
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2 }} alignItems={{ sm: 'flex-start' }}>
                                <TextField select size="small" label="Dal catalogo del sito" value={scelto} onChange={(e) => setScelto(e.target.value)}
                                    sx={{ minWidth: 260 }} helperText={mancanti.find((v) => v.slug === scelto)?.descrizione ?? ' '}
                                    slotProps={{ htmlInput: { 'data-testid': 'gioco-catalogo' } }}>
                                    {mancanti.map((v) => <MenuItem key={v.slug} value={v.slug}>{v.nome} ({sulSito(v).toLowerCase()})</MenuItem>)}
                                </TextField>
                                <Button variant="outlined" startIcon={aggiungo ? <CircularProgress size={16} color="inherit" /> : <AddIcon />}
                                    onClick={aggiungi} disabled={aggiungo || !scelto} sx={{ minHeight: 44 }} data-testid="gioco-aggiungi">
                                    Aggiungi il gioco
                                </Button>
                            </Stack>
                        ) : (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                                Tutti i giochi del catalogo sono già in questo evento.
                            </Typography>
                        )
                    )}
                </Paper>
            )}

            {obiettivi && (
                <Paper sx={{ p: { xs: 2, md: 3 } }}>
                    <BlockTitle actions={
                        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('nuovo')} sx={{ minHeight: 44 }} data-testid="obiettivo-nuovo">
                            Nuovo obiettivo
                        </Button>
                    }>Obiettivi di comunità</BlockTitle>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '72ch' }}>
                        Tutti insieme verso una soglia ({METRICHE.map((m) => m.label.toLowerCase()).join(', ')}), con un premio da ritirare alla festa.
                        Il primo acceso è il cesto grande della pagina Giochi.
                    </Typography>
                    <DataTable rows={obiettivi} columns={colonneObiettivi} rowKey={(o) => o.id} rowTestId={(o) => `obiettivo-${o.id}`} minWidth={760}
                        empty="Nessun obiettivo: crea il cesto della comunità."
                        rowSx={(o) => (o.attivo ? undefined : { '& td, & > *': { color: 'text.secondary' } })}
                        card={(o) => (
                            <RowCard title={o.titolo} status={<StatusPill label={o.attivo ? 'Acceso' : 'Spento'} tone={o.attivo ? 'ok' : 'neutral'} />}
                                lines={[avanzamento(o), `${nomeGioco(o.gioco)}, ${data(o.inizio)} – ${data(o.fine)}`]}
                                action={azioniObiettivo(o)} />
                        )} />
                </Paper>
            )}

            {editing && giochi && (
                <ObiettivoEditor eventoId={eventoId} dataEvento={event?.date} giochi={giochi}
                    obiettivo={editing === 'nuovo' ? null : editing} onClose={chiudiEditor} />
            )}

            <ConfirmDialog open={!!deleting} title="Elimina l'obiettivo" confirmLabel="Elimina l'obiettivo"
                busy={deleting !== null && busyId === deleting.id} onConfirm={elimina} onClose={() => setDeleting(null)}>
                <Typography>
                    L'obiettivo "{deleting?.titolo}" e i suoi traguardi spariscono dal sito e dal pannello. Partite e caramelle restano.
                </Typography>
            </ConfirmDialog>
        </Box>
    );
}

// Liberatorie (add-on Firma elettronica SES, guida ELEFIX §27): foto e video della
// serata (contest dei travestimenti compreso) e consenso del genitore per i minori.
// Con l'add-on si firma online con OTP; senza, chi compra scarica il PDF, lo firma a
// mano e carica la copia, che qui si approva o si rifiuta.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, FormControlLabel, MenuItem, Paper, Snackbar, Stack, Switch, TextField, Typography,
} from '@mui/material';
import EventPicker from '../biglietteria/components/EventPicker';
import { BigNumber, ConfirmDialog } from '../biglietteria/components/common';
import { BlockTitle, DataTable, FilterBar, KpiGrid, RowCard, SectionHeader, StatusPill } from '../biglietteria/components/panel';
import {
    apiErrorMessage, getElencoLiberatorie, getImpostazioniLiberatorie, liberatoriaDocUrl, liberatoriaFirmataUrl, openBlob,
    putImpostazioniLiberatorie, verificaLiberatoria,
} from './api';
import { formatDate, toneLiberatoria } from './helpers';
import type { ElencoLiberatorie, ImpostazioniLiberatorie, Liberatoria, RigaLiberatorie } from './types';

export default function LiberatorieSection() {
    const [eventId, setEventId] = useState<number | null>(null);
    const [snack, setSnack] = useState('');
    return (
        <Box data-testid="liberatorie-section">
            <SectionHeader title="Liberatorie"
                intro="Il consenso alle foto e ai video della serata e, se l'evento ammette i minori, quello del genitore. Si firmano dalla pagina dell'ordine." />
            <FilterBar><EventPicker value={eventId} onChange={setEventId} /></FilterBar>
            {eventId && <>
                <ImpostazioniCard eventId={eventId} onSaved={() => setSnack('Liberatorie salvate.')} />
                <Elenco eventId={eventId} onMsg={setSnack} />
            </>}
            <Snackbar open={!!snack} autoHideDuration={5000} onClose={() => setSnack('')} message={snack} />
        </Box>
    );
}

function ImpostazioniCard({ eventId, onSaved }: { eventId: number; onSaved: () => void }) {
    const [imp, setImp] = useState<ImpostazioniLiberatorie | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        setImp(null);
        getImpostazioniLiberatorie(eventId).then(setImp).catch(e => setError(apiErrorMessage(e, 'Impostazioni non disponibili.')));
    }, [eventId]);
    if (!imp) return error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null;
    const addon = imp.addon;
    const save = async () => {
        setBusy(true);
        setError('');
        try {
            const { foto_video_attiva, testo_foto_video, minori_ammessi, testo_minori } = imp;
            setImp(await putImpostazioniLiberatorie(eventId, { foto_video_attiva, testo_foto_video, minori_ammessi, testo_minori }));
            onSaved();
        } catch (e) {
            setError(apiErrorMessage(e, 'Non salvate.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3 }}>
            <BlockTitle actions={addon?.firma_online && addon.ambiente === 'sandbox' ? <StatusPill tone="info" label="test" /> : undefined}>
                Testi e firma
            </BlockTitle>
            {addon && (addon.firma_online
                ? <Alert severity="success" sx={{ mb: 2 }}>Firma online attiva: chi compra firma con un codice via email (firma elettronica semplice).</Alert>
                : <Alert severity="info" sx={{ mb: 2 }} data-testid="liberatorie-fallback"
                    action={addon.subscribe_url ? <Button color="inherit" href={addon.subscribe_url} target="_blank" rel="noopener">Attiva la firma online</Button> : undefined}>
                    Firma online non attiva: chi compra scarica il PDF, lo firma a mano e carica la copia, che approvi qui sotto.
                </Alert>)}
            <Alert severity="warning" sx={{ mb: 2 }}>Testi segnaposto: falli rivedere a un legale prima di usarli.</Alert>
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            <Stack spacing={2}>
                <FormControlLabel control={<Switch checked={imp.foto_video_attiva} onChange={e => setImp({ ...imp, foto_video_attiva: e.target.checked })} />}
                    label="Chiedi la liberatoria foto e video" />
                {imp.foto_video_attiva && <TextField label="Testo della liberatoria foto e video" multiline minRows={6} maxRows={16}
                    value={imp.testo_foto_video} onChange={e => setImp({ ...imp, testo_foto_video: e.target.value })} />}
                <FormControlLabel control={<Switch checked={imp.minori_ammessi} onChange={e => setImp({ ...imp, minori_ammessi: e.target.checked })} />}
                    label="L'evento ammette minorenni (consenso del genitore)" />
                {imp.minori_ammessi && <TextField label="Testo del consenso del genitore" multiline minRows={6} maxRows={16}
                    value={imp.testo_minori} onChange={e => setImp({ ...imp, testo_minori: e.target.value })} />}
                <Box><Button variant="contained" onClick={save} disabled={busy}>Salva</Button></Box>
            </Stack>
        </Paper>
    );
}

function Elenco({ eventId, onMsg }: { eventId: number; onMsg: (m: string) => void }) {
    const [data, setData] = useState<ElencoLiberatorie | null>(null);
    const [q, setQ] = useState('');
    const [query, setQuery] = useState('');
    const [filtro, setFiltro] = useState('');
    const [loading, setLoading] = useState(false);
    const [pending, setPending] = useState<{ lib: Liberatoria; approva: boolean } | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try { setData(await getElencoLiberatorie(eventId, { q: query, filtro })); } catch (e) { onMsg(apiErrorMessage(e)); } finally { setLoading(false); }
    }, [eventId, query, filtro]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { load(); }, [load]);

    const verifica = async (nota: string) => {
        if (!pending) return;
        setBusy(true);
        try {
            await verificaLiberatoria(pending.lib.id, pending.approva, nota);
            onMsg(pending.approva ? 'Liberatoria approvata.' : 'Copia rifiutata: chi l\'ha caricata dovrà rifarla.');
            setPending(null);
            load();
        } catch (e) {
            onMsg(apiErrorMessage(e));
        } finally {
            setBusy(false);
        }
    };
    const apri = (url: string) => openBlob(url).catch(e => onMsg(apiErrorMessage(e, 'Documento non disponibile.')));

    if (!data) return null;
    if (!data.tipi.length) return <Typography color="text.secondary">Nessuna liberatoria prevista per questo evento: accendila qui sopra.</Typography>;

    const cella = (lib: Liberatoria | null, tipo: string) => {
        if (!lib) return <StatusPill tone={tipo === 'minori' ? 'neutral' : 'danger'} label={tipo === 'minori' ? 'Non serve' : 'Mancante'} />;
        return (
            <Stack spacing={0.5} alignItems="flex-start">
                <StatusPill tone={toneLiberatoria(lib.stato)} label={lib.stato_label} />
                <Typography variant="caption" color="text.secondary">
                    {lib.firmatario_nome} {lib.firmatario_cognome}{lib.minore_nome ? ` per ${lib.minore_nome}` : ''}{lib.firmata_il ? ` · ${formatDate(lib.firmata_il)}` : ''}
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                    {lib.ha_firmato && <Button size="small" onClick={() => apri(liberatoriaFirmataUrl(lib.id))}>Firmata</Button>}
                    <Button size="small" color="inherit" onClick={() => apri(liberatoriaDocUrl(lib.id))}>Documento</Button>
                    {lib.stato === 'caricata' && <>
                        <Button size="small" variant="contained" onClick={() => setPending({ lib, approva: true })}>Approva</Button>
                        <Button size="small" color="error" onClick={() => setPending({ lib, approva: false })}>Rifiuta</Button>
                    </>}
                </Box>
            </Stack>
        );
    };

    return (
        <Box>
            <KpiGrid>
                {data.tipi.map(t => <BigNumber key={t} label={data.titoli[t]} value={data.conteggi[t]?.firmata ?? 0}
                    hint={`${data.conteggi[t]?.da_verificare ?? 0} da verificare${t === 'foto_video' ? ` · ${data.conteggi[t]?.mancante ?? 0} mancanti` : ''}`} />)}
            </KpiGrid>
            <FilterBar>
                <TextField select size="small" label="Quali" value={filtro} onChange={e => setFiltro(e.target.value)}>
                    <MenuItem value="">Tutti i biglietti</MenuItem>
                    <MenuItem value="da_verificare">Copie da verificare</MenuItem>
                    <MenuItem value="mancanti">Foto e video non firmata</MenuItem>
                </TextField>
                <TextField size="small" className="gi-grow" label="Cerca: titolare o codice ordine" value={q} onChange={e => setQ(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') setQuery(q.trim()); }} onBlur={() => setQuery(q.trim())} />
            </FilterBar>
            <DataTable<RigaLiberatorie>
                rows={data.righe} loading={loading} rowKey={r => r.ticket_code} rowTestId="liberatoria-row" empty="Nessun biglietto."
                columns={[
                    { key: 'titolare', label: 'Titolare', render: r => <>{r.holder_name}<Typography variant="caption" display="block" color="text.secondary">{r.category} · {r.order_reference}</Typography></> },
                    ...data.tipi.map(t => ({ key: t, label: data.titoli[t], render: (r: RigaLiberatorie) => cella(r.liberatorie[t], t) })),
                ]}
                card={r => <RowCard title={r.holder_name} lines={[`${r.category} · ${r.order_reference}`]}
                    action={<Stack spacing={1} sx={{ width: '100%' }}>{data.tipi.map(t => (
                        <Box key={t}><Typography variant="caption" color="text.secondary">{data.titoli[t]}</Typography>{cella(r.liberatorie[t], t)}</Box>
                    ))}</Stack>} />}
            />
            <ConfirmDialog open={!!pending} busy={busy} danger={!pending?.approva} withReason={!pending?.approva}
                title={pending?.approva ? 'Approvare la copia firmata?' : 'Rifiutare la copia?'}
                confirmLabel={pending?.approva ? 'Approva' : 'Rifiuta'} onClose={() => setPending(null)} onConfirm={verifica}>
                {pending && <Typography>
                    {pending.lib.tipo_label} di {pending.lib.firmatario_nome} {pending.lib.firmatario_cognome}.
                    {pending.approva ? ' Controlla prima che firma e dati siano leggibili.' : ' Chi l\'ha caricata dovrà firmare e caricare di nuovo.'}
                </Typography>}
            </ConfirmDialog>
        </Box>
    );
}

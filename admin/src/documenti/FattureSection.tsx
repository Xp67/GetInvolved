// Fatture (add-on Fatturazione elettronica SDI, guida ELEFIX §16): richieste di fattura
// degli ordini. Con l'add-on si emettono allo SDI dal pannello; senza, lo staff scarica il
// documento di cortesia, emette la fattura col suo gestionale e la segna come emessa.
// La fattura non sostituisce il titolo d'accesso SIAE.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Pagination, Paper,
    Snackbar, Stack, TextField, Typography,
} from '@mui/material';
import EventPicker from '../biglietteria/components/EventPicker';
import { ConfirmDialog } from '../biglietteria/components/common';
import { BlockTitle, DataTable, FilterBar, RowCard, SectionHeader, StatusPill } from '../biglietteria/components/panel';
import { apiErrorMessage, azioneFattura, cortesiaUrl, fatturaPdfUrl, listFatture, openBlob, patchFattura, type AzioneFattura, type FattureList } from './api';
import { formatDate, formatEuro, idFiscale, toneFattura } from './helpers';
import type { DatiFattura, RichiestaFattura } from './types';

const STATI = [
    { value: 'richiesta,scartata', label: 'Da emettere' },
    { value: '', label: 'Tutte' },
    { value: 'inviata', label: 'Inviate allo SDI' },
    { value: 'consegnata,emessa_fuori', label: 'Emesse' },
    { value: 'annullata', label: 'Annullate' },
];

const CAMPI: { key: keyof DatiFattura; label: string; width?: number }[] = [
    { key: 'denominazione', label: 'Ragione sociale o nome e cognome' },
    { key: 'partita_iva', label: 'Partita IVA' },
    { key: 'codice_fiscale', label: 'Codice fiscale' },
    { key: 'codice_destinatario', label: 'Codice destinatario (SDI)' },
    { key: 'pec', label: 'PEC' },
    { key: 'indirizzo', label: 'Indirizzo' },
    { key: 'cap', label: 'CAP' },
    { key: 'comune', label: 'Comune' },
    { key: 'provincia', label: 'Provincia (sigla)' },
    { key: 'nazione', label: 'Nazione (sigla)' },
];

type Pending = { r: RichiestaFattura; azione: AzioneFattura } | null;

const TITOLI_AZIONE: Record<AzioneFattura, { title: string; label: string; numero?: boolean; text: string }> = {
    emetti: { title: 'Emettere la fattura elettronica?', label: 'Emetti', text: 'La fattura parte verso lo SDI con i dati qui sotto. Dopo l\'invio non si modifica: si storna con una nota di credito.' },
    'segna-emessa': { title: 'Segnare come emessa?', label: 'Segna come emessa', numero: true, text: 'Usalo quando hai emesso la fattura col tuo gestionale o dal commercialista.' },
    annulla: { title: 'Annullare la richiesta?', label: 'Annulla richiesta', text: 'La richiesta non verrà emessa. Il cliente vede che è stata annullata.' },
    'nota-credito': { title: 'Emettere la nota di credito?', label: 'Emetti nota di credito', text: 'Storna allo SDI l\'importo rimborsato dell\'ordine.' },
    'segna-nota-credito': { title: 'Segnare la nota di credito come emessa?', label: 'Segna come emessa', numero: true, text: 'Usalo quando hai emesso la nota di credito fuori dal sito.' },
};

export default function FattureSection() {
    const [eventId, setEventId] = useState<number | null>(null);
    const [stato, setStato] = useState('richiesta,scartata');
    const [daStornare, setDaStornare] = useState(false);
    const [q, setQ] = useState('');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<FattureList | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [snack, setSnack] = useState('');
    const [pending, setPending] = useState<Pending>(null);
    const [numero, setNumero] = useState('');
    const [busy, setBusy] = useState(false);
    const [edit, setEdit] = useState<RichiestaFattura | null>(null);
    const [detail, setDetail] = useState<RichiestaFattura | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await listFatture({ evento: eventId, stato: daStornare ? '' : stato, q: query, nota_credito: daStornare, page }));
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Richieste di fattura non disponibili.'));
        } finally {
            setLoading(false);
        }
    }, [eventId, stato, daStornare, query, page]);

    useEffect(() => { if (eventId) load(); }, [load, eventId]);

    const attivo = !!data?.addon.attivo;

    const run = async () => {
        if (!pending) return;
        setBusy(true);
        try {
            const r = await azioneFattura(pending.r.id, pending.azione, numero.trim());
            setSnack(`${TITOLI_AZIONE[pending.azione].label}: fatto (ordine ${r.ordine.reference}).`);
            setPending(null);
            if (detail?.id === r.id) setDetail(r);
            load();
        } catch (e) {
            setSnack(apiErrorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    const ask = (r: RichiestaFattura, azione: AzioneFattura) => { setNumero(''); setPending({ r, azione }); };
    const cortesia = (r: RichiestaFattura) => openBlob(cortesiaUrl(r.id)).catch(e => setSnack(apiErrorMessage(e, 'Documento non disponibile.')));

    const azioni = (r: RichiestaFattura) => {
        const modificabile = r.stato === 'richiesta' || r.stato === 'scartata';
        return (
            <>
                {modificabile && attivo && <Button size="small" variant="contained" onClick={() => ask(r, 'emetti')}>Emetti fattura elettronica</Button>}
                {modificabile && !attivo && <Button size="small" variant="contained" onClick={() => ask(r, 'segna-emessa')}>Segna come emessa</Button>}
                {r.serve_nota_credito && (attivo && r.elefix_invoice_id
                    ? <Button size="small" variant="outlined" color="warning" onClick={() => ask(r, 'nota-credito')}>Emetti nota di credito</Button>
                    : <Button size="small" variant="outlined" color="warning" onClick={() => ask(r, 'segna-nota-credito')}>Segna nota di credito emessa</Button>)}
                <Button size="small" onClick={() => setDetail(r)}>Dettagli</Button>
            </>
        );
    };

    return (
        <Box data-testid="fatture-section">
            <SectionHeader title="Fatture"
                intro="Le richieste di fattura di chi ha comprato i biglietti. La fattura non sostituisce il titolo d'accesso SIAE." />

            {data && !attivo && (
                <Alert severity="info" sx={{ mb: 2 }} data-testid="fatture-fallback"
                    action={data.addon.setup_url ? <Button color="inherit" href={data.addon.setup_url} target="_blank" rel="noopener">Attiva su ELEFIX</Button> : undefined}>
                    Fatturazione elettronica non attiva: scarica il documento di cortesia, emetti la fattura col tuo gestionale e segnala come emessa.
                </Alert>
            )}
            {data && attivo && (
                <Alert severity="success" sx={{ mb: 2 }}>Fatturazione elettronica attiva: le fatture partono allo SDI tramite ELEFIX (IVA {data.addon.aliquota_iva}%, prezzi IVA inclusa).</Alert>
            )}
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

            <FilterBar>
                <EventPicker value={eventId} onChange={(id) => { setEventId(id); setPage(1); }} />
                <TextField select size="small" label="Stato" value={daStornare ? 'nc' : stato}
                    onChange={e => { const v = e.target.value; setDaStornare(v === 'nc'); if (v !== 'nc') setStato(v); setPage(1); }}>
                    {STATI.map(s => <MenuItem key={s.label} value={s.value}>{s.label}</MenuItem>)}
                    <MenuItem value="nc">Da stornare (rimborsate)</MenuItem>
                </TextField>
                <TextField size="small" className="gi-grow" label="Cerca: codice ordine, nome, P.IVA, email" value={q}
                    onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { setQuery(q.trim()); setPage(1); } }}
                    onBlur={() => { if (q.trim() !== query) { setQuery(q.trim()); setPage(1); } }} />
            </FilterBar>

            <DataTable<RichiestaFattura>
                rows={data?.results || []} loading={loading} rowKey={r => r.id} rowTestId="fattura-row"
                empty="Nessuna richiesta di fattura con questi filtri."
                columns={[
                    { key: 'ordine', label: 'Ordine', render: r => <><b>{r.ordine.reference}</b><Typography variant="caption" display="block" color="text.secondary">{formatDate(r.richiesta_il)}</Typography></>, nowrap: true },
                    { key: 'cliente', label: 'Intestata a', render: r => <>{r.denominazione}<Typography variant="caption" display="block" color="text.secondary">{idFiscale(r)}</Typography></> },
                    { key: 'totale', label: 'Totale', numeric: true, render: r => formatEuro(r.ordine.total_cents, r.ordine.currency) },
                    { key: 'stato', label: 'Stato', render: r => <Stack spacing={0.5} alignItems="flex-start">
                        <StatusPill tone={toneFattura(r.stato)} label={r.stato_label + (r.numero ? ` · n. ${r.numero}` : '')} />
                        {r.serve_nota_credito && <StatusPill tone="warn" label="Da stornare" />}
                        {r.nota_credito_stato && <StatusPill tone="info" label={r.nota_credito_stato_label} />}
                    </Stack> },
                    { key: 'azioni', label: '', align: 'right', render: r => <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', flexWrap: 'wrap' }}>{azioni(r)}</Box> },
                ]}
                card={r => <RowCard title={`${r.ordine.reference} · ${r.denominazione}`}
                    status={<StatusPill tone={toneFattura(r.stato)} label={r.stato_label} />}
                    lines={[idFiscale(r), r.serve_nota_credito ? 'Rimborsata: serve la nota di credito' : '', r.ultimo_errore]}
                    aside={formatEuro(r.ordine.total_cents, r.ordine.currency)} action={azioni(r)} />}
            />
            {data && data.count > 25 && (
                <Pagination sx={{ mt: 2 }} count={Math.ceil(data.count / 25)} page={page} onChange={(_, p) => setPage(p)} />
            )}

            <Dialog open={!!detail} onClose={() => setDetail(null)} fullWidth maxWidth="sm">
                {detail && <>
                    <DialogTitle sx={{ fontWeight: 700 }}>Fattura dell'ordine {detail.ordine.reference}</DialogTitle>
                    <DialogContent>
                        <Stack spacing={1.5}>
                            <Box><StatusPill tone={toneFattura(detail.stato)} label={detail.stato_label} /></Box>
                            {detail.ultimo_errore && <Alert severity="error">{detail.ultimo_errore}</Alert>}
                            <Typography variant="body2">
                                {detail.denominazione} · {idFiscale(detail)}<br />
                                {detail.indirizzo}, {detail.cap} {detail.comune} {detail.provincia} {detail.nazione}<br />
                                {detail.codice_destinatario && <>Codice destinatario {detail.codice_destinatario}<br /></>}
                                {detail.pec && <>PEC {detail.pec}<br /></>}
                                Ordine {detail.ordine.status_label.toLowerCase()} · {formatEuro(detail.ordine.total_cents, detail.ordine.currency)}
                                {detail.ordine.refunded_cents > 0 && ` · rimborsati ${formatEuro(detail.ordine.refunded_cents, detail.ordine.currency)}`}
                                <br />{detail.ordine.buyer_email}
                            </Typography>
                            {detail.notifiche.length > 0 && (
                                <Paper variant="outlined" sx={{ p: 1.5 }}>
                                    <BlockTitle>Notifiche SDI</BlockTitle>
                                    {detail.notifiche.slice().reverse().map((n, i) => (
                                        <Typography key={i} variant="body2">{formatDate(n.at)} · {n.notice_type || n.event}{n.nota_credito ? ' (nota di credito)' : ''}</Typography>
                                    ))}
                                </Paper>
                            )}
                        </Stack>
                    </DialogContent>
                    <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
                        <Button onClick={() => cortesia(detail)}>Documento di cortesia</Button>
                        {detail.pdf_disponibile && <Button onClick={() => openBlob(fatturaPdfUrl(detail.id)).catch(e => setSnack(apiErrorMessage(e, 'PDF non disponibile: usa il documento di cortesia.')))}>PDF della fattura</Button>}
                        {(detail.stato === 'richiesta' || detail.stato === 'scartata') && <>
                            <Button onClick={() => { setEdit(detail); setDetail(null); }}>Correggi i dati</Button>
                            <Button color="error" onClick={() => ask(detail, 'annulla')}>Annulla richiesta</Button>
                        </>}
                        <Button onClick={() => setDetail(null)} color="inherit">Chiudi</Button>
                    </DialogActions>
                </>}
            </Dialog>

            {edit && <EditDialog r={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setSnack('Dati salvati.'); load(); }} />}

            <ConfirmDialog open={!!pending} busy={busy} danger={pending?.azione === 'annulla'}
                title={pending ? TITOLI_AZIONE[pending.azione].title : ''} confirmLabel={pending ? TITOLI_AZIONE[pending.azione].label : ''}
                onClose={() => setPending(null)} onConfirm={run}>
                {pending && <>
                    <Typography sx={{ mb: 1 }}>{TITOLI_AZIONE[pending.azione].text}</Typography>
                    <Typography variant="body2" color="text.secondary">Ordine {pending.r.ordine.reference} · {pending.r.denominazione} · {idFiscale(pending.r)}</Typography>
                    {TITOLI_AZIONE[pending.azione].numero && (
                        <TextField fullWidth sx={{ mt: 2 }} label="Numero (facoltativo)" value={numero} onChange={e => setNumero(e.target.value)}
                            inputProps={{ maxLength: 40 }} />
                    )}
                </>}
            </ConfirmDialog>

            <Snackbar open={!!snack} autoHideDuration={5000} onClose={() => setSnack('')} message={snack} />
        </Box>
    );
}

function EditDialog({ r, onClose, onSaved }: { r: RichiestaFattura; onClose: () => void; onSaved: () => void }) {
    const [dati, setDati] = useState<DatiFattura>({
        tipo: r.tipo, denominazione: r.denominazione, partita_iva: r.partita_iva, codice_fiscale: r.codice_fiscale,
        codice_destinatario: r.codice_destinatario, pec: r.pec, indirizzo: r.indirizzo, cap: r.cap, comune: r.comune,
        provincia: r.provincia, nazione: r.nazione,
    });
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const save = async () => {
        setBusy(true);
        try {
            await patchFattura(r.id, dati);
            onSaved();
        } catch (e) {
            const data = (e as { response?: { data?: Record<string, unknown> } })?.response?.data;
            if (data && typeof data === 'object') {
                const errs: Record<string, string> = {};
                for (const [k, v] of Object.entries(data)) if (Array.isArray(v)) errs[k] = String(v[0]);
                setErrors(errs);
            }
            setError(apiErrorMessage(e, 'Dati non salvati.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
            <DialogTitle sx={{ fontWeight: 700 }}>Dati per la fattura · {r.ordine.reference}</DialogTitle>
            <DialogContent>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                <Stack spacing={1.5} sx={{ pt: 1 }}>
                    <TextField select label="Tipo" value={dati.tipo} onChange={e => setDati({ ...dati, tipo: e.target.value as DatiFattura['tipo'] })}>
                        <MenuItem value="azienda">Azienda o professionista (P.IVA)</MenuItem>
                        <MenuItem value="privato">Privato (codice fiscale)</MenuItem>
                    </TextField>
                    {CAMPI.map(c => (
                        <TextField key={c.key} label={c.label} value={dati[c.key]} error={!!errors[c.key]} helperText={errors[c.key]}
                            onChange={e => setDati({ ...dati, [c.key]: e.target.value })} />
                    ))}
                </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
                <Button onClick={onClose} disabled={busy} color="inherit">Annulla</Button>
                <Button variant="contained" onClick={save} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>Salva i dati</Button>
            </DialogActions>
        </Dialog>
    );
}

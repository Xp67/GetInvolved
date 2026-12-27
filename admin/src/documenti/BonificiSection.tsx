// Bonifici (add-on Open Banking, guida ELEFIX §28): pagamento dei biglietti con bonifico.
// Impostazioni del checkout (IBAN, giorni per pagare), conto collegato tramite ELEFIX
// (lettura automatica degli accrediti), ordini in attesa con "Segna come pagato"
// (il percorso senza add-on) e movimenti ricevuti da abbinare.

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem,
    Paper, Snackbar, Stack, Switch, TextField, Typography,
} from '@mui/material';
import EventPicker from '../biglietteria/components/EventPicker';
import { ConfirmDialog } from '../biglietteria/components/common';
import { BlockTitle, DataTable, FilterBar, RowCard, SectionHeader, StatusPill } from '../biglietteria/components/panel';
import {
    apiErrorMessage, azioneMovimento, collegaBanca, getBanche, getStatoBonifici, leggiMovimenti, listMovimenti,
    listOrdiniBonifico, putImpostazioniBonifico, scollegaBanca, segnaPagato,
} from './api';
import { formatDate, formatEuro, formatIban, toneMovimento, toneOrdine } from './helpers';
import type { Banca, ImpostazioniBonifico, Movimento, OrdineBonifico, StatoBonifici } from './types';

const STATO_CONNESSIONE: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
    active: { label: 'Collegato', tone: 'ok' },
    pending: { label: 'In attesa della banca', tone: 'warn' },
    expired: { label: 'Consenso scaduto', tone: 'danger' },
    revoked: { label: 'Scollegato', tone: 'neutral' },
    error: { label: 'Errore', tone: 'danger' },
};

const ESITI = [
    { value: 'da_verificare,non_trovato', label: 'Da sistemare' },
    { value: '', label: 'Tutti' },
    { value: 'abbinato', label: 'Abbinati' },
    { value: 'ignorato', label: 'Ignorati' },
];

export default function BonificiSection() {
    const [params, setParams] = useSearchParams();
    const connected = params.get('connected');
    const [stato, setStato] = useState<StatoBonifici | null>(null);
    const [error, setError] = useState('');
    const [snack, setSnack] = useState('');

    const load = useCallback(async () => {
        try {
            setStato(await getStatoBonifici());
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Stato dei bonifici non disponibile.'));
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const closeConnected = () => {
        const next = new URLSearchParams(params);
        next.delete('connected');
        setParams(next, { replace: true });
    };

    if (!stato && !error) return <CircularProgress />;

    return (
        <Box data-testid="bonifici-section">
            <SectionHeader title="Bonifici"
                intro="Chi compra può pagare con un bonifico: l'ordine tiene i posti per qualche giorno con una causale. I biglietti partono quando il bonifico arriva." />
            {connected === '1' && <Alert severity="success" sx={{ mb: 2 }} onClose={closeConnected}>Conto collegato: i bonifici in arrivo si leggono da soli.</Alert>}
            {connected === '0' && <Alert severity="warning" sx={{ mb: 2 }} onClose={closeConnected}>Collegamento non completato in banca. Riprova quando vuoi.</Alert>}
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {stato && <>
                <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, mb: 3 }}>
                    <ImpostazioniCard imp={stato.impostazioni} onSaved={(m) => { setSnack(m); load(); }} />
                    <ContoCard stato={stato} onChange={(m) => { if (m) setSnack(m); load(); }} />
                </Box>
                <OrdiniBlock onDone={(m) => { setSnack(m); load(); }} />
                <MovimentiBlock daVerificare={stato.da_verificare} onDone={(m) => { setSnack(m); load(); }} />
            </>}
            <Snackbar open={!!snack} autoHideDuration={6000} onClose={() => setSnack('')} message={snack} />
        </Box>
    );
}

function ImpostazioniCard({ imp, onSaved }: { imp: ImpostazioniBonifico; onSaved: (msg: string) => void }) {
    const [form, setForm] = useState(imp);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => setForm(imp), [imp]);
    const save = async () => {
        setBusy(true);
        setError('');
        try {
            await putImpostazioniBonifico({ ...form, giorni_per_pagare: Number(form.giorni_per_pagare) || 0 });
            onSaved('Impostazioni del bonifico salvate.');
        } catch (e) {
            setError(apiErrorMessage(e, 'Impostazioni non salvate.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Paper sx={{ p: { xs: 2, md: 3 } }}>
            <BlockTitle>Bonifico al checkout</BlockTitle>
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            <Stack spacing={1.5}>
                <FormControlLabel control={<Switch checked={form.attivo} onChange={e => setForm({ ...form, attivo: e.target.checked })} />}
                    label="Offri il bonifico al checkout" />
                <TextField label="Intestatario del conto" value={form.intestatario} onChange={e => setForm({ ...form, intestatario: e.target.value })} />
                <TextField label="IBAN" value={form.iban} onChange={e => setForm({ ...form, iban: e.target.value })}
                    helperText={form.iban ? formatIban(form.iban) : 'Lo vede chi sceglie il bonifico.'} inputProps={{ 'data-testid': 'iban' }} />
                <TextField label="Banca (facoltativo)" value={form.banca} onChange={e => setForm({ ...form, banca: e.target.value })} />
                <TextField label="Giorni per pagare" type="number" value={form.giorni_per_pagare}
                    onChange={e => setForm({ ...form, giorni_per_pagare: Number(e.target.value) })}
                    helperText="I posti restano tenuti per questi giorni: poi l'ordine scade e i posti tornano in vendita." inputProps={{ min: 1, max: 14 }} />
                <Box><Button variant="contained" onClick={save} disabled={busy}>Salva</Button></Box>
            </Stack>
        </Paper>
    );
}

function ContoCard({ stato, onChange }: { stato: StatoBonifici; onChange: (msg?: string) => void }) {
    const [banche, setBanche] = useState<Banca[] | null>(null);
    const [banca, setBanca] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [confirmOff, setConfirmOff] = useState(false);
    const c = stato.connessione;

    if (!stato.addon_attivo) {
        return (
            <Paper sx={{ p: { xs: 2, md: 3 } }} data-testid="bonifici-fallback">
                <BlockTitle>Conto collegato</BlockTitle>
                <Alert severity="info">
                    Lettura automatica dei bonifici non attiva (add-on Open Banking, si attiva dal team ELEFIX): quando vedi il bonifico in banca, segna l'ordine come pagato.
                </Alert>
            </Paper>
        );
    }

    const act = async (fn: () => Promise<void>) => {
        setBusy(true);
        setError('');
        try { await fn(); } catch (e) { setError(apiErrorMessage(e)); } finally { setBusy(false); }
    };
    const loadBanche = () => act(async () => setBanche(await getBanche('IT')));
    const collega = () => act(async () => {
        const { authorization_url } = await collegaBanca(banca || c?.aspsp_name || '', 'IT');
        window.location.href = authorization_url;
    });
    const leggi = () => act(async () => {
        const r = await leggiMovimenti();
        onChange(`Lettura fatta: ${r.new ?? 0} bonifici nuovi.`);
    });
    const scollega = () => act(async () => { await scollegaBanca(); setConfirmOff(false); onChange('Conto scollegato.'); });
    const view = c?.status ? STATO_CONNESSIONE[c.status] : null;

    return (
        <Paper sx={{ p: { xs: 2, md: 3 } }}>
            <BlockTitle actions={stato.ambiente === 'sandbox' ? <StatusPill tone="info" label="Banche di prova" /> : undefined}>Conto collegato</BlockTitle>
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {stato.errore_connessione && <Alert severity="warning" sx={{ mb: 2 }}>{stato.errore_connessione.detail}</Alert>}
            {c && view && (
                <Stack spacing={0.5} sx={{ mb: 2 }}>
                    <Box><StatusPill tone={view.tone} label={view.label} testId="banca-stato" /></Box>
                    {c.aspsp_name && <Typography>{c.aspsp_name}{c.account_ref ? ` · ${c.account_ref}` : ''}</Typography>}
                    {c.consent_expires_at && <Typography variant="body2" color="text.secondary">Consenso valido fino al {formatDate(c.consent_expires_at)}</Typography>}
                    {c.last_synced_at && <Typography variant="body2" color="text.secondary">Ultima lettura {formatDate(c.last_synced_at)}</Typography>}
                    {c.last_error && <Typography variant="body2" color="error">{c.last_error}</Typography>}
                </Stack>
            )}
            {c?.da_rinnovare && (
                <Alert severity="warning" sx={{ mb: 2 }}>Il consenso della banca sta per scadere (o è scaduto): ricollega il conto per continuare a leggere i bonifici.</Alert>
            )}
            {(!c || !c.status || c.status === 'revoked' || c.status === 'error' || c.da_rinnovare) && (
                banche === null
                    ? <Button variant="contained" onClick={c?.da_rinnovare && c.aspsp_name ? collega : loadBanche} disabled={busy}>
                        {c?.da_rinnovare ? 'Ricollega' : 'Collega il conto'}</Button>
                    : <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                        <TextField select size="small" label="Banca" value={banca} onChange={e => setBanca(e.target.value)} sx={{ minWidth: 240 }}>
                            {banche.map(b => <MenuItem key={b.name} value={b.name}>{b.name}</MenuItem>)}
                        </TextField>
                        <Button variant="contained" onClick={collega} disabled={busy || !banca}>Vai in banca per il consenso</Button>
                    </Stack>
            )}
            {c?.status === 'active' && (
                <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap' }}>
                    <Button variant="outlined" onClick={leggi} disabled={busy}>Leggi i movimenti ora</Button>
                    <Button color="error" onClick={() => setConfirmOff(true)} disabled={busy}>Scollega</Button>
                </Stack>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
                ELEFIX legge gli accrediti alle 8, alle 13 e alle 18. Le credenziali della banca restano a ELEFIX.
            </Typography>
            <ConfirmDialog open={confirmOff} busy={busy} title="Scollegare il conto?" confirmLabel="Scollega"
                onClose={() => setConfirmOff(false)} onConfirm={scollega}>
                I bonifici non si leggeranno più da soli: dovrai segnare gli ordini come pagati.
            </ConfirmDialog>
        </Paper>
    );
}

function OrdiniBlock({ onDone }: { onDone: (msg: string) => void }) {
    const [eventId, setEventId] = useState<number | null>(null);
    const [rows, setRows] = useState<OrdineBonifico[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [pending, setPending] = useState<OrdineBonifico | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        if (!eventId) return;
        setLoading(true);
        try {
            setRows((await listOrdiniBonifico(eventId)).results);
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Ordini non disponibili.'));
        } finally {
            setLoading(false);
        }
    }, [eventId]);
    useEffect(() => { load(); }, [load]);

    const conferma = async () => {
        if (!pending) return;
        setBusy(true);
        try {
            const r = await segnaPagato(pending.id);
            setPending(null);
            onDone(`Ordine ${r.ordine.reference}: ${r.nota}`);
            load();
        } catch (e) {
            onDone(apiErrorMessage(e));
        } finally {
            setBusy(false);
        }
    };
    const action = (o: OrdineBonifico) => (
        <Button size="small" variant="contained" onClick={() => setPending(o)} data-testid="segna-pagato">Segna come pagato</Button>
    );

    return (
        <Box sx={{ mb: 4 }}>
            <BlockTitle>Ordini in attesa di bonifico</BlockTitle>
            <FilterBar><EventPicker value={eventId} onChange={setEventId} /></FilterBar>
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            <DataTable<OrdineBonifico>
                rows={rows} loading={loading} rowKey={o => o.id} rowTestId="ordine-bonifico" empty="Nessun ordine in attesa di bonifico."
                columns={[
                    { key: 'rif', label: 'Ordine', nowrap: true, render: o => <b>{o.reference}</b> },
                    { key: 'chi', label: 'Chi', render: o => <>{o.buyer_name}<Typography variant="caption" display="block" color="text.secondary">{o.buyer_email}</Typography></> },
                    { key: 'causale', label: 'Causale', nowrap: true, render: o => o.causale },
                    { key: 'tot', label: 'Totale', numeric: true, render: o => formatEuro(o.total_cents, o.currency) },
                    { key: 'scad', label: 'Scadenza', nowrap: true, render: o => <Stack spacing={0.5} alignItems="flex-start">
                        <span>{formatDate(o.expires_at)}</span><StatusPill tone={toneOrdine(o.status)} label={o.status_label} /></Stack> },
                    { key: 'az', label: '', align: 'right', render: action },
                ]}
                card={o => <RowCard title={`${o.reference} · ${o.buyer_name}`} status={<StatusPill tone={toneOrdine(o.status)} label={o.status_label} />}
                    lines={[o.causale, `Scade il ${formatDate(o.expires_at)}`]} aside={formatEuro(o.total_cents, o.currency)} action={action(o)} />}
            />
            <ConfirmDialog open={!!pending} busy={busy} danger={false} title="Hai ricevuto il bonifico?" confirmLabel="Sì, segna come pagato"
                onClose={() => setPending(null)} onConfirm={conferma}>
                {pending && <Typography>
                    Ordine {pending.reference}, {formatEuro(pending.total_cents, pending.currency)} con causale «{pending.causale}».
                    I biglietti partono subito per email{pending.status === 'expired' ? ', se i posti ci sono ancora (l\'ordine è scaduto)' : ''}.
                </Typography>}
            </ConfirmDialog>
        </Box>
    );
}

function MovimentiBlock({ daVerificare, onDone }: { daVerificare: number; onDone: (msg: string) => void }) {
    const [esito, setEsito] = useState('da_verificare,non_trovato');
    const [rows, setRows] = useState<Movimento[]>([]);
    const [loading, setLoading] = useState(false);
    const [abbina, setAbbina] = useState<Movimento | null>(null);
    const [codice, setCodice] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try { setRows((await listMovimenti(esito)).results); } catch (e) { onDone(apiErrorMessage(e)); } finally { setLoading(false); }
    }, [esito]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { load(); }, [load]);

    const run = async (m: Movimento, azione: 'abbina' | 'ignora') => {
        setBusy(true);
        try {
            const r = await azioneMovimento(m.id, azione, codice.trim());
            setAbbina(null);
            onDone(azione === 'abbina' ? `Bonifico abbinato all'ordine ${r.ordine?.reference ?? ''}. ${r.nota}` : 'Movimento ignorato.');
            load();
        } catch (e) {
            onDone(apiErrorMessage(e));
        } finally {
            setBusy(false);
        }
    };
    const action = (m: Movimento) => m.esito === 'abbinato' || m.esito === 'ignorato' ? null : (
        <>
            <Button size="small" variant="outlined" onClick={() => { setCodice(m.ordine?.reference ?? ''); setAbbina(m); }}>Abbina a un ordine</Button>
            <Button size="small" color="inherit" onClick={() => run(m, 'ignora')} disabled={busy}>Ignora</Button>
        </>
    );

    return (
        <Box>
            <BlockTitle actions={daVerificare > 0 ? <StatusPill tone="danger" label={`${daVerificare} da verificare`} testId="da-verificare" /> : undefined}>
                Movimenti ricevuti
            </BlockTitle>
            <FilterBar>
                <TextField select size="small" label="Quali" value={esito} onChange={e => setEsito(e.target.value)}>
                    {ESITI.map(x => <MenuItem key={x.label} value={x.value}>{x.label}</MenuItem>)}
                </TextField>
            </FilterBar>
            <DataTable<Movimento>
                rows={rows} loading={loading} rowKey={m => m.id} rowTestId="movimento" empty="Nessun movimento."
                columns={[
                    { key: 'data', label: 'Data', nowrap: true, render: m => formatDate(m.data_valuta || m.ricevuto_il) },
                    { key: 'da', label: 'Da', render: m => m.controparte_nome || '—' },
                    { key: 'causale', label: 'Causale', render: m => m.causale || '—' },
                    { key: 'imp', label: 'Importo', numeric: true, render: m => formatEuro(m.importo_cents, m.valuta) },
                    { key: 'esito', label: 'Esito', render: m => <Stack spacing={0.5} alignItems="flex-start">
                        <StatusPill tone={toneMovimento(m.esito)} label={m.esito_label + (m.ordine ? ` · ${m.ordine.reference}` : '')} />
                        {m.nota && <Typography variant="caption" color="text.secondary">{m.nota}</Typography>}</Stack> },
                    { key: 'az', label: '', align: 'right', render: m => <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>{action(m)}</Box> },
                ]}
                card={m => <RowCard title={m.controparte_nome || 'Bonifico'} status={<StatusPill tone={toneMovimento(m.esito)} label={m.esito_label} />}
                    lines={[m.causale, m.nota, formatDate(m.data_valuta || m.ricevuto_il)]} aside={formatEuro(m.importo_cents, m.valuta)} action={action(m)} />}
            />
            <Dialog open={!!abbina} onClose={busy ? undefined : () => setAbbina(null)} fullWidth maxWidth="xs">
                <DialogTitle sx={{ fontWeight: 700 }}>Abbina a un ordine</DialogTitle>
                <DialogContent>
                    {abbina && <Typography sx={{ mb: 2 }}>{formatEuro(abbina.importo_cents, abbina.valuta)} da {abbina.controparte_nome || 'ordinante sconosciuto'}: «{abbina.causale}».</Typography>}
                    <TextField fullWidth autoFocus label="Codice dell'ordine (8 caratteri)" value={codice} onChange={e => setCodice(e.target.value.toUpperCase())}
                        inputProps={{ maxLength: 12 }} />
                </DialogContent>
                <DialogActions sx={{ px: 3, pb: 2 }}>
                    <Button onClick={() => setAbbina(null)} disabled={busy} color="inherit">Annulla</Button>
                    <Button variant="contained" disabled={busy || !codice.trim()} onClick={() => abbina && run(abbina, 'abbina')}>Abbina ed emetti i biglietti</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

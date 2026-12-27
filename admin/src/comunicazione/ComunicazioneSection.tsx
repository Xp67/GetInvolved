// Sezione "Avvisi e app" (permesso comms.manage, docs/ELEFIX.md "Comunicazione e app").
// In alto gli avvisi a chi ha il biglietto (cambio d'orario o d'ingresso, "il cancello è
// aperto"): si vedono sempre sul sito e partono su app, WhatsApp o email se ci sono.
// Sotto, un riquadro per ogni add-on ELEFIX con lo stato letto dalle env dell'istanza e
// le impostazioni che servono; senza add-on il riquadro dice cosa succede al suo posto.

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import { apiErrorMessage } from '../biglietteria/api';
import EventPicker from '../biglietteria/components/EventPicker';
import { BlockTitle, SectionHeader, StatusPill } from '../biglietteria/components/panel';
import { urlEmbedInstallazione, type ConfigApp } from '@shared/elefixApp/config';
import {
    collegaWhatsApp, creaAvviso, destinatari as caricaDestinatari, etichettaStato, listaAvvisi, pubblicaAvviso,
    statoAddon, TIPI, type AvvisoPannello, type Destinatari, type StatoAddon, type TipoAvviso,
} from './api';

const TITOLO_MAX = 80;
const TESTO_MAX = 500;

function Riga({ etichetta, valore }: { etichetta: string; valore: React.ReactNode }) {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography variant="body2" color="text.secondary">{etichetta}</Typography>
            <Typography variant="body2" sx={{ textAlign: 'right', wordBreak: 'break-all' }}>{valore || '—'}</Typography>
        </Box>
    );
}

function Riquadro({ titolo, stato, children, testId }: {
    titolo: string; stato: { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }; children: React.ReactNode; testId: string;
}) {
    return (
        <Paper sx={{ p: 2.5 }} data-testid={testId}>
            <BlockTitle actions={<StatusPill label={stato.label} tone={stato.tone} testId={`${testId}-stato`} />}>{titolo}</BlockTitle>
            <Stack spacing={1.5}>{children}</Stack>
        </Paper>
    );
}

function Attiva({ url, testo = 'Attiva dal portale ELEFIX' }: { url: string; testo?: string }) {
    if (!url) return null;
    return <Button variant="outlined" href={url} target="_blank" rel="noreferrer" sx={{ alignSelf: 'flex-start', minHeight: 44 }}>{testo}</Button>;
}

function NuovoAvviso({ evento, onCreato }: { evento: number; onCreato: () => void }) {
    const [tipo, setTipo] = useState<TipoAvviso>('orario');
    const [titolo, setTitolo] = useState(TIPI[0].titolo);
    const [testo, setTesto] = useState('');
    const [notifica, setNotifica] = useState(true);
    const [dest, setDest] = useState<Destinatari | null>(null);
    const [errore, setErrore] = useState('');
    const [invio, setInvio] = useState(false);

    useEffect(() => {
        caricaDestinatari(evento).then(setDest).catch(() => setDest(null));
    }, [evento]);

    const scegliTipo = (t: TipoAvviso) => {
        setTipo(t);
        setTitolo(TIPI.find((x) => x.value === t)?.titolo ?? '');
    };

    const invia = async () => {
        setErrore('');
        if (!titolo.trim()) {
            setErrore('Scrivi un titolo.');
            return;
        }
        setInvio(true);
        try {
            await creaAvviso({ evento, tipo, titolo: titolo.trim(), testo: testo.trim(), notifica });
            setTesto('');
            scegliTipo(tipo);
            onCreato();
        } catch (e) {
            setErrore(apiErrorMessage(e, 'Avviso non inviato.'));
        } finally {
            setInvio(false);
        }
    };

    const quanti = tipo === 'cancello' ? dest?.da_entrare : dest?.biglietti;
    return (
        <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3 }} data-testid="nuovo-avviso">
            <Stack spacing={2}>
                <TextField select label="Tipo" value={tipo} onChange={(e) => scegliTipo(e.target.value as TipoAvviso)} sx={{ maxWidth: 320 }}>
                    {TIPI.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
                </TextField>
                <TextField label="Titolo" value={titolo} onChange={(e) => setTitolo(e.target.value)} inputProps={{ maxLength: TITOLO_MAX }}
                    helperText={`${titolo.length}/${TITOLO_MAX}. Si legge nella notifica e in cima al sito.`} />
                <TextField label="Testo" value={testo} onChange={(e) => setTesto(e.target.value)} multiline minRows={2}
                    inputProps={{ maxLength: TESTO_MAX }} helperText="Facoltativo: dove, quando, cosa cambia." />
                <FormControlLabel control={<Checkbox checked={notifica} onChange={(e) => setNotifica(e.target.checked)} />}
                    label={tipo === 'cancello'
                        ? `Manda una notifica dell'app a chi deve ancora entrare (${quanti ?? '…'})`
                        : `Manda una notifica a chi ha il biglietto (${quanti ?? '…'})`} />
                {dest && notifica && (
                    <Typography variant="body2" color="text.secondary">
                        Arriva sull'app a chi l'ha installata ({dest.app}){tipo !== 'cancello' ? `, su WhatsApp a chi l'ha chiesto (${dest.whatsapp}), per email agli altri se il Servizio email è attivo` : ''}. Sul sito si vede comunque.
                    </Typography>
                )}
                {errore && <Alert severity="error">{errore}</Alert>}
                <Box>
                    <Button variant="contained" onClick={invia} disabled={invio} sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}>
                        {tipo === 'cancello' ? 'Il cancello è aperto: avvisa' : 'Pubblica l\'avviso'}
                    </Button>
                </Box>
            </Stack>
        </Paper>
    );
}

function ListaAvvisi({ avvisi, onCambio }: { avvisi: AvvisoPannello[]; onCambio: () => void }) {
    if (!avvisi.length) return <Typography color="text.secondary" sx={{ mb: 3 }}>Nessun avviso per questo evento.</Typography>;
    return (
        <Stack spacing={1.5} sx={{ mb: 4 }} data-testid="lista-avvisi">
            {avvisi.map((a) => (
                <Paper key={a.id} sx={{ p: 2 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
                        <Box sx={{ minWidth: 0 }}>
                            <Typography sx={{ fontWeight: 700 }}>{a.titolo}</Typography>
                            {a.testo && <Typography variant="body2" color="text.secondary">{a.testo}</Typography>}
                            <Typography variant="caption" color="text.secondary">
                                {TIPI.find((t) => t.value === a.tipo)?.label} · {new Date(a.creato_il).toLocaleString('it-IT')}
                                {a.notifica ? ` · app ${a.esiti.push}, WhatsApp ${a.esiti.whatsapp}, email ${a.esiti.email} su ${a.destinatari}${a.esiti.in_coda ? `, ${a.esiti.in_coda} in coda` : ''}` : ' · solo sul sito'}
                            </Typography>
                        </Box>
                        <Stack direction="row" spacing={1} alignItems="center">
                            <StatusPill label={a.pubblicato ? 'Sul sito' : 'Nascosto'} tone={a.pubblicato ? 'ok' : 'neutral'} />
                            <Button size="small" onClick={() => pubblicaAvviso(a.id, !a.pubblicato).then(onCambio)} sx={{ minHeight: 44 }}>
                                {a.pubblicato ? 'Nascondi' : 'Mostra'}
                            </Button>
                        </Stack>
                    </Stack>
                </Paper>
            ))}
        </Stack>
    );
}

function Addon({ stato, onErrore }: { stato: StatoAddon; onErrore: (m: string) => void }) {
    const [params] = useSearchParams();
    const [collego, setCollego] = useState(false);
    const cfg: ConfigApp = {
        elefix_public_base_url: stato.elefix_public_base_url, slug: stato.slug,
        android: stato.android, desktop: stato.desktop, whatsapp: { attivo: stato.whatsapp.attivo },
    };
    const wa = stato.whatsapp;
    const collega = async () => {
        setCollego(true);
        try {
            const r = await collegaWhatsApp();
            if (r.authorize_url) window.location.assign(r.authorize_url); // subito: lo state vale 15 minuti
            else onErrore(`Il numero è già collegato${r.gia_collegato ? ` (${r.gia_collegato})` : ''}.`);
        } catch (e) {
            onErrore(apiErrorMessage(e, 'Collegamento non avviato.'));
        } finally {
            setCollego(false);
        }
    };
    const embedAndroid = stato.android.app_id ? urlEmbedInstallazione(cfg, 'android') : null;
    const embedDesktop = stato.desktop.app_id ? urlEmbedInstallazione(cfg, 'desktop') : null;
    const c = stato.contatori;

    return (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
            <Riquadro titolo="WhatsApp Business" stato={etichettaStato(wa.stato, wa.attivo)} testId="addon-whatsapp">
                {params.get('whatsapp_signup') === 'ok' && <Alert severity="success">Numero collegato: i messaggi partono da adesso.</Alert>}
                <Typography variant="body2" color="text.secondary">
                    Conferma dei biglietti, promemoria il giorno prima alle {stato.promemoria_ora} e avvisi, a chi dà il consenso.
                    {!wa.attivo && ' Senza l\'add-on arrivano per email e si leggono sul sito.'}
                </Typography>
                <Riga etichetta="Numero dell'evento" valore={wa.numero} />
                <Riga etichetta="Consensi" valore={String(c.consensi_whatsapp)} />
                <Riga etichetta="Modelli Meta (lingua)" valore={`${wa.modelli.ordine}, ${wa.modelli.promemoria}, ${wa.modelli.avviso} (${wa.modelli.lingua})`} />
                {wa.stato === 'pending_signup' && (
                    <Button variant="contained" onClick={collega} disabled={collego} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
                        Connetti il tuo numero WhatsApp
                    </Button>
                )}
                {wa.stato === 'locked' && <Attiva url={wa.subscribe_url} />}
            </Riquadro>

            <Riquadro titolo="App Android" stato={etichettaStato(stato.android.stato, stato.android.push)} testId="addon-android">
                <Typography variant="body2" color="text.secondary">
                    L'app con le notifiche: biglietti confermati, promemoria, avvisi e «il cancello è aperto».
                    {!stato.android.push && ' Senza l\'add-on il sito dal telefono fa tutto, e le notifiche restano email e avvisi sul sito.'}
                </Typography>
                <Riga etichetta="Identificativo" valore={stato.android.app_id} />
                <Riga etichetta="Ultimo APK" valore={stato.android.versione} />
                <Riga etichetta="Telefoni con le notifiche" valore={String(c.dispositivi_app)} />
                {embedAndroid && <iframe src={embedAndroid} title="Installa l'app Android" style={{ width: '100%', height: 420, border: 0 }} loading="lazy" />}
                {!stato.android.app_id && <Attiva url={stato.android.subscribe_url} />}
            </Riquadro>

            <Riquadro titolo="App per Windows" stato={etichettaStato(stato.desktop.stato, stato.desktop.attivo)} testId="addon-desktop">
                <Typography variant="body2" color="text.secondary">
                    Il pannello come programma, per la cassa e lo scanner all'ingresso: si apre sul pannello, resta acceso tutta la sera e si aggiorna da solo.
                    {!stato.desktop.attivo && ' Senza l\'add-on si usa il pannello dal browser.'}
                </Typography>
                <Riga etichetta="Identificativo" valore={stato.desktop.app_id} />
                <Riga etichetta="Ultima versione" valore={stato.desktop.versione} />
                {embedDesktop && <iframe src={embedDesktop} title="Installa l'app per Windows" style={{ width: '100%', height: 320, border: 0 }} loading="lazy" />}
                {!stato.desktop.app_id && <Attiva url={stato.desktop.subscribe_url} />}
            </Riquadro>

            <Riquadro titolo="Accedi con Google" stato={stato.login_google.attivo ? { label: 'Attivo', tone: 'ok' } : { label: 'Non attivo', tone: 'neutral' }} testId="addon-google">
                <Typography variant="body2" color="text.secondary">
                    Servizio gratuito di ELEFIX: pulsante «Accedi con Google» in accesso e registrazione, per clienti e staff. La password resta.
                    {!stato.login_google.attivo && ' Si accende da ELEFIX (Integrazioni → Login Google) dopo l\'aggiornamento a questa versione.'}
                </Typography>
                <Riga etichetta="Nuovi account" valore={stato.login_google.policy === 'jit' ? 'creati al primo accesso' : 'solo account già esistenti'} />
                <Riga etichetta="Domini ammessi" valore={stato.login_google.domini.join(', ') || 'tutti'} />
            </Riquadro>

            <Riquadro titolo="Servizio email" stato={stato.email_notifiche.attivo ? { label: 'Attivo', tone: 'ok' } : { label: 'Non attivo', tone: 'neutral' }} testId="addon-email">
                <Typography variant="body2" color="text.secondary">
                    Email di cortesia (promemoria e avvisi) a chi non li ha ricevuti su app o WhatsApp. L'email dei biglietti parte sempre.
                </Typography>
                <Riga etichetta="Notifiche in coda" valore={String(c.notifiche_in_coda)} />
                {!stato.email_notifiche.attivo && <Attiva url={stato.email_notifiche.subscribe_url} />}
            </Riquadro>
        </Box>
    );
}

export default function ComunicazioneSection() {
    const [evento, setEvento] = useState<number | null>(null);
    const [stato, setStato] = useState<StatoAddon | null>(null);
    const [avvisi, setAvvisi] = useState<AvvisoPannello[]>([]);
    const [errore, setErrore] = useState('');

    useEffect(() => {
        statoAddon().then(setStato).catch((e) => setErrore(apiErrorMessage(e, 'Stato degli add-on non disponibile.')));
    }, []);

    const ricarica = useCallback(() => {
        if (evento) listaAvvisi(evento).then(setAvvisi).catch(() => setAvvisi([]));
    }, [evento]);
    useEffect(ricarica, [ricarica]);

    return (
        <Box>
            <SectionHeader title="Avvisi e app"
                intro="Cambi d'orario o d'ingresso e «il cancello è aperto»: si vedono in cima al sito e arrivano su app, WhatsApp o email a chi ha il biglietto." />
            {errore && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setErrore('')}>{errore}</Alert>}
            <Box sx={{ mb: 2, maxWidth: 420 }}>
                <EventPicker value={evento} onChange={setEvento} />
            </Box>
            {evento && <NuovoAvviso evento={evento} onCreato={ricarica} />}
            {evento && <ListaAvvisi avvisi={avvisi} onCambio={ricarica} />}
            <Typography component="h3" sx={{ fontSize: '1.125rem', fontWeight: 700, mb: 1.5 }}>Add-on ELEFIX</Typography>
            {stato ? <Addon stato={stato} onErrore={setErrore} /> : !errore && <CircularProgress size={24} />}
        </Box>
    );
}

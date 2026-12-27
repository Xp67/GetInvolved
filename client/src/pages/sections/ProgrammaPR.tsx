// Programma PR: la pagina del PR nel profilo del sito.
// Diventa PR, scegli il codice, copia link e QR, guarda i tuoi numeri.
// I PR vedono solo numeri: l'API non manda mai dati dei clienti (docs/PROGRAMMA_PR.md).
import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
    FormControlLabel, Grid, IconButton, Paper, Switch, Table, TableBody, TableCell, TableHead, TableRow,
    Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import EditIcon from '@mui/icons-material/Edit';
import DownloadIcon from '@mui/icons-material/Download';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import api from '@shared/apiClient';
import { APP_BASE_PATH } from '@shared/env';
import { AppTextField } from '@shared/components/form';

type Msg = { type: 'success' | 'error'; text: string };

interface Props {
    setMessage: (m: Msg) => void;
    setOpenSnackbar: (v: boolean) => void;
    isMobile?: boolean;
    [key: string]: unknown;
}

interface Discount { type: 'percent' | 'fixed'; value: string; label: string; categories: number[] | null }
interface EventRow {
    event: { id: number; title: string; date: string | null };
    programme_open: boolean;
    rules: { discount: Discount | null; commission_cents: number;
             commission_levels: { from_ticket: number; commission_cents: number }[] } | null;
    tickets_sold: number;
    commission_accrued_cents: number;
    commission_payable_cents: number;
    commission_paid_cents: number;
    rank: number | null;
    participants: number;
}
interface Me {
    is_pr: boolean;
    nickname: string | null;
    payout_threshold_cents: number;
    code_rules: { min_length: number; max_length: number; max_changes: number };
    profile: null | {
        status: 'active' | 'suspended'; suspended_reason: string; code: string; share_path: string;
        code_changes_left: number; show_in_leaderboard: boolean; terms_outdated: boolean;
    };
    totals?: {
        tickets_sold: number; commission_accrued_cents: number; commission_payable_cents: number;
        commission_paid_cents: number; clicks_total: number; clicks_30d: number;
    };
    events?: EventRow[];
    payout?: {
        payable_cents: number; can_request: boolean; open_request: { requested_at: string } | null;
        details: { full_name: string; fiscal_code: string; iban: string } | null;
        history: { amount_cents: number; paid_at: string; reference: string }[];
    };
}
interface Board { top: { rank: number; nickname: string; tickets: number; is_me: boolean }[];
                  me: { rank: number } | null; participants: number }

const euro = (cents: number) => (cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });

function apiError(e: any, fallback: string): string {
    const d = e?.response?.data;
    if (!d) return fallback;
    if (typeof d.detail === 'string') return d.detail;
    const first = Object.values(d)[0];
    return Array.isArray(first) ? String(first[0]) : fallback;
}

function Stat({ label, value }: { label: string; value: string | number }) {
    return (
        <Paper elevation={0} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 3, height: '100%' }}>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1, fontWeight: 'bold' }}>
                {label}
            </Typography>
            <Typography variant="h5" fontWeight="bold">{value}</Typography>
        </Paper>
    );
}

export default function ProgrammaPR({ setMessage, setOpenSnackbar, isMobile: isMobileProp }: Props) {
    const theme = useTheme();
    const detected = useMediaQuery(theme.breakpoints.down('md'));
    const isMobile = isMobileProp ?? detected;

    const [me, setMe] = useState<Me | null>(null);
    const [loading, setLoading] = useState(true);
    const [qr, setQr] = useState<string>('');
    const [boards, setBoards] = useState<Record<number, Board>>({});

    // Diventa PR
    const [accept, setAccept] = useState(false);
    const [nickname, setNickname] = useState('');
    const [joinError, setJoinError] = useState('');

    // Cambio codice
    const [codeOpen, setCodeOpen] = useState(false);
    const [newCode, setNewCode] = useState('');
    const [codeError, setCodeError] = useState('');

    // Richiesta di pagamento
    const [payOpen, setPayOpen] = useState(false);
    const [pay, setPay] = useState({ full_name: '', fiscal_code: '', address: '', iban: '', accept_occasional: false });
    const [payErrors, setPayErrors] = useState<Record<string, string>>({});

    const notify = (type: Msg['type'], text: string) => { setMessage({ type, text }); setOpenSnackbar(true); };

    const load = useCallback(() => {
        api.get('/api/pr/me/')
            .then((res: any) => setMe(res.data))
            .catch(() => setMe(null))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => { load(); }, [load]);

    const code = me?.profile?.code;
    useEffect(() => {
        if (!code) return;
        api.get('/api/pr/me/qr/', { params: { origin: window.location.origin } })
            .then((res: any) => setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(res.data.svg)}`))
            .catch(() => setQr(''));
    }, [code]);

    if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;
    if (!me) return <Alert severity="error">Non riesco a caricare il programma PR. Riprova tra poco.</Alert>;

    const shareLink = me.profile
        ? `${window.location.origin}${APP_BASE_PATH.replace(/\/+$/, '')}${me.profile.share_path}`
        : '';

    const copy = (text: string, what: string) => {
        navigator.clipboard.writeText(text).then(() => notify('success', `${what} copiato!`))
            .catch(() => notify('error', 'Copia non riuscita.'));
    };

    const join = () => {
        setJoinError('');
        api.post('/api/pr/join/', { accept_terms: accept, nickname })
            .then(() => { notify('success', 'Ora sei un PR!'); load(); })
            .catch((e: any) => setJoinError(apiError(e, 'Non è stato possibile completare l\'iscrizione.')));
    };

    const saveCode = () => {
        setCodeError('');
        api.post('/api/pr/me/code/', { code: newCode })
            .then(() => { setCodeOpen(false); notify('success', 'Codice aggiornato!'); load(); })
            .catch((e: any) => setCodeError(apiError(e, 'Codice non valido.')));
    };

    const toggleBoard = (eventId: number) => {
        if (boards[eventId]) {
            const next = { ...boards };
            delete next[eventId];
            setBoards(next);
            return;
        }
        api.get('/api/pr/leaderboard/', { params: { event: eventId } })
            .then((res: any) => setBoards({ ...boards, [eventId]: res.data }))
            .catch(() => notify('error', 'Classifica non disponibile.'));
    };

    const setLeaderboardVisible = (visible: boolean) => {
        api.patch('/api/pr/me/', { show_in_leaderboard: visible }).then(load)
            .catch(() => notify('error', 'Impostazione non salvata.'));
    };

    const requestPayout = () => {
        setPayErrors({});
        api.post('/api/pr/me/payout-request/', pay)
            .then(() => { setPayOpen(false); notify('success', 'Richiesta di pagamento inviata.'); load(); })
            .catch((e: any) => {
                const d = e?.response?.data || {};
                if (d.detail) setPayErrors({ _: d.detail });
                else setPayErrors(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v)])));
            });
    };

    const downloadQr = () => {
        const a = document.createElement('a');
        a.href = qr;
        a.download = `qr-pr-${code}.svg`;
        a.click();
    };

    const title = (
        <Typography variant={isMobile ? 'h5' : 'h4'} gutterBottom fontWeight="bold" sx={{ mb: isMobile ? 3 : 5 }}>
            Programma PR
        </Typography>
    );

    // --- non ancora PR ------------------------------------------------------
    if (!me.is_pr || !me.profile) {
        return (
            <Box sx={{ width: '100%' }}>
                {title}
                <Paper elevation={0} sx={{ p: isMobile ? 3 : 4, border: '1px solid', borderColor: 'divider', borderRadius: 3, maxWidth: 640 }}>
                    <Typography variant="h6" fontWeight="bold" gutterBottom>Diventa PR</Typography>
                    <Typography variant="body1" color="text.secondary" sx={{ mb: 2 }}>
                        Porta i tuoi amici alla festa: ricevi un link personale e un codice sconto che puoi scegliere tu.
                        Per ogni biglietto pagato con il tuo link o il tuo codice maturi una provvigione,
                        che paghiamo dopo la festa, a rimborsi chiusi.
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Vedrai solo numeri (clic, biglietti, provvigioni): mai i dati delle persone che comprano.
                        Nella classifica dei PR compare solo il tuo nickname.
                    </Typography>
                    {!me.nickname && (
                        <AppTextField
                            fullWidth label="Nickname pubblico" value={nickname} sx={{ mb: 2 }}
                            helperText="Compare nella classifica dei PR. Non usare nome, cognome o email."
                            onChange={(e: any) => setNickname(e.target.value)}
                        />
                    )}
                    {/* TODO legale: link al testo del regolamento PR quando sarà scritto (05_Biglietteria). */}
                    <FormControlLabel
                        control={<Checkbox checked={accept} onChange={(e) => setAccept(e.target.checked)} />}
                        label="Ho letto e accetto il regolamento PR"
                    />
                    {joinError && <Alert severity="error" sx={{ mt: 2 }}>{joinError}</Alert>}
                    <Box sx={{ mt: 2 }}>
                        <Button variant="contained" size="large" disabled={!accept || (!me.nickname && !nickname.trim())}
                            onClick={join} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 'bold' }}>
                            Diventa PR
                        </Button>
                    </Box>
                </Paper>
            </Box>
        );
    }

    const p = me.profile;
    const t = me.totals!;
    const payout = me.payout!;

    // --- dashboard del PR ---------------------------------------------------
    return (
        <Box sx={{ width: '100%' }}>
            {title}

            {p.status === 'suspended' && (
                <Alert severity="warning" sx={{ mb: 3 }}>
                    Il tuo profilo PR è sospeso: link e codice non funzionano.
                    {p.suspended_reason ? ` Motivo: ${p.suspended_reason}.` : ''} Per chiarimenti scrivici.
                </Alert>
            )}

            <Grid container spacing={isMobile ? 2 : 3} sx={{ mb: 4 }}>
                <Grid size={{ xs: 12, md: 7 }}>
                    <Paper elevation={0} sx={{ p: isMobile ? 3 : 4, border: '1px solid', borderColor: 'divider', borderRadius: 3, height: '100%' }}>
                        <Typography variant="subtitle2" color="text.secondary" sx={{ fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: 1 }}>
                            Il tuo codice sconto
                        </Typography>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 2 }}>
                            <Typography variant={isMobile ? 'h4' : 'h3'} fontWeight={900} sx={{ color: 'primary.main', letterSpacing: 2, wordBreak: 'break-all' }}>
                                {p.code}
                            </Typography>
                            <Tooltip title="Copia codice">
                                <IconButton aria-label="Copia codice" onClick={() => copy(p.code, 'Codice')}><ContentCopyIcon /></IconButton>
                            </Tooltip>
                            <Tooltip title={p.code_changes_left > 0 ? `Cambia codice (ancora ${p.code_changes_left})` : 'Hai finito i cambi di codice'}>
                                <span>
                                    <IconButton aria-label="Cambia codice" disabled={p.code_changes_left <= 0 || p.status !== 'active'}
                                        onClick={() => { setNewCode(p.code); setCodeError(''); setCodeOpen(true); }}>
                                        <EditIcon />
                                    </IconButton>
                                </span>
                            </Tooltip>
                        </Box>
                        <Typography variant="subtitle2" color="text.secondary" sx={{ fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: 1 }}>
                            Il tuo link
                        </Typography>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                            <Typography variant="body1" sx={{ wordBreak: 'break-all', fontFamily: 'monospace' }}>{shareLink}</Typography>
                            <Tooltip title="Copia link">
                                <IconButton aria-label="Copia link" onClick={() => copy(shareLink, 'Link')}><ContentCopyIcon /></IconButton>
                            </Tooltip>
                        </Box>
                        <Typography variant="body2" color="text.secondary">
                            Chi apre il link viene ricordato per 30 giorni. Se poi usa il codice di un altro PR, vale il codice.
                        </Typography>
                        <FormControlLabel sx={{ mt: 2 }}
                            control={<Switch checked={p.show_in_leaderboard} onChange={(e) => setLeaderboardVisible(e.target.checked)} />}
                            label={`Mostrami nella classifica dei PR${me.nickname ? ` come "${me.nickname}"` : ''}`}
                        />
                    </Paper>
                </Grid>
                <Grid size={{ xs: 12, md: 5 }}>
                    <Paper elevation={0} sx={{ p: 3, border: '1px solid', borderColor: 'divider', borderRadius: 3, height: '100%',
                                              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
                        {qr ? (
                            <Box component="img" src={qr} alt={`QR del link ${shareLink}`}
                                 sx={{ width: isMobile ? 200 : 220, height: isMobile ? 200 : 220, bgcolor: '#fff', p: 1, borderRadius: 2 }} />
                        ) : <CircularProgress />}
                        <Typography variant="body2" color="text.secondary" textAlign="center">Fallo inquadrare: apre il tuo link.</Typography>
                        <Button size="small" startIcon={<DownloadIcon />} disabled={!qr} onClick={downloadQr} sx={{ textTransform: 'none' }}>
                            Scarica il QR
                        </Button>
                    </Paper>
                </Grid>
            </Grid>

            <Grid container spacing={2} sx={{ mb: 4 }}>
                <Grid size={{ xs: 6, md: 3 }}><Stat label="Clic sul link (30 gg)" value={t.clicks_30d} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><Stat label="Biglietti venduti" value={t.tickets_sold} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><Stat label="Provvigione maturata" value={euro(t.commission_accrued_cents)} /></Grid>
                <Grid size={{ xs: 6, md: 3 }}><Stat label="Provvigione pagata" value={euro(t.commission_paid_cents)} /></Grid>
            </Grid>

            <Typography variant={isMobile ? 'h6' : 'h5'} fontWeight="bold" sx={{ mb: 2 }}>Eventi</Typography>
            {(me.events || []).length === 0 && (
                <Typography color="text.secondary" sx={{ mb: 4 }}>Per ora nessun evento ha il programma PR aperto.</Typography>
            )}
            {(me.events || []).map((row) => (
                <Paper key={row.event.id} elevation={0} sx={{ p: isMobile ? 2 : 3, mb: 2, border: '1px solid', borderColor: 'divider', borderRadius: 3 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
                        <Box>
                            <Typography variant="h6" fontWeight="bold">{row.event.title}</Typography>
                            {row.event.date && (
                                <Typography variant="body2" color="text.secondary">
                                    {new Date(row.event.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}
                                </Typography>
                            )}
                            <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap' }}>
                                {!row.programme_open && <Chip size="small" label="Programma chiuso" />}
                                {row.rules?.discount && <Chip size="small" color="primary" label={`Sconto cliente ${row.rules.discount.label}`} />}
                                {row.rules && !row.rules.discount && <Chip size="small" label="Nessuno sconto per il cliente" />}
                                {row.rules && row.rules.commission_cents > 0 && (
                                    <Chip size="small" color="success" label={`${euro(row.rules.commission_cents)} a biglietto`} />
                                )}
                                {row.rules?.commission_levels.map((l) => (
                                    <Chip key={l.from_ticket} size="small" variant="outlined"
                                          label={`dal ${l.from_ticket}° biglietto: ${euro(l.commission_cents)}`} />
                                ))}
                            </Box>
                        </Box>
                        <Button size="small" startIcon={<EmojiEventsIcon />} onClick={() => toggleBoard(row.event.id)} sx={{ textTransform: 'none' }}>
                            {boards[row.event.id] ? 'Nascondi classifica' : 'Classifica'}
                        </Button>
                    </Box>
                    <Grid container spacing={2} sx={{ mt: 1 }}>
                        <Grid size={{ xs: 6, md: 3 }}><Stat label="Biglietti" value={row.tickets_sold} /></Grid>
                        <Grid size={{ xs: 6, md: 3 }}><Stat label="Maturata" value={euro(row.commission_accrued_cents)} /></Grid>
                        <Grid size={{ xs: 6, md: 3 }}><Stat label="Pagata" value={euro(row.commission_paid_cents)} /></Grid>
                        <Grid size={{ xs: 6, md: 3 }}>
                            <Stat label="Posizione" value={row.rank ? `${row.rank}° su ${row.participants}` : '-'} />
                        </Grid>
                    </Grid>
                    {boards[row.event.id] && (
                        <Table size="small" sx={{ mt: 2 }}>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={{ fontWeight: 'bold' }}>#</TableCell>
                                    <TableCell sx={{ fontWeight: 'bold' }}>PR</TableCell>
                                    <TableCell sx={{ fontWeight: 'bold' }} align="right">Biglietti</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {boards[row.event.id].top.length === 0 && (
                                    <TableRow><TableCell colSpan={3}>Ancora nessuna vendita.</TableCell></TableRow>
                                )}
                                {boards[row.event.id].top.map((x, i) => (
                                    <TableRow key={i} selected={x.is_me}>
                                        <TableCell>{x.rank}</TableCell>
                                        <TableCell>{x.nickname}{x.is_me ? ' (tu)' : ''}</TableCell>
                                        <TableCell align="right">{x.tickets}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </Paper>
            ))}

            <Typography variant={isMobile ? 'h6' : 'h5'} fontWeight="bold" sx={{ mt: 4, mb: 2 }}>Pagamento delle provvigioni</Typography>
            <Paper elevation={0} sx={{ p: isMobile ? 2 : 3, border: '1px solid', borderColor: 'divider', borderRadius: 3 }}>
                <Typography variant="body1">
                    Da pagare ora: <b>{euro(payout.payable_cents)}</b>
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    Le provvigioni si pagano dopo la festa, a rimborsi chiusi, con bonifico. Puoi chiedere il pagamento
                    da {euro(me.payout_threshold_cents)}. Se un biglietto viene rimborsato, la sua provvigione si annulla.
                </Typography>
                {payout.open_request && (
                    <Alert severity="info" sx={{ mb: 2 }}>
                        Richiesta inviata il {new Date(payout.open_request.requested_at).toLocaleDateString('it-IT')}: ti paghiamo appena possibile.
                    </Alert>
                )}
                {payout.details && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Dati salvati: {payout.details.full_name} · CF {payout.details.fiscal_code} · IBAN {payout.details.iban}
                    </Typography>
                )}
                <Button variant="contained" disabled={!payout.can_request} onClick={() => { setPayErrors({}); setPayOpen(true); }}
                    sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 'bold' }}>
                    {payout.open_request ? 'Aggiorna la richiesta' : 'Chiedi il pagamento'}
                </Button>
                {payout.history.length > 0 && (
                    <Table size="small" sx={{ mt: 3 }}>
                        <TableHead>
                            <TableRow>
                                <TableCell sx={{ fontWeight: 'bold' }}>Pagato il</TableCell>
                                <TableCell sx={{ fontWeight: 'bold' }}>Riferimento</TableCell>
                                <TableCell sx={{ fontWeight: 'bold' }} align="right">Importo</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {payout.history.map((h, i) => (
                                <TableRow key={i}>
                                    <TableCell>{new Date(h.paid_at).toLocaleDateString('it-IT')}</TableCell>
                                    <TableCell>{h.reference || '-'}</TableCell>
                                    <TableCell align="right">{euro(h.amount_cents)}</TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </Paper>

            <Dialog open={codeOpen} onClose={() => setCodeOpen(false)} fullWidth maxWidth="xs">
                <DialogTitle sx={{ fontWeight: 'bold' }}>Cambia il tuo codice</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Solo lettere e numeri, da {me.code_rules.min_length} a {me.code_rules.max_length} caratteri.
                        Le vendite fatte restano tue; il vecchio codice smette di funzionare e nessun altro potrà prenderlo.
                        Puoi cambiarlo ancora {p.code_changes_left} {p.code_changes_left === 1 ? 'volta' : 'volte'}.
                    </Typography>
                    <AppTextField
                        autoFocus fullWidth label="Nuovo codice" value={newCode}
                        error={!!codeError} helperText={codeError}
                        onChange={(e: any) => {
                            const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                            if (v.length <= me.code_rules.max_length) { setNewCode(v); setCodeError(''); }
                        }}
                        inputProps={{ style: { letterSpacing: 1 } }}
                    />
                </DialogContent>
                <DialogActions sx={{ p: 3 }}>
                    <Button onClick={() => setCodeOpen(false)} sx={{ textTransform: 'none' }}>Annulla</Button>
                    <Button variant="contained" onClick={saveCode}
                        disabled={newCode.length < me.code_rules.min_length || newCode === p.code}
                        sx={{ textTransform: 'none', fontWeight: 'bold' }}>
                        Salva
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog open={payOpen} onClose={() => setPayOpen(false)} fullWidth maxWidth="sm">
                <DialogTitle sx={{ fontWeight: 'bold' }}>Chiedi il pagamento</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Ci servono questi dati solo per pagarti e per gli obblighi fiscali. Li vede solo chi gestisce i pagamenti dei PR.
                    </Typography>
                    {payErrors._ && <Alert severity="error" sx={{ mb: 2 }}>{payErrors._}</Alert>}
                    <AppTextField fullWidth label="Nome e cognome" sx={{ mb: 2 }} value={pay.full_name}
                        error={!!payErrors.full_name} helperText={payErrors.full_name}
                        onChange={(e: any) => setPay({ ...pay, full_name: e.target.value })} />
                    <AppTextField fullWidth label="Codice fiscale" sx={{ mb: 2 }} value={pay.fiscal_code}
                        error={!!payErrors.fiscal_code} helperText={payErrors.fiscal_code}
                        onChange={(e: any) => setPay({ ...pay, fiscal_code: e.target.value.toUpperCase() })} />
                    <AppTextField fullWidth label="Indirizzo di residenza" sx={{ mb: 2 }} value={pay.address}
                        error={!!payErrors.address} helperText={payErrors.address}
                        onChange={(e: any) => setPay({ ...pay, address: e.target.value })} />
                    <AppTextField fullWidth label="IBAN" sx={{ mb: 2 }} value={pay.iban}
                        error={!!payErrors.iban} helperText={payErrors.iban}
                        onChange={(e: any) => setPay({ ...pay, iban: e.target.value.toUpperCase() })} />
                    {/* TODO legale: testo della prestazione occasionale da confermare con il commercialista. */}
                    <FormControlLabel
                        control={<Checkbox checked={pay.accept_occasional} onChange={(e) => setPay({ ...pay, accept_occasional: e.target.checked })} />}
                        label="Confermo che si tratta di una prestazione occasionale e che riceverò una ricevuta da firmare."
                    />
                </DialogContent>
                <DialogActions sx={{ p: 3 }}>
                    <Button onClick={() => setPayOpen(false)} sx={{ textTransform: 'none' }}>Annulla</Button>
                    <Button variant="contained" onClick={requestPayout} disabled={!pay.accept_occasional}
                        sx={{ textTransform: 'none', fontWeight: 'bold' }}>
                        Invia la richiesta
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

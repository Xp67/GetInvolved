// Servizi ELEFIX: add-on del sito (attivo / non attivo / non disponibile), cosa
// sbloccano, il fallback in uso e il link per attivarli sul portale ELEFIX (guida
// ELEFIX "Servizi e Add-on", §19-§20), più PageSpeed della home (§23) e la scheda
// Google Business Profile (§21, solo con l'add-on attivo e non nascosto dal portale).
// Permessi: services.view (add-on, PageSpeed) e services.google_business (scheda Google).

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Link, Paper, Stack, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { BlockTitle, SectionHeader, StatusPill, type Tone } from '../biglietteria/components/panel';
import { apiErrorMessage } from '../biglietteria/api';
import { getServizi } from './api';
import type { AddonServizio, Servizi, ServizioIncluso } from './types';
import PageSpeedCard from './PageSpeedCard';
import GoogleBusinessCard from './GoogleBusinessCard';

const STATO: Record<AddonServizio['stato'], { label: string; tone: Tone }> = {
    attivo: { label: 'Attivo', tone: 'ok' },
    non_attivo: { label: 'Non attivo', tone: 'neutral' },
    non_disponibile: { label: 'Non disponibile', tone: 'warn' },
};

const INCLUSO: Record<ServizioIncluso['stato'], { label: string; tone: Tone }> = {
    usato: { label: 'In uso', tone: 'ok' },
    parziale: { label: 'In parte', tone: 'warn' },
    non_applicabile: { label: 'Non serve', tone: 'neutral' },
    da_decidere: { label: 'Da decidere', tone: 'info' },
};

export function AddonCard({ addon }: { addon: AddonServizio }) {
    const s = STATO[addon.stato];
    const attivo = addon.stato === 'attivo';
    return (
        <Paper variant="outlined" sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1 }} data-testid={`addon-${addon.slug}`}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                <Typography component="h4" sx={{ fontWeight: 700, flex: '1 1 auto' }}>{addon.nome}</Typography>
                <StatusPill label={s.label} tone={s.tone} testId={`addon-stato-${addon.slug}`} />
                {addon.in_sospeso && <StatusPill label="Pagamento in sospeso" tone="warn" />}
                {!addon.visibile && <StatusPill label="Nascosto dal portale" tone="neutral"
                    title="Il cliente ha nascosto questa sezione dal portale ELEFIX" />}
            </Box>
            <Typography variant="body2"><strong>Sblocca:</strong> {addon.sblocca || addon.descrizione || '—'}</Typography>
            {addon.fallback && (
                <Typography variant="body2" color={attivo ? 'text.secondary' : 'text.primary'}>
                    <strong>{attivo ? 'Senza add-on:' : 'Ora, senza add-on:'}</strong> {addon.fallback}
                </Typography>
            )}
            {attivo && addon.dove && (
                <Typography variant="body2" color="text.secondary">Dove: {addon.dove}</Typography>
            )}
            {addon.in_attesa_riavvio && (
                <Typography variant="body2" color="text.secondary">
                    Attivato su ELEFIX: il sito lo usa dopo il riavvio automatico del container (circa un minuto).
                </Typography>
            )}
            {addon.solo_team && !attivo && (
                <Typography variant="body2" color="text.secondary">
                    Non ancora a listino: lo attiva il team ELEFIX su richiesta.
                </Typography>
            )}
            {addon.link && (
                <Box>
                    <Button size="small" variant={attivo ? 'text' : 'outlined'} href={addon.link} target="_blank"
                        rel="noopener noreferrer" endIcon={<OpenInNewIcon fontSize="small" />} sx={{ minHeight: 40 }}>
                        {addon.link_label}
                    </Button>
                </Box>
            )}
            {addon.sezione_guida && (
                <Typography variant="caption" color="text.secondary">Guida ELEFIX {addon.sezione_guida}</Typography>
            )}
        </Paper>
    );
}

function gruppi(addons: AddonServizio[]) {
    const out: { label: string; items: AddonServizio[] }[] = [];
    for (const a of addons) {
        const g = out.find((x) => x.label === a.gruppo_label);
        if (g) g.items.push(a);
        else out.push({ label: a.gruppo_label || 'Altro', items: [a] });
    }
    return out;
}

const grid = { display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))', xl: 'repeat(3, minmax(0, 1fr))' } };

export default function ServiziSection({ hasPermission }: { hasPermission?: (perm: string) => boolean }) {
    const puoVedere = hasPermission ? hasPermission('services.view') : true;
    const puoGoogle = hasPermission ? hasPermission('services.google_business') : true;
    const [data, setData] = useState<Servizi | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async (aggiorna = false) => {
        if (!puoVedere) return;
        setBusy(true);
        try {
            setData(await getServizi(aggiorna));
            setError('');
        } catch (e) {
            setError(apiErrorMessage(e, 'Stato dei servizi non disponibile.'));
        } finally {
            setBusy(false);
        }
    }, [puoVedere]);

    useEffect(() => { load(); }, [load]);

    const blocchi = useMemo(() => gruppi(data?.addons ?? []), [data]);
    const attivi = data?.addons.filter((a) => a.stato === 'attivo').length ?? 0;

    return (
        <Box>
            <SectionHeader
                title="Servizi ELEFIX"
                intro="Gli add-on di ELEFIX per questo sito: cosa è attivo, cosa sblocca e cosa succede senza. Si attivano dal portale ELEFIX; il sito funziona anche senza."
                actions={puoVedere ? (
                    <Button variant="outlined" startIcon={busy ? <CircularProgress size={16} /> : <RefreshIcon />}
                        onClick={() => load(true)} disabled={busy}>Aggiorna</Button>
                ) : undefined}
            />
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {data && !data.elefix_configurato && (
                <Alert severity="info" sx={{ mb: 2 }}>
                    ELEFIX non è collegato (sviluppo locale): lo stato degli add-on viene dalle variabili d'ambiente.
                </Alert>
            )}
            {data && data.elefix_configurato && !data.listing_disponibile && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                    ELEFIX non risponde: lo stato viene dalle variabili del container e potrebbe non essere aggiornato.
                </Alert>
            )}

            {puoGoogle && <GoogleBusinessCard />}

            {puoVedere && (
                <>
                    <PageSpeedCard />
                    <Box component="section" sx={{ mb: 3 }} aria-label="Add-on">
                        <BlockTitle>Add-on a pagamento{data ? ` · ${attivi} attivi su ${data.addons.length}` : ''}</BlockTitle>
                        {!data && !error && <CircularProgress size={24} aria-label="Caricamento" />}
                        <Stack spacing={2.5}>
                            {blocchi.map((g) => (
                                <Box key={g.label}>
                                    <Typography variant="overline" color="text.secondary">{g.label}</Typography>
                                    <Box sx={grid}>{g.items.map((a) => <AddonCard key={a.slug} addon={a} />)}</Box>
                                </Box>
                            ))}
                        </Stack>
                        {data?.portale_url && (
                            <Typography variant="body2" sx={{ mt: 2 }}>
                                Abbonamenti e fatture degli add-on: <Link href={data.portale_url} target="_blank" rel="noopener noreferrer">portale ELEFIX</Link>.
                            </Typography>
                        )}
                    </Box>
                    {data && (
                        <Box component="section" aria-label="Servizi inclusi">
                            <BlockTitle>Servizi inclusi (gratuiti)</BlockTitle>
                            <Paper variant="outlined">
                                {data.servizi_inclusi.map((s, i) => (
                                    <Box key={s.chiave} sx={{
                                        display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', px: 2, py: 1.25,
                                        borderTop: i ? '1px solid' : 0, borderColor: 'divider',
                                    }}>
                                        <Typography sx={{ fontWeight: 600, flex: '1 1 200px' }}>{s.nome}</Typography>
                                        <StatusPill label={INCLUSO[s.stato].label} tone={INCLUSO[s.stato].tone} />
                                        <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 100%' }}>
                                            {s.nota} <Box component="span" sx={{ whiteSpace: 'nowrap' }}>({s.sezione_guida})</Box>
                                        </Typography>
                                    </Box>
                                ))}
                            </Paper>
                        </Box>
                    )}
                </>
            )}
        </Box>
    );
}

// Sezione "Statistiche" del pannello (permesso `site.stats_view`, Super Admin di base).
// Visite del sito dalla dashboard GA4 che ELEFIX aggrega per l'istanza (GET
// /api/elefix/analytics/, guida prodotti ELEFIX §7.5): visitatori e pagine viste nel
// periodo, andamento per giorno, pagine più viste, da dove arrivano. Accanto, i numeri
// della festa che non hanno bisogno di GA4 (biglietti, giocatori), se l'utente li può vedere.
// Logica in ./dati.ts; grafici a barre semplici, senza librerie.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
    Alert, Box, LinearProgress, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import api from '../api';
import { BigNumber } from '../biglietteria/components/common';
import { BlockTitle, KpiGrid, SectionHeader, StatusPill, tabular } from '../biglietteria/components/panel';
import { getEventStats } from '../biglietteria/api';
import type { EventStats } from '../biglietteria/types';
import { formatEuro } from '../biglietteria/format';
import { leggiGiochi } from '../giochi/api';
import type { GiocoEvento } from '../giochi/obiettivi';
import { usePanelSession } from '../components/shell/usePanelSession';
import { canAccessSection, type AppUser } from '../utils/permissionUtils';
import {
    NOTA_CONSENSO, PERIODI, giornoBreve, nomePagina, numero, numeriGiochi, vistaDa,
    type DashboardApi, type Giorno, type Periodo,
} from './dati';

const cobalt = '#2f4fd6'; // --p-cobalt, panelTheme
const cobaltTenue = '#c9d3f5';

/** Barra orizzontale con etichetta e valore (pagine, sorgenti, dispositivi). */
function Riga({ nome, sotto, valore, quota }: { nome: string; sotto?: string; valore: string; quota: number }) {
    return (
        <Box sx={{ py: 1, ...tabular }}>
            <Stack direction="row" spacing={1} alignItems="baseline" justifyContent="space-between">
                <Typography sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>{nome}</Typography>
                <Typography sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{valore}</Typography>
            </Stack>
            {sotto && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{sotto}</Typography>}
            <Box sx={{ mt: 0.5, height: 6, borderRadius: '3px', bgcolor: 'action.hover', overflow: 'hidden' }} aria-hidden>
                <Box sx={{ width: `${Math.max(2, Math.min(100, quota))}%`, height: '100%', bgcolor: cobalt }} />
            </Box>
        </Box>
    );
}

/** Pagine viste per giorno: barre SVG, visitatori come barra interna più scura. */
function Andamento({ giorni }: { giorni: Giorno[] }) {
    const max = Math.max(1, ...giorni.map((g) => Math.max(g.views, g.users)));
    const w = 10;
    const totale = giorni.reduce((t, g) => t + g.views, 0);
    const etichette = giorni.length > 7
        ? [giorni[0], giorni[Math.floor(giorni.length / 2)], giorni[giorni.length - 1]]
        : giorni;
    return (
        <Paper sx={{ p: 2, mb: 3 }}>
            <BlockTitle actions={<Typography variant="caption" color="text.secondary" sx={tabular}>massimo {numero(max)} al giorno</Typography>}>
                Andamento per giorno
            </BlockTitle>
            <Box component="svg" viewBox={`0 0 ${giorni.length * w} 100`} preserveAspectRatio="none"
                role="img" aria-label={`Pagine viste per giorno: ${numero(totale)} in ${giorni.length} giorni`}
                sx={{ display: 'block', width: '100%', height: { xs: 120, md: 160 } }}>
                {giorni.map((g, i) => {
                    const hv = (g.views / max) * 96;
                    const hu = (g.users / max) * 96;
                    return (
                        <g key={g.date}>
                            <title>{`${giornoBreve(g.date)}: ${numero(g.views)} pagine viste, ${numero(g.users)} visitatori`}</title>
                            <rect x={i * w + 1} y={100 - hv} width={w - 2} height={hv} fill={cobaltTenue} />
                            <rect x={i * w + 2.5} y={100 - hu} width={w - 5} height={hu} fill={cobalt} />
                        </g>
                    );
                })}
            </Box>
            <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5, ...tabular }}>
                {etichette.map((g) => <Typography key={g.date} variant="caption" color="text.secondary">{giornoBreve(g.date)}</Typography>)}
            </Stack>
            <Stack direction="row" spacing={2} sx={{ mt: 1, flexWrap: 'wrap' }}>
                <Legenda colore={cobaltTenue} testo="Pagine viste" />
                <Legenda colore={cobalt} testo="Visitatori" />
            </Stack>
        </Paper>
    );
}

function Legenda({ colore, testo }: { colore: string; testo: string }) {
    return (
        <Stack direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 12, height: 12, borderRadius: '2px', bgcolor: colore }} aria-hidden />
            <Typography variant="caption">{testo}</Typography>
        </Stack>
    );
}

function Riquadro({ titolo, nota, children }: { titolo: string; nota?: string; children: ReactNode }) {
    return (
        <Paper sx={{ p: 2, minWidth: 0 }}>
            <BlockTitle actions={nota ? <Typography variant="caption" color="text.secondary">{nota}</Typography> : undefined}>{titolo}</BlockTitle>
            {children}
        </Paper>
    );
}

function Vuoto({ testo }: { testo: string }) {
    return <Typography variant="body2" color="text.secondary">{testo}</Typography>;
}

/** Stato senza numeri: perché e cosa succede dopo. */
function Avviso({ titolo, testo, dettaglio }: { titolo: string; testo: string; dettaglio?: string }) {
    return (
        <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3, display: 'flex', gap: 2, alignItems: 'flex-start' }} data-testid="statistiche-avviso">
            <InsightsOutlinedIcon sx={{ color: cobalt, mt: '2px' }} aria-hidden />
            <Box sx={{ minWidth: 0 }}>
                <Typography component="h3" sx={{ fontWeight: 700, fontSize: '1rem' }}>{titolo}</Typography>
                <Typography variant="body2" sx={{ mt: 0.5, maxWidth: '72ch' }}>{testo}</Typography>
                {dettaglio && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, overflowWrap: 'anywhere' }}>{dettaglio}</Typography>}
            </Box>
        </Paper>
    );
}

function VisiteDelSito({ dati, periodo }: { dati: DashboardApi | null; periodo: Periodo }) {
    const vista = useMemo(() => vistaDa(dati, periodo), [dati, periodo]);
    if (vista.stato === 'non_disponibile') return <Avviso titolo={vista.titolo} testo={vista.testo} dettaglio={vista.dettaglio} />;
    if (vista.stato === 'vuota') {
        return (
            <Avviso titolo="Ancora nessuna visita registrata"
                testo={`Google Analytics è attivo su questo sito, ma non ha ancora contato visite. ${NOTA_CONSENSO}`}
                dettaglio={vista.measurementId ? `Proprietà ${vista.measurementId}` : undefined} />
        );
    }
    const r = vista.riepilogo;
    const maxPagina = Math.max(1, ...vista.pagine.map((p) => p.views));
    return (
        <Box data-testid="statistiche-visite">
            <KpiGrid>
                <BigNumber label="Visitatori" value={numero(r.users)} hint={`ultimi ${periodo} giorni`} />
                <BigNumber label="Visite" value={numero(r.sessions)} hint="sessioni sul sito" />
                <BigNumber label="Pagine viste" value={numero(r.page_views)} hint={r.sessions ? `${(r.page_views / r.sessions).toLocaleString('it-IT', { maximumFractionDigits: 1 })} per visita` : undefined} />
                {vista.oraSulSito !== null && <BigNumber label="Sul sito ora" value={numero(vista.oraSulSito)} hint="ultimi 30 minuti" />}
            </KpiGrid>

            <Andamento giorni={vista.giorni} />

            <Box sx={{ display: 'grid', gap: 1.5, mb: 3, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' } }}>
                <Riquadro titolo="Pagine più viste" nota="ultimi 7 giorni">
                    {vista.pagine.length === 0 ? <Vuoto testo="Nessuna pagina vista." /> : vista.pagine.map((p) => (
                        <Riga key={p.path} nome={nomePagina(p)} sotto={p.path} valore={numero(p.views)} quota={(p.views / maxPagina) * 100} />
                    ))}
                </Riquadro>
                <Riquadro titolo="Da dove arrivano" nota="visite, ultimi 7 giorni">
                    {vista.sorgenti.length === 0 ? <Vuoto testo="Nessuna visita." /> : vista.sorgenti.map((s) => (
                        <Riga key={s.channel} nome={s.etichetta} valore={`${s.quota}%`} sotto={`${numero(s.sessions)} visite`} quota={s.quota} />
                    ))}
                </Riquadro>
                <Riquadro titolo="Dispositivi">
                    {vista.dispositivi ? vista.dispositivi.map((d) => (
                        <Riga key={d.device} nome={d.etichetta} valore={`${d.quota}%`} sotto={`${numero(d.users)} visitatori`} quota={d.quota} />
                    )) : <Vuoto testo="ELEFIX per ora non manda la divisione fra telefono, computer e tablet: comparirà qui quando sarà disponibile." />}
                </Riquadro>
            </Box>
            {periodo === 30 && (
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: -1.5, mb: 3 }}>
                    Pagine e provenienza sono sempre degli ultimi 7 giorni: ELEFIX non le calcola su periodi più lunghi.
                </Typography>
            )}
        </Box>
    );
}

/** Numeri della festa dal sito stesso: niente GA4, niente cookie. */
function NumeriFesta({ user }: { user: AppUser | null }) {
    const { event } = usePanelSession();
    const vediVendite = canAccessSection(user, 'vendite');
    const vediGiochi = canAccessSection(user, 'giochi');
    const [vendite, setVendite] = useState<EventStats | null>(null);
    const [giochi, setGiochi] = useState<GiocoEvento[] | null>(null);
    const [errore, setErrore] = useState(false);
    const eventoId = event?.id;

    useEffect(() => {
        if (!eventoId) return;
        let vivo = true;
        if (vediVendite) getEventStats(eventoId).then((s) => vivo && setVendite(s)).catch(() => vivo && setErrore(true));
        if (vediGiochi) leggiGiochi(eventoId).then((g) => vivo && setGiochi(g)).catch(() => vivo && setErrore(true));
        return () => { vivo = false; };
    }, [eventoId, vediVendite, vediGiochi]);

    if (!vediVendite && !vediGiochi) return null;
    const ng = giochi ? numeriGiochi(giochi) : null;

    return (
        <Box component="section" aria-labelledby="numeri-festa" sx={{ mt: 1 }} data-testid="statistiche-festa">
            <Typography id="numeri-festa" component="h3" sx={{ fontSize: '1.25rem', fontWeight: 700, mb: 0.5 }}>Numeri della festa</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {event ? <>Dal sito stesso, senza cookie: <b>{event.title}</b>.</> : 'Nessun evento pubblicato: i numeri compaiono con la prossima festa.'}
            </Typography>
            {errore && <Alert severity="warning" sx={{ mb: 2 }}>Alcuni numeri della festa non si sono caricati. Riapri la sezione per riprovare.</Alert>}
            {event && (
                <>
                    <KpiGrid>
                        {vediVendite && (vendite ? (
                            <>
                                <BigNumber label="Biglietti venduti" value={numero(vendite.totals.sold)} hint={`${numero(vendite.totals.orders_paid)} ordini pagati`} />
                                <BigNumber label="Incasso netto" value={formatEuro(vendite.totals.net_cents)} />
                                <BigNumber label="Entrati" value={numero(vendite.totals.checked_in)} hint={`${numero(vendite.totals.not_checked_in)} da entrare`} />
                            </>
                        ) : !errore && <BigNumber label="Biglietti venduti" value="…" />)}
                        {vediGiochi && ng && <BigNumber label="Partite giocate" value={numero(ng.partite)} hint={`${ng.righe.length} giochi nell'evento`} />}
                    </KpiGrid>
                    {vediGiochi && ng && ng.righe.length > 0 && (
                        <Riquadro titolo="Giocatori per gioco">
                            {ng.righe.map((g, i) => (
                                <Riga key={`${g.nome}-${i}`} nome={g.nome} valore={numero(g.giocatori)}
                                    quota={(g.giocatori / Math.max(1, ng.righe[0].giocatori)) * 100}
                                    sotto={`${numero(g.partite_valide)} partite${g.attivo ? '' : ' · spento'}`} />
                            ))}
                        </Riquadro>
                    )}
                    {vediGiochi && ng && ng.righe.length === 0 && <Vuoto testo="L'evento non ha ancora giochi." />}
                </>
            )}
        </Box>
    );
}

export default function StatisticheSection({ user }: { user: AppUser | null }) {
    const [periodo, setPeriodo] = useState<Periodo>(7);
    const [dati, setDati] = useState<DashboardApi | null>(null);
    const [caricamento, setCaricamento] = useState(true);
    const [errore, setErrore] = useState('');

    useEffect(() => {
        let vivo = true;
        api.get<DashboardApi>('/api/elefix/analytics/')
            .then((r: { data: DashboardApi }) => { if (vivo) setDati(r.data); })
            .catch(() => { if (vivo) setErrore('Non riesco a leggere le statistiche delle visite. Riprova tra poco.'); })
            .finally(() => { if (vivo) setCaricamento(false); });
        return () => { vivo = false; };
    }, []);

    const attivo = dati?.available === true;
    return (
        <Box>
            <SectionHeader title="Statistiche"
                intro="Quante persone visitano il sito, cosa guardano e da dove arrivano. I numeri vengono da Google Analytics tramite ELEFIX."
                actions={attivo ? (
                    <ToggleButtonGroup exclusive size="small" value={periodo} aria-label="Periodo"
                        onChange={(_, v: Periodo | null) => v && setPeriodo(v)}>
                        {PERIODI.map((p) => <ToggleButton key={p} value={p} sx={{ minHeight: 44, px: 2 }}>{p} giorni</ToggleButton>)}
                    </ToggleButtonGroup>
                ) : dati ? <StatusPill label="Non attive" tone="neutral" /> : undefined} />
            {caricamento && <LinearProgress sx={{ mb: 3 }} aria-label="Caricamento delle statistiche" />}
            {errore && <Alert severity="error" sx={{ mb: 3 }}>{errore}</Alert>}
            {!caricamento && !errore && <VisiteDelSito dati={dati} periodo={periodo} />}
            <NumeriFesta user={user} />
        </Box>
    );
}

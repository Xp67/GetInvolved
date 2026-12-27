// Prestazioni della home misurate da ELEFIX con PageSpeed Insights (guida §23,
// servizio gratuito): ultimi punteggi mobile e desktop e andamento della finestra.
// Senza dati (sviluppo, primo audit non ancora fatto) un segnaposto, mai un errore.

import { useEffect, useState } from 'react';
import { Box, CircularProgress, Paper, Typography } from '@mui/material';
import { BlockTitle, StatusPill, tabular, type Tone } from '../biglietteria/components/panel';
import { getPageSpeed } from './api';
import type { PageSpeed, PageSpeedRun } from './types';

const REASON: Record<string, string> = {
    elefix_not_configured: 'I punteggi arrivano quando il sito gira su ELEFIX.',
    no_runs_yet: 'ELEFIX non ha ancora misurato il sito: i primi punteggi arrivano entro un giorno.',
};

/** Soglie di Google: 90+ buono, 50-89 da migliorare, sotto 50 scarso. */
export function scoreTone(score: number | null | undefined): Tone {
    if (score === null || score === undefined) return 'neutral';
    return score >= 90 ? 'ok' : score >= 50 ? 'warn' : 'danger';
}

const fmtMs = (ms: number | null) => (ms === null || ms === undefined ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

function Strategia({ label, run }: { label: string; run: PageSpeedRun | null }) {
    if (!run) {
        return (
            <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography sx={{ fontWeight: 700 }}>{label}</Typography>
                <Typography variant="body2" color="text.secondary">Nessuna misura ancora.</Typography>
            </Paper>
        );
    }
    const voci: [string, number | null][] = [
        ['Prestazioni', run.performance_score], ['Accessibilità', run.accessibility_score],
        ['Best practice', run.best_practices_score], ['SEO', run.seo_score],
    ];
    return (
        <Paper variant="outlined" sx={{ p: 2 }} data-testid={`pagespeed-${run.strategy}`}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
                <Typography sx={{ fontWeight: 700 }}>{label}</Typography>
                {run.run_at && (
                    <Typography variant="caption" color="text.secondary">
                        {new Date(run.run_at).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })}
                    </Typography>
                )}
            </Box>
            {run.error ? (
                <Typography variant="body2" color="error" sx={{ mt: 1 }}>Ultima misura non riuscita: {run.error}</Typography>
            ) : (
                <>
                    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 1, my: 1.5 }}>
                        {voci.map(([nome, v]) => (
                            <Box key={nome} sx={{ textAlign: 'center' }}>
                                <StatusPill label={<Box component="span" sx={tabular}>{v ?? '—'}</Box>} tone={scoreTone(v)} />
                                <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 0.5 }}>{nome}</Typography>
                            </Box>
                        ))}
                    </Box>
                    <Typography variant="body2" color="text.secondary" sx={tabular}>
                        LCP {fmtMs(run.lcp_ms)} · CLS {run.cls ?? '—'} · TBT {fmtMs(run.tbt_ms)} · TTFB {fmtMs(run.ttfb_ms)}
                    </Typography>
                </>
            )}
        </Paper>
    );
}

export default function PageSpeedCard() {
    const [data, setData] = useState<PageSpeed | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let alive = true;
        getPageSpeed(30).then((d) => alive && setData(d)).catch(() => alive && setFailed(true));
        return () => { alive = false; };
    }, []);

    const trend = data?.trend?.mobile?.map((p) => p.performance_score).filter((v): v is number => v !== null) ?? [];

    return (
        <Box component="section" sx={{ mb: 3 }} aria-label="Prestazioni del sito">
            <BlockTitle>Prestazioni della home (PageSpeed)</BlockTitle>
            {!data && !failed && <CircularProgress size={24} aria-label="Caricamento" />}
            {(failed || (data && !data.available)) && (
                <Paper variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="body2" color="text.secondary" data-testid="pagespeed-vuoto">
                        {(data?.reason && REASON[data.reason]) || 'Punteggi non disponibili ora: riprova più tardi.'}
                    </Typography>
                </Paper>
            )}
            {data?.available && data.latest && (
                <>
                    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
                        <Strategia label="Telefono" run={data.latest.mobile} />
                        <Strategia label="Computer" run={data.latest.desktop} />
                    </Box>
                    {trend.length > 1 && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, ...tabular }}>
                            Prestazioni da telefono negli ultimi {data.days} giorni: {trend.join(' → ')}
                        </Typography>
                    )}
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                        Misure di ELEFIX su {data.url || 'la home del sito'}, senza chiavi Google nel sito.
                    </Typography>
                </>
            )}
        </Box>
    );
}

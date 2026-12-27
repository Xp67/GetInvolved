// Mattoni comuni delle sezioni del pannello (docs/DESIGN.md, "Pannello"):
// intestazione, indicatori, stati come pill, filtri che vanno a capo e tabelle
// dense che sul telefono diventano liste di schede (una riga = una scheda).

import type { ReactNode } from 'react';
import {
    Box, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
    useMediaQuery, useTheme,
} from '@mui/material';
import type { SxProps, Theme } from '@mui/material';
// Stessi valori di shared/src/design/tokens.css (--p-*) e panelTheme.ts.
const panelColors = { ink2: '#4a5568', cobalt: '#2f4fd6', ok: '#1f7a50', warn: '#8a5a12', danger: '#b3302f' } as const;

export const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

/** Intestazione di una sezione: titolo, frase breve, azioni a destra (sotto sul telefono). */
export function SectionHeader({ title, intro, actions, sx }: {
    title: ReactNode; intro?: ReactNode; actions?: ReactNode; sx?: SxProps<Theme>;
}) {
    return (
        <Box sx={[{
            display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between',
            gap: 2, mb: 3,
        }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
            <Box sx={{ minWidth: 0, flex: '1 1 320px' }}>
                <Typography component="h2" sx={{
                    fontSize: { xs: '1.25rem', md: '1.5625rem' }, fontWeight: 720, fontStretch: '108%', lineHeight: 1.2,
                }}>{title}</Typography>
                {intro && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: '72ch' }}>{intro}</Typography>
                )}
            </Box>
            {actions && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, width: { xs: '100%', sm: 'auto' },
                    '& > .MuiButton-root': { flex: { xs: '1 1 auto', sm: '0 0 auto' } } }}>
                    {actions}
                </Box>
            )}
        </Box>
    );
}

/** Titolo di un blocco dentro la sezione. */
export function BlockTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
    return (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1.5 }}>
            <Typography component="h3" sx={{ fontSize: '1rem', fontWeight: 700 }}>{children}</Typography>
            {actions}
        </Box>
    );
}

/** Griglia degli indicatori: 2 colonne sul telefono, poi quante ne stanno. */
export function KpiGrid({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
    return (
        <Box sx={[{
            display: 'grid', gap: 1.5, mb: 3,
            gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(auto-fill, minmax(180px, 1fr))' },
        }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
            {children}
        </Box>
    );
}

export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral';

const TONES: Record<Tone, { fg: string; bg: string }> = {
    ok: { fg: panelColors.ok, bg: '#e2f1e9' },
    warn: { fg: panelColors.warn, bg: '#f6ecda' },
    danger: { fg: panelColors.danger, bg: '#f8e4e3' },
    info: { fg: panelColors.cobalt, bg: '#e5eafb' },
    neutral: { fg: panelColors.ink2, bg: '#e6eaf0' },
};

/** MUI chip color -> tono della pill. */
export const toneOf = (c?: string): Tone =>
    c === 'success' ? 'ok' : c === 'warning' ? 'warn' : c === 'error' ? 'danger' : c === 'info' || c === 'primary' ? 'info' : 'neutral';

/** Stato come pill (raggio 999, solo per gli stati). */
export function StatusPill({ label, tone = 'neutral', title, testId }: { label: ReactNode; tone?: Tone; title?: string; testId?: string }) {
    const t = TONES[tone];
    return (
        <Box component="span" title={title} data-testid={testId} sx={{
            display: 'inline-flex', alignItems: 'center', px: 1, py: '2px', borderRadius: '999px',
            fontSize: 12, fontWeight: 650, lineHeight: 1.5, whiteSpace: 'nowrap', color: t.fg, bgcolor: t.bg,
        }}>{label}</Box>
    );
}

/** Riga di filtri che va a capo. */
export function FilterBar({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
    return (
        <Box sx={[{
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mb: 2,
            '& > .MuiTextField-root, & > .MuiFormControl-root': { flex: { xs: '1 1 100%', sm: '0 1 auto' } },
            '& > .gi-grow': { flex: { xs: '1 1 100%', sm: '1 1 260px' } },
        }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
            {children}
        </Box>
    );
}

export interface Column<T> {
    key: string;
    label: ReactNode;
    render: (row: T) => ReactNode;
    align?: 'left' | 'right' | 'center';
    /** numeri: allineati a destra e tabellari */
    numeric?: boolean;
    nowrap?: boolean;
    width?: number | string;
}

/** Scheda del telefono: titolo + stato in alto, righe di dettaglio, azione principale in basso. */
export function RowCard({ title, status, lines, aside, action }: {
    title: ReactNode; status?: ReactNode; lines?: ReactNode[]; aside?: ReactNode; action?: ReactNode;
}) {
    return (
        <>
            <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
                <Box sx={{ minWidth: 0, fontWeight: 700 }}>{title}</Box>
                {status}
            </Stack>
            <Stack direction="row" spacing={1} alignItems="flex-end" justifyContent="space-between" sx={{ mt: 0.5 }}>
                <Box sx={{ minWidth: 0 }}>
                    {(lines || []).filter(Boolean).map((l, i) => (
                        <Typography key={i} variant="body2" color={i === 0 ? 'text.primary' : 'text.secondary'} sx={{ ...tabular, overflowWrap: 'anywhere' }}>{l}</Typography>
                    ))}
                </Box>
                {aside && <Box sx={{ ...tabular, fontWeight: 700, whiteSpace: 'nowrap' }}>{aside}</Box>}
            </Stack>
            {action && <Box sx={{ mt: 1.5, display: 'flex', gap: 1, flexWrap: 'wrap', '& > *': { flex: '1 1 auto' } }}
                onClick={e => e.stopPropagation()}>{action}</Box>}
        </>
    );
}

/** Tabella densa su tablet/desktop, lista di schede sul telefono. */
export function DataTable<T>({ rows, columns, rowKey, card, onRowClick, empty = 'Nessun elemento.', loading, rowTestId, minWidth, rowSx }: {
    rows: T[];
    columns: Column<T>[];
    rowKey: (row: T) => string | number;
    card: (row: T) => ReactNode;
    onRowClick?: (row: T) => void;
    empty?: ReactNode;
    loading?: boolean;
    rowTestId?: string | ((row: T) => string);
    minWidth?: number;
    rowSx?: (row: T) => SxProps<Theme> | undefined;
}) {
    const theme = useTheme();
    const phone = useMediaQuery(theme.breakpoints.down('md'));
    const tid = (r: T) => typeof rowTestId === 'function' ? rowTestId(r) : rowTestId;

    if (loading && !rows.length) return <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>;
    if (!rows.length) return <Typography color="text.secondary" sx={{ py: 3 }}>{empty}</Typography>;

    if (phone) {
        return (
            <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {rows.map(r => (
                    <Paper key={rowKey(r)} component="li" data-testid={tid(r)}
                        onClick={onRowClick ? () => onRowClick(r) : undefined}
                        sx={{ p: 1.5, cursor: onRowClick ? 'pointer' : undefined, ...(rowSx?.(r) as object || {}) }}>
                        {card(r)}
                    </Paper>
                ))}
            </Stack>
        );
    }

    return (
        <TableContainer component={Paper} sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ minWidth, ...tabular, '& td, & th': { py: 1 } }}>
                <TableHead>
                    <TableRow>
                        {columns.map(c => (
                            <TableCell key={c.key} align={c.numeric ? 'right' : c.align} sx={{ width: c.width, whiteSpace: 'nowrap' }}>{c.label}</TableCell>
                        ))}
                    </TableRow>
                </TableHead>
                <TableBody>
                    {rows.map(r => (
                        <TableRow key={rowKey(r)} hover data-testid={tid(r)}
                            onClick={onRowClick ? () => onRowClick(r) : undefined}
                            sx={{ cursor: onRowClick ? 'pointer' : undefined, '&:last-child td': { borderBottom: 0 }, ...(rowSx?.(r) as object || {}) }}>
                            {columns.map(c => (
                                <TableCell key={c.key} align={c.numeric ? 'right' : c.align}
                                    sx={{ whiteSpace: c.nowrap || c.numeric ? 'nowrap' : undefined }}>{c.render(r)}</TableCell>
                            ))}
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </TableContainer>
    );
}

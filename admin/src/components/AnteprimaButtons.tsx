// Pulsanti dell'anteprima del sito in popup (utils/anteprimaPopup.ts): tre
// misure (Telefono, Tablet, Desktop) come gruppo di pulsanti o come menu.
// Se il browser blocca il popup compare un avviso con il link per la scheda.

import { useState, type ReactNode } from 'react';
import { Alert, Box, Button, ButtonGroup, Link, ListItemIcon, ListItemText, Menu, MenuItem, Snackbar, Tooltip } from '@mui/material';
import DesktopWindowsOutlinedIcon from '@mui/icons-material/DesktopWindowsOutlined';
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphone';
import TabletMacIcon from '@mui/icons-material/TabletMac';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { PREVIEW_SIZES, openPreview, type PreviewSize } from '../utils/anteprimaPopup';

const SIZE_KEY = 'gi-anteprima-misura';
const ICONS: Record<PreviewSize, ReactNode> = {
    telefono: <PhoneIphoneIcon fontSize="small" />,
    tablet: <TabletMacIcon fontSize="small" />,
    desktop: <DesktopWindowsOutlinedIcon fontSize="small" />,
};
const ORDER: PreviewSize[] = ['telefono', 'tablet', 'desktop'];

export function lastPreviewSize(): PreviewSize {
    try {
        const v = localStorage.getItem(SIZE_KEY);
        if (v === 'telefono' || v === 'tablet' || v === 'desktop') return v;
    } catch { /* niente */ }
    return 'desktop';
}

function rememberSize(size: PreviewSize) {
    try { localStorage.setItem(SIZE_KEY, size); } catch { /* niente */ }
}

/** Apre l'anteprima e, se il popup è bloccato, restituisce l'URL da mostrare come link. */
export function usePreviewPopup() {
    const [blockedUrl, setBlockedUrl] = useState<string | null>(null);
    const open = (url: string, size: PreviewSize = lastPreviewSize()) => {
        rememberSize(size);
        const res = openPreview(url, size);
        setBlockedUrl(res.ok ? null : res.url);
        return res.ok;
    };
    const notice = (
        <Snackbar open={!!blockedUrl} onClose={(_, reason) => reason !== 'clickaway' && setBlockedUrl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
            <Alert severity="warning" onClose={() => setBlockedUrl(null)} sx={{ alignItems: 'center' }}>
                Il browser ha bloccato la finestra dell'anteprima (consenti i popup per questo sito).{' '}
                {blockedUrl && (
                    <Link href={blockedUrl} target="_blank" rel="noopener" fontWeight={700} onClick={() => setBlockedUrl(null)}>
                        Aprila in una scheda
                    </Link>
                )}
            </Alert>
        </Snackbar>
    );
    return { open, notice };
}

/**
 * `variant="group"`: tre pulsanti affiancati (barre e intestazioni).
 * `variant="menu"`: un pulsante "Anteprima" con il menu delle misure (righe delle tabelle).
 */
export default function AnteprimaButtons({ url, variant = 'group', label = 'Anteprima', minHeight = 40, beforeOpen }: {
    url: string;
    variant?: 'group' | 'menu';
    label?: string;
    minHeight?: number;
    /** Chiamato prima di aprire (per esempio per salvare). */
    beforeOpen?: () => void;
}) {
    const { open, notice } = usePreviewPopup();
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const go = (size: PreviewSize) => { setAnchor(null); beforeOpen?.(); open(url, size); };

    if (variant === 'menu') {
        return (
            <>
                <Button size="small" startIcon={<VisibilityIcon />} onClick={(e) => setAnchor(e.currentTarget)}
                    aria-haspopup="menu" aria-expanded={!!anchor} sx={{ minHeight }}>
                    {label}
                </Button>
                <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
                    {ORDER.map((s) => (
                        <MenuItem key={s} onClick={() => go(s)} sx={{ minHeight: 44 }}>
                            <ListItemIcon>{ICONS[s]}</ListItemIcon>
                            <ListItemText primary={PREVIEW_SIZES[s].label}
                                secondary={`${PREVIEW_SIZES[s].width}×${PREVIEW_SIZES[s].height}`} />
                        </MenuItem>
                    ))}
                </Menu>
                {notice}
            </>
        );
    }

    return (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontSize: 14, fontWeight: 650, color: 'text.secondary' }}>
                <VisibilityIcon fontSize="small" aria-hidden />{label}
            </Box>
            <ButtonGroup variant="outlined" size="small" aria-label={`${label}: scegli la misura`}>
                {ORDER.map((s) => (
                    <Tooltip key={s} title={`${label} ${PREVIEW_SIZES[s].label.toLowerCase()} (${PREVIEW_SIZES[s].width}×${PREVIEW_SIZES[s].height})`}>
                        <Button onClick={() => go(s)} startIcon={ICONS[s]} sx={{ minHeight }}>
                            {PREVIEW_SIZES[s].label}
                        </Button>
                    </Tooltip>
                ))}
            </ButtonGroup>
            {notice}
        </Box>
    );
}

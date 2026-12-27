// Tema Material UI per i componenti MUI che restano dentro le pagine dell'evento
// (blocco d'acquisto, pagamento): prende colori dell'allestimento e regole del
// pannello (raggi, font, pulsanti), così campi e pulsanti stanno nel "biglietto".

import { useMemo, type ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { panelTheme } from '@shared/design/panelTheme';
import { bodyFontFamily, contrastColor, luminance, normalizeTheme, type ShowcaseTheme } from './theme';

export function eventMuiTheme(theme: Partial<ShowcaseTheme> | null | undefined) {
    const t = normalizeTheme(theme);
    const dark = luminance(t.surface_color) < 0.4;
    return createTheme({
        breakpoints: panelTheme.breakpoints,
        shape: { borderRadius: 4 },
        // testo nel font del tema (--v-body-font sulla radice, vedi SiteEvent.tsx)
        typography: { ...(panelTheme.typography as object), fontFamily: `var(--v-body-font, ${bodyFontFamily(t.body_font)})` } as never,
        palette: {
            mode: dark ? 'dark' : 'light',
            primary: { main: t.primary_color, contrastText: contrastColor(t.primary_color) },
            secondary: { main: t.accent_color, contrastText: contrastColor(t.accent_color) },
            background: { default: t.background_color, paper: t.surface_color },
            text: { primary: t.text_color },
        },
        components: {
            MuiButton: {
                defaultProps: { disableElevation: true },
                styleOverrides: { root: { minHeight: 44, borderRadius: 4, paddingInline: 16, textTransform: 'none', fontWeight: 650 } },
            },
            MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' } } },
            MuiChip: { styleOverrides: { root: { borderRadius: 999, fontWeight: 600 } } },
            MuiDialog: { styleOverrides: { paper: { borderRadius: 10 } } },
            MuiAlert: { styleOverrides: { root: { borderRadius: 4 } } },
        },
    });
}

export default function EventMuiTheme({ theme, children }: { theme: Partial<ShowcaseTheme> | null | undefined; children: ReactNode }) {
    const mui = useMemo(() => eventMuiTheme(theme), [theme]);
    return <ThemeProvider theme={mui}>{children}</ThemeProvider>;
}

// Tema MUI del pannello (/gestione/) e dei componenti MUI rimasti nel sito.
// Valori allineati a shared/src/design/tokens.css; regole in docs/DESIGN.md.
import { createTheme } from "@mui/material/styles";

export const panelColors = {
  paper: "#eef1f5",
  surface: "#ffffff",
  ink: "#1d2433",
  ink2: "#4a5568",
  line: "#d5dbe5",
  cobalt: "#2f4fd6",
  ok: "#1f7a50",
  warn: "#8a5a12",
  danger: "#b3302f",
  side: "#1d2433",
  sideInk: "#dfe5ef",
} as const;

const font = '"Archivo Variable", "Archivo", system-ui, -apple-system, "Segoe UI", sans-serif';

export const panelTheme = createTheme({
  breakpoints: { values: { xs: 0, sm: 600, md: 768, lg: 1200, xl: 1536 } },
  palette: {
    mode: "light",
    background: { default: panelColors.paper, paper: panelColors.surface },
    text: { primary: panelColors.ink, secondary: panelColors.ink2 },
    primary: { main: panelColors.cobalt, contrastText: "#ffffff" },
    success: { main: panelColors.ok },
    warning: { main: panelColors.warn },
    error: { main: panelColors.danger },
    divider: panelColors.line,
  },
  shape: { borderRadius: 4 },
  typography: {
    fontFamily: font,
    fontSize: 14,
    h1: { fontSize: "2.441rem", fontWeight: 760, fontStretch: "112%", letterSpacing: "-0.01em" },
    h2: { fontSize: "1.953rem", fontWeight: 740, fontStretch: "112%" },
    h3: { fontSize: "1.5625rem", fontWeight: 720, fontStretch: "108%" },
    h4: { fontSize: "1.25rem", fontWeight: 700 },
    h5: { fontSize: "1rem", fontWeight: 700 },
    h6: { fontSize: "0.875rem", fontWeight: 700 },
    button: { textTransform: "none", fontWeight: 650 },
    overline: { textTransform: "none", letterSpacing: 0, fontWeight: 600 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: { body: { fontVariantNumeric: "tabular-nums" } },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { minHeight: 40, borderRadius: 4, paddingInline: 16 } },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { border: `1px solid ${panelColors.line}`, borderRadius: 10 } },
    },
    MuiCard: { defaultProps: { elevation: 0 } },
    MuiAppBar: { defaultProps: { elevation: 0 } },
    MuiChip: { styleOverrides: { root: { borderRadius: 999, fontWeight: 600 } } },
    MuiTableCell: {
      styleOverrides: {
        head: { color: panelColors.ink2, fontWeight: 650, fontSize: 13 },
        root: { borderColor: panelColors.line },
      },
    },
    MuiTextField: { defaultProps: { size: "small" } },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 10 } } },
  },
});

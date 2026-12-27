import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
// Archivo variabile con l'asse della larghezza (docs/DESIGN.md)
import '@fontsource-variable/archivo/wdth.css';
// I font dell'allestimento (anche Roboto) si caricano solo se servono: vetrina/fonts.ts
import { panelTheme } from '@shared/design/panelTheme';
import '@shared/design/tokens.css';
import './vetrina/sito.css';
import { listenPreviewReload } from './vetrina/anteprimaReload';
import { initialShowcase } from './vetrina/iniziale';
import { applyTheme, loadThemeFonts } from './vetrina/theme';
// --- biglietteria ---
import { capturePrFromLocation, reportPrClick } from './biglietteria/prCode';
import { API_BASE_URL } from '@shared/env';

// Link dei PR (`?pr=CODICE`): salva il codice e lo toglie dall'URL prima che parta il router,
// poi conta la visita per il PR (in background, senza aspettare la risposta).
const prArrival = capturePrFromLocation();
if (prArrival) reportPrClick(prArrival, API_BASE_URL);
// --- fine biglietteria ---

// Finestra dell'anteprima del pannello: si ricarica quando lì si salva.
listenPreviewReload();

// Evento in vetrina già nella pagina (backend/vetrina/head.py): tema sulla radice
// e font del tema in caricamento prima del primo render.
const iniziale = initialShowcase(window.location.search);
if (iniziale?.event) {
    applyTheme(document.documentElement, iniziale.theme, API_BASE_URL);
    loadThemeFonts(iniziale.theme, API_BASE_URL).catch(() => undefined);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <ThemeProvider theme={panelTheme}>
            <CssBaseline />
            <App />
        </ThemeProvider>
    </React.StrictMode>,
);

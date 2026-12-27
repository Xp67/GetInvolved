import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
// Archivo variabile con l'asse della larghezza (docs/DESIGN.md)
import '@fontsource-variable/archivo/wdth.css';
// roboto resta per il tema "roboto" dei titoli degli eventi
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/700.css';
import { panelTheme } from '@shared/design/panelTheme';
import '@shared/design/tokens.css';
import './vetrina/sito.css';
// --- biglietteria ---
import { capturePrFromLocation, reportPrClick } from './biglietteria/prCode';
import { API_BASE_URL } from '@shared/env';

// Link dei PR (`?pr=CODICE`): salva il codice e lo toglie dall'URL prima che parta il router,
// poi conta la visita per il PR (in background, senza aspettare la risposta).
const prArrival = capturePrFromLocation();
if (prArrival) reportPrClick(prArrival, API_BASE_URL);
// --- fine biglietteria ---

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <ThemeProvider theme={panelTheme}>
            <CssBaseline />
            <App />
        </ThemeProvider>
    </React.StrictMode>,
);

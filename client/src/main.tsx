import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import AppTheme from '../contexts/theme/AppTheme';
import CssBaseline from '@mui/material/CssBaseline';
import '@fontsource/roboto/300.css';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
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
        <AppTheme>
            <CssBaseline enableColorScheme />
            <App />
        </AppTheme>
    </React.StrictMode>,
);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import '@fontsource-variable/archivo/wdth.css';
import '@shared/design/tokens.css';
import { panelTheme } from '@shared/design/panelTheme';
import App from './App';

// Il pannello ha un solo aspetto (chiaro), che non cambia con l'evento: docs/DESIGN.md.
createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <ThemeProvider theme={panelTheme}>
            <CssBaseline />
            <App />
        </ThemeProvider>
    </StrictMode>,
);

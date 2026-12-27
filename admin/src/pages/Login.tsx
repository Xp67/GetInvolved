// Il pannello non ha un accesso suo: si entra dal login del sito, che poi riporta
// qui (`/login?next=/gestione/`). La rotta resta come rimando.
import { useEffect } from 'react';
import { Box, CircularProgress, Typography } from '@mui/material';
import { siteLoginUrl } from '../components/shell/siteLinks';
import { resetPanelSession } from '../components/shell/usePanelSession';

export function SiteRedirect({ to, label }: { to: string; label: string }) {
    useEffect(() => {
        resetPanelSession();
        window.location.replace(to);
    }, [to]);
    return (
        <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', bgcolor: 'background.default' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, color: 'text.secondary' }}>
                <CircularProgress size={20} />
                <Typography>{label} <a href={to}>Continua</a></Typography>
            </Box>
        </Box>
    );
}

function Login() {
    return <SiteRedirect to={siteLoginUrl()} label="Ti porto all'accesso del sito." />;
}

export default Login;

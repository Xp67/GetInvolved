// Sito pubblico: stessa origine in produzione, localhost:3001 in sviluppo.
import { CLIENT_BASE_URL } from '@shared/env';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { Box, Button, IconButton, Toolbar, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';


function EventDetail() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const filterParam = searchParams.get('filter') || 'active';

    const handleBack = () => navigate(`/dashboard?filter=${filterParam}`);

    // Construct the URL to the client app with the preview parameter
    const iframeUrl = `${CLIENT_BASE_URL}/event/${id}?preview=true`;

    return (
        <Box sx={{
            height: 'calc(100vh - 64px)', // Adjust based on your layout's header height
            display: 'flex',
            flexDirection: 'column',
            bgcolor: 'background.default',
        }}>
            <Toolbar
                variant="dense"
                sx={{
                    bgcolor: 'background.paper',
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    position: 'relative',
                    zIndex: 10,
                    gap: 1.5,
                    minHeight: 56,
                }}
            >
                <IconButton onClick={handleBack} aria-label="Torna agli eventi"
                    sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '4px', width: 44, height: 44 }}>
                    <ArrowBackIcon />
                </IconButton>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700 }} noWrap>Anteprima del sito</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap component="p">Come la vede il pubblico. Le modifiche si fanno dall'editor dell'evento.</Typography>
                </Box>
                <Button variant="outlined" size="small" href={iframeUrl} target="_blank" rel="noopener" sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>
                    Apri in una nuova scheda
                </Button>
            </Toolbar>

            {/* Iframe Loading the Client App */}
            <Box sx={{ flexGrow: 1, overflow: 'hidden', position: 'relative' }}>
                <iframe
                    src={iframeUrl}
                    title="Anteprima dell'evento sul sito"
                    style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: '100%',
                        border: 'none',
                    }}
                    allow="geolocation; microphone; camera; display-capture"
                    sandbox="allow-same-origin allow-scripts allow-popups allow-forms"
                />
            </Box>
        </Box>
    );
}

export default EventDetail;

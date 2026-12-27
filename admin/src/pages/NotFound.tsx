import { Box, Button, Paper, Typography } from "@mui/material";
import { useNavigate } from "react-router-dom";

function NotFound() {
    const navigate = useNavigate();

    return (
        <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', px: 2, bgcolor: 'background.default' }}>
            <Paper sx={{ p: { xs: 3, md: 4 }, maxWidth: 420, width: '100%' }}>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>Errore 404</Typography>
                <Typography variant="h4" component="h1" sx={{ mb: 1 }}>Questa pagina non c'è</Typography>
                <Typography color="text.secondary" sx={{ mb: 3 }}>
                    L'indirizzo è sbagliato o la pagina è stata spostata.
                </Typography>
                <Button variant="contained" onClick={() => navigate('/dashboard')}>Torna al pannello</Button>
            </Paper>
        </Box>
    );
}

export default NotFound;

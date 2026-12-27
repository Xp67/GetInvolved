// Utente loggato senza ruoli da staff: il pannello non fa per lui.
import { Box, Button, Paper, Typography } from "@mui/material";
import { siteUrl } from "./siteLinks";

export default function StaffOnly() {
    return (
        <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", px: 2, bgcolor: "background.default" }}>
            <Paper sx={{ p: { xs: 3, md: 4 }, maxWidth: 420, width: "100%" }}>
                <Typography variant="h4" component="h1" sx={{ mb: 1 }}>Questa area è per lo staff</Typography>
                <Typography color="text.secondary" sx={{ mb: 3 }}>
                    Il tuo account non ha un ruolo nell'organizzazione. I tuoi biglietti e i tuoi dati sono nel profilo sul sito.
                </Typography>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                    <Button variant="contained" href={siteUrl("/profile")}>Vai al tuo profilo</Button>
                    <Button variant="text" href={siteUrl("/")}>Vai al sito</Button>
                </Box>
            </Paper>
        </Box>
    );
}

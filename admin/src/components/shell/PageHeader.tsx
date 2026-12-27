// Intestazione di pagina del pannello: titolo (e riga di contesto) a sinistra,
// azioni principali a destra; sul telefono le azioni vanno a capo sotto il titolo.
import React from "react";
import { Box, Typography } from "@mui/material";

interface PageHeaderProps {
    title: React.ReactNode;
    subtitle?: React.ReactNode;
    actions?: React.ReactNode;
}

export default function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
    return (
        <Box
            component="header"
            sx={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: { xs: "stretch", md: "flex-end" },
                justifyContent: "space-between",
                gap: 2,
                mb: 3,
            }}
        >
            <Box sx={{ minWidth: 0, flex: "1 1 240px" }}>
                <Typography variant="h3" component="h1" sx={{ fontSize: { xs: "1.25rem", md: "1.5625rem" }, lineHeight: 1.2 }}>
                    {title}
                </Typography>
                {subtitle && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {subtitle}
                    </Typography>
                )}
            </Box>
            {actions && (
                <Box
                    sx={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 1,
                        flex: { xs: "1 1 100%", md: "0 0 auto" },
                        "& > *": { flex: { xs: "1 1 auto", md: "0 0 auto" } },
                    }}
                >
                    {actions}
                </Box>
            )}
        </Box>
    );
}

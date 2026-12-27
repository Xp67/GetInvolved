import { Box, Typography, Grid, Paper } from "@mui/material";
import { AppTextField } from "../../components/form/AppTextField";
import BusinessIcon from '@mui/icons-material/Business';
import { BlockTitle, SectionHeader, StatusPill } from "../../biglietteria/components/panel";

export default function OrganizerData({ profile }: any) {
    const org = profile.organizer_profile;

    return (
        <Box sx={{ width: '100%' }}>
            <SectionHeader title="Dati organizzatore" intro="I dati con cui vendi i biglietti, raccolti durante l'onboarding. Sono in sola lettura." />

            {!org || !org.admin_onboarding_completed ? (
                <Paper sx={{ p: { xs: 3, md: 6 }, textAlign: 'center' }}>
                    <BusinessIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 1 }} />
                    <Typography sx={{ fontWeight: 700, fontSize: '1.25rem' }} gutterBottom>Onboarding non completato</Typography>
                    <Typography variant="body2" color="text.secondary">Completa l'onboarding per visualizzare i tuoi dati organizzatore.</Typography>
                </Paper>
            ) : (
                <Grid container spacing={3}>
                    <Grid size={{ xs: 12, md: 6 }}>
                        <Paper sx={{ p: { xs: 2, md: 3 } }}>
                            <BlockTitle>{org.is_company ? 'Dati aziendali' : 'Dati personali'}</BlockTitle>
                            {org.is_company ? (
                                <Grid container spacing={2}>
                                    <Grid size={12}>
                                        <AppTextField fullWidth label="Ragione Sociale" value={org.company_name || ''} InputProps={{ readOnly: true }} />
                                    </Grid>
                                    <Grid size={12}>
                                        <AppTextField fullWidth label="Partita IVA" value={org.vat_number || ''} InputProps={{ readOnly: true }} />
                                    </Grid>
                                    <Grid size={12}>
                                        <AppTextField fullWidth label="Sede Aziendale" value={org.company_address || ''} InputProps={{ readOnly: true }} multiline />
                                    </Grid>
                                </Grid>
                            ) : (
                                <Grid container spacing={2}>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <AppTextField fullWidth label="Nome" value={org.first_name_org || ''} InputProps={{ readOnly: true }} />
                                    </Grid>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <AppTextField fullWidth label="Cognome" value={org.last_name_org || ''} InputProps={{ readOnly: true }} />
                                    </Grid>
                                    <Grid size={12}>
                                        <AppTextField fullWidth label="Codice Fiscale" value={org.fiscal_code || ''} InputProps={{ readOnly: true }} />
                                    </Grid>
                                </Grid>
                            )}
                        </Paper>
                    </Grid>
                    <Grid size={{ xs: 12, md: 6 }}>
                        <Paper sx={{ p: { xs: 2, md: 3 }, mb: 3 }}>
                            <BlockTitle>Dipendenti</BlockTitle>
                            <Typography sx={{ fontSize: '1.953rem', fontWeight: 720, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{org.employee_count || '—'}</Typography>
                            <Typography variant="body2" color="text.secondary">dipendenti</Typography>
                        </Paper>
                        <Paper sx={{ p: { xs: 2, md: 3 } }}>
                            <BlockTitle>Tipologia di eventi</BlockTitle>
                            {org.event_types && org.event_types.length > 0 ? (
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                                    {org.event_types.map((type: string) => (
                                        <StatusPill key={type} tone="neutral" label={type} />
                                    ))}
                                </Box>
                            ) : (
                                <Typography variant="body2" color="text.secondary">Nessuna tipologia selezionata</Typography>
                            )}
                        </Paper>
                    </Grid>
                </Grid>
            )}
        </Box>
    );
}

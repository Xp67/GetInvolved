import React from "react";
import {
    Typography, Button, Box, Stack, Grid, MenuItem, Paper
} from "@mui/material";
import PublishIcon from '@mui/icons-material/Publish';
import ArchiveIcon from '@mui/icons-material/Archive';
import { AppTextField, AppDateField, AppSelectField } from '../../components/form/index';
import AddressAutocomplete, { LocationData } from "../../components/AddressAutocomplete";
import { eventEditStyles as styles } from '../EventEdit.styles';
import { BlockTitle, SectionHeader, StatusPill, type Tone } from "../../biglietteria/components/panel";

interface GeneralInfoProps {
    event: any;
    user: any;
    title: string;
    setTitle: (val: string) => void;
    description: string;
    setDescription: (val: string) => void;
    location: string;
    setLocation: (val: string) => void;
    latitude: number | null;
    longitude: number | null;
    countryCode: string;
    handleLocationSelect: (data: LocationData) => void;
    eventDate: string;
    setEventDate: (val: string) => void;
    startTime: string;
    setStartTime: (val: string) => void;
    endTime: string;
    setEndTime: (val: string) => void;
    backgroundColor: string;
    setBackgroundColor: (val: string) => void;
    ticketClauses: string;
    setTicketClauses: (val: string) => void;
    posterImage: File | null;
    setPosterImage: (val: File | null) => void;
    heroImage: File | null;
    setHeroImage: (val: File | null) => void;
    organizerLogo: File | null;
    setOrganizerLogo: (val: File | null) => void;
    legalCapacity?: string;
    setLegalCapacity?: (val: string) => void;
    maxTicketsPerOrder?: string;
    setMaxTicketsPerOrder?: (val: string) => void;
    handleEventSubmit: (e: React.FormEvent) => void;
    saving: boolean;
    handlePublish: () => void;
    handleArchive: () => void;
    handleForceStatus: (newStatus: string) => void;
}

export default function GeneralInfo({
    event, user, title, setTitle, description, setDescription,
    location, setLocation, latitude, longitude, countryCode, handleLocationSelect,
    eventDate, setEventDate, startTime, setStartTime, endTime, setEndTime,
    backgroundColor, setBackgroundColor, ticketClauses, setTicketClauses,
    posterImage, setPosterImage, heroImage, setHeroImage, organizerLogo, setOrganizerLogo,
    legalCapacity = '0', setLegalCapacity = () => {}, maxTicketsPerOrder = '6', setMaxTicketsPerOrder = () => {},
    handleEventSubmit, saving, handlePublish, handleArchive, handleForceStatus
}: GeneralInfoProps) {
    const isLocked = event?.status === 'CONCLUDED' || event?.status === 'ARCHIVED';

    const statusLabel = ({
        DRAFT: 'Bozza', PUBLISHED: 'Pubblicato', TO_BE_REFUNDED: 'Da rimborsare',
        CONCLUDED: 'Concluso', ARCHIVED: 'Archiviato'
    } as Record<string, string>)[event?.status] || event?.status;
    const statusTone = ({
        DRAFT: 'neutral', PUBLISHED: 'ok', TO_BE_REFUNDED: 'warn', CONCLUDED: 'info', ARCHIVED: 'neutral'
    } as Record<string, Tone>)[event?.status] || 'neutral';

    const imageField = (label: string, current: string | undefined, file: File | null, setFile: (f: File | null) => void, cta: string, fit: 'cover' | 'contain' = 'cover') => (
        <Stack spacing={1} sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={650}>{label}</Typography>
            {current && <Box component="img" src={current} alt="" sx={{ width: '100%', maxHeight: 120, objectFit: fit, borderRadius: '4px', border: '1px solid', borderColor: 'divider' }} />}
            <Button variant="outlined" component="label" size="small" disabled={isLocked} sx={{ minHeight: 40, justifyContent: 'flex-start', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {file ? file.name : cta}
                <input type="file" hidden accept="image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </Button>
        </Stack>
    );

    return (
        <Box component="form" onSubmit={handleEventSubmit} sx={styles.formContainer}>
            <SectionHeader title="Informazioni generali"
                intro={isLocked ? 'Evento concluso o archiviato: i dati non si possono più modificare.' : 'Dati dell\'evento, immagini e regole di vendita.'}
                actions={event ? <StatusPill tone={statusTone} label={statusLabel} testId="event-status" /> : undefined} />

            <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.6fr) minmax(280px, 1fr)' }, alignItems: 'start' }}>
                <Stack spacing={3} sx={{ minWidth: 0 }}>
                    <Paper sx={{ p: { xs: 2, md: 3 } }}>
                        <BlockTitle>Evento</BlockTitle>
                        <Stack spacing={2.5}>
                            <AppTextField id="event-title-input" required fullWidth label="Titolo Evento" value={title} onChange={(e: any) => setTitle(e.target.value)} disabled={isLocked} />
                            <AppTextField id="event-description-input" required fullWidth label="Descrizione" multiline minRows={3} maxRows={10} value={description} onChange={(e: any) => setDescription(e.target.value)} disabled={isLocked} />
                            <AddressAutocomplete
                                value={location}
                                onChange={setLocation}
                                onLocationSelect={handleLocationSelect}
                                label="Luogo"
                                placeholder="Cerca un luogo o indirizzo..."
                                disabled={isLocked}
                            />
                            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', sm: '2fr 1fr 1fr' } }}>
                                <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
                                    <AppDateField id="event-date-input" required fullWidth label="Data Evento" type="date" value={eventDate} onChange={(e: any) => setEventDate(e.target.value)} disabled={isLocked} />
                                </Box>
                                <AppDateField id="event-start-time-input" fullWidth label="Ora Inizio" type="time" value={startTime} onChange={(e: any) => setStartTime(e.target.value)} disabled={isLocked} />
                                <AppDateField id="event-end-time-input" fullWidth label="Ora Fine" type="time" value={endTime} onChange={(e: any) => setEndTime(e.target.value)} disabled={isLocked} />
                            </Box>
                        </Stack>
                    </Paper>

                    {/* --- biglietteria --- */}
                    <Paper sx={{ p: { xs: 2, md: 3 } }}>
                        <BlockTitle>Vendita biglietti</BlockTitle>
                        <Grid container spacing={2.5}>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <AppTextField id="event-legal-capacity-input" fullWidth type="number" label="Capienza legale"
                                    value={legalCapacity} onChange={(e: any) => setLegalCapacity(e.target.value)} disabled={isLocked}
                                    inputProps={{ min: 0, step: 1 }}
                                    helperText="Massimo di persone ammesse dal locale, su tutte le fasce insieme. 0 = nessun limite." />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6 }}>
                                <AppTextField id="event-max-per-order-input" fullWidth type="number" label="Biglietti massimi per ordine"
                                    value={maxTicketsPerOrder} onChange={(e: any) => setMaxTicketsPerOrder(e.target.value)} disabled={isLocked}
                                    inputProps={{ min: 1, step: 1 }}
                                    helperText="Quanti biglietti può comprare una persona in un solo acquisto." />
                            </Grid>
                        </Grid>
                        <Box sx={{ mt: 2.5 }}>
                            <AppTextField id="ticket-clauses-input" fullWidth label="Clausole del Biglietto" multiline minRows={2} maxRows={6} value={ticketClauses} onChange={(e: any) => setTicketClauses(e.target.value)} disabled={isLocked} />
                        </Box>
                    </Paper>
                    {/* --- fine biglietteria --- */}
                </Stack>

                <Paper sx={{ p: { xs: 2, md: 3 }, position: { lg: 'sticky' }, top: { lg: 16 } }}>
                    <BlockTitle>Immagini e stile</BlockTitle>
                    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: '1fr' } }}>
                        {imageField('Locandina', event?.poster_image, posterImage, setPosterImage, 'Carica la locandina')}
                        {imageField('Hero dell\'evento', event?.hero_image, heroImage, setHeroImage, 'Carica la hero')}
                        {imageField('Logo organizzatore', event?.organizer_logo, organizerLogo, setOrganizerLogo, 'Carica il logo', 'contain')}
                    </Box>
                    <Stack spacing={2} sx={{ mt: 3 }}>
                        <Box>
                            <Typography variant="body2" fontWeight={650} sx={{ mb: 1 }}>Colore di sfondo</Typography>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                <input type="color" aria-label="Colore di sfondo" value={backgroundColor} onChange={(e) => setBackgroundColor(e.target.value)} disabled={isLocked} style={{ width: 48, height: 36, border: 'none', cursor: 'pointer', borderRadius: 4, padding: 0, background: 'none' }} />
                                <Typography variant="body2" color="text.secondary" sx={{ fontFamily: 'monospace' }}>{backgroundColor}</Typography>
                            </Box>
                        </Box>
                        <Box>
                            <Typography variant="body2" fontWeight={650}>Google Wallet Class ID</Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{event?.google_wallet_class_id || 'Verrà generato al salvataggio'}</Typography>
                        </Box>
                    </Stack>
                </Paper>
            </Box>

            <Box sx={styles.actionBar}>
                {!isLocked && (
                    <Button type="submit" variant="contained" disabled={saving} sx={styles.saveButton}>
                        {saving ? "Salvataggio..." : "Salva le modifiche"}
                    </Button>
                )}
                {event?.status === 'DRAFT' && (
                    <Button variant="outlined" color="success" startIcon={<PublishIcon />} onClick={handlePublish} sx={styles.actionButton}>
                        Pubblica l'evento
                    </Button>
                )}
                {event?.status === 'CONCLUDED' && (
                    <Button variant="outlined" startIcon={<ArchiveIcon />} onClick={handleArchive} sx={styles.actionButton}>
                        Archivia l'evento
                    </Button>
                )}
                {user?.all_permissions?.includes('events.override_status') && (
                    <AppSelectField
                        id="admin-status-select"
                        labelId="admin-status-label"
                        label="Cambio Stato Admin"
                        value={event?.status || ''}
                        onChange={(e: any) => handleForceStatus(e.target.value as string)}
                        sx={styles.forceStatusControl}
                    >
                        <MenuItem value="DRAFT">Bozza</MenuItem>
                        <MenuItem value="PUBLISHED">Pubblicato</MenuItem>
                        <MenuItem value="TO_BE_REFUNDED">Da Rimborsare</MenuItem>
                        <MenuItem value="CONCLUDED">Concluso</MenuItem>
                        <MenuItem value="ARCHIVED">Archiviato</MenuItem>
                    </AppSelectField>
                )}
            </Box>
        </Box>
    );
}

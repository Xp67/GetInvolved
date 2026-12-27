import { useState } from "react";
import {
    Typography, Button, Box, Tabs, Tab, MenuItem,
    Dialog, DialogTitle, DialogContent, DialogActions, IconButton, Stack, TextField, Tooltip
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import VisibilityIcon from "@mui/icons-material/Visibility";
import EditIcon from "@mui/icons-material/Edit";
import ArchiveIcon from "@mui/icons-material/Archive";
import DeleteIcon from "@mui/icons-material/Delete";
import { BigNumber, ConfirmDialog } from "../../biglietteria/components/common";
import { DataTable, KpiGrid, RowCard, SectionHeader, StatusPill, type Tone } from "../../biglietteria/components/panel";
import AddressAutocomplete, { LocationData } from "../../components/AddressAutocomplete";
import api from "../../api";

const EVENT_STATUS: Record<string, { label: string; tone: Tone }> = {
    DRAFT: { label: 'Bozza', tone: 'neutral' },
    PUBLISHED: { label: 'Pubblicato', tone: 'ok' },
    TO_BE_REFUNDED: { label: 'Da rimborsare', tone: 'warn' },
    CONCLUDED: { label: 'Concluso', tone: 'info' },
    ARCHIVED: { label: 'Archiviato', tone: 'neutral' },
};

interface EventsProps {
    events: any[];
    user: any;
    hasPermission: (perm: string) => boolean;
    getEvents: () => void;
    eventFilter: string;
    setEventFilter: (filter: string) => void;
    navigate: (path: string) => void;
}

export default function EventsSection({
    events, user, hasPermission, getEvents, eventFilter, setEventFilter, navigate
}: EventsProps) {
    const [open, setOpen] = useState(false);
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [location, setLocation] = useState("");
    const [latitude, setLatitude] = useState<number | null>(null);
    const [longitude, setLongitude] = useState<number | null>(null);
    const [countryCode, setCountryCode] = useState("");
    const [eventDate, setEventDate] = useState("");
    const [startTime, setStartTime] = useState("");
    const [endTime, setEndTime] = useState("");


    const handleOpen = () => {
        setTitle("");
        setDescription("");
        setLocation("");
        setLatitude(null);
        setLongitude(null);
        setCountryCode("");
        setEventDate("");
        setStartTime("");
        setEndTime("");
        setOpen(true);
    };

    const handleClose = () => {
        setOpen(false);
    };

    const handleLocationSelect = (data: LocationData) => {
        setLocation(data.address);
        setLatitude(data.latitude);
        setLongitude(data.longitude);
        setCountryCode(data.country_code);
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const eventData: any = {
            title,
            description,
            location,
            date: eventDate || null,
            start_time: startTime || null,
            end_time: endTime || null,
        };
        if (latitude !== null) eventData.latitude = latitude;
        if (longitude !== null) eventData.longitude = longitude;
        if (countryCode) eventData.country_code = countryCode;

        api.post("/api/event/", eventData)
            .then((res) => {
                if (res.status === 201) {
                    handleClose();
                    getEvents();
                } else alert("Error creating event");
            })
            .catch((error) => alert(error));
    };

    const deleteEvent = (id: number) => {
        api.delete(`/api/event/delete/${id}/`)
            .then((res) => {
                if (res.status === 204) getEvents();
                else alert("Error deleting event");
            })
            .catch((error) => {
                const msg = error.response?.data?.detail || 'Errore durante l\'eliminazione';
                alert(msg);
            });
    };

    const [pending, setPending] = useState<{ kind: 'delete' | 'archive'; event: any } | null>(null);

    const archiveEvent = (event: any) => {
        api.patch(`/api/event/update/${event.id}/`, { status: 'ARCHIVED' })
            .then(() => getEvents())
            .catch((error) => alert(error.response?.data?.detail || 'Errore durante l\'archiviazione'));
    };

    const forceStatus = (eventId: number, newStatus: string) => {
        api.patch(`/api/event/${eventId}/force-status/`, { status: newStatus })
            .then(() => getEvents())
            .catch((error) => alert(error.response?.data?.error || 'Errore nel cambio stato'));
    };

    const filteredEvents = events.filter((e: any) => {
        if (eventFilter === 'active') return ['PUBLISHED', 'TO_BE_REFUNDED', 'CONCLUDED'].includes(e.status);
        if (eventFilter === 'drafts') return e.status === 'DRAFT';
        if (eventFilter === 'archived') return e.status === 'ARCHIVED';
        return true;
    });

    const canDel = (event: any) => hasPermission('events.delete_all') || (hasPermission('events.delete_own') && event.organizer === user?.id);
    const canEd = (event: any) => hasPermission('events.edit_all') || (hasPermission('events.edit_own') && event.organizer === user?.id);
    const viewEvent = (e: any) => navigate(`/dashboard/eventi/${e.id}?filter=${eventFilter}`);
    const editEvent = (e: any) => navigate(`/dashboard/eventi/${e.id}/edit?filter=${eventFilter}`);
    const fmtDate = (d: string | null) => d ? new Date(d + 'T00:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Senza data';
    const time = (e: any) => [e.start_time?.slice(0, 5), e.end_time?.slice(0, 5)].filter(Boolean).join('–');
    const count = (f: (e: any) => boolean) => events.filter(f).length;

    const actions = (event: any, phone: boolean) => {
        const immutable = event.status === 'CONCLUDED' || event.status === 'ARCHIVED';
        const list = [
            { show: true, label: 'Anteprima', icon: <VisibilityIcon fontSize="small" />, onClick: () => viewEvent(event), color: 'primary' as const },
            { show: canEd(event) && !immutable, label: 'Modifica', icon: <EditIcon fontSize="small" />, onClick: () => editEvent(event), color: 'primary' as const },
            { show: event.status === 'CONCLUDED', label: 'Archivia', icon: <ArchiveIcon fontSize="small" />, onClick: () => setPending({ kind: 'archive', event }), color: 'inherit' as const },
            { show: canDel(event) && event.status === 'DRAFT', label: 'Elimina', icon: <DeleteIcon fontSize="small" />, onClick: () => setPending({ kind: 'delete', event }), color: 'error' as const },
        ].filter(a => a.show);
        return phone
            ? list.map(a => <Button key={a.label} size="small" variant={a.label === 'Modifica' ? 'contained' : 'outlined'} color={a.color} onClick={a.onClick} sx={{ minHeight: 44 }}>{a.label}</Button>)
            : <Box sx={{ display: 'inline-flex' }} onClick={(e) => e.stopPropagation()}>
                {list.map(a => <Tooltip key={a.label} title={a.label}><IconButton size="small" aria-label={a.label} color={a.color} onClick={a.onClick}>{a.icon}</IconButton></Tooltip>)}
            </Box>;
    };

    const statusSelect = (event: any) => hasPermission('events.override_status') ? (
        <TextField select size="small" value={event.status} aria-label="Cambia stato" onClick={(e) => e.stopPropagation()}
            onChange={(e) => forceStatus(event.id, e.target.value)} sx={{ minWidth: 150, '& .MuiSelect-select': { py: 0.5 } }}>
            {Object.entries(EVENT_STATUS).map(([k, v]) => <MenuItem key={k} value={k}>{v.label}</MenuItem>)}
        </TextField>
    ) : null;

    const pill = (event: any) => {
        const st = EVENT_STATUS[event.status] || { label: event.status, tone: 'neutral' as Tone };
        return <StatusPill tone={st.tone} label={st.label} />;
    };

    return (
        <Box>
            <SectionHeader title={hasPermission('events.view_all') ? 'Tutti gli eventi' : 'I tuoi eventi'}
                intro="Bozze, eventi in vendita e archivio. Apri un evento per modificarlo, gestire fasce, ordini e ingressi."
                actions={hasPermission('events.create') ? <Button variant="contained" onClick={handleOpen}>Crea un evento</Button> : undefined} />

            <KpiGrid>
                <BigNumber label="In vendita" value={count(e => e.status === 'PUBLISHED')} />
                <BigNumber label="Bozze" value={count(e => e.status === 'DRAFT')} />
                <BigNumber label="Da rimborsare" value={count(e => e.status === 'TO_BE_REFUNDED')} color={count(e => e.status === 'TO_BE_REFUNDED') ? 'warning.main' : undefined} />
                <BigNumber label="Archiviati" value={count(e => e.status === 'ARCHIVED')} />
            </KpiGrid>

            <Tabs value={eventFilter} onChange={(_e, v) => setEventFilter(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} variant="scrollable" allowScrollButtonsMobile>
                <Tab value="active" label="Attivi" />
                <Tab value="drafts" label="Bozze" />
                <Tab value="archived" label="Archiviati" />
            </Tabs>

            {filteredEvents.length === 0 ? (
                <Box sx={{ py: 6, textAlign: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: '10px' }}>
                    <Typography color="text.secondary" gutterBottom>Non ci sono eventi in questa sezione.</Typography>
                    {hasPermission('events.create') && eventFilter === 'drafts' && (
                        <Button variant="outlined" sx={{ mt: 2 }} onClick={handleOpen}>Crea il tuo primo evento</Button>
                    )}
                </Box>
            ) : (
                <DataTable rows={filteredEvents} rowKey={(e) => e.id} rowTestId="event-row" minWidth={720}
                    onRowClick={(e) => (canEd(e) && !['CONCLUDED', 'ARCHIVED'].includes(e.status) ? editEvent(e) : viewEvent(e))}
                    columns={[
                        { key: 'title', label: 'Evento', render: (e) => <><Typography variant="body2" fontWeight={700}>{e.title}</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.location}</Typography></> },
                        { key: 'date', label: 'Data', nowrap: true, render: (e) => <>{fmtDate(e.date)}{time(e) && <Typography variant="caption" color="text.secondary" display="block">{time(e)}</Typography>}</> },
                        { key: 'status', label: 'Stato', render: (e) => statusSelect(e) || pill(e) },
                        { key: 'act', label: 'Azioni', align: 'right', nowrap: true, render: (e) => actions(e, false) },
                    ]}
                    card={(e) => (
                        <RowCard title={e.title} status={pill(e)}
                            lines={[`${fmtDate(e.date)}${time(e) ? `, ${time(e)}` : ''}`, e.location]}
                            action={<>{actions(e, true)}{statusSelect(e)}</>} />
                    )} />
            )}

            <ConfirmDialog open={!!pending} danger={pending?.kind === 'delete'} onClose={() => setPending(null)}
                title={pending?.kind === 'delete' ? "Elimina l'evento?" : "Archivia l'evento?"}
                confirmLabel={pending?.kind === 'delete' ? "Elimina l'evento" : "Archivia l'evento"}
                onConfirm={() => {
                    if (!pending) return;
                    if (pending.kind === 'delete') deleteEvent(pending.event.id); else archiveEvent(pending.event);
                    setPending(null);
                }}>
                {pending?.kind === 'delete'
                    ? <Typography>Elimina l'evento <b>{pending.event.title}</b>. Non si può annullare.</Typography>
                    : <Typography>Archivia l'evento <b>{pending?.event.title}</b>: sparisce dagli eventi attivi e non si può più modificare.</Typography>}
            </ConfirmDialog>

            {/* Dialog Creazione Evento */}
            <Dialog open={open} onClose={handleClose} fullWidth maxWidth="sm">
                <DialogTitle sx={{ m: 0, px: 3, py: 2.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography component="span" sx={{ fontSize: '1.25rem', fontWeight: 700 }}>Crea un evento</Typography>
                    <IconButton aria-label="close" onClick={handleClose} size="small" sx={{ color: 'text.secondary' }}>
                        <CloseIcon />
                    </IconButton>
                </DialogTitle>
                <DialogContent dividers sx={{ px: 3, py: 3 }}>
                    <Box component="form" id="create-event-form" onSubmit={handleSubmit} noValidate>
                        <Stack spacing={2.5}>
                            <TextField required fullWidth id="title" label="Titolo Evento" name="title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
                            <TextField required fullWidth id="description" label="Descrizione" name="description" multiline rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
                            <AddressAutocomplete value={location} onChange={setLocation} onLocationSelect={handleLocationSelect} label="Luogo" placeholder="Cerca un luogo o indirizzo..." />
                            <TextField required fullWidth id="event_date" label="Data Evento" name="event_date" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} InputLabelProps={{ shrink: true }} />
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                                <TextField fullWidth id="start_time" label="Ora Inizio" name="start_time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} InputLabelProps={{ shrink: true }} />
                                <TextField fullWidth id="end_time" label="Ora Fine" name="end_time" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} InputLabelProps={{ shrink: true }} />
                            </Stack>
                        </Stack>
                    </Box>
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 2 }}>
                    <Button onClick={handleClose} color="inherit">Annulla</Button>
                    <Button type="submit" form="create-event-form" variant="contained" sx={{ px: 4 }}>Crea l'evento</Button>
                </DialogActions>
            </Dialog>

        </Box>
    );
}

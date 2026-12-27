import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import { downloadOrderPdf, downloadTicketPdf } from '../biglietteria/api';
import { formatCents, formatTime } from '../biglietteria/format';
import { TICKET_STATUS, ticketStatusOf } from '../biglietteria/labels';
import type { MyTicket } from '../biglietteria/types';
import WalletButton from './biglietteria/WalletButton';

interface TicketCardProps {
    ticket: MyTicket;
    /** versione ridotta per la colonna della pagina evento */
    compact?: boolean;
}

function eventWhen(t: MyTicket): string {
    if (!t.event_date) return '';
    const d = new Date(`${t.event_date}T12:00:00`);
    const date = Number.isNaN(d.getTime()) ? t.event_date
        : d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
    return t.event_start_time ? `${date}, ${t.event_start_time.slice(0, 5)}` : date;
}

/** Biglietto di "I miei biglietti" (GET /api/tickets/my/): stato, titolare, PDF, Wallet. */
function TicketCard({ ticket, compact = false }: TicketCardProps) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const status = ticketStatusOf(ticket);
    const st = TICKET_STATUS[status];
    const usable = status === 'valid' || status === 'used';

    const handlePdf = async () => {
        setBusy(true);
        setError('');
        try {
            await downloadTicketPdf(ticket);
        } catch {
            // ripiego: il PDF dell'ordine intero
            if (ticket.order_id) {
                try {
                    await downloadOrderPdf({ id: ticket.order_id, reference: ticket.order_reference ?? '' });
                    return;
                } catch { /* sotto */ }
            }
            setError('Non riesco a scaricare il PDF. Riprova tra poco.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card variant="outlined" sx={{ borderRadius: compact ? 2 : 3, height: '100%' }} component="article"
            aria-label={`Biglietto ${ticket.category_name} di ${ticket.holder_name || 'titolare'}`}>
            <CardContent sx={{ p: compact ? 2 : 3, '&:last-child': { pb: compact ? 2 : 3 } }}>
                {!compact && (
                    <>
                        <Typography variant="subtitle1" fontWeight={700} sx={{ wordBreak: 'break-word' }}>
                            {ticket.event_title || 'Evento'}
                        </Typography>
                        {eventWhen(ticket) && <Typography variant="body2" color="text.secondary">{eventWhen(ticket)}</Typography>}
                    </>
                )}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, mt: compact ? 0 : 1.5, alignItems: 'flex-start' }}>
                    <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={700} sx={{ wordBreak: 'break-word' }}>{ticket.holder_name || 'Titolare non indicato'}</Typography>
                        <Typography variant="body2" color="text.secondary">
                            {ticket.category_name}
                            {typeof ticket.unit_price_cents === 'number' ? ` · ${formatCents(ticket.unit_price_cents)}` : ''}
                        </Typography>
                    </Box>
                    <Chip size="small" label={st.label} color={st.color} />
                </Box>
                {status === 'used' && ticket.checked_in_at && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Entrato alle {formatTime(ticket.checked_in_at)}</Typography>
                )}
                {ticket.order_reference && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>Ordine {ticket.order_reference}</Typography>
                )}
                {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
                <Stack spacing={1} sx={{ mt: 2 }}>
                    {usable && (
                        <Button variant="contained" onClick={handlePdf} disabled={busy}
                            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfIcon />}
                            sx={{ minHeight: 44, textTransform: 'none', fontWeight: 600 }}>
                            Scarica PDF
                        </Button>
                    )}
                    {ticket.order_id && (
                        <Button component={RouterLink} to={`/ordini/${ticket.order_id}`} variant="outlined" startIcon={<ReceiptLongOutlinedIcon />}
                            sx={{ minHeight: 44, textTransform: 'none' }}>
                            {usable ? 'Mostra QR e ordine' : 'Dettagli ordine'}
                        </Button>
                    )}
                    <WalletButton ticketCode={ticket.ticket_code} status={status} holderName={ticket.holder_name} />
                </Stack>
            </CardContent>
        </Card>
    );
}

export default TicketCard;

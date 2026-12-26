import { Box, Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import { QRCodeSVG } from 'qrcode.react';
import { formatCents, formatTime } from '../../biglietteria/format';
import { TICKET_STATUS } from '../../biglietteria/labels';
import type { OrderTicket } from '../../biglietteria/types';
import WalletButton from './WalletButton';

interface Props {
    ticket: OrderTicket;
    index: number;
    currency: string;
}

/** Un biglietto dell'ordine: QR (valore = ticket_code), titolare, fascia, stato, Wallet. */
export default function OrderTicketCard({ ticket, index, currency }: Props) {
    const st = TICKET_STATUS[ticket.status] ?? TICKET_STATUS.valid;
    const showQr = ticket.status === 'valid' || ticket.status === 'used';
    return (
        <Card variant="outlined" sx={{ borderRadius: 3 }} component="article" aria-labelledby={`ticket-${ticket.id}-title`}>
            <CardContent sx={{ p: { xs: 2, sm: 3 }, '&:last-child': { pb: { xs: 2, sm: 3 } } }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems={{ xs: 'stretch', sm: 'center' }}>
                    {showQr && (
                        <Box
                            sx={{
                                bgcolor: '#fff', p: 1.5, borderRadius: 2, alignSelf: 'center', lineHeight: 0,
                                opacity: ticket.status === 'used' ? 0.45 : 1,
                            }}
                        >
                            <QRCodeSVG
                                value={ticket.ticket_code}
                                size={200}
                                level="M"
                                marginSize={2}
                                title={`Codice QR del biglietto di ${ticket.holder_name}`}
                                style={{ width: 'min(200px, 60vw)', height: 'auto' }}
                            />
                        </Box>
                    )}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="overline" color="text.secondary">Biglietto {index + 1}</Typography>
                        <Typography id={`ticket-${ticket.id}-title`} variant="h6" fontWeight={700} sx={{ wordBreak: 'break-word' }}>
                            {ticket.holder_name || 'Titolare non indicato'}
                        </Typography>
                        <Typography color="text.secondary">
                            {ticket.category_name} · {formatCents(ticket.unit_price_cents, currency)}
                        </Typography>
                        <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
                            <Chip label={st.label} color={st.color} size="small" />
                            {ticket.status === 'used' && ticket.checked_in_at && (
                                <Chip label={`Entrato alle ${formatTime(ticket.checked_in_at)}`} size="small" variant="outlined" />
                            )}
                        </Stack>
                        {ticket.status === 'refunded' && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                                Questo biglietto è stato rimborsato e non vale più per l’ingresso.
                            </Typography>
                        )}
                        {ticket.status === 'void' && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                                Questo biglietto è stato annullato dall’organizzatore e non vale per l’ingresso.
                            </Typography>
                        )}
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                            {ticket.ticket_code}
                        </Typography>
                        <Box sx={{ mt: 2 }}>
                            <WalletButton ticketCode={ticket.ticket_code} status={ticket.status} holderName={ticket.holder_name} />
                        </Box>
                    </Box>
                </Stack>
            </CardContent>
        </Card>
    );
}

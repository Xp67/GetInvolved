import { Box, Button, IconButton, Tooltip, Typography } from "@mui/material";
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import { BigNumber } from "../../biglietteria/components/common";
import { DataTable, KpiGrid, RowCard, SectionHeader, StatusPill } from "../../biglietteria/components/panel";

interface TicketingProps {
    categories: any[];
    handleEditCategory: (cat?: any) => void;
    handleDeleteCategory: (catId: number) => void;
}

const price = (cat: any) => parseFloat(cat.price) === 0 ? 'Gratis' : `${parseFloat(cat.price).toFixed(2).replace('.', ',')} €`;

export default function Ticketing({
    categories, handleEditCategory, handleDeleteCategory
}: TicketingProps) {
    const total = categories.reduce((t, c) => t + (Number(c.total_quantity) || 0), 0);
    const left = categories.reduce((t, c) => t + (Number(c.remaining_quantity) || 0), 0);
    const availability = (cat: any) => `${cat.remaining_quantity} / ${cat.total_quantity}`;
    const tier = (cat: any) => cat.tier_group ? `Fasce "${cat.tier_group}", n. ${cat.sort_order}` : '';
    const soldOut = (cat: any) => Number(cat.total_quantity) > 0 && Number(cat.remaining_quantity) <= 0;

    return (
        <Box>
            <SectionHeader title="Biglietti e fasce"
                intro="Ogni fascia ha prezzo, quantità e date di vendita. Le fasce dello stesso gruppo si aprono una dopo l'altra."
                actions={<Button variant="contained" startIcon={<AddIcon />} onClick={() => handleEditCategory()}>Nuova fascia</Button>} />

            {categories.length > 0 && (
                <KpiGrid>
                    <BigNumber label="Fasce" value={categories.length} />
                    <BigNumber label="Biglietti in vendita" value={total} />
                    <BigNumber label="Ancora disponibili" value={left} />
                </KpiGrid>
            )}

            <DataTable rows={categories} rowKey={(c) => c.id} empty="Nessuna fascia creata." onRowClick={(c) => handleEditCategory(c)}
                columns={[
                    { key: 'name', label: 'Fascia', render: (c) => <><Typography variant="body2" fontWeight={700}>{c.name}</Typography>{tier(c) && <Typography variant="caption" color="text.secondary">{tier(c)}</Typography>}</> },
                    { key: 'price', label: 'Prezzo', numeric: true, render: price },
                    { key: 'avail', label: 'Disponibili', numeric: true, render: availability },
                    { key: 'state', label: 'Stato', render: (c) => soldOut(c) ? <StatusPill tone="danger" label="Esaurita" /> : <StatusPill tone="ok" label="In vendita" /> },
                    { key: 'act', label: 'Azioni', align: 'right', nowrap: true, render: (c) => (
                        <Box onClick={(e) => e.stopPropagation()}>
                            <Tooltip title="Modifica"><IconButton size="small" aria-label={`Modifica ${c.name}`} onClick={() => handleEditCategory(c)} color="primary"><EditIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Elimina"><IconButton size="small" aria-label={`Elimina ${c.name}`} onClick={() => handleDeleteCategory(c.id)} color="error"><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                        </Box>
                    ) },
                ]}
                card={(c) => (
                    <RowCard title={c.name}
                        status={soldOut(c) ? <StatusPill tone="danger" label="Esaurita" /> : <StatusPill tone="ok" label="In vendita" />}
                        lines={[`Disponibili ${availability(c)}`, tier(c) || null]}
                        aside={price(c)}
                        action={<>
                            <Button variant="outlined" size="small" sx={{ minHeight: 44 }} onClick={() => handleEditCategory(c)}>Modifica</Button>
                            <Button color="error" size="small" sx={{ minHeight: 44, flex: '0 0 auto !important' }} onClick={() => handleDeleteCategory(c.id)}>Elimina</Button>
                        </>} />
                )} />
        </Box>
    );
}

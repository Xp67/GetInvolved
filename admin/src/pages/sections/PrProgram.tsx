// --- programma PR ---
// Pannello: gestione del programma PR (permesso pr.manage). Vedi docs/PROGRAMMA_PR.md.
import { useCallback, useEffect, useState } from "react";
import {
    Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControl,
    FormControlLabel, Grid, IconButton, InputLabel, MenuItem, OutlinedInput, Paper, Select, Switch, Tab, Table,
    TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography, useMediaQuery,
    useTheme,
} from "@mui/material";
import BlockIcon from "@mui/icons-material/Block";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import DeleteIcon from "@mui/icons-material/Delete";
import DownloadIcon from "@mui/icons-material/Download";
import InfoIcon from "@mui/icons-material/Info";
import PaidIcon from "@mui/icons-material/Paid";
import api from "../../api";
import { BigNumber } from "../../biglietteria/components/common";
import { BlockTitle, DataTable, FilterBar, KpiGrid, RowCard, SectionHeader, StatusPill, tabular } from "../../biglietteria/components/panel";
import { salvaConPonte } from "@shared/elefixApp/file";

const euro = (cents: number) => (cents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("it-IT") : "-");

function apiError(e: any, fallback: string): string {
    const d = e?.response?.data;
    if (!d) return fallback;
    if (typeof d.detail === "string") return d.detail;
    const [k, v] = Object.entries(d)[0] || [];
    return k ? `${k}: ${Array.isArray(v) ? v[0] : JSON.stringify(v)}` : fallback;
}

interface ProfileRow {
    id: number; username: string; email: string; name: string; nickname: string | null; code: string;
    status: "active" | "suspended"; suspended_reason: string; joined_at: string; tickets_sold: number;
    commission_accrued_cents: number; commission_payable_cents: number; commission_paid_cents: number;
    clicks_total: number; has_payout_details: boolean; payout_requested_at: string | null;
}
interface EventBrief { id: number; title: string; date: string | null; status?: string; programme_enabled?: boolean }

// --- PR -----------------------------------------------------------------------

function PrPills({ row }: { row: ProfileRow }) {
    return (
        <Box sx={{ display: "inline-flex", gap: 0.5, flexWrap: "wrap", justifyContent: "flex-end" }}>
            {row.status === "active"
                ? <StatusPill tone="ok" label="Attivo" />
                : <StatusPill tone="warn" label="Sospeso" title={row.suspended_reason || undefined} />}
            {row.payout_requested_at && <StatusPill tone="info" label="Chiede il pagamento" />}
        </Box>
    );
}

function ProfilesTab({ events, isMobile }: { events: EventBrief[]; isMobile: boolean }) {
    const [rows, setRows] = useState<ProfileRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [eventId, setEventId] = useState("");
    const [error, setError] = useState("");
    const [suspendFor, setSuspendFor] = useState<ProfileRow | null>(null);
    const [reason, setReason] = useState("");
    const [detail, setDetail] = useState<any>(null);

    const load = useCallback(() => {
        setLoading(true);
        api.get("/api/pr/admin/profiles/", { params: { search, status, event: eventId } })
            .then((r: any) => setRows(r.data.results))
            .catch((e: any) => setError(apiError(e, "Elenco non disponibile.")))
            .finally(() => setLoading(false));
    }, [search, status, eventId]);

    useEffect(() => { load(); }, [load]);

    const suspend = () => {
        if (!suspendFor) return;
        api.post(`/api/pr/admin/profiles/${suspendFor.id}/suspend/`, { reason })
            .then(() => { setSuspendFor(null); setReason(""); load(); })
            .catch((e: any) => setError(apiError(e, "Operazione non riuscita.")));
    };
    const reactivate = (row: ProfileRow) => {
        api.post(`/api/pr/admin/profiles/${row.id}/reactivate/`, {}).then(load)
            .catch((e: any) => setError(apiError(e, "Operazione non riuscita.")));
    };
    const openDetail = (row: ProfileRow) => {
        api.get(`/api/pr/admin/profiles/${row.id}/`).then((r: any) => setDetail(r.data))
            .catch((e: any) => setError(apiError(e, "Dettaglio non disponibile.")));
    };

    return (
        <Box>
            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
            <FilterBar>
                <TextField className="gi-grow" size="small" label="Cerca (codice, username, email)" value={search}
                    onChange={(e) => setSearch(e.target.value)} />
                <FormControl size="small" sx={{ minWidth: 150 }}>
                    <InputLabel>Stato</InputLabel>
                    <Select label="Stato" value={status} onChange={(e) => setStatus(e.target.value)}>
                        <MenuItem value="">Tutti</MenuItem>
                        <MenuItem value="active">Attivi</MenuItem>
                        <MenuItem value="suspended">Sospesi</MenuItem>
                    </Select>
                </FormControl>
                <FormControl size="small" sx={{ minWidth: 200 }}>
                    <InputLabel>Numeri per evento</InputLabel>
                    <Select label="Numeri per evento" value={eventId} onChange={(e) => setEventId(e.target.value)}>
                        <MenuItem value="">Tutti gli eventi</MenuItem>
                        {events.map((ev) => <MenuItem key={ev.id} value={String(ev.id)}>{ev.title}</MenuItem>)}
                    </Select>
                </FormControl>
            </FilterBar>
            {!loading && rows.length > 0 && (
                <KpiGrid>
                    <BigNumber label="PR attivi" value={rows.filter((r) => r.status === "active").length} hint={`su ${rows.length}`} />
                    <BigNumber label="Biglietti venduti" value={rows.reduce((t, r) => t + r.tickets_sold, 0)} />
                    <BigNumber label="Da pagare" value={euro(rows.reduce((t, r) => t + r.commission_payable_cents, 0))}
                        hint={`${rows.filter((r) => r.payout_requested_at).length} chiedono il pagamento`} />
                </KpiGrid>
            )}
            <DataTable rows={rows} loading={loading} rowKey={(r) => r.id} empty="Nessun PR." minWidth={760}
                columns={[
                    { key: "pr", label: "PR", render: (row) => <><Typography variant="body2" fontWeight={700}>{row.nickname || row.username}</Typography><Typography variant="caption" color="text.secondary">{row.email}</Typography></> },
                    { key: "code", label: "Codice", render: (row) => <Box component="span" sx={{ fontFamily: "monospace" }}>{row.code}</Box> },
                    { key: "status", label: "Stato", render: (row) => <PrPills row={row} /> },
                    { key: "clicks", label: "Clic", numeric: true, render: (row) => row.clicks_total },
                    { key: "tickets", label: "Biglietti", numeric: true, render: (row) => row.tickets_sold },
                    { key: "accrued", label: "Maturata", numeric: true, render: (row) => euro(row.commission_accrued_cents) },
                    { key: "payable", label: "Da pagare", numeric: true, render: (row) => euro(row.commission_payable_cents) },
                    { key: "paid", label: "Pagata", numeric: true, render: (row) => euro(row.commission_paid_cents) },
                    { key: "act", label: "Azioni", align: "right", nowrap: true, render: (row) => (
                        <>
                            <Tooltip title="Dettaglio"><IconButton size="small" aria-label="Dettaglio" onClick={() => openDetail(row)}><InfoIcon fontSize="small" /></IconButton></Tooltip>
                            {row.status === "active" ? (
                                <Tooltip title="Sospendi"><IconButton size="small" aria-label="Sospendi" color="warning" onClick={() => { setReason(""); setSuspendFor(row); }}><BlockIcon fontSize="small" /></IconButton></Tooltip>
                            ) : (
                                <Tooltip title="Riattiva"><IconButton size="small" aria-label="Riattiva" color="success" onClick={() => reactivate(row)}><CheckCircleIcon fontSize="small" /></IconButton></Tooltip>
                            )}
                        </>
                    ) },
                ]}
                card={(row) => (
                    <RowCard
                        title={<>{row.nickname || row.username} <Box component="span" sx={{ fontFamily: "monospace", fontWeight: 400, color: "text.secondary" }}>{row.code}</Box></>}
                        status={<PrPills row={row} />}
                        lines={[
                            `${row.tickets_sold} biglietti, ${row.clicks_total} clic`,
                            `Maturata ${euro(row.commission_accrued_cents)}, pagata ${euro(row.commission_paid_cents)}`,
                        ]}
                        aside={<Box sx={{ textAlign: "right" }}><Typography variant="caption" color="text.secondary" display="block">da pagare</Typography>{euro(row.commission_payable_cents)}</Box>}
                        action={<>
                            <Button variant="outlined" size="small" sx={{ minHeight: 44 }} onClick={() => openDetail(row)}>Dettaglio</Button>
                            {row.status === "active"
                                ? <Button color="warning" size="small" sx={{ minHeight: 44 }} onClick={() => { setReason(""); setSuspendFor(row); }}>Sospendi</Button>
                                : <Button color="success" size="small" sx={{ minHeight: 44 }} onClick={() => reactivate(row)}>Riattiva</Button>}
                        </>}
                    />
                )} />

            <Dialog open={!!suspendFor} onClose={() => setSuspendFor(null)} fullWidth maxWidth="xs">
                <DialogTitle>Sospendi il PR {suspendFor?.code}?</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Link e codice smettono di funzionare subito. Le vendite già pagate restano; le provvigioni dei pagamenti
                        che arrivano da ora non maturano.
                    </Typography>
                    <TextField fullWidth label="Motivo (lo vede il PR)" value={reason} onChange={(e) => setReason(e.target.value)} />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setSuspendFor(null)} color="inherit">Annulla</Button>
                    <Button color="warning" variant="contained" onClick={suspend}>Sospendi il PR</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={!!detail} onClose={() => setDetail(null)} fullWidth maxWidth="md" fullScreen={isMobile}>
                <DialogTitle>PR {detail?.code}</DialogTitle>
                <DialogContent>
                    {detail && (
                        <Box>
                            <Typography variant="body2">{detail.name || detail.username}, {detail.email}. Iscritto il {date(detail.joined_at)}.</Typography>
                            <Typography variant="body2" sx={{ mt: 1 }}>
                                Codici: {detail.codes.map((c: any) => `${c.code}${c.retired_at ? " (ritirato)" : ""}`).join(", ")}
                            </Typography>
                            <Box sx={{ mt: 2 }}><BlockTitle>Per evento</BlockTitle></Box>
                            <TableContainer sx={{ overflowX: "auto" }}><Table size="small" sx={{ minWidth: 560, ...tabular }}>
                                <TableHead>
                                    <TableRow>
                                        <TableCell>Evento</TableCell><TableCell align="right">Biglietti</TableCell>
                                        <TableCell align="right">Stornati</TableCell><TableCell align="right">Maturata</TableCell>
                                        <TableCell align="right">Pagata</TableCell><TableCell align="right">Stornate dopo il pagamento</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {detail.events.map((e: any) => (
                                        <TableRow key={e.event.id}>
                                            <TableCell>{e.event.title}</TableCell><TableCell align="right">{e.tickets_sold}</TableCell>
                                            <TableCell align="right">{e.tickets_reversed}</TableCell>
                                            <TableCell align="right">{euro(e.commission_accrued_cents)}</TableCell>
                                            <TableCell align="right">{euro(e.commission_paid_cents)}</TableCell>
                                            <TableCell align="right">{e.reversed_after_payout || "-"}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table></TableContainer>
                            <Box sx={{ mt: 2 }}><BlockTitle>Dati per il pagamento</BlockTitle></Box>
                            {detail.payout_details ? (
                                <Typography variant="body2">
                                    {detail.payout_details.full_name}, CF {detail.payout_details.fiscal_code}, {detail.payout_details.address}<br />
                                    IBAN {detail.payout_details.iban}. Prestazione occasionale accettata il {date(detail.payout_details.occasional_work_accepted_at)}.
                                </Typography>
                            ) : <Typography variant="body2" color="text.secondary">Non ancora chiesti (il PR non ha chiesto il pagamento).</Typography>}
                            {detail.payouts.length > 0 && (
                                <>
                                    <Box sx={{ mt: 2 }}><BlockTitle>Pagamenti</BlockTitle></Box>
                                    {detail.payouts.map((p: any) => (
                                        <Typography key={p.id} variant="body2">
                                            {p.status === "paid" ? `Pagato ${euro(p.amount_cents)} il ${date(p.paid_at)} ${p.reference ? `(${p.reference})` : ""}` : `Richiesto il ${date(p.requested_at)}`}
                                        </Typography>
                                    ))}
                                </>
                            )}
                        </Box>
                    )}
                </DialogContent>
                <DialogActions><Button onClick={() => setDetail(null)}>Chiudi</Button></DialogActions>
            </Dialog>
        </Box>
    );
}

// --- Regole per evento --------------------------------------------------------

interface Level { from_ticket: number; commission_cents: number }
interface Rule {
    enabled: boolean; discount_type: "none" | "percent" | "fixed"; discount_value: string; fixed_scope: "ticket" | "order";
    max_discount_cents: number; discount_categories: number[]; max_discounted_orders_per_pr: number;
    commission_cents: number; commission_levels: Level[]; commission_categories: number[];
}
const EMPTY_RULE: Rule = {
    enabled: false, discount_type: "none", discount_value: "0", fixed_scope: "ticket", max_discount_cents: 0,
    discount_categories: [], max_discounted_orders_per_pr: 0, commission_cents: 0, commission_levels: [],
    commission_categories: [],
};

const toCents = (v: string) => Math.round((parseFloat(v.replace(",", ".")) || 0) * 100);
const fromCents = (c: number) => (c / 100).toFixed(2);

function RulesTab({ events, onSaved }: { events: EventBrief[]; onSaved: () => void }) {
    const [eventId, setEventId] = useState<string>(events[0] ? String(events[0].id) : "");
    const [rule, setRule] = useState<Rule>(EMPTY_RULE);
    const [categories, setCategories] = useState<{ id: number; name: string; price: string }[]>([]);
    const [summary, setSummary] = useState<any>(null);
    const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
    // Euro fields kept as text while typing
    const [maxDiscount, setMaxDiscount] = useState("0.00");
    const [commission, setCommission] = useState("0.00");

    useEffect(() => {
        if (!eventId && events[0]) setEventId(String(events[0].id));
    }, [events, eventId]);

    useEffect(() => {
        if (!eventId) return;
        api.get(`/api/pr/admin/events/${eventId}/rule/`).then((r: any) => {
            const next = r.data.rule ? { ...EMPTY_RULE, ...r.data.rule } : EMPTY_RULE;
            setRule(next);
            setCategories(r.data.categories);
            setMaxDiscount(fromCents(next.max_discount_cents));
            setCommission(fromCents(next.commission_cents));
        });
        api.get(`/api/pr/admin/events/${eventId}/summary/`).then((r: any) => setSummary(r.data)).catch(() => setSummary(null));
    }, [eventId]);

    const save = () => {
        setMsg(null);
        const body = { ...rule, max_discount_cents: toCents(maxDiscount), commission_cents: toCents(commission),
                       discount_value: rule.discount_value.replace(",", ".") || "0" };
        api.put(`/api/pr/admin/events/${eventId}/rule/`, body)
            .then((r: any) => { setRule({ ...EMPTY_RULE, ...r.data.rule }); setMsg({ type: "success", text: "Regole salvate." }); onSaved(); })
            .catch((e: any) => setMsg({ type: "error", text: apiError(e, "Regole non salvate.") }));
    };

    const catSelect = (label: string, value: number[], onChange: (v: number[]) => void) => (
        <FormControl fullWidth size="small">
            <InputLabel shrink>{label}</InputLabel>
            <Select multiple value={value} onChange={(e) => onChange(e.target.value as number[])} input={<OutlinedInput notched label={label} />}
                renderValue={(sel) => (sel as number[]).length === 0 ? "Tutte"
                    : categories.filter((c) => (sel as number[]).includes(c.id)).map((c) => c.name).join(", ")}
                displayEmpty>
                {categories.map((c) => <MenuItem key={c.id} value={c.id}>{c.name} ({c.price} €)</MenuItem>)}
            </Select>
        </FormControl>
    );

    if (events.length === 0) return <Typography color="text.secondary">Nessun evento.</Typography>;

    return (
        <Box>
            <FormControl size="small" sx={{ minWidth: { xs: "100%", sm: 260 }, mb: 3 }}>
                <InputLabel>Evento</InputLabel>
                <Select label="Evento" value={eventId} onChange={(e) => setEventId(e.target.value)}>
                    {events.map((ev) => <MenuItem key={ev.id} value={String(ev.id)}>{ev.title} {ev.date ? `(${date(ev.date)})` : ""}</MenuItem>)}
                </Select>
            </FormControl>

            {summary && (
                <>
                <KpiGrid sx={{ mb: summary.commission_reversed_after_payout > 0 ? 1.5 : 3 }}>
                    {[
                        ["Biglietti con PR", summary.tickets_with_pr], ["Biglietti senza PR", summary.tickets_without_pr],
                        ["PR che hanno venduto", summary.active_prs], ["Sconti dati", euro(summary.discount_given_cents)],
                        ["Provvigioni maturate", euro(summary.commission_accrued_cents)], ["Provvigioni pagate", euro(summary.commission_paid_cents)],
                    ].map(([label, value]) => <BigNumber key={String(label)} label={String(label)} value={value} />)}
                </KpiGrid>
                    {summary.commission_reversed_after_payout > 0 && (
                            <Alert severity="warning" sx={{ mb: 3 }}>
                                {summary.commission_reversed_after_payout} provvigioni già pagate sono state stornate (biglietto rimborsato dopo il pagamento al PR): da recuperare a mano.
                            </Alert>
                    )}
                </>
            )}

            <Paper sx={{ p: { xs: 2, md: 3 } }}>
                <FormControlLabel control={<Switch checked={rule.enabled} onChange={(e) => setRule({ ...rule, enabled: e.target.checked })} />}
                    label="Programma PR aperto per questo evento" />

                <Box sx={{ mt: 2 }}><BlockTitle>Sconto per il cliente</BlockTitle></Box>
                <Grid container spacing={2}>
                    <Grid size={{ xs: 12, md: 4 }}>
                        <FormControl fullWidth size="small">
                            <InputLabel>Tipo</InputLabel>
                            <Select label="Tipo" value={rule.discount_type} onChange={(e) => setRule({ ...rule, discount_type: e.target.value as Rule["discount_type"] })}>
                                <MenuItem value="none">Nessuno (solo attribuzione)</MenuItem>
                                <MenuItem value="percent">Percentuale</MenuItem>
                                <MenuItem value="fixed">Importo fisso</MenuItem>
                            </Select>
                        </FormControl>
                    </Grid>
                    {rule.discount_type !== "none" && (
                        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                            <TextField fullWidth size="small" label={rule.discount_type === "percent" ? "%" : "€"} value={rule.discount_value}
                                onChange={(e) => setRule({ ...rule, discount_value: e.target.value })} />
                        </Grid>
                    )}
                    {rule.discount_type === "fixed" && (
                        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                            <FormControl fullWidth size="small">
                                <InputLabel>Per</InputLabel>
                                <Select label="Per" value={rule.fixed_scope} onChange={(e) => setRule({ ...rule, fixed_scope: e.target.value as Rule["fixed_scope"] })}>
                                    <MenuItem value="ticket">biglietto</MenuItem>
                                    <MenuItem value="order">ordine</MenuItem>
                                </Select>
                            </FormControl>
                        </Grid>
                    )}
                    {rule.discount_type !== "none" && (
                        <>
                            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                                <TextField fullWidth size="small" label="Massimo per ordine € (0 = nessuno)" value={maxDiscount}
                                    onChange={(e) => setMaxDiscount(e.target.value)} />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                                <TextField fullWidth size="small" type="number" label="Ordini scontati per PR (0 = senza limite)"
                                    value={rule.max_discounted_orders_per_pr}
                                    onChange={(e) => setRule({ ...rule, max_discounted_orders_per_pr: Math.max(0, parseInt(e.target.value) || 0) })} />
                            </Grid>
                            <Grid size={{ xs: 12, md: 6 }}>
                                {catSelect("Fasce scontate (vuoto = tutte)", rule.discount_categories, (v) => setRule({ ...rule, discount_categories: v }))}
                            </Grid>
                        </>
                    )}
                </Grid>

                <Box sx={{ mt: 3 }}><BlockTitle>Provvigione per il PR</BlockTitle></Box>
                <Grid container spacing={2}>
                    <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                        <TextField fullWidth size="small" label="€ per biglietto" value={commission} onChange={(e) => setCommission(e.target.value)} />
                    </Grid>
                    <Grid size={{ xs: 12, md: 6 }}>
                        {catSelect("Fasce con provvigione (vuoto = tutte)", rule.commission_categories, (v) => setRule({ ...rule, commission_categories: v }))}
                    </Grid>
                </Grid>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                    Livelli: dal biglietto n° in poi (contando i biglietti di quel PR su questo evento) la provvigione diventa quella indicata.
                </Typography>
                {rule.commission_levels.map((lvl, i) => (
                    <Box key={i} sx={{ display: "flex", gap: 1.5, mt: 1.5, alignItems: "center", flexWrap: "wrap", "& .MuiTextField-root": { flex: "1 1 140px" } }}>
                        <TextField size="small" type="number" label="Dal biglietto n°" value={lvl.from_ticket}
                            onChange={(e) => {
                                const levels = [...rule.commission_levels];
                                levels[i] = { ...lvl, from_ticket: Math.max(1, parseInt(e.target.value) || 1) };
                                setRule({ ...rule, commission_levels: levels });
                            }} />
                        <TextField size="small" label="€ per biglietto" value={fromCents(lvl.commission_cents)}
                            onChange={(e) => {
                                const levels = [...rule.commission_levels];
                                levels[i] = { ...lvl, commission_cents: toCents(e.target.value) };
                                setRule({ ...rule, commission_levels: levels });
                            }} />
                        <IconButton aria-label="Togli livello" onClick={() => setRule({ ...rule, commission_levels: rule.commission_levels.filter((_, j) => j !== i) })}>
                            <DeleteIcon />
                        </IconButton>
                    </Box>
                ))}
                <Button size="small" sx={{ mt: 1 }} onClick={() => setRule({ ...rule, commission_levels: [...rule.commission_levels, { from_ticket: 11, commission_cents: 0 }] })}>
                    Aggiungi livello
                </Button>

                {msg && <Alert severity={msg.type} sx={{ mt: 2 }}>{msg.text}</Alert>}
                <Box sx={{ mt: 3 }}>
                    <Button variant="contained" onClick={save}>Salva le regole</Button>
                </Box>
            </Paper>
        </Box>
    );
}

// --- Pagamenti ----------------------------------------------------------------

function PayoutsTab() {
    const [data, setData] = useState<any>(null);
    const [error, setError] = useState("");
    const [payFor, setPayFor] = useState<any>(null);
    const [reference, setReference] = useState("");
    const [note, setNote] = useState("");

    const load = useCallback(() => {
        api.get("/api/pr/admin/payouts/").then((r: any) => setData(r.data))
            .catch((e: any) => setError(apiError(e, "Elenco non disponibile.")));
    }, []);
    useEffect(() => { load(); }, [load]);

    const exportCsv = () => {
        api.get("/api/pr/admin/payouts/export.csv", { responseType: "blob" }).then(async (r: any) => {
            const nome = `provvigioni-pr-da-pagare-${new Date().toISOString().slice(0, 10)}.csv`;
            if (await salvaConPonte(nome, r.data)) return; // app per Windows: salva con nome
            const url = URL.createObjectURL(r.data);
            const a = document.createElement("a");
            a.href = url;
            a.download = `provvigioni-pr-da-pagare-${new Date().toISOString().slice(0, 10)}.csv`;
            a.click();
            URL.revokeObjectURL(url);
        }).catch((e: any) => setError(apiError(e, "Export non riuscito.")));
    };

    const markPaid = () => {
        api.post(`/api/pr/admin/profiles/${payFor.profile_id}/mark-paid/`, { reference, note })
            .then(() => { setPayFor(null); setReference(""); setNote(""); load(); })
            .catch((e: any) => setError(apiError(e, "Operazione non riuscita.")));
    };

    if (!data) return error ? <Alert severity="error">{error}</Alert> : <CircularProgress />;

    return (
        <Box>
            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Sono da pagare le provvigioni degli eventi passati da almeno {data.hold_days} giorni (rimborsi chiusi).
                I PR possono chiedere il pagamento da {euro(data.threshold_cents)} e solo allora lasciano codice fiscale e IBAN.
            </Typography>
            {/* TODO legale: ritenuta d'acconto e ricevuta della prestazione occasionale da confermare con il commercialista. */}
            <KpiGrid>
                <BigNumber label="PR da pagare" value={data.results.length} />
                <BigNumber label="Totale da pagare" value={euro(data.results.reduce((t: number, r: any) => t + r.amount_cents, 0))} />
            </KpiGrid>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv} sx={{ mb: 2 }}>Esporta CSV da pagare</Button>
            <DataTable rows={data.results as any[]} rowKey={(r) => r.profile_id} empty="Niente da pagare." minWidth={640}
                columns={[
                    { key: "pr", label: "PR", render: (r) => <>{r.nickname || r.email}{r.status !== "active" && <Box component="span" sx={{ ml: 1 }}><StatusPill tone="warn" label="Sospeso" /></Box>}</> },
                    { key: "code", label: "Codice", render: (r) => <Box component="span" sx={{ fontFamily: "monospace" }}>{r.code}</Box> },
                    { key: "tickets", label: "Biglietti", numeric: true, render: (r) => r.tickets },
                    { key: "amount", label: "Importo", numeric: true, render: (r) => euro(r.amount_cents) },
                    { key: "req", label: "Richiesta", render: (r) => <>{r.requested_at ? date(r.requested_at) : "-"}{!r.has_payout_details && " (mancano i dati)"}</> },
                    { key: "act", label: "Azioni", align: "right", render: (r) => <Button size="small" startIcon={<PaidIcon />} onClick={() => setPayFor(r)}>Segna come pagato</Button> },
                ]}
                card={(r) => (
                    <RowCard
                        title={<>{r.nickname || r.email} <Box component="span" sx={{ fontFamily: "monospace", fontWeight: 400, color: "text.secondary" }}>{r.code}</Box></>}
                        status={r.status !== "active" ? <StatusPill tone="warn" label="Sospeso" /> : !r.has_payout_details ? <StatusPill tone="warn" label="Mancano i dati" /> : undefined}
                        lines={[`${r.tickets} biglietti`, r.requested_at ? `Richiesta il ${date(r.requested_at)}` : "Non ancora richiesto"]}
                        aside={euro(r.amount_cents)}
                        action={<Button variant="outlined" size="small" sx={{ minHeight: 44 }} startIcon={<PaidIcon />} onClick={() => setPayFor(r)}>Segna come pagato</Button>}
                    />
                )} />

            <Dialog open={!!payFor} onClose={() => setPayFor(null)} fullWidth maxWidth="xs">
                <DialogTitle>Segna come pagato?</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" sx={{ mb: 2 }}>
                        {payFor && `${payFor.code}: ${euro(payFor.amount_cents)} per ${payFor.tickets} biglietti.`}
                        {payFor && !payFor.has_payout_details && " Attenzione: il PR non ha ancora lasciato i dati per il pagamento."}
                    </Typography>
                    <TextField fullWidth label="Riferimento del bonifico (CRO/TRN)" value={reference} onChange={(e) => setReference(e.target.value)} sx={{ mb: 2 }} />
                    <TextField fullWidth label="Nota" value={note} onChange={(e) => setNote(e.target.value)} />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPayFor(null)} color="inherit">Annulla</Button>
                    <Button variant="contained" onClick={markPaid}>Segna come pagato</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}

export default function PrProgram() {
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down("md"));
    const [tab, setTab] = useState(0);
    const [events, setEvents] = useState<EventBrief[]>([]);

    const loadEvents = useCallback(() => {
        api.get("/api/pr/admin/events/").then((r: any) => setEvents(r.data)).catch(() => setEvents([]));
    }, []);
    useEffect(() => { loadEvents(); }, [loadEvents]);

    return (
        <Box>
            <SectionHeader title="Programma PR" intro="I PR vendono con il loro link o codice: qui li segui, fissi sconti e provvigioni per evento e registri i pagamenti." sx={{ mb: 2 }} />
            <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant={isMobile ? "scrollable" : "standard"} sx={{ mb: 3, borderBottom: 1, borderColor: "divider" }}>
                <Tab label="PR" />
                <Tab label="Regole per evento" />
                <Tab label="Pagamenti" />
            </Tabs>
            {tab === 0 && <ProfilesTab events={events} isMobile={isMobile} />}
            {tab === 1 && <RulesTab events={events} onSaved={loadEvents} />}
            {tab === 2 && <PayoutsTab />}
        </Box>
    );
}
// --- fine programma PR ---

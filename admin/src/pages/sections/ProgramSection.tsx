// Editor dell'evento, sezione "Programma della serata" (docs/VETRINA.md): righe
// ora / titolo / testo che il sito mostra in "La notte, ora per ora" sulla pagina
// Evento. Aggiungi, sposta su e giù, elimina; "Salva il programma" riscrive l'intera
// lista con PUT /api/event/<id>/program/. Programma vuoto: il sito mostra solo la
// descrizione. Logica delle righe in src/eventi/program.ts.

import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CircularProgress, IconButton, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import api from "../../api";
import { BlockTitle, SectionHeader, tabular } from "../../biglietteria/components/panel";
import {
    PROGRAM_MAX_ITEMS, PROGRAM_TEXT_MAX, PROGRAM_TITLE_MAX, addRow, isDirty, moveRow, removeRow, rowsFromProgram,
    toPayload, updateRow, validateRows, type ProgramItem, type ProgramRow,
} from "../../eventi/program";

interface Props {
    event: { id: number; status?: string; program?: ProgramItem[] } | null;
    /** Ricarica l'evento dopo il salvataggio. */
    onEventChanged?: () => void;
}

function serverMessage(err: any): string {
    const data = err?.response?.data;
    if (!data) return "Non riesco a salvare il programma. Controlla la connessione e riprova.";
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.program)) {
        const first = data.program.find((r: any) => r && Object.keys(r).length);
        if (typeof first === "string") return first;
        if (first) return `Riga ${data.program.indexOf(first) + 1}: ${Object.values(first).flat().join(" ")}`;
    }
    if (typeof data.program === "string") return data.program;
    return "Il programma non è valido: controlla le righe.";
}

export default function ProgramSection({ event, onEventChanged }: Props) {
    const saved = event?.program ?? [];
    const savedKey = JSON.stringify(saved);
    const [rows, setRows] = useState<ProgramRow[]>(() => rowsFromProgram(saved));
    const [showErrors, setShowErrors] = useState(false);
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
    const locked = event?.status === "CONCLUDED" || event?.status === "ARCHIVED";

    // Nuovo programma dal server (dopo il salvataggio): il modulo riparte da lì.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { setRows(rowsFromProgram(saved)); setShowErrors(false); }, [savedKey]);

    const errors = useMemo(() => validateRows(rows), [rows]);
    const dirty = isDirty(rows, saved);

    const save = async () => {
        if (!event) return;
        setFeedback(null);
        if (Object.keys(errors).length) {
            setShowErrors(true);
            setFeedback({ tone: "error", text: "Alcune righe hanno errori: correggile e salva di nuovo." });
            return;
        }
        setSaving(true);
        try {
            await api.put(`/api/event/${event.id}/program/`, toPayload(rows));
            setFeedback({ tone: "success", text: rows.length ? "Programma salvato." : "Programma svuotato: il sito mostra solo la descrizione." });
            onEventChanged?.();
        } catch (err) {
            setFeedback({ tone: "error", text: serverMessage(err) });
        } finally {
            setSaving(false);
        }
    };

    const err = (key: string, field: "time" | "title" | "text") => (showErrors ? errors[key]?.[field] : undefined);

    return (
        <Box>
            <SectionHeader
                title="Programma della serata"
                intro={locked
                    ? "Evento concluso o archiviato: il programma non si può più modificare."
                    : "Gli orari della notte, nell'ordine in cui li scrivi. Il sito li mostra sotto la descrizione; senza righe resta solo la descrizione."}
                actions={
                    <Button variant="contained" onClick={save} disabled={locked || saving || !dirty}
                        startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
                        sx={{ minHeight: 44 }} data-testid="program-save">
                        {saving ? "Salvo…" : "Salva il programma"}
                    </Button>
                }
            />

            {feedback && (
                <Alert severity={feedback.tone} sx={{ mb: 2 }} onClose={() => setFeedback(null)} role={feedback.tone === "error" ? "alert" : "status"}>
                    {feedback.text}
                </Alert>
            )}

            <Paper sx={{ p: { xs: 2, md: 3 } }}>
                <BlockTitle actions={
                    <Typography variant="body2" color="text.secondary" sx={tabular}>{rows.length} di {PROGRAM_MAX_ITEMS} righe</Typography>
                }>Righe</BlockTitle>

                {rows.length === 0 && (
                    <Typography color="text.secondary" sx={{ py: 2 }}>
                        Nessuna riga: sulla pagina Evento si vede solo la descrizione della serata.
                    </Typography>
                )}

                <Stack component="ol" spacing={1.5} sx={{ listStyle: "none", p: 0, m: 0 }} aria-label="Righe del programma">
                    {rows.map((r, i) => (
                        <Box component="li" key={r.key} data-testid="program-row" sx={{
                            display: "grid", gap: 1.5, alignItems: "start",
                            gridTemplateColumns: { xs: "1fr", md: "120px minmax(0, 1fr) minmax(0, 1.4fr) auto" },
                            p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: "4px",
                        }}>
                            <TextField label="Ora" type="time" size="small" value={r.time} disabled={locked}
                                onChange={(e) => setRows((rs) => updateRow(rs, i, { time: e.target.value }))}
                                error={!!err(r.key, "time")} helperText={err(r.key, "time")}
                                slotProps={{ inputLabel: { shrink: true }, htmlInput: { "aria-label": `Ora della riga ${i + 1}` } }} sx={tabular} />
                            <TextField label="Titolo" size="small" value={r.title} disabled={locked} required
                                placeholder="Si aprono i cancelli"
                                onChange={(e) => setRows((rs) => updateRow(rs, i, { title: e.target.value }))}
                                error={!!err(r.key, "title")} helperText={err(r.key, "title")}
                                slotProps={{ htmlInput: { maxLength: PROGRAM_TITLE_MAX } }} />
                            <TextField label="Testo (facoltativo)" size="small" value={r.text} disabled={locked} multiline maxRows={4}
                                onChange={(e) => setRows((rs) => updateRow(rs, i, { text: e.target.value }))}
                                error={!!err(r.key, "text")} helperText={err(r.key, "text")}
                                slotProps={{ htmlInput: { maxLength: PROGRAM_TEXT_MAX } }} />
                            <Stack direction="row" spacing={0.5} sx={{ justifyContent: { xs: "flex-end", md: "flex-start" } }}>
                                <Tooltip title="Sposta su"><span>
                                    <IconButton aria-label={`Sposta su la riga ${i + 1}`} disabled={locked || i === 0}
                                        onClick={() => setRows((rs) => moveRow(rs, i, -1))} sx={{ width: 44, height: 44 }}><ArrowUpwardIcon /></IconButton>
                                </span></Tooltip>
                                <Tooltip title="Sposta giù"><span>
                                    <IconButton aria-label={`Sposta giù la riga ${i + 1}`} disabled={locked || i === rows.length - 1}
                                        onClick={() => setRows((rs) => moveRow(rs, i, 1))} sx={{ width: 44, height: 44 }}><ArrowDownwardIcon /></IconButton>
                                </span></Tooltip>
                                <Tooltip title="Elimina"><span>
                                    <IconButton aria-label={`Elimina la riga ${i + 1}`} disabled={locked} color="error"
                                        onClick={() => setRows((rs) => removeRow(rs, i))} sx={{ width: 44, height: 44 }}><DeleteOutlineIcon /></IconButton>
                                </span></Tooltip>
                            </Stack>
                        </Box>
                    ))}
                </Stack>

                <Button startIcon={<AddIcon />} variant="outlined" sx={{ mt: 2, minHeight: 44 }} data-testid="program-add"
                    disabled={locked || rows.length >= PROGRAM_MAX_ITEMS} onClick={() => setRows((rs) => addRow(rs))}>
                    Aggiungi una riga
                </Button>
            </Paper>
        </Box>
    );
}

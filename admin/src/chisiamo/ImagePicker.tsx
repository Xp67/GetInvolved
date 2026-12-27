// Immagine facoltativa con anteprima, "Cambia" e "Togli" (controllo di formato e peso prima dell'upload).

import { useEffect, useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { IMAGE_TYPES, imageProblem } from './timeline';

export default function ImagePicker({ label, help, current, file, removed, onFile, onRemove, onError }: {
    label: string; help: string; current: string | null; file: File | null; removed: boolean;
    onFile: (f: File) => void; onRemove: () => void; onError: (message: string) => void;
}) {
    const [blobUrl, setBlobUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!file) { setBlobUrl(null); return; }
        const url = URL.createObjectURL(file);
        setBlobUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);
    const shown = blobUrl ?? (removed ? null : current);
    return (
        <Box>
            <Typography variant="subtitle2" fontWeight={700}>{label}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>{help}</Typography>
            {shown && <Box component="img" src={shown} alt="" sx={{ maxWidth: '100%', maxHeight: 140, borderRadius: '4px', display: 'block', mb: 1, border: '1px solid', borderColor: 'divider' }} />}
            <Stack direction="row" spacing={1}>
                <Button component="label" variant="outlined" size="small" sx={{ minHeight: 44 }}>
                    {shown ? 'Cambia immagine' : 'Carica immagine'}
                    <input hidden type="file" accept={IMAGE_TYPES.join(',')} onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        const problem = imageProblem(f);
                        if (problem) onError(problem); else onFile(f);
                    }} />
                </Button>
                {shown && <Button size="small" color="error" onClick={onRemove} sx={{ minHeight: 44 }}>Togli</Button>}
            </Stack>
        </Box>
    );
}

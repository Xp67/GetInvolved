// GET /api/vetrina/ (docs/VETRINA.md): evento in vetrina e suo tema.
// Con `?anteprima=<id>` lo stesso per un evento qualsiasi, solo per gli admin.

import api from '../api';
import type { ShowcaseTheme } from './theme';

export interface ShowcaseEvent {
    id: number;
    title: string;
    description: string;
    location: string;
    date: string | null;
    start_time: string | null;
    end_time: string | null;
    status: string;
    organizer_name?: string;
    ticket_clauses?: string;
    [key: string]: unknown;
}

export interface ShowcaseResponse {
    event: ShowcaseEvent | null;
    theme: ShowcaseTheme | null;
    preview: boolean;
}

export async function fetchShowcase(previewId: string | null): Promise<ShowcaseResponse> {
    const res = await api.get<ShowcaseResponse>('/api/vetrina/', {
        params: previewId ? { anteprima: previewId } : undefined,
    });
    return res.data;
}

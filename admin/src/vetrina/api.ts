// Vetrina del sito (docs/VETRINA.md): evento in vetrina e allestimento degli eventi.
// Permesso `site.showcase_manage`.

import api from '../api';
import type { EventTheme, ShowcaseSettings, ThemeUpdate } from './types';

const BASE = '/api/vetrina';

export async function getShowcaseSettings(): Promise<ShowcaseSettings> {
    return (await api.get<ShowcaseSettings>(`${BASE}/impostazioni/`)).data;
}

export async function setShowcaseEvent(eventId: number | null): Promise<ShowcaseSettings> {
    return (await api.put<ShowcaseSettings>(`${BASE}/impostazioni/`, { showcase_event: eventId })).data;
}

export async function getEventTheme(eventId: number): Promise<EventTheme> {
    return (await api.get<EventTheme>(`${BASE}/eventi/${eventId}/tema/`)).data;
}

export async function saveEventTheme(eventId: number, update: ThemeUpdate): Promise<EventTheme> {
    const form = new FormData();
    for (const [key, value] of Object.entries(update)) {
        if (value === undefined || value === null) continue;
        form.append(key, value instanceof File ? value : String(value));
    }
    return (await api.patch<EventTheme>(`${BASE}/eventi/${eventId}/tema/`, form)).data;
}

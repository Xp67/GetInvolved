// API del pannello per i giochi di un evento (backend/giochi/gestione.py, permesso `games.manage`).

import api from '../api';
import type { GiocoEvento, ObiettivoApi, ObiettivoPayload, VoceCatalogo } from './obiettivi';

const BASE = '/api/giochi/gestione';

export async function leggiCatalogo(): Promise<VoceCatalogo[]> {
    return (await api.get<VoceCatalogo[]>(`${BASE}/catalogo/`)).data;
}

export async function leggiGiochi(eventoId: number): Promise<GiocoEvento[]> {
    return (await api.get<GiocoEvento[]>(`${BASE}/eventi/${eventoId}/giochi/`)).data;
}

export async function aggiungiGioco(eventoId: number, slug: string): Promise<GiocoEvento> {
    return (await api.post<GiocoEvento>(`${BASE}/eventi/${eventoId}/giochi/`, { slug })).data;
}

export async function cambiaGioco(id: number, cambio: Partial<Pick<GiocoEvento, 'attivo' | 'nome'>>): Promise<GiocoEvento> {
    return (await api.patch<GiocoEvento>(`${BASE}/giochi/${id}/`, cambio)).data;
}

export async function leggiObiettivi(eventoId: number): Promise<ObiettivoApi[]> {
    return (await api.get<ObiettivoApi[]>(`${BASE}/eventi/${eventoId}/obiettivi/`)).data;
}

export async function creaObiettivo(eventoId: number, dati: ObiettivoPayload): Promise<ObiettivoApi> {
    return (await api.post<ObiettivoApi>(`${BASE}/eventi/${eventoId}/obiettivi/`, dati)).data;
}

export async function salvaObiettivo(id: number, dati: Partial<ObiettivoPayload>): Promise<ObiettivoApi> {
    return (await api.patch<ObiettivoApi>(`${BASE}/obiettivi/${id}/`, dati)).data;
}

export async function eliminaObiettivo(id: number): Promise<void> {
    await api.delete(`${BASE}/obiettivi/${id}/`);
}

// Chi siamo (docs/CHI_SIAMO.md): intro e tappe. Permesso `site.about_manage`.

import api from '../api';
import { toFormData } from './timeline';
import type { Intro, IntroUpdate, Tappa, TappaUpdate } from './types';

const BASE = '/api/chi-siamo';

export async function getIntro(): Promise<Intro> {
    return (await api.get<Intro>(`${BASE}/intro/`)).data;
}

export async function saveIntro(update: IntroUpdate): Promise<Intro> {
    return (await api.patch<Intro>(`${BASE}/intro/`, toFormData(update))).data;
}

export async function listTappe(): Promise<Tappa[]> {
    return (await api.get<Tappa[]>(`${BASE}/tappe/`)).data;
}

export async function createTappa(update: TappaUpdate): Promise<Tappa> {
    return (await api.post<Tappa>(`${BASE}/tappe/`, toFormData(update))).data;
}

export async function updateTappa(id: number, update: TappaUpdate): Promise<Tappa> {
    return (await api.patch<Tappa>(`${BASE}/tappe/${id}/`, toFormData(update))).data;
}

export async function deleteTappa(id: number): Promise<void> {
    await api.delete(`${BASE}/tappe/${id}/`);
}

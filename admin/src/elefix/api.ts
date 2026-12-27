// Chiamate alle API dei servizi ELEFIX (backend/piattaforma).
import api from '../api';
import type { GbpRecensione, GbpSede, GbpStato, PageSpeed, Servizi } from './types';

const BASE = '/api/elefix';

export async function getServizi(aggiorna = false): Promise<Servizi> {
    return (await api.get(`${BASE}/servizi/`, { params: aggiorna ? { aggiorna: 1 } : {} })).data;
}

export async function getPageSpeed(days = 30): Promise<PageSpeed> {
    return (await api.get(`${BASE}/pagespeed/`, { params: { days } })).data;
}

const GBP = `${BASE}/google-business`;

export const gbpApi = {
    stato: async (): Promise<GbpStato> => (await api.get(`${GBP}/stato/`)).data,
    sedi: async (): Promise<GbpSede[]> => (await api.get(`${GBP}/sedi/`)).data.sedi,
    scegliSede: async (s: Pick<GbpSede, 'account_id' | 'location_id'>): Promise<GbpStato> =>
        (await api.post(`${GBP}/sede/`, s)).data,
    salvaScheda: async (v: Partial<Record<'nome' | 'descrizione' | 'telefono' | 'sito', string>>): Promise<GbpStato> =>
        (await api.put(`${GBP}/scheda/`, v)).data,
    sincronizza: async (): Promise<GbpStato> => (await api.post(`${GBP}/sincronizza/`)).data,
    recensioni: async (senzaRisposta = false): Promise<GbpRecensione[]> =>
        (await api.get(`${GBP}/recensioni/`, { params: senzaRisposta ? { senza_risposta: 1 } : {} })).data.recensioni,
    rispondi: async (id: number, testo: string): Promise<GbpRecensione> =>
        (await api.post(`${GBP}/recensioni/${id}/risposta/`, { testo })).data,
    cancellaRisposta: async (id: number): Promise<GbpRecensione> =>
        (await api.delete(`${GBP}/recensioni/${id}/risposta/`)).data,
    scollega: async (): Promise<GbpStato> => (await api.post(`${GBP}/scollega/`)).data,
};

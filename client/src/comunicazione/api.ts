// Comunicazione col sito (backend/comunicazione, docs/ELEFIX.md "Comunicazione e app").
import api from '../api';
import { API_BASE_URL } from '@shared/env';

export interface StatoWhatsApp {
    disponibile: boolean;
    attivo: boolean;
    numero: string;
    consenso_il: string | null;
    testo_consenso: string;
    numero_evento: string;
}

export interface Avviso {
    id: number;
    evento: number;
    tipo: 'orario' | 'ingresso' | 'cancello' | 'altro';
    titolo: string;
    testo: string;
    creato_il: string;
}

export async function statoWhatsApp(): Promise<StatoWhatsApp> {
    return (await api.get<StatoWhatsApp>('/api/comunicazione/whatsapp/')).data;
}

export async function salvaWhatsApp(numero: string, origine: 'ordine' | 'profilo'): Promise<StatoWhatsApp> {
    return (await api.put<StatoWhatsApp>('/api/comunicazione/whatsapp/', { numero, consenso: true, origine })).data;
}

export async function revocaWhatsApp(): Promise<StatoWhatsApp> {
    return (await api.delete<StatoWhatsApp>('/api/comunicazione/whatsapp/')).data;
}

/** Avvisi pubblici: senza id, quelli dell'evento in vetrina. Senza rete: nessun avviso. */
export async function avvisi(eventoId?: number): Promise<Avviso[]> {
    try {
        const q = eventoId ? `?evento=${eventoId}` : '';
        const r = await fetch(`${API_BASE_URL}/api/comunicazione/avvisi/${q}`, { credentials: 'omit' });
        if (!r.ok) return [];
        const d = await r.json();
        return Array.isArray(d?.avvisi) ? d.avvisi : [];
    } catch {
        return [];
    }
}

/** Errore del PUT come testo per l'utente. */
export function erroreWhatsApp(err: unknown): string {
    const data = (err as { response?: { data?: Record<string, unknown> } })?.response?.data;
    const numero = data?.numero;
    if (Array.isArray(numero) && numero.length) return String(numero[0]);
    const consenso = data?.consenso;
    if (Array.isArray(consenso) && consenso.length) return String(consenso[0]);
    if (data?.code === 'addon_required') return 'I messaggi WhatsApp non sono attivi su questo sito.';
    return 'Non siamo riusciti a salvare il numero: riprova.';
}

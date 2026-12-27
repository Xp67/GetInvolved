// Chiamate alle API degli add-on documenti lato cliente: fattura dell'ordine
// (/api/fatture/) e liberatorie dei biglietti (/api/liberatorie/).

import api from '../api';
import type { DatiFattura } from './fattura';

export interface RichiestaFattura extends DatiFattura {
    stato: string;
    stato_label: string;
    numero: string;
    richiesta_il: string;
    emessa_il: string | null;
    pdf_disponibile: boolean;
}

export type TipoLiberatoria = 'foto_video' | 'minori';

export interface Liberatoria {
    id: string;
    tipo: TipoLiberatoria;
    tipo_label: string;
    stato: 'da_firmare' | 'inviata' | 'caricata' | 'firmata' | 'rifiutata';
    stato_label: string;
    metodo: 'ses' | 'manuale';
    ticket_code: string;
    firmatario_nome: string;
    firmatario_cognome: string;
    firmatario_email: string;
    minore_nome: string;
    minore_data_nascita: string | null;
    signer_url: string;
    ambiente: string;
    ultimo_errore: string;
    nota_verifica: string;
    ha_firmato: boolean;
    firmata_il: string | null;
}

export interface LiberatorieBiglietto {
    ticket_code: string;
    firma_online: boolean;
    richieste: { tipo: TipoLiberatoria; titolo: string; obbligatoria: boolean; liberatoria: Liberatoria | null }[];
}

export interface DatiFirma {
    nome: string;
    cognome: string;
    email: string;
    telefono?: string;
    codice_fiscale?: string;
    minore_nome?: string;
    minore_data_nascita?: string | null;
}

const httpStatus = (err: unknown) => (err as { response?: { status?: number } })?.response?.status;

/** La richiesta di fattura dell'ordine, o null se non c'è (404). */
export async function getFattura(orderId: string): Promise<RichiestaFattura | null> {
    try {
        return (await api.get<RichiestaFattura>(`/api/fatture/ordini/${orderId}/`)).data;
    } catch (err) {
        if (httpStatus(err) === 404) return null;
        throw err;
    }
}

export async function salvaFattura(orderId: string, dati: DatiFattura): Promise<RichiestaFattura> {
    return (await api.put<RichiestaFattura>(`/api/fatture/ordini/${orderId}/`, dati)).data;
}

async function apriPdf(url: string, nome: string, params?: Record<string, string>) {
    const res = await api.get(url, { responseType: 'blob', params });
    const blob = new Blob([res.data], { type: (res.headers?.['content-type'] as string) || 'application/pdf' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = nome;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** PDF della fattura elettronica emessa (URL temporaneo dato da ELEFIX). */
export async function urlFatturaPdf(orderId: string): Promise<string> {
    return (await api.get<{ url: string }>(`/api/fatture/ordini/${orderId}/pdf/`)).data.url;
}

export const scaricaCortesia = (orderId: string, reference: string) =>
    apriPdf(`/api/fatture/ordini/${orderId}/cortesia/`, `Documento_cortesia_${reference}.pdf`);

/** Liberatorie del biglietto; null se il biglietto non ne prevede o l'API non risponde. */
export async function getLiberatorie(ticketCode: string): Promise<LiberatorieBiglietto | null> {
    try {
        const data = (await api.get<LiberatorieBiglietto>(`/api/liberatorie/biglietti/${ticketCode}/`)).data;
        return data && Array.isArray(data.richieste) ? data : null;
    } catch {
        return null;
    }
}

export async function preparaLiberatoria(ticketCode: string, tipo: TipoLiberatoria, dati: DatiFirma) {
    return (await api.post<{ liberatoria: Liberatoria; avviso: string }>(
        `/api/liberatorie/biglietti/${ticketCode}/${tipo}/`, dati)).data;
}

export const scaricaDaFirmare = (lib: Pick<Liberatoria, 'id' | 'tipo'>) =>
    apriPdf(`/api/liberatorie/${lib.id}/documento/`, `Liberatoria_${lib.tipo}.pdf`, { download: '1' });

export const scaricaFirmata = (lib: Pick<Liberatoria, 'id' | 'tipo'>) =>
    apriPdf(`/api/liberatorie/${lib.id}/firmato/`, `Liberatoria_firmata_${lib.tipo}`, { download: '1' });

export async function caricaFirmata(lib: Pick<Liberatoria, 'id'>, file: File): Promise<Liberatoria> {
    const form = new FormData();
    form.append('file', file);
    return (await api.post<Liberatoria>(`/api/liberatorie/${lib.id}/carica/`, form)).data;
}

export async function aggiornaLiberatoria(lib: Pick<Liberatoria, 'id'>): Promise<Liberatoria> {
    return (await api.post<Liberatoria>(`/api/liberatorie/${lib.id}/aggiorna/`, {})).data;
}

// Chiamate alle API degli add-on documenti con il client comune (JWT e refresh).

import api from '../api';
import type {
    Banca, DatiFattura, ElencoLiberatorie, ImpostazioniBonifico, ImpostazioniLiberatorie, Liberatoria, Movimento,
    OrdineBonifico, Paginated, PropostaScontrino, RichiestaFattura, RiepilogoSpese, Spesa, SpeseAddon, StatoBonifici,
    FattureAddon,
} from './types';

export { apiErrorMessage, apiErrorCode } from '../biglietteria/api';

/** Scarica un file con il token e lo apre in una scheda nuova (PDF, foto). */
export async function openBlob(url: string) {
    // la scheda si apre subito (dentro il click), poi riceve il file: niente blocco dei popup
    const win = window.open('', '_blank');
    try {
        const res = await api.get(url, { responseType: 'blob' });
        const href = URL.createObjectURL(res.data as Blob);
        if (win) win.location.href = href; else window.open(href, '_blank');
        setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
        win?.close();
        throw e;
    }
}

// --- Fatture --------------------------------------------------------------------
const F = '/api/fatture';
export type FattureList = Paginated<RichiestaFattura> & { addon: FattureAddon };
export async function listFatture(params: { evento?: number | null; stato?: string; q?: string; nota_credito?: boolean; page?: number }) {
    const p: Record<string, string | number> = { page_size: 25 };
    if (params.evento) p.evento = params.evento;
    if (params.stato) p.stato = params.stato;
    if (params.q) p.q = params.q;
    if (params.nota_credito) p.nota_credito = '1';
    if (params.page) p.page = params.page;
    return (await api.get<FattureList>(`${F}/richieste/`, { params: p })).data;
}
export async function patchFattura(id: number, dati: Partial<DatiFattura>) {
    return (await api.patch<RichiestaFattura>(`${F}/richieste/${id}/`, dati)).data;
}
export type AzioneFattura = 'emetti' | 'segna-emessa' | 'annulla' | 'nota-credito' | 'segna-nota-credito';
export async function azioneFattura(id: number, azione: AzioneFattura, numero = '') {
    return (await api.post<RichiestaFattura>(`${F}/richieste/${id}/${azione}/`, numero ? { numero } : {})).data;
}
export const cortesiaUrl = (id: number) => `${F}/richieste/${id}/cortesia/`;
/** PDF della fattura elettronica: ELEFIX dà un URL temporaneo (5 minuti), che si apre in una scheda nuova. */
export async function apriFatturaPdf(id: number): Promise<void> {
    const { url } = (await api.get<{ url: string }>(`${F}/richieste/${id}/pdf/`)).data;
    window.open(url, '_blank', 'noopener');
}

// --- Bonifici -------------------------------------------------------------------
const B = '/api/bonifici';
export async function getStatoBonifici() { return (await api.get<StatoBonifici>(`${B}/stato/`)).data; }
export async function putImpostazioniBonifico(dati: Partial<ImpostazioniBonifico>) {
    return (await api.put<ImpostazioniBonifico>(`${B}/impostazioni/`, dati)).data;
}
export async function getBanche(country = 'IT') {
    return (await api.get<{ banche: Banca[] }>(`${B}/banche/`, { params: { country } })).data.banche;
}
export async function collegaBanca(aspsp_name: string, aspsp_country = 'IT') {
    return (await api.post<{ authorization_url: string }>(`${B}/collega/`, { aspsp_name, aspsp_country })).data;
}
export async function leggiMovimenti() {
    return (await api.post<{ ok?: boolean; fetched?: number; credits?: number; new?: number; status?: string }>(`${B}/leggi/`, {})).data;
}
export async function scollegaBanca() { return (await api.post(`${B}/scollega/`, {})).data; }
export async function listMovimenti(esito = '', page = 1) {
    return (await api.get<Paginated<Movimento>>(`${B}/movimenti/`, { params: { ...(esito ? { esito } : {}), page, page_size: 25 } })).data;
}
export async function azioneMovimento(id: number, azione: 'abbina' | 'ignora', ordine = '') {
    return (await api.post<Movimento>(`${B}/movimenti/${id}/${azione}/`, azione === 'abbina' ? { ordine } : {})).data;
}
export async function listOrdiniBonifico(evento: number | null) {
    return (await api.get<Paginated<OrdineBonifico>>(`${B}/ordini/`, { params: { ...(evento ? { evento } : {}), page_size: 100 } })).data;
}
export async function segnaPagato(orderId: string) {
    return (await api.post<{ esito: string; nota: string; ordine: OrdineBonifico }>(`${B}/ordini/${orderId}/segna-pagato/`, {})).data;
}

// --- Liberatorie ----------------------------------------------------------------
const L = '/api/liberatorie';
export async function getImpostazioniLiberatorie(eventId: number) {
    return (await api.get<ImpostazioniLiberatorie>(`${L}/eventi/${eventId}/impostazioni/`)).data;
}
export async function putImpostazioniLiberatorie(eventId: number, dati: Partial<ImpostazioniLiberatorie>) {
    return (await api.put<ImpostazioniLiberatorie>(`${L}/eventi/${eventId}/impostazioni/`, dati)).data;
}
export async function getElencoLiberatorie(eventId: number, params: { q?: string; filtro?: string }) {
    const p: Record<string, string> = {};
    if (params.q) p.q = params.q;
    if (params.filtro) p.filtro = params.filtro;
    return (await api.get<ElencoLiberatorie>(`${L}/eventi/${eventId}/`, { params: p })).data;
}
export async function verificaLiberatoria(id: string, approva: boolean, nota = '') {
    return (await api.post<Liberatoria>(`${L}/${id}/verifica/`, { approva, nota })).data;
}
export const liberatoriaDocUrl = (id: string) => `${L}/${id}/documento/`;
export const liberatoriaFirmataUrl = (id: string) => `${L}/${id}/firmato/`;

// --- Spese ----------------------------------------------------------------------
const S = '/api/spese';
export async function listSpese(evento: number) {
    return (await api.get<{ spese: Spesa[]; addon: SpeseAddon }>(`${S}/`, { params: { evento } })).data;
}
export async function getRiepilogoSpese(evento: number) {
    return (await api.get<RiepilogoSpese>(`${S}/riepilogo/`, { params: { evento } })).data;
}
export async function analizzaScontrino(foto: File) {
    const fd = new FormData();
    fd.append('foto', foto);
    return (await api.post<PropostaScontrino>(`${S}/analizza/`, fd, { timeout: 60_000 })).data;
}
export interface NuovaSpesa {
    evento: number; descrizione: string; categoria: string; importo_cents: number; data?: string; esercente?: string;
    foto?: File | null; proposta?: string;
}
export async function creaSpesa(s: NuovaSpesa) {
    const fd = new FormData();
    fd.append('evento', String(s.evento));
    fd.append('descrizione', s.descrizione);
    fd.append('categoria', s.categoria);
    fd.append('importo_cents', String(s.importo_cents));
    if (s.data) fd.append('data', s.data);
    if (s.esercente) fd.append('esercente', s.esercente);
    if (s.foto) fd.append('foto', s.foto);
    if (s.proposta) fd.append('proposta', s.proposta);
    return (await api.post<Spesa>(`${S}/`, fd)).data;
}
export async function modificaSpesa(id: number, dati: Partial<Pick<Spesa, 'descrizione' | 'categoria' | 'importo_cents' | 'data' | 'esercente'>>) {
    return (await api.patch<Spesa>(`${S}/${id}/`, dati)).data;
}
export async function eliminaSpesa(id: number) { await api.delete(`${S}/${id}/`); }
export const fotoSpesaUrl = (id: number) => `${S}/${id}/foto/`;

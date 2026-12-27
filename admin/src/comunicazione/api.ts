// Avvisi e add-on di comunicazione (backend/comunicazione). Permesso `comms.manage`.
import api from '../api';

export interface StatoAddon {
    whatsapp: {
        attivo: boolean; stato: string; numero: string; phone_number_id: string; subscribe_url: string;
        modelli: { ordine: string; promemoria: string; avviso: string; lingua: string };
    };
    android: { stato: string; push: boolean; app_id: string; versione: string; apk_url: string; subscribe_url: string };
    desktop: { stato: string; attivo: boolean; app_id: string; versione: string; installer_url: string; subscribe_url: string };
    login_google: { attivo: boolean; provider: string[]; policy: string; domini: string[] };
    email_notifiche: { attivo: boolean; subscribe_url: string };
    promemoria_ora: string;
    elefix_public_base_url: string;
    slug: string;
    contatori: {
        consensi_whatsapp: number; dispositivi_app: number; notifiche_in_coda: number;
        per_canale: Record<string, Record<string, number>>;
    };
}

export type TipoAvviso = 'orario' | 'ingresso' | 'cancello' | 'altro';

export interface AvvisoPannello {
    id: number;
    evento: number;
    tipo: TipoAvviso;
    titolo: string;
    testo: string;
    pubblicato: boolean;
    notifica: boolean;
    destinatari: number;
    creato_il: string;
    esiti: { push: number; whatsapp: number; email: number; in_coda: number };
}

export interface Destinatari {
    biglietti: number;
    da_entrare: number;
    whatsapp: number;
    app: number;
}

const BASE = '/api/comunicazione/gestione';

export async function statoAddon(): Promise<StatoAddon> {
    return (await api.get<StatoAddon>(`${BASE}/stato/`)).data;
}

export async function listaAvvisi(evento: number): Promise<AvvisoPannello[]> {
    return (await api.get<AvvisoPannello[]>(`${BASE}/avvisi/`, { params: { evento } })).data;
}

export async function creaAvviso(dati: Pick<AvvisoPannello, 'evento' | 'tipo' | 'titolo' | 'testo' | 'notifica'>): Promise<AvvisoPannello> {
    return (await api.post<AvvisoPannello>(`${BASE}/avvisi/`, dati)).data;
}

export async function pubblicaAvviso(id: number, pubblicato: boolean): Promise<AvvisoPannello> {
    return (await api.patch<AvvisoPannello>(`${BASE}/avvisi/${id}/`, { pubblicato })).data;
}

export async function destinatari(evento: number): Promise<Destinatari> {
    return (await api.get<Destinatari>(`${BASE}/destinatari/`, { params: { evento } })).data;
}

/** "Connetti il tuo numero": URL firmato da aprire subito (vale 15 minuti, §18.4). */
export async function collegaWhatsApp(): Promise<{ authorize_url?: string; gia_collegato?: string }> {
    return (await api.post(`${BASE}/whatsapp/collega/`)).data;
}

/** Etichetta e tono di uno stato degli add-on ELEFIX. */
export function etichettaStato(stato: string, attivo: boolean): { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' } {
    if (stato === 'pending_signup') return { label: 'Numero da collegare', tone: 'warn' };
    if (stato === 'grace') return { label: 'Attivo, pagamento in ritardo', tone: 'warn' };
    if (attivo || stato === 'active') return { label: 'Attivo', tone: 'ok' };
    return { label: 'Non attivo', tone: 'neutral' };
}

export const TIPI: { value: TipoAvviso; label: string; titolo: string }[] = [
    { value: 'orario', label: "Cambio d'orario", titolo: "Si apre alle " },
    { value: 'ingresso', label: "Cambio d'ingresso", titolo: 'Si entra da ' },
    { value: 'cancello', label: 'Il cancello è aperto', titolo: 'Il cancello è aperto' },
    { value: 'altro', label: 'Altro', titolo: '' },
];

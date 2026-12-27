// Tipi delle API degli add-on documenti (backend/{fatture,bonifici,liberatorie,spese}/views.py).

export interface Paginated<T> { count: number; next: string | null; previous: string | null; results: T[] }

// --- Fatture --------------------------------------------------------------------
export interface FattureAddon { attivo: boolean; setup_url: string; aliquota_iva: string }
export interface NotificaSdi { at: string; event: string; notice_type: string; invoice_id: string; nota_credito: boolean }
export interface DatiFattura {
    tipo: 'azienda' | 'privato';
    denominazione: string; partita_iva: string; codice_fiscale: string; codice_destinatario: string; pec: string;
    indirizzo: string; cap: string; comune: string; provincia: string; nazione: string;
}
export interface RichiestaFattura extends DatiFattura {
    id: number; stato: string; stato_label: string; numero: string; richiesta_il: string; emessa_il: string | null;
    pdf_disponibile: boolean;
    ordine: {
        id: string; reference: string; status: string; status_label: string; buyer_email: string;
        total_cents: number; refunded_cents: number; currency: string; paid_at: string | null; event_id: number;
    };
    elefix_invoice_id: string; nota_credito_stato: string; nota_credito_stato_label: string; nota_credito_numero: string;
    serve_nota_credito: boolean; notifiche: NotificaSdi[]; ultimo_errore: string; gestita_da: string | null; aggiornata_il: string;
}

// --- Bonifici -------------------------------------------------------------------
export interface ImpostazioniBonifico {
    attivo: boolean; intestatario: string; iban: string; banca: string; giorni_per_pagare: number; utilizzabile?: boolean;
}
export interface ConnessioneBanca {
    connected?: boolean; status: string | null; environment?: string; aspsp_name?: string; account_ref?: string;
    consent_expires_at?: string | null; last_synced_at?: string | null; last_error?: string | null; da_rinnovare: boolean;
}
export interface StatoBonifici {
    addon_attivo: boolean; ambiente: string; connessione: ConnessioneBanca | null;
    errore_connessione: { code: string; detail: string } | null; impostazioni: ImpostazioniBonifico; da_verificare: number;
}
export interface Banca { name: string; country: string; logo: string }
export interface OrdineBonifico {
    id: string; reference: string; status: string; status_label: string; buyer_email: string; buyer_name: string;
    total_cents: number; currency: string; quantity: number; expires_at: string; created_at: string; paid_at: string | null;
    causale: string; event_id: number;
}
export interface Movimento {
    id: number; importo_cents: number; valuta: string; data_valuta: string | null; causale: string;
    controparte_nome: string; controparte_iban: string; ambiente: string; esito: string; esito_label: string; nota: string;
    ordine: { id: string; reference: string; status: string; status_label: string; total_cents: number } | null;
    ricevuto_il: string; gestito_il: string | null;
}

// --- Liberatorie ----------------------------------------------------------------
export interface FirmaAddon { firma_online: boolean; stato: string; ambiente: string; subscribe_url: string }
export interface ImpostazioniLiberatorie {
    foto_video_attiva: boolean; testo_foto_video: string; minori_ammessi: boolean; testo_minori: string;
    aggiornate_il?: string; addon?: FirmaAddon;
}
export interface Liberatoria {
    id: string; tipo: string; tipo_label: string; stato: string; stato_label: string; metodo: string; ticket_code: string;
    firmatario_nome: string; firmatario_cognome: string; firmatario_email: string; minore_nome: string;
    minore_data_nascita: string | null; signer_url: string; ambiente: string; ultimo_errore: string; nota_verifica: string;
    ha_firmato: boolean; firmata_il: string | null; creata_il: string;
}
export interface RigaLiberatorie {
    ticket_code: string; holder_name: string; category: string; order_reference: string; buyer_email: string;
    liberatorie: Record<string, Liberatoria | null>;
}
export interface ElencoLiberatorie {
    tipi: string[]; titoli: Record<string, string>;
    conteggi: Record<string, { firmata: number; da_verificare: number; mancante: number }>;
    righe: RigaLiberatorie[]; addon: FirmaAddon;
}

// --- Spese ----------------------------------------------------------------------
export interface SpeseAddon { ai_attiva: boolean; stato: string; subscribe_url: string }
export interface Spesa {
    id: number; evento: number; descrizione: string; categoria: string; categoria_label: string; importo_cents: number;
    valuta: string; data: string | null; esercente: string; ha_foto: boolean; letta_da_ai: boolean;
    importo_proposto_cents: number | null; confidenza: number | null; creata_da: string | null; creata_il: string;
}
export interface PropostaScontrino {
    importo_cents: number; valuta: string; esercente: string; data: string | null; confidenza: number; proposta: string;
}
export interface RiepilogoSpese {
    evento: { id: number; title: string }; spese_cents: number; numero_spese: number;
    per_categoria: { categoria: string; label: string; importo_cents: number }[];
    incassi_netti_cents: number; margine_cents: number;
}

export const CATEGORIE_SPESA: { value: string; label: string }[] = [
    { value: 'allestimento', label: 'Allestimento e scenografia' },
    { value: 'musica', label: 'Musica, DJ e service audio-luci' },
    { value: 'bar', label: 'Bar e consumazioni' },
    { value: 'locale', label: 'Locale e permessi' },
    { value: 'sicurezza', label: 'Sicurezza e personale' },
    { value: 'promozione', label: 'Promozione e stampa' },
    { value: 'altro', label: 'Altro' },
];

// Tipi delle API /api/elefix/ (backend/piattaforma, docs/ELEFIX.md "Servizi e add-on").

export type StatoAddon = 'attivo' | 'non_attivo' | 'non_disponibile';

export interface AddonServizio {
    slug: string;
    nome: string;
    descrizione: string;
    sezione_guida: string;
    gruppo: string;
    gruppo_label: string;
    stato: StatoAddon;
    stato_elefix: string | null;
    stato_env: string;
    in_sospeso: boolean;
    in_attesa_riavvio: boolean;
    visibile: boolean;
    sblocca: string;
    fallback: string;
    dove: string;
    solo_team: boolean;
    conosciuto: boolean;
    link: string;
    link_label: string;
    dettagli: Record<string, unknown>;
}

export interface ServizioIncluso {
    chiave: string;
    nome: string;
    sezione_guida: string;
    stato: 'usato' | 'parziale' | 'non_applicabile' | 'da_decidere';
    nota: string;
}

export interface Servizi {
    elefix_configurato: boolean;
    listing_disponibile: boolean;
    portale_url: string;
    addons: AddonServizio[];
    servizi_inclusi: ServizioIncluso[];
}

export interface PageSpeedRun {
    url: string;
    strategy: 'mobile' | 'desktop';
    run_at: string | null;
    performance_score: number | null;
    accessibility_score: number | null;
    best_practices_score: number | null;
    seo_score: number | null;
    lcp_ms: number | null;
    fcp_ms: number | null;
    cls: number | null;
    tbt_ms: number | null;
    speed_index_ms: number | null;
    ttfb_ms: number | null;
    inp_ms: number | null;
    error: string;
}

export interface PageSpeed {
    available: boolean;
    reason?: string;
    days?: number;
    url: string;
    latest?: { mobile: PageSpeedRun | null; desktop: PageSpeedRun | null };
    trend?: { mobile: { run_at: string; performance_score: number | null }[]; desktop: { run_at: string; performance_score: number | null }[] };
}

export interface GbpRecensione {
    id: number;
    autore: string;
    voto: number | null;
    testo: string;
    creata_at: string | null;
    risposta: string;
    risposta_at: string | null;
}

export interface GbpScheda {
    nome: string;
    descrizione: string;
    telefono: string;
    sito: string;
    ultimo_conflitto: { at: string; gruppi: Record<string, Record<string, string>> } | null;
}

export interface GbpStato {
    attivo: boolean;
    visibile: boolean;
    stato: StatoAddon;
    in_sospeso: boolean;
    link_portale: string;
    fallback: string;
    connect_url: string;
    collegato: boolean;
    sede: null | {
        account_id: string; location_id: string; titolo: string; verificata: string;
        ultimo_pull: string | null; ultimo_push: string | null; errore: string;
    };
    scheda: GbpScheda;
    recensioni: { totale: number; media: number | null; senza_risposta: number };
    esito?: { salvati?: string[]; spinti?: string[]; in_pausa?: string; applicati?: string[]; conflitti?: string[] };
}

export interface GbpSede {
    account_id: string;
    account_nome: string;
    location_id: string;
    titolo: string;
    indirizzo: string;
}

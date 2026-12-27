// Contratto di GET /api/chi-siamo/.

export interface ChiSiamoIntro {
    titolo: string;
    /** Paragrafi separati da una riga vuota. */
    testo: string;
    immagine: string | null;
}

export interface Tappa {
    id: number;
    anno: number;
    /** "YYYY-MM-DD" o null (solo l'anno). */
    data: string | null;
    titolo: string;
    testo: string;
    immagine: string | null;
    /** "evento" = una festa fatta; "brand" = una trasformazione del marchio. */
    tipo: 'evento' | 'brand';
    luogo: string;
}

export interface ChiSiamo {
    intro: ChiSiamoIntro;
    tappe: Tappa[];
}

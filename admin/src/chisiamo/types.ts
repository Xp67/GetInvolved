// Chi siamo (docs/CHI_SIAMO.md): intro della pagina e tappe della storia.

export type TipoTappa = 'evento' | 'brand';

export interface Intro {
    titolo: string;
    testo: string;
    immagine: string | null;
    updated_at: string | null;
}

export interface Tappa {
    id: number;
    anno: number;
    data: string | null;
    titolo: string;
    testo: string;
    immagine: string | null;
    tipo: TipoTappa;
    luogo: string;
    pubblicata: boolean;
    ordine: number;
    created_at: string;
    updated_at: string;
}

/** Campi inviati al server (multipart): i File vanno come file, il resto come testo. */
export type TappaUpdate = Partial<Pick<Tappa, 'anno' | 'titolo' | 'testo' | 'tipo' | 'luogo' | 'pubblicata' | 'ordine'>> & {
    data?: string | null;
    immagine?: File;
    remove_immagine?: boolean;
};

export type IntroUpdate = Partial<Pick<Intro, 'titolo' | 'testo'>> & { immagine?: File; remove_immagine?: boolean };

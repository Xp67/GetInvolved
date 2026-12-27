export interface ShowcaseEventRow {
    id: number;
    title: string;
    status: string;
    date: string | null;
    is_showcase: boolean;
    can_showcase: boolean;
    theme_updated_at: string | null;
}

export interface ShowcaseSettings {
    showcase_event: number | null;
    showcase_event_details: { id: number; title: string; status: string; date: string | null } | null;
    updated_at: string | null;
    updated_by_name: string | null;
    events: ShowcaseEventRow[];
    fonts: { value: string; label: string }[];
    body_fonts: { value: string; label: string }[];
}

export interface EventTheme {
    event_id: number;
    event_title: string;
    event_status: string;
    background_color: string;
    surface_color: string;
    text_color: string;
    primary_color: string;
    accent_color: string;
    heading_font: string;
    body_font: string;
    /** Font scaricato (id) che vince su heading_font / body_font; null = font in bundle. */
    heading_font_custom: number | null;
    body_font_custom: number | null;
    heading_font_custom_info: FontSummary | null;
    body_font_custom_info: FontSummary | null;
    background_image: string | null;
    og_image: string | null;
    hero_image: string | null;
    poster_image: string | null;
    logo: string | null;
    updated_at: string | null;
}

export type ThemeUpdate = Partial<Pick<EventTheme,
    'background_color' | 'surface_color' | 'text_color' | 'primary_color' | 'accent_color' | 'heading_font' | 'body_font'>> & {
    /** id del font scaricato, '' per tornare al font in bundle */
    heading_font_custom?: number | '';
    body_font_custom?: number | '';
    background_image?: File;
    og_image?: File;
    logo?: File;
    remove_background_image?: boolean;
    remove_og_image?: boolean;
    remove_logo?: boolean;
};

export type FontKind = 'heading' | 'body';

export interface FontFileDescriptor {
    url: string;
    weight?: string;
    style?: string;
    format?: string;
    unicode_range?: string;
    preload?: boolean;
}

/** Un font scaricato dal server nei media (backend/vetrina/font_caricati.py → summary). */
export interface FontSummary {
    id: number;
    family: string;
    source: 'google' | 'indirizzo';
    kind: FontKind;
    category: string;
    license: string;
    source_url: string;
    size: number;
    descriptor: { family: string; name: string; label?: string; files: FontFileDescriptor[] } | null;
}

/** Una famiglia del catalogo di Google Fonts (GET /api/vetrina/font/google/). */
export interface GoogleFontEntry {
    family: string;
    category: string;
    weights: number[];
    italic: boolean;
    wght: [number, number] | null;
    popularity: number;
    license: string;
}

export interface GoogleFontsPage {
    risultati: GoogleFontEntry[];
    totale: number;
    pagina: number;
    pagine: number;
    per_pagina: number;
    fonte: 'api' | 'metadata';
    categorie: { value: string; label: string }[];
}

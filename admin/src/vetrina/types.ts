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
    background_image: string | null;
    og_image: string | null;
    hero_image: string | null;
    poster_image: string | null;
    logo: string | null;
    updated_at: string | null;
}

export type ThemeUpdate = Partial<Pick<EventTheme,
    'background_color' | 'surface_color' | 'text_color' | 'primary_color' | 'accent_color' | 'heading_font' | 'body_font'>> & {
    background_image?: File;
    og_image?: File;
    logo?: File;
    remove_background_image?: boolean;
    remove_og_image?: boolean;
    remove_logo?: boolean;
};

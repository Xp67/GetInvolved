// I colori e i font (titoli e testo) dell'evento in vetrina (--v-*) su tutta la pagina, barra di navigazione
// compresa (come la home). Lo usano le pagine dei giochi e degli amici; togliendo la pagina si tolgono.

import { useEffect, useState } from 'react';
import { API_BASE_URL } from '@shared/env';
import { fetchShowcase } from '../vetrina/api';
import { applyTheme, loadThemeFonts, themeToCssVars, type ShowcaseTheme } from '../vetrina/theme';

export function useTemaEvento(titolo: string) {
    const [tema, setTema] = useState<ShowcaseTheme | null>(null);

    useEffect(() => {
        document.title = titolo;
    }, [titolo]);

    useEffect(() => {
        let annullato = false;
        fetchShowcase(null)
            .then((v) => {
                if (annullato || !v.event || !v.theme) return;
                loadThemeFonts(v.theme, API_BASE_URL).catch(() => undefined);
                setTema(v.theme);
            })
            .catch(() => undefined);
        return () => { annullato = true; };
    }, []);

    useEffect(() => {
        if (!tema) return undefined;
        const root = document.documentElement;
        applyTheme(root, tema, API_BASE_URL);
        return () => { for (const name of Object.keys(themeToCssVars(tema))) root.style.removeProperty(name); };
    }, [tema]);
}

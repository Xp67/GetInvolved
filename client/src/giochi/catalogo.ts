// I giochi del sito: quelli giocabili, con la copia dei loro file in public/giochi/<slug>/, e quelli in arrivo.
// Lo slug è lo stesso di backend/giochi (Gioco.slug): classifiche, partite e obiettivi passano da lì.

import origineZucco from './zucco/ORIGINE.json';

export type StatoGioco = 'giocabile' | 'in_arrivo';

export interface VoceCatalogo {
    slug: string;
    titolo: string;
    /** Una o due frasi, per la scheda del gioco. */
    descrizione: string;
    /** Quanto dura una partita, a parole. */
    durata: string;
    stato: StatoGioco;
    /** La pagina del gioco (file statici sulla stessa origine del sito), solo se giocabile. */
    percorso: string | null;
    /** L'immagine della scheda (orizzontale), se c'è; senza, la scheda mostra il nome. */
    immagine?: string | null;
}

export const CATALOGO: readonly VoceCatalogo[] = [
    {
        slug: 'zucco',
        titolo: 'La fuga di Zucco',
        descrizione:
            'Zucco scappa di notte dal cimitero: salta, scivola, raccogli caramelle per il cesto e arriva alla festa. Alla fine ti aspetta il Padrone delle Mani.',
        durata: 'Da 1 a 5 minuti',
        stato: 'giocabile',
        percorso: origineZucco.percorso,
    },
    {
        slug: 'escape-room',
        titolo: 'Escape room',
        descrizione:
            'Una serie di sale da cui uscire risolvendo rompicapi. Ogni rompicapo risolto bene versa caramelle nel cesto della comunità.',
        durata: 'Al tuo ritmo, una sala alla volta',
        stato: 'in_arrivo',
        percorso: null,
    },
];

export function trovaGioco(slug: string | undefined): VoceCatalogo | undefined {
    return CATALOGO.find((g) => g.slug === slug);
}

export const giocabili = (): VoceCatalogo[] => CATALOGO.filter((g) => g.stato === 'giocabile' && g.percorso);

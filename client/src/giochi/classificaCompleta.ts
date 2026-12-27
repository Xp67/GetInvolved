// La classifica completa (/giochi/:slug/classifica) come finestra di posizioni consecutive:
// si allunga in fondo ("Carica altri") e in cima ("Carica i precedenti", dopo "Vai alla mia posizione").

import type { Classifica, VoceClassifica } from './api';

/** Posizioni per pagina. */
export const PAGINA = 50;

export interface Finestra {
    /** Posizioni prima della prima voce caricata: la prima voce è la posizione inizio + 1. */
    inizio: number;
    voci: VoceClassifica[];
    partecipanti: number;
    tua: VoceClassifica | null;
}

export function daPagina(c: Classifica): Finestra {
    return { inizio: c.offset ?? 0, voci: c.voci, partecipanti: c.partecipanti, tua: c.tua };
}

/** Ci sono posizioni dopo l'ultima caricata. */
export const altriDopo = (f: Finestra) => f.inizio + f.voci.length < f.partecipanti;

/** Ci sono posizioni prima della prima caricata. */
export const altriPrima = (f: Finestra) => f.inizio > 0;

/** La posizione è fra quelle caricate. */
export const contiene = (f: Finestra, posizione: number) => posizione > f.inizio && posizione <= f.inizio + f.voci.length;

/** La pagina che segue la finestra. */
export const paginaDopo = (f: Finestra, n = PAGINA) => ({ offset: f.inizio + f.voci.length, n });

/** La pagina che precede la finestra (più corta se si è vicini alla cima). */
export function paginaPrima(f: Finestra, n = PAGINA) {
    const offset = Math.max(0, f.inizio - n);
    return { offset, n: f.inizio - offset };
}

/** La pagina che mostra la posizione con qualche riga sopra, per vedere chi ti sta davanti. */
export function paginaIntorno(posizione: number, n = PAGINA) {
    return { offset: Math.max(0, posizione - 1 - Math.floor(n / 5)), n };
}

function ultimi(f: Finestra, c: Classifica): Pick<Finestra, 'partecipanti' | 'tua'> {
    return { partecipanti: c.partecipanti, tua: c.tua ?? f.tua };
}

/** Aggiunge in fondo una pagina caricata con `paginaDopo`. Se le posizioni non combaciano, ricomincia da lì. */
export function unisciDopo(f: Finestra, c: Classifica): Finestra {
    if ((c.offset ?? 0) !== f.inizio + f.voci.length) return daPagina(c);
    return { ...f, voci: [...f.voci, ...c.voci], ...ultimi(f, c) };
}

/** Aggiunge in cima una pagina caricata con `paginaPrima`. */
export function unisciPrima(f: Finestra, c: Classifica): Finestra {
    const offset = c.offset ?? 0;
    if (offset + c.voci.length !== f.inizio) return daPagina(c);
    return { ...f, inizio: offset, voci: [...c.voci, ...f.voci], ...ultimi(f, c) };
}

export const idPosizione = (posizione: number) => `gch-pos-${posizione}`;

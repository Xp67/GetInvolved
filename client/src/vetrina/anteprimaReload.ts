// Finestra dell'anteprima aperta dal pannello (admin/src/utils/anteprimaPopup.ts):
// il pannello la apre con il nome PREVIEW_WINDOW_NAME e, quando si salva
// l'allestimento o Chi siamo, manda "ricarica" su un BroadcastChannel della
// stessa origine. Qui la pagina si ricarica solo se è quella finestra.

export const PREVIEW_WINDOW_NAME = 'gi-anteprima';
export const PREVIEW_CHANNEL = 'gi-anteprima';

interface Win {
    name: string;
    location: { reload(): void };
    BroadcastChannel?: typeof BroadcastChannel;
}

/** Questa è la finestra dell'anteprima aperta dal pannello? */
export function isPreviewWindow(win: { name: string } | undefined = typeof window === 'undefined' ? undefined : window): boolean {
    return !!win && win.name === PREVIEW_WINDOW_NAME;
}

/** Ascolta le richieste di ricarica del pannello. Restituisce la funzione per smettere. */
export function listenPreviewReload(win: Win = window): () => void {
    const Channel = win.BroadcastChannel;
    if (win.name !== PREVIEW_WINDOW_NAME || typeof Channel !== 'function') return () => undefined;
    const channel = new Channel(PREVIEW_CHANNEL);
    channel.onmessage = (e: MessageEvent) => {
        if (e.data && e.data.type === 'ricarica') win.location.reload();
    };
    return () => channel.close();
}

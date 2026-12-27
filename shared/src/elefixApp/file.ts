// File scaricati dentro i gusci (§26.14-bis, §31.5): nella WebView Android un Blob con
// <a download> non fa niente, in WebView2 nemmeno. Android: link firmato di 5 minuti
// (POST /api/comunicazione/app/link-pdf/) e navigazione, che il guscio intercetta.
// Windows: il ponte `saveFile`, atteso; se fallisce si ripiega sul download del browser.

import apiClient from '../apiClient';
import { API_BASE_URL } from '../env';
import { inAppAndroid, ponteDesktop } from './guscio';

/** Dentro l'app Android scarica via link firmato e ritorna true; fuori ritorna false. */
export async function scaricaPdfNellApp(richiesta: { ordine: string } | { biglietto: number }): Promise<boolean> {
    if (!inAppAndroid()) return false;
    const { data } = await apiClient.post<{ url: string }>('/api/comunicazione/app/link-pdf/', richiesta);
    window.location.href = `${API_BASE_URL}${data.url}`;
    return true;
}

/** Nel guscio Windows salva col ponte (salva con nome); false se non c'è o non è riuscito. */
export async function salvaConPonte(nome: string, dati: Blob): Promise<boolean> {
    const ponte = ponteDesktop();
    if (!ponte?.saveFile) return false;
    try {
        await ponte.saveFile(nome, dati);
        return true;
    } catch {
        return false;
    }
}

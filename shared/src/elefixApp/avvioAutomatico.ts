// Avvio automatico dell'app per Windows all'accensione del PC (§31.5, `autostart` del ponte).
// È una scelta del PC su cui si sta (la cassa, lo scanner): non passa dal backend.
// Si mostra sempre lo stato RILETTO da Windows dopo la scrittura, mai quello chiesto.

import { ponteDesktop } from './guscio';

export const avvioAutomaticoDisponibile = () => typeof ponteDesktop()?.autostart?.isEnabled === 'function';

export async function leggiAvvioAutomatico(): Promise<boolean | null> {
    const a = ponteDesktop()?.autostart;
    if (!a) return null;
    try {
        return await a.isEnabled();
    } catch {
        return null;
    }
}

export async function impostaAvvioAutomatico(attivo: boolean): Promise<boolean> {
    const a = ponteDesktop()?.autostart;
    if (!a) throw new Error("L'app installata non supporta l'avvio automatico: aggiornala.");
    if (attivo) await a.enable();
    else await a.disable();
    return a.isEnabled();
}

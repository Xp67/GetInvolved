import { afterEach, describe, expect, it, vi } from 'vitest';
import { BODY_FONTS, HEADING_FONTS } from '@shared/vetrina/fonts';
import { BODY_FONT_LOADERS, HEADING_FONT_LOADERS, loadBodyFont, loadHeadingFont, loadThemeFonts } from './fonts';

const originali = { ...HEADING_FONT_LOADERS, ...Object.fromEntries(Object.entries(BODY_FONT_LOADERS).map(([k, v]) => [`b:${k}`, v])) };

afterEach(() => {
    for (const [k, v] of Object.entries(originali)) {
        if (k.startsWith('b:')) BODY_FONT_LOADERS[k.slice(2)] = v; else HEADING_FONT_LOADERS[k] = v;
    }
});

describe('caricatori dei font', () => {
    it('una voce per ogni font della lista chiusa, niente di più', () => {
        expect(Object.keys(HEADING_FONT_LOADERS).sort()).toEqual(HEADING_FONTS.map((f) => f.key).sort());
        expect(Object.keys(BODY_FONT_LOADERS).sort()).toEqual(BODY_FONTS.map((f) => f.key).sort());
    });

    it('i file dei font esistono nel bundle (import reali)', async () => {
        for (const loader of [...Object.values(HEADING_FONT_LOADERS), ...Object.values(BODY_FONT_LOADERS)]) {
            if (loader) await expect(loader()).resolves.toBeDefined();
        }
    });

    it('carica solo i font del tema, una volta sola', async () => {
        const nosifer = vi.fn(() => Promise.resolve('nosifer'));
        const anton = vi.fn(() => Promise.resolve('anton'));
        const lora = vi.fn(() => Promise.resolve('lora'));
        const inter = vi.fn(() => Promise.resolve('inter'));
        HEADING_FONT_LOADERS.nosifer = nosifer;
        HEADING_FONT_LOADERS.anton = anton;
        BODY_FONT_LOADERS.lora = lora;
        BODY_FONT_LOADERS.inter = inter;

        await loadThemeFonts({ heading_font: 'nosifer', body_font: 'lora' });
        await loadThemeFonts({ heading_font: 'nosifer', body_font: 'lora' });
        expect(nosifer).toHaveBeenCalledTimes(1);
        expect(lora).toHaveBeenCalledTimes(1);
        expect(anton).not.toHaveBeenCalled();
        expect(inter).not.toHaveBeenCalled();
    });

    it('font del sistema, Archivo e chiavi sconosciute non caricano niente', async () => {
        await expect(loadHeadingFont('sistema')).resolves.toBeUndefined();
        await expect(loadHeadingFont('Comic Sans')).resolves.toBeUndefined();
        await expect(loadHeadingFont('constructor')).resolves.toBeUndefined();
        await expect(loadBodyFont('archivo')).resolves.toBeUndefined();
        await expect(loadBodyFont(undefined)).resolves.toBeUndefined();
        await expect(loadThemeFonts(null)).resolves.toBeDefined();
    });

    it('un caricamento fallito si può ritentare', async () => {
        const anton = vi.fn()
            .mockImplementationOnce(() => Promise.reject(new Error('rete')))
            .mockImplementationOnce(() => Promise.resolve('ok'));
        HEADING_FONT_LOADERS.anton = anton;
        await expect(loadHeadingFont('anton')).rejects.toThrow('rete');
        await expect(loadHeadingFont('anton')).resolves.toBe('ok');
        expect(anton).toHaveBeenCalledTimes(2);
    });
});

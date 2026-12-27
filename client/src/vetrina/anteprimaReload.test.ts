import { describe, expect, it, vi } from 'vitest';
import { PREVIEW_CHANNEL, PREVIEW_WINDOW_NAME, listenPreviewReload } from './anteprimaReload';

class FakeChannel {
    static last: FakeChannel | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    closed = false;
    constructor(public name: string) { FakeChannel.last = this; }
    close() { this.closed = true; }
}

describe('ricarica dell’anteprima', () => {
    it('la finestra dell’anteprima si ricarica al messaggio del pannello', () => {
        const reload = vi.fn();
        const stop = listenPreviewReload({ name: PREVIEW_WINDOW_NAME, location: { reload }, BroadcastChannel: FakeChannel as never });
        expect(FakeChannel.last?.name).toBe(PREVIEW_CHANNEL);
        FakeChannel.last!.onmessage!({ data: { type: 'altro' } } as MessageEvent);
        expect(reload).not.toHaveBeenCalled();
        FakeChannel.last!.onmessage!({ data: { type: 'ricarica' } } as MessageEvent);
        expect(reload).toHaveBeenCalledTimes(1);
        stop();
        expect(FakeChannel.last!.closed).toBe(true);
    });

    it('le altre schede del sito non ascoltano', () => {
        FakeChannel.last = null;
        listenPreviewReload({ name: '', location: { reload: vi.fn() }, BroadcastChannel: FakeChannel as never });
        expect(FakeChannel.last).toBeNull();
    });

    it('senza BroadcastChannel non succede niente', () => {
        expect(() => listenPreviewReload({ name: PREVIEW_WINDOW_NAME, location: { reload: vi.fn() } })()).not.toThrow();
    });
});

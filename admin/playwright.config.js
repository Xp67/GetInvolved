// Prove headless del pannello con API simulate (nessun backend).
// `npm run test:e2e`: build già fatta (`npm run build`), Edge o Chrome di sistema.
import { defineConfig } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fakeCamera = path.join(dir, 'tests', 'e2e', 'fixtures', 'ticket_qr.mjpeg');

export default defineConfig({
    testDir: 'tests/e2e',
    timeout: 60_000,
    reporter: 'list',
    use: {
        baseURL: 'http://localhost:4183',
        headless: true,
        channel: process.env.PW_CHANNEL || 'msedge',
        viewport: { width: 390, height: 844 },
        permissions: ['camera'],
        launchOptions: {
            args: [
                '--use-fake-ui-for-media-stream',
                '--use-fake-device-for-media-stream',
                `--use-file-for-fake-video-capture=${fakeCamera}`,
            ],
        },
    },
    webServer: {
        command: 'npx vite preview --port 4183 --strictPort',
        url: 'http://localhost:4183/gestione/',
        reuseExistingServer: false,
        timeout: 60_000,
    },
});

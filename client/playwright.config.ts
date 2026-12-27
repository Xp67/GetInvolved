import { defineConfig, devices } from '@playwright/test';

// Prova headless del sito con le API simulate (page.route) e uno Stripe.js
// finto: nessun backend, nessuna chiave, nessuna chiamata esterna.
// Il browser è Edge di sistema (channel msedge), sempre headless.
// porta poco comune: su questa macchina girano anche altre anteprime
const PORT = Number(process.env.PW_PORT ?? 4187);

export default defineConfig({
    testDir: './e2e',
    timeout: 30_000,
    fullyParallel: true,
    reporter: [['list']],
    use: {
        baseURL: `http://localhost:${PORT}`,
        headless: true,
        channel: process.env.PW_CHANNEL ?? 'msedge',
        locale: 'it-IT',
        timezoneId: 'Europe/Rome',
        trace: 'off',
    },
    projects: [
        { name: 'telefono', use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL ?? 'msedge' } },
        { name: 'desktop', use: { viewport: { width: 1280, height: 900 } } },
    ],
    webServer: {
        command: `npx vite build --mode production && npx vite preview --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: false,
        timeout: 180_000,
    },
});

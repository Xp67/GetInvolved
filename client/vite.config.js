import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import vetrinaFontMap from './vetrinaFontMap.js'

// Istanza locale ELEFIX (docker-compose.dev.yml, guida ELEFIX §33.5): fuori dal
// PC si pubblica una sola porta per il sito. Come in produzione, il sito fa da
// ingresso unico: le rotte di Django vanno al backend, /gestione/ al server
// Vite del pannello. Senza le due variabili (sviluppo normale) nessun proxy.
const devBackend = process.env.DEV_PROXY_BACKEND // es. http://backend:8000
const devPanel = process.env.DEV_PROXY_PANEL // es. http://admin:3000
const proxy = {}
if (devBackend) {
  proxy['^/(api|api-auth|media|static|admin|admin-panel)(/|$)'] = { target: devBackend }
  proxy['/robots.txt'] = { target: devBackend }
}
if (devPanel) {
  // ws: anche il websocket della ricarica a caldo del pannello passa da qui.
  proxy['/gestione'] = { target: devPanel, ws: true }
}

// https://vite.dev/config/
export default defineConfig({
  // vetrinaFontMap: i font del tema per l'index.html servito da Django (backend/vetrina/head.py)
  plugins: [react(), vetrinaFontMap()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../shared/src'),
    },
    dedupe: [
      'react',
      'react-dom',
      'react/jsx-runtime',
      'react-router-dom',
      '@mui/material',
      '@mui/system',
      '@mui/icons-material',
      '@emotion/react',
      '@emotion/styled',
      'axios',
      'jwt-decode',
    ],
  },
  server: {
    port: 3001,
    host: '0.0.0.0',
    proxy,
    // Bind mount di Docker su Windows/macOS: gli eventi del file system non arrivano.
    watch: process.env.VITE_USE_POLLING === '1' ? { usePolling: true, interval: 300 } : undefined,
  },
  // Vitest: test delle parti logiche e dei componenti senza stato (render statico), senza browser.
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
})

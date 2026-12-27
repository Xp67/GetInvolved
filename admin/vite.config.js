import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'

const BASE = '/gestione/'

// Service worker dello scanner (sw/scanner-sw.template.js): a ogni build scrive
// dist/scanner-sw.js con la versione (hash dei file) e la lista degli asset da
// tenere offline. Solo JS, CSS, woff2 e immagini di assets/ (i .woff vecchi no).
function scannerServiceWorker() {
  let outDir = 'dist'
  return {
    name: 'gi-scanner-sw',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir) },
    closeBundle() {
      const assetsDir = path.join(outDir, 'assets')
      const files = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).sort() : []
      const precache = files
        .filter((f) => /\.(js|css|woff2|svg|png|webp)$/.test(f))
        .filter((f) => !/^roboto-(cyrillic|greek|math|symbols|vietnamese)/.test(f)) // in cache solo se servono
        // dei font solo quello del pannello: quelli dell'allestimento servono all'editor, non allo scanner
        .filter((f) => !f.endsWith('.woff2') || /^archivo-/.test(f))
        .map((f) => `${BASE}assets/${f}`)
      const hash = crypto.createHash('sha256')
      hash.update(fs.readFileSync(path.join(outDir, 'index.html')))
      files.forEach((f) => hash.update(f))
      const template = fs.readFileSync(path.resolve(__dirname, 'sw/scanner-sw.template.js'), 'utf8')
      const sw = template
        .replace("'__SW_VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 16)))
        .replace("'__SW_BASE__'", JSON.stringify(BASE))
        .replace('__SW_PRECACHE__', JSON.stringify(precache))
      fs.writeFileSync(path.join(outDir, 'scanner-sw.js'), sw)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Il pannello vive sotto /gestione/ sulla stessa origine del sito (ELEFIX).
  base: BASE,
  plugins: [react(), scannerServiceWorker()],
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
    port: 3000,
    host: '0.0.0.0',
    // Istanza locale ELEFIX (docker-compose.dev.yml): il pannello si apre dalla
    // porta del sito, che gli fa da proxy; la ricarica a caldo si collega lì.
    hmr: process.env.VITE_HMR_CLIENT_PORT ? { clientPort: Number(process.env.VITE_HMR_CLIENT_PORT) } : undefined,
    watch: process.env.VITE_USE_POLLING === '1' ? { usePolling: true, interval: 300 } : undefined,
  },
})

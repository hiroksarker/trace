import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { darkColors } from './dark.ts';
import { i18n } from './i18n.ts';
import { offlineWorker } from './worker.ts';

// In development the API and the MQTT WebSocket listener are proxied, so the
// browser talks to one origin just as it does behind nginx in Docker.
export default defineConfig({
  plugins: [i18n(), react(), offlineWorker()],
  css: { postcss: { plugins: [darkColors()] } },
  // light-dark() is used as it is; it came to every browser in May 2024.
  build: { cssTarget: ['chrome123', 'safari17.5', 'firefox120'] },
  server: {
    port: 5173,
    proxy: {
      // Live co-editing of Docs pages: a WebSocket on the API's own port.
      '/v1/collab': { target: (process.env.API_URL ?? 'http://localhost:3000').replace(/^http/, 'ws'), ws: true },
      '/v1': process.env.API_URL ?? 'http://localhost:3000',
      '/mqtt': { target: process.env.MQTT_WS_URL ?? 'ws://localhost:9001', ws: true },
    },
  },
});

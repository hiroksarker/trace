import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** Files a person may never need: other languages, letters of other alphabets and voice typing. They are kept once used. */
const LATER = /-(cyrillic|cyrillic-ext|greek|greek-ext|vietnamese|latin-ext|symbols2)-|\/tinyasr-|\.woff$/;

/** Writes sw.js, which keeps this build's files on the device so Trace opens without a connection. */
export function offlineWorker(): Plugin {
  return {
    name: 'trace-offline-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.values(bundle)
        .filter((f) => f.fileName.startsWith('assets/') && !LATER.test(f.fileName) && !(f.type === 'chunk' && f.facadeModuleId && /\/i18n\/\w+\.json$/.test(f.facadeModuleId)))
        .map((f) => `/${f.fileName}`)
        .sort();
      const code = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
      const list = ['/', '/manifest.json', '/icon-192.png', ...files];
      const version = createHash('sha256').update(code).update(list.join()).digest('hex').slice(0, 12);
      // Without a service worker (plain http), the app asks for these once so the browser's own cache has them.
      this.emitFile({ type: 'asset', fileName: 'files.json', source: JSON.stringify(files) });
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: code.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(list)) });
    },
  };
}

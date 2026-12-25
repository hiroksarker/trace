// Packs the built API (dist) into dist-app: Trace's code and only the library code it uses, about 7 MB
// in place of 124 MB of node_modules. The image runs this. Development and tests run dist.
import { readdirSync, existsSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist-app', { recursive: true, force: true });
// core/engine.ts finds features by their folder, so each stays a file of its own at <feature>/feature.js.
const features = readdirSync('dist').map((d) => `dist/${d}/feature.js`).filter((f) => existsSync(f));

const { metafile, warnings } = await build({
  entryPoints: ['dist/main.js', 'dist/db/migrate-cli.js', 'dist/auth/reset-password-cli.js', ...features],
  outbase: 'dist',
  outdir: 'dist-app',
  // One folder down, like core/engine.js, which looks for the features beside its own folder.
  chunkNames: 'shared/[name]-[hash]',
  bundle: true,
  splitting: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Splitting can move a class ahead of main.js's first import, and the decorators need this before any class.
  inject: ['reflect-metadata'],
  // Nest and the error messages use class names.
  keepNames: true,
  minifyWhitespace: true,
  legalComments: 'linked',
  metafile: true,
  // Parts of Nest and of the libraries that Trace doesn't use, and loads only if they are installed.
  external: ['@nestjs/microservices', '@nestjs/websockets', '@nestjs/platform-socket.io', 'file-type', 'pg-native', 'bufferutil', 'utf-8-validate'],
  // Older libraries call require(), which modules don't have.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
});
if (warnings.length) process.exitCode = 1;
const bytes = Object.values(metafile.outputs).reduce((n, o) => n + o.bytes, 0);
console.log(`dist-app: ${(bytes / 1024 / 1024).toFixed(1)} MB, ${features.length} features`);

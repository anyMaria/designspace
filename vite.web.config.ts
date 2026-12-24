import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The web app for phones and tablets (docs/SYNC_PLAN.md): the same app with src/web/main.tsx as
// its beginning. `pnpm build:web` runs this and then vite.sw.config.ts, into dist-web, which the
// Cloudflare Worker (wrangler.jsonc) serves.

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const pkg = JSON.parse(readFileSync(path('./package.json'), 'utf8')) as { version: string };

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self' blob: data:",
  "connect-src 'self' blob:", // the page can only ever talk to the owner's own Worker
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const HEADERS = `/*
  Content-Security-Policy: ${CSP}
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex
  Referrer-Policy: no-referrer
  Cross-Origin-Opener-Policy: same-origin
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/sw.js
  Cache-Control: no-cache
`;

const HEAD = `
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/icon-180.png" />
    <meta name="theme-color" content="#1E1024" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Designspace" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black" />`;

function webApp(): Plugin {
  return {
    name: 'designspace-web',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replace('/src/app/main.tsx', '/src/web/main.tsx')
          .replace('initial-scale=1.0', 'initial-scale=1.0, viewport-fit=cover')
          .replace('<title>', `${HEAD.trim()}\n    <title>`),
    },
    generateBundle() {
      for (const name of readdirSync(path('./src/web/static')))
        this.emitFile({
          type: 'asset',
          fileName: name,
          source: readFileSync(path(`./src/web/static/${name}`)),
        });
      this.emitFile({ type: 'asset', fileName: '_headers', source: HEADERS });
    },
  };
}

export default defineConfig({
  plugins: [react(), webApp()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    'import.meta.env.VITE_TARGET': JSON.stringify('web'),
  },
  resolve: { alias: { '@': path('./src') } },
  build: { outDir: 'dist-web', emptyOutDir: true },
});

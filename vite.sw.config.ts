import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The web app's service worker, in one file at a fixed address, with the list of everything the
// app needs to open without a connection. Runs after vite.web.config.ts.

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

function builtFiles(): string[] {
  try {
    return readdirSync(path('./dist-web'), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && !['_headers', 'sw.js'].includes(f.name))
      .map((f) => `${f.parentPath}/${f.name}`.slice(path('./dist-web').length).replace(/\\/g, '/'))
      .sort();
  } catch {
    return []; // not built yet (type checking, tests)
  }
}

const files = builtFiles();
const hash = createHash('sha256');
for (const file of files) hash.update(file).update(readFileSync(path(`./dist-web${file}`)));

export default defineConfig({
  publicDir: false,
  define: {
    __PRECACHE__: JSON.stringify(files.map((f) => (f === '/index.html' ? '/' : f))),
    __SW_VERSION__: JSON.stringify(hash.digest('hex').slice(0, 12)),
  },
  resolve: { alias: { '@': path('./src') } },
  build: {
    outDir: 'dist-web',
    emptyOutDir: false,
    lib: { entry: path('./src/web/sw.ts'), formats: ['es'], fileName: () => 'sw.js' },
  },
});

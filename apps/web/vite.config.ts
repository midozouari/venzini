import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

/** public/ is copied whole; the mock's service worker belongs to the demo build only (P8-T2). */
function withoutMockWorker(): Plugin {
  let outDir = '';
  return {
    name: 'venzini:without-mock-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      rmSync(resolve(outDir, 'mockServiceWorker.js'), { force: true });
    },
  };
}

export default defineConfig(({ mode }) => {
  const demo = loadEnv(mode, root).VITE_USE_MOCKS === 'true';
  // The real API stands behind the same address as the pages, as nginx does later: its session cookie
  // is SameSite=Strict and it answers no other origin (SDD 6.1.4).
  const proxy: Record<string, ProxyOptions> = {
    '/api': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000' },
  };
  return {
    // Written into the code as true or false, so that the real build drops everything only the demo needs. A
    // constant of a module is not enough: the mock then stays in the real build.
    define: { __DEMO__: JSON.stringify(demo) },
    plugins: [react(), tailwindcss(), ...(demo ? [] : [withoutMockWorker()])],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: { port: 5173, strictPort: true, ...(demo ? {} : { proxy }) },
    preview: demo ? { proxy: {} } : { proxy },
    build: {
      // Beside the real build, never over it.
      outDir: demo ? 'dist-demo' : 'dist',
      // The manifest lets `pnpm size` add up what each page loads (NFR-02).
      manifest: true,
      // The mock API chunk carries all fixtures; only the demo build has it.
      chunkSizeWarningLimit: 1000,
    },
  };
});

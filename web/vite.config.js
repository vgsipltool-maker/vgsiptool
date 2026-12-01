import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/* Dev: the browser calls /api on the Vite server, which forwards to the VGS FLOW API server (server/, default http://127.0.0.1:8787).
   Try it without a database: PGLITE=1 node server/src/index.js   (embedded Postgres, in memory). Point VGS_DEV_BACKEND elsewhere to use another server.
   Production: build with VITE_API_URL set to the deployed API server address, see server/README.md. */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VGS_DEV_BACKEND || 'http://127.0.0.1:8787';
  return {
    plugins: [react()],
    server: { port: 5173, proxy: { '/api': target }, fs: { allow: ['..'] } },   // '..' lets us reuse the existing ../src/styles.css
    build: { outDir: 'dist', sourcemap: false },
    test: { environment: 'jsdom', globals: true, css: false, include: ['src/**/*.test.{js,jsx}'] }
  };
});

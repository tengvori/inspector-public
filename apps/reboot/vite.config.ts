import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { resolve } from 'node:path';

// Three independent prototypes (a/, b/, c/) plus the comparison hub, built as one static bundle that is only ever
// served on 127.0.0.1 by serve.mjs. Hash routing keeps every URL a static file.
export default defineConfig({
  plugins: [react(), tailwind()],
  build: {
    target: 'es2022',
    rollupOptions: { input: { hub: resolve(__dirname, 'index.html'), a: resolve(__dirname, 'a/index.html'), b: resolve(__dirname, 'b/index.html'), c: resolve(__dirname, 'c/index.html') } },
  },
  server: { host: '127.0.0.1', port: 4318, strictPort: true },
});

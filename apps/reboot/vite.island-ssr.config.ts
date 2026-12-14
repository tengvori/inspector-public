import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { resolve } from 'node:path';

// Build-time renderer of the tengvori.com islands (see src/b/island-ssr.tsx): one self-contained Node module the site
// build imports. Everything is bundled, so the site build needs no React of its own.
const here = import.meta.dirname;
export default defineConfig({
  plugins: [react(), tailwind()],
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: resolve(here, 'src/b/island-ssr.tsx'), outDir: resolve(here, '../site/src/island-ssr'), emptyOutDir: true, target: 'node22',
    rollupOptions: { output: { entryFileNames: 'island-ssr.mjs', format: 'es', inlineDynamicImports: true } },
  },
});

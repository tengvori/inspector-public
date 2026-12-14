import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { resolve } from 'node:path';

// One self-contained, minified module for tengvori.com (design B islands): the CSS is inlined into the JS and injected
// into each island's shadow root, so the site needs exactly one extra file. Output goes into the site's source assets.
const here = import.meta.dirname;
export default defineConfig({
  plugins: [react(), tailwind()],
  publicDir: false,
  build: {
    target: 'es2020', outDir: resolve(here, '../site/src/island'), emptyOutDir: true, cssCodeSplit: false, modulePreload: false,
    rollupOptions: { input: resolve(here, 'src/b/island.tsx'), preserveEntrySignatures: false, output: { entryFileNames: 'island.js', inlineDynamicImports: true, format: 'es' } },
  },
});

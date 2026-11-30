import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Two pages: the 2D game (index.html) and the 3D kitchen flight beta (3d/index.html).
export default defineConfig({
  build: {
    chunkSizeWarningLimit: 700,   // the 3D page carries three.js (~130 kB gzipped)
    rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), fly3d: resolve(import.meta.dirname, '3d/index.html') } },
  },
});

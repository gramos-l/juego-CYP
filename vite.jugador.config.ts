import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// La página del móvil: lo único que se sirve por la red local.
export default defineConfig({
  root: 'app/jugador',
  base: '/',
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist/jugador'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'app/jugador/index.html') },
  },
});

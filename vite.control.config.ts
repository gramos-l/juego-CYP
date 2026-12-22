import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Control y Pantalla: solo se sirven desde 127.0.0.1.
export default defineConfig({
  root: 'app/control',
  base: '/',
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist/control'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        control: resolve(import.meta.dirname, 'app/control/control.html'),
        pantalla: resolve(import.meta.dirname, 'app/control/pantalla.html'),
      },
    },
  },
});

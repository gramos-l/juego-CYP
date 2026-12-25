import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// La Pantalla para un iPad por la wifi: se sirve en el puerto de los jugadores bajo /pantalla/, separada de
// Control para que en ese puerto no haya ni un archivo de Control. Los datos los protege la llave.
export default defineConfig({
  root: 'app/control',
  base: '/pantalla/',
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist/pantalla'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'app/control/pantalla.html') },
  },
});

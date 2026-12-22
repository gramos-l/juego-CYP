import { defineConfig } from 'vite';

// El servidor se empaqueta en un solo archivo: Node no resuelve imports sin extensión.
export default defineConfig({
  build: {
    ssr: 'servidor/main.ts',
    outDir: 'dist/servidor',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    sourcemap: false,
  },
  ssr: { noExternal: [] },
});

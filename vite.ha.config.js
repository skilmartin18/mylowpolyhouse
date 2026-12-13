import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    outDir: resolve('dist-ha'),
    emptyOutDir: true,
    lib: {
      entry: resolve('viewer/src/ha/ha-card.js'),
      name: 'HouseModelCard',
      formats: ['es'],
      fileName: () => 'house-model-card.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});

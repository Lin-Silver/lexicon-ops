import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  server: { port: 5280 },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['@recast-navigation/wasm'] },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);

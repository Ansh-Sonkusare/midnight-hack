import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';
import topLevelAwait from 'vite-plugin-top-level-await';
import path from 'path';

export default defineConfig({
  plugins: [wasm(), topLevelAwait()],
  build: {
    lib: {
      entry: 'src/background.ts',
      formats: ['es'],
      fileName: () => 'background.js',
    },
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: {
      external: ['chrome'],
    },
    target: 'es2022',
    minify: false,
  },
  resolve: {
    alias: {
      crypto: path.resolve(__dirname, 'src/lib/crypto-shim.ts'),
      assert: path.resolve(__dirname, 'src/lib/assert-shim.ts'),
    },
  },
});

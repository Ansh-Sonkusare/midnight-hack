import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';
import topLevelAwait from 'vite-plugin-top-level-await';
import path from 'path';

export default defineConfig({
  plugins: [wasm(), topLevelAwait()],
  base: '',
  build: {
    rollupOptions: {
      input: path.resolve(__dirname, 'src/inpage/inpage.ts'),
      output: {
        entryFileNames: 'inpage.js',
        inlineDynamicImports: true,
      },
    },
    outDir: process.env.FIREFOX ? 'dist-firefox' : 'dist',
    emptyOutDir: false,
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

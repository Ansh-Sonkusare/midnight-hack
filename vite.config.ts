import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';
import topLevelAwait from 'vite-plugin-top-level-await';
import path from 'path';

export default defineConfig({
  plugins: [wasm(), topLevelAwait()],
  build: {
    rollupOptions: {
      input: {
        background: path.resolve(__dirname, 'src/background.ts'),
        content: path.resolve(__dirname, 'src/content.ts'),
      },
      output: {
        entryFileNames: '[name].js',
      },
      external: ['chrome'],
    },
    outDir: process.env.FIREFOX ? 'dist-firefox' : 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: false,
  },
  resolve: {
    alias: {
      '@midnight-ntwrk/midnight-js-network-id': path.resolve(__dirname, 'src/lib/midnight-network-id.ts'),
      crypto: path.resolve(__dirname, 'src/lib/crypto-shim.ts'),
      assert: path.resolve(__dirname, 'src/lib/assert-shim.ts'),
    },
  },
});

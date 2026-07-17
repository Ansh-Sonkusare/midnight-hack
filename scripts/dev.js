import { spawn } from 'child_process';
import { watch } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { copyFileSync, mkdirSync, rmSync, readdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const srcPopup = resolve(root, 'src', 'popup');
const srcManifest = resolve(root, 'manifest.json');
const distPopup = resolve(root, 'dist', 'popup');
const distManifest = resolve(root, 'dist', 'manifest.json');

// Ensure dist/popup exists
mkdirSync(distPopup, { recursive: true });

function copyPopupFiles() {
  rmSync(distPopup, { recursive: true, force: true });
  mkdirSync(distPopup, { recursive: true });
  for (const file of readdirSync(srcPopup)) {
    copyFileSync(resolve(srcPopup, file), resolve(distPopup, file));
  }
  console.log(`[copy] ${new Date().toLocaleTimeString()} popup files synced`);
}

function copyManifest() {
  copyFileSync(srcManifest, distManifest);
  console.log(`[copy] ${new Date().toLocaleTimeString()} manifest synced`);
}

// Initial copy
copyPopupFiles();
copyManifest();

// Watch popup files
for (const file of readdirSync(srcPopup)) {
  watch(resolve(srcPopup, file), (eventType) => {
    if (eventType === 'change') {
      copyFileSync(resolve(srcPopup, file), resolve(distPopup, file));
      console.log(`[copy] ${file} updated`);
    }
  });
}

// Watch manifest
watch(srcManifest, () => copyManifest());

// Start vite build in watch mode
console.log('[vite] starting build --watch...');
const vite = spawn('node_modules/.bin/vite', ['build', '--watch'], {
  cwd: root,
  stdio: 'inherit',
});

vite.on('close', (code) => {
  console.log(`[vite] exited with code ${code}`);
  process.exit(code ?? 1);
});

process.on('SIGINT', () => {
  vite.kill();
  process.exit(0);
});

process.on('SIGTERM', () => {
  vite.kill();
  process.exit(0);
});

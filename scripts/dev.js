import { spawn } from 'child_process';
import { watch } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { copyFileSync, mkdirSync, rmSync, readdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

const isFirefox = process.argv.includes('--firefox');
const outDir = isFirefox ? 'dist-firefox' : 'dist';
const manifestFile = isFirefox ? 'manifest.firefox.json' : 'manifest.json';

const srcPopup = resolve(root, 'src', 'popup');
const srcManifest = resolve(root, manifestFile);
const srcBackgroundHtml = resolve(root, 'src', 'background.html');
const distPopup = resolve(root, outDir, 'popup');
const distManifest = resolve(root, outDir, 'manifest.json');
const distBackgroundHtml = resolve(root, outDir, 'background.html');
const distIcons = resolve(root, outDir, 'icons');

ensureDir(distPopup);
ensureDir(distIcons);

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function copyPopupFiles() {
  rmSync(distPopup, { recursive: true, force: true });
  mkdirSync(distPopup, { recursive: true });
  for (const file of readdirSync(srcPopup)) {
    copyFileSync(resolve(srcPopup, file), resolve(distPopup, file));
  }
  console.log(`[copy] ${new Date().toLocaleTimeString()} popup files synced`);
}

function copyIcons() {
  const srcIcons = resolve(root, 'src', 'icons');
  rmSync(distIcons, { recursive: true, force: true });
  mkdirSync(distIcons, { recursive: true });
  for (const file of readdirSync(srcIcons)) {
    copyFileSync(resolve(srcIcons, file), resolve(distIcons, file));
  }
  console.log(`[copy] ${new Date().toLocaleTimeString()} icons synced`);
}

function copyManifest() {
  copyFileSync(srcManifest, distManifest);
  console.log(`[copy] ${new Date().toLocaleTimeString()} manifest synced (${isFirefox ? 'firefox' : 'chrome'})`);
}

function copyBackgroundHtml() {
  if (!isFirefox) return;
  copyFileSync(srcBackgroundHtml, distBackgroundHtml);
  console.log(`[copy] ${new Date().toLocaleTimeString()} background.html synced`);
}

copyPopupFiles();
copyIcons();
copyManifest();
copyBackgroundHtml();

for (const file of readdirSync(srcPopup)) {
  watch(resolve(srcPopup, file), (eventType) => {
    if (eventType === 'change') {
      copyFileSync(resolve(srcPopup, file), resolve(distPopup, file));
      console.log(`[copy] ${file} updated`);
    }
  });
}

watch(srcManifest, () => copyManifest());
if (isFirefox) watch(srcBackgroundHtml, () => copyBackgroundHtml());

console.log(`[vite] starting build --watch (target: ${isFirefox ? 'firefox' : 'chrome'})...`);
const env = { ...process.env };
if (isFirefox) env.FIREFOX = 'true';
const vite = spawn('node_modules/.bin/vite', ['build', '--watch'], {
  cwd: root,
  stdio: 'inherit',
  env,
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

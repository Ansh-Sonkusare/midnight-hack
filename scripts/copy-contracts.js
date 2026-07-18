import { mkdirSync, cpSync, existsSync } from 'fs';
import { resolve } from 'path';

const distDir = resolve(process.argv[2] || 'dist');
const srcDir = resolve('src/contracts/multisig');

if (!existsSync(srcDir)) {
  process.exit(0);
}

const subs = ['contract', 'keys', 'zkir', 'compiler'];
for (const sub of subs) {
  const src = `${srcDir}/${sub}`;
  if (!existsSync(src)) continue;
  const dest = `${distDir}/contracts/multisig/${sub}`;
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
}

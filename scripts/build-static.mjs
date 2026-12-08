import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const KATEX_SRC = path.join(ROOT_DIR, 'node_modules', 'katex', 'dist');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const KATEX_DEST = path.join(DIST_DIR, 'vendor', 'katex');

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

fs.rmSync(DIST_DIR, { recursive: true, force: true });
copyDirSync(PUBLIC_DIR, DIST_DIR);
copyDirSync(KATEX_SRC, KATEX_DEST);

console.log(`[build-static] Built static bundle at ${DIST_DIR} (public/ + vendor/katex/)`);

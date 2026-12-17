#!/usr/bin/env node
/**
 * Packages the built Vite frontend (`dist/`) as `codock.web.BDM`
 * so Codock Studio itself can be loaded as a Bo-dock Web module.
 */
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const outDir = path.join(root, 'release');
const pkgPath = path.join(root, 'package.json');

if (!fs.existsSync(distDir)) {
  console.error('dist/ not found. Run `npm run build:web` first.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = typeof pkg.version === 'string' && pkg.version.trim()
  ? pkg.version.trim()
  : '0.0.0';

const zip = new JSZip();

const manifest = {
  schemaVersion: 3,
  id: 'codock',
  name: 'Codock Studio',
  version,
  tier: 'third',
  kind: 'web',
  format: 'web.BDM',
  category: 'developer',
  description: 'Bo-dock Official Integrated SDK & Craft.js + TS Visual/Code Studio',
  author: 'hiJiwho',
  developer: {
    name: 'hiJiwho',
    github: 'hiJiwho',
  },
  entry: 'index.html',
  permissions: ['storage', 'theme', 'toast'],
  modes: ['classroom', 'teacher', 'student'],
  minKernelVersion: '0.8.0.0',
};

zip.file('manifest.json', JSON.stringify(manifest, null, 2));

function addDir(dir, relPrefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      addDir(full, rel);
    } else {
      zip.file(rel, fs.readFileSync(full));
    }
  }
}

addDir(distDir);
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'codock.web.BDM');
const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
fs.writeFileSync(outPath, buf);
console.log(`[pack-self-bdm] Created ${outPath} v${version} (${(buf.length / 1024).toFixed(1)} KB)`);

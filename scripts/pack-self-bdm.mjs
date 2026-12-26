#!/usr/bin/env node
/**
 * Builds a self-contained inline `index.html` in memory via Vite
 * and packages it with `manifest.json`, emitted Web Worker / auxiliary chunks
 * (e.g. Monaco `*.worker-*.js`), and `blockly/media/*` into `release/codock.web.BDM`
 * so Codock Studio itself can be loaded as a Bo-dock Web module without 404s
 * or modifying `dist/`.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import JSZip from 'jszip';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const MAX_SELF_BDM_BYTES = 50 * 1024 * 1024; // 50 MB

const ASSET_EXT_RE =
  /\.(?:js|mjs|cjs|wasm|css|json|png|jpe?g|webp|gif|svg|cur|mp3|wav|woff2?|ttf)(?:[?#].*)?$/i;
const EXTERNAL_OR_SPECIAL_URI_RE =
  /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

function normalizeRelPath(raw) {
  if (typeof raw !== 'string' || /[\x00-\x1f\x7f]/.test(raw)) return '';
  const withoutQuery = raw.split(/[?#]/, 1)[0];
  const slashNorm = withoutQuery.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!slashNorm || /^[a-zA-Z]:/.test(slashNorm) || slashNorm.split('/').includes('..')) return '';
  const posixNorm = path.posix.normalize(slashNorm).replace(/^\/+/, '');
  if (!posixNorm || posixNorm === '.' || posixNorm === '..' || posixNorm.startsWith('../')) {
    return '';
  }
  return posixNorm;
}

/**
 * Resolves a Vite-emitted auxiliary asset/worker path (e.g. `assets/ts.worker-abc.js`)
 * relative to the inlined entry chunk's directory (e.g. `assets/index-xyz.js` -> `assets`)
 * so that `new URL("ts.worker-abc.js", document.baseURI)` inside root `index.html`
 * maps 1-to-1 to the file path inside `codock.web.BDM`.
 */
export function resolveAuxiliaryBundlePath(entryFileName, assetFileName) {
  const safeAsset = normalizeRelPath(assetFileName);
  if (!safeAsset) return '';
  const safeEntry = normalizeRelPath(entryFileName);
  const entryDir = safeEntry ? path.posix.dirname(safeEntry) : '.';
  const rel =
    entryDir && entryDir !== '.'
      ? path.posix.relative(entryDir, safeAsset)
      : safeAsset;
  if (!rel || rel.startsWith('..')) {
    return safeAsset;
  }
  return normalizeRelPath(rel);
}

/**
 * Extracts relative asset paths referenced by `index.html` — both in HTML markup
 * (`src`/`href` attributes) and in inline JS (`new URL("<asset>", ...)` worker/asset loads).
 */
export function extractReferencedRelativeAssets(html, options = {}) {
  const ignored = new Set(
    (options.ignoredPaths || []).map((p) => normalizeRelPath(String(p))),
  );
  const found = new Set();

  const htmlMarkupOnly = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const attrRe = /\b(?:href|src)\s*=\s*(["'])([^"']+)\1/gi;
  let match;
  while ((match = attrRe.exec(htmlMarkupOnly)) !== null) {
    const raw = match[2].trim();
    if (!raw || EXTERNAL_OR_SPECIAL_URI_RE.test(raw)) continue;
    const norm = normalizeRelPath(raw);
    if (norm && !ignored.has(norm)) found.add(norm);
  }

  // Match Vite's emitted `new URL("foo.worker-HASH.js", ...)` references inside inlined scripts
  const newUrlRe = /\bnew\s+URL\(\s*(["'])([^"'`\n\r]+)\1\s*,/g;
  while ((match = newUrlRe.exec(html)) !== null) {
    const raw = match[2].trim();
    if (!raw || EXTERNAL_OR_SPECIAL_URI_RE.test(raw)) continue;
    if (!ASSET_EXT_RE.test(raw)) continue;
    const norm = normalizeRelPath(raw);
    if (norm && !ignored.has(norm)) found.add(norm);
  }

  return Array.from(found).sort();
}

/**
 * Returns any relative asset paths referenced in `html` that are missing from `zipEntries`.
 */
export function findMissingReferencedAssets(html, zipEntries, options = {}) {
  const entrySet = new Set(zipEntries.map((e) => normalizeRelPath(String(e)).normalize('NFC')));
  const refs = extractReferencedRelativeAssets(html, options);
  return refs.filter((ref) => !entrySet.has(ref.normalize('NFC')));
}

function toText(source) {
  if (typeof source === 'string') return source;
  return Buffer.from(source).toString('utf8');
}

function toBuffer(source) {
  if (Buffer.isBuffer(source)) return source;
  if (typeof source === 'string') return Buffer.from(source, 'utf8');
  return Buffer.from(source);
}

function writeBufferAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  let createdTmp = false;
  try {
    fs.writeFileSync(tmpPath, data, { flag: 'wx' });
    createdTmp = true;
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    const code = err && err.code;
    if (createdTmp || (code && code !== 'EEXIST')) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

export async function runPackSelfBdm(root = process.cwd()) {
  const outDir = path.join(root, 'release');
  const pkgPath = path.join(root, 'package.json');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const version =
    typeof pkg.version === 'string' && pkg.version.trim()
      ? pkg.version.trim()
      : '0.0.0';

  const buildResult = await build({
    configFile: false,
    root,
    plugins: [react()],
    base: './',
    build: {
      write: false,
      sourcemap: false,
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
      modulePreload: false,
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          format: 'iife',
        },
      },
    },
  });

  const outputs = Array.isArray(buildResult) ? buildResult : [buildResult];
  const bundleItems = outputs.flatMap((o) => ('output' in o ? o.output : []));

  const htmlAsset = bundleItems.find(
    (item) => item.type === 'asset' && item.fileName === 'index.html',
  );
  if (!htmlAsset) {
    console.error('[pack-self-bdm] Build did not produce index.html.');
    process.exit(1);
  }

  const cssAssets = bundleItems.filter(
    (item) => item.type === 'asset' && item.fileName.endsWith('.css'),
  );
  const cssAssetSet = new Set(cssAssets);

  const entryChunks = bundleItems.filter(
    (item) => item.type === 'chunk' && item.isEntry === true,
  );
  if (entryChunks.length !== 1) {
    console.error(
      `[pack-self-bdm] Expected exactly 1 entry JS chunk, found ${entryChunks.length}.`,
    );
    process.exit(1);
  }

  const entryChunk = entryChunks[0];
  const combinedCss = cssAssets.map((asset) => toText(asset.source)).join('\n');
  const entryJs = entryChunk.code;

  let html = toText(htmlAsset.source);

  // Strip external script, modulepreload, and stylesheet tags generated by Vite
  html = html.replace(
    /<script\b[^>]*\bsrc\s*=\s*["']\.\/assets\/[^"']*["'][^>]*>\s*<\/script>\s*/gi,
    '',
  );
  html = html.replace(
    /<link\b[^>]*\brel\s*=\s*["']modulepreload["'][^>]*\/?>\s*/gi,
    '',
  );
  html = html.replace(
    /<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*\/?>\s*/gi,
    '',
  );

  if (!/<\/head>/i.test(html)) {
    console.error('[pack-self-bdm] Missing </head> tag in index.html.');
    process.exit(1);
  }
  if (!/<\/body>/i.test(html)) {
    console.error('[pack-self-bdm] Missing </body> tag in index.html.');
    process.exit(1);
  }

  if (combinedCss.length > 0) {
    const safeCss = combinedCss.replace(/<\/style/gi, '<\\/style');
    html = html.replace(/<\/head>/i, () => `<style>\n${safeCss}\n</style>\n</head>`);
  }

  const safeJs = entryJs.replace(/<\/script/gi, '<\\/script');
  html = html.replace(/<\/body>/i, () => `<script>\n${safeJs}\n</script>\n</body>`);

  // Hard assertion: zero relative ./assets/ references anywhere in final index.html,
  // and zero relative href="./..." / src="./..." attributes in the HTML markup.
  const htmlMarkupOnly = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const relAttrRegex = /\b(?:href|src)\s*=\s*["']\.\/[^"']*["']/i;
  const relAssetsRegex = /["'(]\.?\/assets\//;

  const attrMatch = htmlMarkupOnly.match(relAttrRegex);
  const assetsMatch = html.match(relAssetsRegex);

  if (attrMatch || assetsMatch) {
    console.error(
      '[pack-self-bdm] Assertion failed: relative asset reference found in final index.html.',
    );
    if (attrMatch) {
      console.error(`  Matched relative href/src in HTML markup: ${attrMatch[0]}`);
    }
    if (assetsMatch) {
      console.error(`  Matched ./assets/ reference: ${assetsMatch[0]}`);
    }
    process.exit(1);
  }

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

  const semverRe =
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
  if (!semverRe.test(manifest.version)) {
    console.error(`[pack-self-bdm] Invalid SemVer version in package.json: ${manifest.version}`);
    process.exit(1);
  }
  if (manifest.id !== 'codock' || manifest.schemaVersion !== 3) {
    console.error('[pack-self-bdm] Invalid self-BDM manifest identity or schemaVersion.');
    process.exit(1);
  }
  const manifestJson = JSON.stringify(manifest, null, 2);
  const htmlBuffer = Buffer.from(html, 'utf8');

  // CDK-R58-01: deterministic ZIP timestamps and sorted entry ordering across OS filesystems
  const FIXED_ZIP_DATE = new Date('1980-01-01T00:00:00.000Z');
  const codeUnitCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const zip = new JSZip();
  zip.file('manifest.json', manifestJson, { date: FIXED_ZIP_DATE });
  zip.file('index.html', htmlBuffer, { date: FIXED_ZIP_DATE });

  // Package all non-inlined auxiliary Vite outputs (notably Monaco Web Workers:
  // editor.worker-*.js, ts.worker-*.js, json.worker-*.js, css.worker-*.js, html.worker-*.js)
  // at the exact path relative to root `index.html` that `new URL(..., document.baseURI)` resolves.
  const auxiliaryFiles = [];
  const seenZipPaths = new Set(['index.html', 'manifest.json']);
  // CDK-R61-01: prevent cross-OS case-insensitive ZIP path collisions (Windows/macOS)
  const seenZipPathsLower = new Set(['index.html', 'manifest.json']);
  // CDK-R60-01: sort by final resolved zipPath for deterministic ZIP central-directory ordering
  const resolvedBundleEntries = [];
  for (const item of bundleItems) {
    if (item === htmlAsset || item === entryChunk || cssAssetSet.has(item)) continue;
    const rawZipPath = resolveAuxiliaryBundlePath(entryChunk.fileName, item.fileName);
    if (!rawZipPath) continue;
    const zipPath = rawZipPath.normalize('NFC');
    if (zipPath === 'index.html' || zipPath === 'manifest.json') continue;
    resolvedBundleEntries.push({ item, zipPath });
  }
  resolvedBundleEntries.sort((a, b) => codeUnitCompare(a.zipPath, b.zipPath));
  for (const { item, zipPath } of resolvedBundleEntries) {
    const zipPathLower = zipPath.normalize('NFC').replace(/\/+$/, '').toLowerCase();
    if (seenZipPaths.has(zipPath) || seenZipPathsLower.has(zipPathLower)) {
      console.error(`[pack-self-bdm] Duplicate ZIP entry path collision: ${zipPath}`);
      process.exit(1);
    }
    seenZipPaths.add(zipPath);
    seenZipPathsLower.add(zipPathLower);
    const content = item.type === 'chunk' ? toBuffer(item.code) : toBuffer(item.source);
    zip.file(zipPath, content, { date: FIXED_ZIP_DATE, createFolders: false });
    auxiliaryFiles.push(zipPath);
  }

  const blocklyMediaDir = path.join(root, 'public', 'blockly', 'media');
  let dirLstat = null;
  try {
    dirLstat = fs.lstatSync(blocklyMediaDir);
  } catch {
    dirLstat = null;
  }
  if (dirLstat && !dirLstat.isSymbolicLink() && dirLstat.isDirectory()) {
    try {
      // CDK-R66-07: guard realpathSync/readdirSync against concurrent removal/TOCTOU
      const realRoot = fs.realpathSync(root);
      const realMediaDir = fs.realpathSync(blocklyMediaDir);
      if (realMediaDir.startsWith(realRoot + path.sep)) {
        // CDK-R65-07 / CDK-R67-07: single NFC-normalized deterministic sort (removed duplicate pre-sort)
        const sortedEntries = fs.readdirSync(blocklyMediaDir).sort(codeUnitCompare).sort(
          (a, b) => codeUnitCompare(a.normalize('NFC'), b.normalize('NFC')) || codeUnitCompare(a, b)
        );
        const openFlags = fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0);
        for (const entry of sortedEntries) {
          if (!entry || entry === '.' || entry === '..' || /[\\/\x00-\x1f\x7f]/.test(entry)) continue;
          const full = path.join(blocklyMediaDir, entry);
          let lstat = null;
          try {
            lstat = fs.lstatSync(full);
          } catch {
            continue;
          }
          if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
          let realFull = '';
          try {
            realFull = fs.realpathSync(full);
          } catch {
            continue;
          }
          if (!realFull.startsWith(realMediaDir + path.sep)) continue;
          // CDK-R67-07: per-file O_NOFOLLOW + fstatSync guard so a single unreadable/swapped entry never aborts the loop
          let fileBytes = null;
          let fd = -1;
          try {
            fd = fs.openSync(realFull, openFlags);
            const fstat = fs.fstatSync(fd);
            if (!fstat.isFile() || (lstat.ino !== 0 && (fstat.ino !== lstat.ino || fstat.dev !== lstat.dev))) {
              continue;
            }
            fileBytes = fs.readFileSync(fd);
          } catch {
            continue;
          } finally {
            if (fd >= 0) {
              try {
                fs.closeSync(fd);
              } catch {
                // ignore close error
              }
            }
          }
          const zipEntryPath = `blockly/media/${entry}`.normalize('NFC');
          const zipEntryPathLower = zipEntryPath.normalize('NFC').replace(/\/+$/, '').toLowerCase();
          if (seenZipPaths.has(zipEntryPath) || seenZipPathsLower.has(zipEntryPathLower)) {
            console.error(`[pack-self-bdm] Duplicate ZIP entry path collision: ${zipEntryPath}`);
            process.exit(1);
          }
          seenZipPaths.add(zipEntryPath);
          seenZipPathsLower.add(zipEntryPathLower);
          zip.file(zipEntryPath, fileBytes, { date: FIXED_ZIP_DATE, createFolders: false });
        }
      }
    } catch {
      // ignore concurrent removal/TOCTOU on optional public/blockly/media directory
    }
  }

  // Verify every relative asset/worker path referenced by index.html exists in the ZIP archive
  const missingAssets = findMissingReferencedAssets(html, Object.keys(zip.files), {
    ignoredPaths: [entryChunk.fileName],
  });
  if (missingAssets.length > 0) {
    console.error(
      `[pack-self-bdm] Assertion failed: index.html references missing asset(s): ${missingAssets.join(', ')}`,
    );
    process.exit(1);
  }

  const outPath = path.join(outDir, 'codock.web.BDM');
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  if (buf.length > MAX_SELF_BDM_BYTES) {
    console.error(
      `[pack-self-bdm] Bundle size ${(buf.length / (1024 * 1024)).toFixed(1)} MB exceeds 50 MB safety cap.`,
    );
    process.exit(1);
  }

  writeBufferAtomic(outPath, buf);

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const fileList = Object.keys(zip.files);

  console.log(`[pack-self-bdm] Created ${outPath} v${version}`);
  console.log(
    `[pack-self-bdm] Raw index.html size: ${htmlBuffer.length} bytes (${(htmlBuffer.length / 1024).toFixed(1)} KB)`,
  );
  console.log(
    `[pack-self-bdm] Auxiliary/worker files (${auxiliaryFiles.length}): ${auxiliaryFiles.join(', ')}`,
  );
  console.log(`[pack-self-bdm] ZIP size: ${buf.length} bytes (${(buf.length / 1024).toFixed(1)} KB)`);
  console.log(`[pack-self-bdm] SHA-256: ${sha256}`);
  console.log(`[pack-self-bdm] Files (${fileList.length}): ${fileList.join(', ')}`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  await runPackSelfBdm();
}

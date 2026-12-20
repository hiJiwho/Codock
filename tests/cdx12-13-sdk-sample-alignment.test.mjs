import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const ROOT = process.cwd();

/**
 * Live BodockSDK v2.0.0 public API surface (single source of truth: Bodock/sdk/bodock-sdk/bodock-sdk.d.ts).
 */
const LIVE_BODOCK_SDK_V2 = {
  root: new Set([
    'version',
    'isNative',
    'school',
    'neis',
    'timetable',
    'kv',
    'toast',
    'theme',
    'storage',
    'widget',
    'ui',
  ]),
  school: new Set(['getProfile']),
  neis: new Set(['getMeal', 'getMonthMeals', 'getSchedule']),
  timetable: new Set(['getToday', 'getWeek']),
  kv: new Set(['get', 'set', 'remove']),
  toast: new Set(['show']),
  theme: new Set(['get']),
  storage: new Set(['get', 'set', 'remove', 'clear']),
  widget: new Set(['id', 'isWidgetMode', 'getSize', 'onResize', 'openApp', 'requestRefresh']),
  ui: new Set(['toast', 'close']),
};

function collectFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-electron') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function findNonV2BodockSdkRefs(code, fileLabel) {
  const violations = [];
  const regex = /window\.BodockSDK(?:\??)\.([a-zA-Z_][a-zA-Z0-9_]*)(?:(?:\??)\.([a-zA-Z_][a-zA-Z0-9_]*))?/g;
  let m;
  while ((m = regex.exec(code)) !== null) {
    const [, ns, member] = m;
    if (!LIVE_BODOCK_SDK_V2.root.has(ns)) {
      violations.push(`${fileLabel}: unsupported window.BodockSDK.${ns}`);
      continue;
    }
    if (member && LIVE_BODOCK_SDK_V2[ns] && !LIVE_BODOCK_SDK_V2[ns].has(member)) {
      violations.push(`${fileLabel}: unsupported window.BodockSDK.${ns}.${member}`);
    }
  }
  return violations;
}

describe('CDX-12/13: SDK & sample signature alignment with live BodockSDK v2.0.0', () => {
  it('forbids legacy neis.getMeal({ schoolName, date }) signature across sdk/, src/, docs/, and README.md', () => {
    const files = [
      ...collectFiles(path.join(ROOT, 'sdk'), ['.ts', '.js', '.mjs']),
      ...collectFiles(path.join(ROOT, 'src'), ['.ts', '.tsx']),
      ...collectFiles(path.join(ROOT, 'docs'), ['.md']),
      path.join(ROOT, 'README.md'),
    ];

    const legacyPatterns = [
      /getMeal\(\s*\{[^}]*\bschoolName\b/g,
      /getMeal\(\s*\{[^}]*\bdate\s*:/g,
      /codock\.neis\.getMeal\(\s*formatYmd\(/g,
    ];

    const violations = [];
    for (const file of files) {
      if (!fs.existsSync(file)) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const rx of legacyPatterns) {
        rx.lastIndex = 0;
        if (rx.test(content)) {
          violations.push(`${path.relative(ROOT, file)} matched ${rx}`);
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found legacy getMeal signatures instead of { offsetDays, ymd }:\n${violations.join('\n')}`
    );
  });

  it('aligns SDK runtime, Monaco types, templates, and API docs with v2.0.0 { offsetDays, ymd }', () => {
    const sdkSrc = fs.readFileSync(path.join(ROOT, 'sdk/codock-sdk.ts'), 'utf8');
    const irSrc = fs.readFileSync(path.join(ROOT, 'sdk/ir-core.ts'), 'utf8');
    const monacoSrc = fs.readFileSync(path.join(ROOT, 'src/editor/codockMonacoTypes.ts'), 'utf8');
    const docsSrc = fs.readFileSync(path.join(ROOT, 'docs/CODOCK_API_REFERENCE.md'), 'utf8');

    assert.match(sdkSrc, /readonly version:\s*'2\.0\.0'/);
    assert.match(sdkSrc, /version:\s*'2\.0\.0'/);
    assert.match(sdkSrc, /offsetDays\?:\s*number/);
    assert.match(sdkSrc, /ymd\?:\s*string/);

    assert.match(irSrc, /version:\s*'2\.0\.0'/);
    assert.match(monacoSrc, /readonly version:\s*'2\.0\.0'/);
    assert.match(monacoSrc, /offsetDays\?:\s*number/);
    assert.match(monacoSrc, /ymd\?:\s*string/);

    assert.match(docsSrc, /codock\.neis\.getMeal\(\{\s*offsetDays\?:\s*number,\s*ymd\?:\s*string\s*\}\)/);
  });

  it('keeps prebuilt release/sample-meal-alarm.web.BDM aligned with live BodockSDK v2.0.0', async () => {
    const bundlePath = path.join(ROOT, 'release/sample-meal-alarm.web.BDM');
    assert.ok(fs.existsSync(bundlePath), 'release/sample-meal-alarm.web.BDM must exist');

    const zip = await JSZip.loadAsync(fs.readFileSync(bundlePath));
    const manifestRaw = await zip.file('manifest.json')?.async('string');
    assert.ok(manifestRaw, 'manifest.json must exist in sample-meal-alarm.web.BDM');
    const manifest = JSON.parse(manifestRaw);
    assert.equal(manifest.id, 'meal-notifier');
    assert.ok(manifest.permissions.includes('neis'));

    for (const entry of ['index.html', 'app.js', 'widget.html']) {
      const file = zip.file(entry);
      assert.ok(file, `${entry} must exist in sample-meal-alarm.web.BDM`);
      const text = await file.async('string');

      assert.doesNotMatch(
        text,
        /getMeal\(\s*\{[^}]*\bschoolName\b/,
        `${entry} must not use legacy getMeal({ schoolName, ... })`
      );
      assert.doesNotMatch(
        text,
        /getMeal\(\s*\{[^}]*\bdate\s*:/,
        `${entry} must not use legacy getMeal({ date: ... })`
      );
      assert.match(
        text,
        /codock\.neis\.getMeal\(\{\s*offsetDays:\s*0\s*\}\)/,
        `${entry} must call codock.neis.getMeal({ offsetDays: 0 })`
      );
      assert.match(
        text,
        /version:\s*'2\.0\.0'/,
        `${entry} must embed codock runtime version 2.0.0`
      );

      const nonV2 = findNonV2BodockSdkRefs(text, `sample-meal-alarm.web.BDM:${entry}`);
      assert.deepEqual(
        nonV2,
        [],
        `Found non-v2.0.0 BodockSDK references in ${entry}:\n${nonV2.join('\n')}`
      );
    }
  });
});

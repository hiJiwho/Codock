import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function loadToSafeCssBgUrl() {
  const src = fs.readFileSync(path.join(ROOT, 'src/builder/components/index.tsx'), 'utf8');
  const start = src.indexOf('export function toSafeCssBgUrl(');
  const end = src.indexOf('\nexport function parseSelectOptionItems(', start);
  const fnCode = src.slice(start, end)
    .replace('export function toSafeCssBgUrl(url?: string): string | undefined', 'function toSafeCssBgUrl(url)');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnCode}; this.fn = toSafeCssBgUrl;`, ctx);
  return ctx.fn;
}

describe('Codock Round 22 clipboard, CSS bg URL, EVC path & Store PR sanitizer regressions', () => {
  it('CDK-R22-01: BlocklyWorkspace awaits clipboard.writeText before setting copiedCompId', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
    assert.ok(src.includes('const handleCopyCompId = async (compId: string) =>'));
    assert.ok(src.indexOf('await navigator.clipboard.writeText(compId);') < src.indexOf('setCopiedCompId(compId);'));
  });

  it('CDK-R22-02: CraftCanvas disables empty compId copy button and guards clipboard access', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
    assert.ok(src.includes('disabled={!compIdStr}'));
    assert.ok(src.includes('if (!compIdStr || !navigator.clipboard?.writeText) return;'));
    assert.ok(!src.includes('void navigator.clipboard.writeText(compIdStr)}'));
  });

  it('CDK-R22-03: toSafeCssBgUrl blocks javascript:/vbscript:/file:, NUL bytes, and non-raster data URIs', () => {
    const toSafeCssBgUrl = loadToSafeCssBgUrl();
    assert.equal(toSafeCssBgUrl('javascript:alert(1)'), undefined);
    assert.equal(toSafeCssBgUrl('vbscript:msgbox(1)'), undefined);
    assert.equal(toSafeCssBgUrl('file:///etc/passwd'), undefined);
    assert.equal(toSafeCssBgUrl('data:image/svg+xml;base64,PHN2Zz4='), undefined);
    assert.equal(toSafeCssBgUrl('https://example.com/a\0.png'), undefined);
    assert.equal(toSafeCssBgUrl('data:image/png;base64,AAAA'), 'url("data:image/png;base64,AAAA")');
    assert.equal(toSafeCssBgUrl('https://example.com/bg.png'), 'url("https://example.com/bg.png")');
  });

  it('CDK-R22-04: flutterBdmExporter.resolveEvcCompilerStatus rejects NUL bytes', () => {
    const { resolveEvcCompilerStatus } = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));
    const status = resolveEvcCompilerStatus('/tmp/evc\0bad');
    assert.equal(status.configured, false);
    assert.equal(status.status, 'unset');
  });

  it('CDK-R22-05: web-bdm-browser sanitizeShellDoubleQuoted strips NUL bytes', () => {
    const { buildStorePrCommand } = require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));
    const cmd = buildStorePrCommand({ id: 'demo\0app', name: 'Demo', version: '1.0\0.0' });
    assert.equal(cmd.includes('\0'), false);
    assert.ok(cmd.includes('demoapp'));
    assert.ok(cmd.includes('1.0.0'));
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});

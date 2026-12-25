import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 27 exportSafety, securityGuards, antigravityBridge, updater & useModalA11y regressions', () => {
  it('CDK-R27-01: assertWithinBundleSizeLimit falls back to default cap on NaN/negative maxBytes', () => {
    const { assertWithinBundleSizeLimit, MAX_EXPORT_BUNDLE_BYTES } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js'),
    );
    assert.throws(
      () => assertWithinBundleSizeLimit(MAX_EXPORT_BUNDLE_BYTES + 1, NaN),
      (err) => err?.code === 'BUNDLE_TOO_LARGE',
    );
    assert.doesNotThrow(() => assertWithinBundleSizeLimit(0, -10));
    assert.throws(
      () => assertWithinBundleSizeLimit(MAX_EXPORT_BUNDLE_BYTES + 1, -10),
      (err) => err?.code === 'BUNDLE_TOO_LARGE',
    );
  });

  it('CDK-R27-02: isPathWithinAllowedRoots ignores non-string and NUL-byte roots safely', () => {
    const { isPathWithinAllowedRoots } = require(
      path.join(ROOT, 'dist-electron/electron/securityGuards.js'),
    );
    const tmp = os.tmpdir();
    assert.equal(
      isPathWithinAllowedRoots(path.join(tmp, 'file.txt'), [null, 'bad\0root', tmp]),
      true,
    );
    assert.equal(isPathWithinAllowedRoots(path.join(tmp, 'file.txt'), ['bad\0root', 123]), false);
  });

  it('CDK-R27-03: AntigravityCliBridge emits session end marker when spawn throws synchronously', () => {
    const src = readTextLf('electron/cli/antigravityBridge.ts');
    const catchIdx = src.indexOf('프로세스 시작 실패:');
    assert.ok(catchIdx > -1);
    const body = src.slice(catchIdx, catchIdx + 220);
    assert.ok(body.includes("this.emit(sessionId, 'system', '\\n[세션 종료: spawn 실패]\\n');"));
  });

  it('CDK-R27-04: resolveUpdaterConfig rejects "." and ".." traversal channel names', () => {
    const { resolveUpdaterConfig, AUTO_UPDATE_CHANNEL_ENV } = require(
      path.join(ROOT, 'dist-electron/electron/updater.js'),
    );
    assert.equal(resolveUpdaterConfig({ [AUTO_UPDATE_CHANNEL_ENV]: '..' }, true).channel, 'latest');
    assert.equal(resolveUpdaterConfig({ [AUTO_UPDATE_CHANNEL_ENV]: '.' }, true).channel, 'latest');
    assert.equal(
      resolveUpdaterConfig({ [AUTO_UPDATE_CHANNEL_ENV]: 'beta..1' }, true).channel,
      'latest',
    );
    assert.equal(
      resolveUpdaterConfig({ [AUTO_UPDATE_CHANNEL_ENV]: 'beta-1.0' }, true).channel,
      'beta-1.0',
    );
  });

  it('CDK-R27-05: useModalA11y wraps Tab-trap first/last focus() calls in try/catch', () => {
    const src = readTextLf('src/utils/useModalA11y.ts');
    assert.ok(src.includes('last.focus();'));
    assert.ok(src.includes('first.focus();'));
    const trapStart = src.indexOf('if (e.shiftKey) {');
    const trapBody = src.slice(trapStart, trapStart + 600);
    assert.equal((trapBody.match(/try \{/g) || []).length, 2);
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

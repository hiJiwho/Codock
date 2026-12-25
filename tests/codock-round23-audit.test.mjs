import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 23 SDK, electronExporter & IR escaper regressions', () => {
  it('CDK-R23-01: sdk.ui.setImage blocks unsafe URI schemes, control chars, and non-raster data URIs', () => {
    const src = fs.readFileSync(path.join(ROOT, 'sdk/codock-sdk.ts'), 'utf8');
    assert.match(src, /if \(\/\^\(\?:javascript\|vbscript\|file(?:\|[a-z|]+)?\):\/i\.test\(trimmed\)\) return;/);
    assert.ok(src.includes('if (!trimmed || /[\\r\\n\\0]/.test(trimmed)) return;'));
    assert.ok(src.includes('data:image\\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\\.microsoft\\.icon);base64'));
  });

  it('CDK-R23-02: retryFsOperation guards NaN/Infinity attempts and delayMs', async () => {
    const { retryFsOperation } = require(path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js'));
    let calls = 0;
    const result = await retryFsOperation(
      async () => {
        calls += 1;
        return 'ok';
      },
      { attempts: Number.NaN, delayMs: Number.POSITIVE_INFINITY }
    );
    assert.equal(result, 'ok');
    assert.equal(calls, 1);

    let failCalls = 0;
    await assert.rejects(
      () =>
        retryFsOperation(
          async () => {
            failCalls += 1;
            const err = new Error('busy');
            err.code = 'EBUSY';
            throw err;
          },
          { attempts: 0, delayMs: Number.NaN }
        ),
      /busy/
    );
    assert.equal(failCalls, 1);
  });

  it('CDK-R23-03: sdk.net.jsonPick explicitly blocks own __proto__/constructor/prototype keys from JSON.parse', () => {
    const { createCodockSDK } = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk.js'));
    const sdk = createCodockSDK();
    const polluted = JSON.parse('{"__proto__":{"isAdmin":true},"constructor":{"bad":1},"prototype":{"x":2},"ok":"yes"}');
    assert.equal(sdk.net.jsonPick(polluted, '__proto__.isAdmin'), '');
    assert.equal(sdk.net.jsonPick(polluted, 'constructor.bad'), '');
    assert.equal(sdk.net.jsonPick(polluted, 'prototype.x'), '');
    assert.equal(sdk.net.jsonPick(polluted, 'ok'), 'yes');
  });

  it('CDK-R23-04: ir-core escapeHtml coerces nullish/non-string input safely', () => {
    const { escapeHtml } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(123), '123');
    assert.equal(escapeHtml('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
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

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

async function importTsModule(relPath) {
  const src = readTextLf(relPath);
  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`);
}

describe('Codock Round 32 manifest, asset, web-bdm, Drive OAuth & transpiler cache regressions', () => {
  it('CDK-R32-01: bdm-manifest guards non-string fields and non-object widget/widgets entries without throwing', async () => {
    const mod = await importTsModule('sdk/bdm-manifest.ts');
    assert.equal(mod.isCodockSelfModule({ id: 123, name: {} }), false);

    const errs = mod.validateBdmManifest({
      id: 123,
      name: {},
      version: 1,
      tier: 'third',
      entry: 42,
      url: ['x'],
      minKernelVersion: 99,
      widget: null,
      widgets: [null, 'bad', { id: 456, name: 789, entry: 123 }],
    });
    assert.ok(errs.some((e) => e.includes('id')));
    assert.ok(errs.some((e) => e.includes('name')));
    assert.ok(errs.some((e) => e.includes('version')));
    assert.ok(errs.some((e) => e.includes('entry')));
    assert.ok(errs.some((e) => e.includes('minKernelVersion')));
    assert.ok(errs.some((e) => e.includes('widget은 객체여야')));
    assert.ok(errs.some((e) => e.includes('widgets[0]는 위젯 객체여야')));
    assert.ok(errs.some((e) => e.includes('widgets[1]는 위젯 객체여야')));

    const prRes = mod.validateForStorePr({
      id: 'valid-app',
      name: 'Valid App',
      version: '1.0.0',
      tier: 'third',
      entry: 'index.html',
      category: 123,
      url: 456,
    });
    assert.equal(prRes.valid, false);
    assert.ok(prRes.errors.some((e) => e.includes('url')));
  });

  it('CDK-R32-02: isSafeAssetDataUri rejects HTML/CSS breakout chars in non-base64 URIs', async () => {
    const mod = await importTsModule('sdk/asset-utils.ts');
    assert.equal(mod.isSafeAssetDataUri('data:image/svg+xml,<svg onload="alert(1)">'), false);
    assert.equal(mod.isSafeAssetDataUri("data:image/svg+xml,<svg onload='alert(1)'>"), false);
    assert.equal(mod.isSafeAssetDataUri('data:image/svg+xml,%3Csvg%20onload=alert(1)%3E'), false);
    assert.equal(
      mod.isSafeAssetDataUri('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4='),
      true,
    );
    assert.equal(mod.isSafeAssetDataUri('data:image/svg+xml,%3Csvg%20viewBox=%220%200%201%201%22/%3E'), true);
  });

  it('CDK-R32-03: buildBrowserWebBdmPackage normalizes non-positive/non-finite maxBundleBytes', () => {
    const src = readTextLf('sdk/web-bdm-browser.ts');
    const idx = src.indexOf('const maxBytes =');
    assert.ok(idx > -1);
    const slice = src.slice(idx, idx + 220);
    assert.ok(slice.includes('Number.isFinite(options.maxBundleBytes)'));
    assert.ok(slice.includes('options.maxBundleBytes > 0'));
    assert.ok(slice.includes('MAX_BROWSER_BUNDLE_BYTES'));
  });

  it('CDK-R32-04: googleDriveSync normalizes non-finite skewMs and checks string OAuth postMessage fields', async () => {
    const mod = await importTsModule('src/utils/googleDriveSync.ts');
    const past = Date.now() - 10_000;
    assert.equal(mod.isGoogleAuthExpired({ expiresAt: past }, Number.NaN), true);
    assert.equal(mod.isGoogleAuthExpired({ expiresAt: past }, Number.POSITIVE_INFINITY), true);

    const src = readTextLf('src/utils/googleDriveSync.ts');
    assert.ok(src.includes("typeof data.accessToken === 'string'"));
    assert.ok(src.includes("typeof data.email === 'string'"));
  });

  it('CDK-R32-05: ts-transpiler-browser guards transpileCache against stale generation writes', () => {
    const src = readTextLf('sdk/ts-transpiler-browser.ts');
    assert.ok(src.includes('let transpilerGeneration = 0;'));
    assert.ok(src.includes('transpilerGeneration += 1;'));
    const matches = src.match(/if \(gen === transpilerGeneration\) \{\s*writeCachedTranspile\(/g) ?? [];
    assert.equal(matches.length, 2, 'expected generation guard on both external and fallback cache writes');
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

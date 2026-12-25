import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 26 tsDivergenceGuard, AntigravityPanel, exportResultHelpers, flutter-pubspec & conversion-rules regressions', () => {
  it('CDK-R26-01: tsDivergenceGuard normalizes NaN burstWindowMs and resets cooldown on backward clock skew', () => {
    const src = readTextLf('src/logic/tsDivergenceGuard.ts');
    assert.ok(src.includes("typeof rawBurst === 'number' && Number.isFinite(rawBurst)"));
    assert.ok(src.includes('currentTime >= lastDecisionAt &&'));
    assert.ok(src.includes('Number.isFinite(currentTime) &&'));
  });

  it('CDK-R26-02: AntigravityPanel validates res.sessionId before activating session state', () => {
    const src = readTextLf('src/panels/AntigravityPanel.tsx');
    const start = src.indexOf('const res = await cli.start(command, args, workspaceDir);');
    assert.ok(start > -1);
    const body = src.slice(start, start + 300);
    assert.ok(body.includes("if (!res?.sessionId || typeof res.sessionId !== 'string')"));
    assert.ok(body.includes('세션 ID를 받지 못했습니다.'));
  });

  it('CDK-R26-03: exportResultHelpers guards non-string message in extractElectronPlatformFromMessage', () => {
    const src = readTextLf('src/panels/exportResultHelpers.ts');
    assert.ok(src.includes("if (typeof message !== 'string' || !message) return undefined;"));
  });

  it('CDK-R26-04: buildFlutterStandalonePubspecYaml falls back blank/whitespace sdkConstraint to default', () => {
    const { buildFlutterStandalonePubspecYaml } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'),
    );
    const yamlBlank = buildFlutterStandalonePubspecYaml({
      packageName: 'demo_app',
      sdkConstraint: '   ',
    });
    assert.ok(yamlBlank.includes('sdk: ">=3.0.0 <4.0.0"'));
    const yamlEmpty = buildFlutterStandalonePubspecYaml({
      packageName: 'demo_app',
      sdkConstraint: '',
    });
    assert.ok(yamlEmpty.includes('sdk: ">=3.0.0 <4.0.0"'));
  });

  it('CDK-R26-05: canExportTarget safely handles prototype keys like toString and constructor', () => {
    const { canExportTarget } = require(path.join(ROOT, 'dist-electron/sdk/conversion-rules.js'));
    // CDK-R40-08: unknown/prototype projectKind values now fail closed without crashing
    assert.equal(canExportTarget('toString', 'web-bdm').allowed, false);
    assert.equal(canExportTarget('constructor', 'flutter-bdm').allowed, false);
    assert.equal(canExportTarget('bodock-web', 'flutter-bdm').allowed, false);
    assert.equal(canExportTarget('bodock-flutter', 'web-bdm').allowed, false);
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

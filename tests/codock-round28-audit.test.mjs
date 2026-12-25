import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 28 codock-cli, build-flutter-local & electron-signing-config regressions', () => {
  it('CDK-R28-01: codock-cli rejects unknown commands before loading project from targetDir', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r28-cli-'));
    try {
      const target = path.join(tmpDir, 'should-not-be-created');
      const res = spawnSync(
        process.execPath,
        [path.join(ROOT, 'sdk/codock-cli.mjs'), 'unknown-cmd', target],
        { encoding: 'utf8' },
      );
      assert.equal(res.status, 1);
      assert.ok(res.stderr.includes('알 수 없는 명령어'));
      assert.equal(fs.existsSync(target), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R28-02: codock-cli honors positional outDir with --platforms and exits non-zero on failed mcp start', () => {
    const src = readTextLf('sdk/codock-cli.mjs');
    assert.ok(src.includes('hasExplicitPlatforms && positionalArgs.length > 0'));
    assert.ok(src.includes('if (!status?.running) {'));
    assert.ok(src.includes('process.exitCode = 1;'));
  });

  it('CDK-R28-03: codock-cli rejects valueless --port instead of falling back to 47821', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r28-port-'));
    try {
      const res = spawnSync(
        process.execPath,
        [path.join(ROOT, 'sdk/codock-cli.mjs'), 'mcp', tmpDir, '--port'],
        { encoding: 'utf8' },
      );
      assert.equal(res.status, 1);
      assert.ok(res.stderr.includes('--port'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R28-04: build-flutter-local.mjs rejects unknown CLI flags instead of ignoring typos', () => {
    const res = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/build-flutter-local.mjs'), '--targe', 'linux'],
      { encoding: 'utf8' },
    );
    assert.equal(res.status, 1);
    assert.ok(res.stderr.includes('알 수 없는 옵션'));
  });

  it('CDK-R28-05: electron-signing-config validates WIN_TIMESTAMP_SERVER URL and warns on invalid values', () => {
    const { resolveSigningAndUpdateState, DEFAULT_WIN_TIMESTAMP_SERVER } = require(
      path.join(ROOT, 'scripts/electron-signing-config.cjs'),
    );
    const badFile = resolveSigningAndUpdateState({
      WIN_TIMESTAMP_SERVER: 'file:///etc/passwd',
    });
    assert.equal(badFile.win.timestampServer, DEFAULT_WIN_TIMESTAMP_SERVER);
    assert.ok(badFile.warnings.some((w) => w.includes('WIN_TIMESTAMP_SERVER')));

    const badCred = resolveSigningAndUpdateState({
      WIN_TIMESTAMP_SERVER: 'https://user:pass@timestamp.example.com',
    });
    assert.equal(badCred.win.timestampServer, DEFAULT_WIN_TIMESTAMP_SERVER);

    const good = resolveSigningAndUpdateState({
      WIN_TIMESTAMP_SERVER: 'https://timestamp.example.com/ts',
    });
    assert.equal(good.win.timestampServer, 'https://timestamp.example.com/ts');
    assert.equal(good.warnings.some((w) => w.includes('WIN_TIMESTAMP_SERVER')), false);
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

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 20 CLI, bridge, signing & exporter safety audit regressions', () => {
  it('CDK-R20-01: codock-cli skips flag values for pack-electron positional parsing and guards pack-web-deploy output paths', () => {
    const src = fs.readFileSync(path.join(ROOT, 'sdk/codock-cli.mjs'), 'utf8');
    assert.ok(src.includes("if (token === '--platforms' || token === '--out')"));
    assert.ok(src.includes("rest.find((a) => a.startsWith('--out='))"));
    assert.ok(src.includes('Unsafe output path in web deploy bundle:'));
    assert.ok(src.includes('fs.mkdirSync(path.dirname(dest), { recursive: true });'));
  });

  it('CDK-R20-02: AntigravityCliBridge validates command, directory cwd, and sendInput NUL bytes', () => {
    const { AntigravityCliBridge } = require(path.join(ROOT, 'dist-electron/electron/cli/antigravityBridge.js'));
    const bridge = new AntigravityCliBridge();
    assert.throws(() => bridge.startSession('', [], ROOT));
    assert.throws(() => bridge.startSession('echo\0bad', [], ROOT));
    assert.throws(() => bridge.startSession('echo\nwhoami', [], ROOT));

    const events = [];
    bridge.setOutputHandler((ev) => events.push(ev));
    bridge.sendInput('missing', 'hello\0world');
    assert.ok(events.some((e) => e.stream === 'stderr' && e.data.includes('NUL')));

    const src = fs.readFileSync(path.join(ROOT, 'electron/cli/antigravityBridge.ts'), 'utf8');
    assert.ok(src.includes('fs.statSync(cwd).isDirectory()'));
  });

  it('CDK-R20-03: build-flutter-local.mjs handles --project=/--target=, rejects missing flag values, and adds commandExists timeout', () => {
    const scriptPath = path.join(ROOT, 'scripts/build-flutter-local.mjs');
    const src = fs.readFileSync(scriptPath, 'utf8');
    assert.ok(src.includes("arg.startsWith('--project=')"));
    assert.ok(src.includes("arg.startsWith('--target=')"));
    assert.ok(src.includes('timeout: 10000'));

    let failed = false;
    try {
      execFileSync(process.execPath, [scriptPath, '--target', '--check-only'], { stdio: 'pipe' });
    } catch (err) {
      failed = err.status !== 0;
    }
    assert.equal(failed, true, '--target followed by another flag must fail cleanly');
  });

  it('CDK-R20-04: electron-signing-config rejects non-HTTPS, credentialed, and control-char CODOCK_AUTO_UPDATE_URL values', () => {
    const signingConfig = require(path.join(ROOT, 'scripts/electron-signing-config.cjs'));
    const badUrls = [
      'http://updates.example.com/codock',
      'https://user:pass@updates.example.com/codock',
      'https://updates.example.com/codock\r\nX-Test: 1',
      'not-a-url',
    ];
    for (const url of badUrls) {
      const state = signingConfig.resolveSigningAndUpdateState({
        CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
        CODOCK_AUTO_UPDATE_URL: url,
      });
      assert.equal(state.updater.publishConfig, null, `must reject unsafe URL: ${url}`);
      assert.ok(state.warnings.some((w) => w.includes('https://')));
    }
    const okState = signingConfig.resolveSigningAndUpdateState({
      CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
      CODOCK_AUTO_UPDATE_URL: 'https://updates.example.com/codock',
    });
    assert.deepEqual(okState.updater.publishConfig, [
      { provider: 'generic', url: 'https://updates.example.com/codock' },
    ]);
  });

  it('CDK-R20-05: electron/updater.ts sanitizes CODOCK_AUTO_UPDATE_CHANNEL against control/invalid characters', () => {
    const updater = require(path.join(ROOT, 'dist-electron/electron/updater.js'));
    const bad = updater.resolveUpdaterConfig({ CODOCK_AUTO_UPDATE_CHANNEL: 'beta\n[forged]' }, false);
    assert.equal(bad.channel, 'latest');
    const badSpaces = updater.resolveUpdaterConfig({ CODOCK_AUTO_UPDATE_CHANNEL: 'canary alpha' }, false);
    assert.equal(badSpaces.channel, 'latest');
    const good = updater.resolveUpdaterConfig({ CODOCK_AUTO_UPDATE_CHANNEL: 'beta-1.0_rc' }, false);
    assert.equal(good.channel, 'beta-1.0_rc');
  });

  it('CDK-R20-06: exportSafety.resolveCollisionSafePath rejects Windows-invalid filename chars in extension', () => {
    const { resolveCollisionSafePath } = require(path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js'));
    for (const badExt of ['.zip:stream', '.bdm*', '.zip?', '.zip"', '.zip<', '.zip>', '.zip|', '.zip\n']) {
      assert.throws(
        () => resolveCollisionSafePath(ROOT, 'demo-app', badExt),
        (err) => err?.code === 'UNSAFE_PATH',
        `must reject extension ${JSON.stringify(badExt)}`
      );
    }
  });

  it('CDK-R20-07: electron/mcp/mcpServer.ts validates standalone CLI --port', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/mcp/mcpServer.ts'), 'utf8');
    assert.ok(src.includes('!Number.isInteger(port) || port < 1 || port > 65535'));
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

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8').replace(/\r\n/g, '\n');

const {
  extractAllowedArchiveExt,
  isSafeExternalHttpUrl,
} = require('../dist-electron/electron/securityGuards.js');
const {
  resolveCollisionSafePath,
} = require('../dist-electron/electron/exporters/exportSafety.js');

describe('CDK-R5-01 (P2): Archive extension allowlist in export:saveArchive & will-download', () => {
  it('allows only .zip, .bdm, .web.BDM, .flutter.BDM (case-insensitive) and rejects executables', () => {
    assert.deepEqual(extractAllowedArchiveExt('my-app-web-deploy.zip'), {
      baseRaw: 'my-app-web-deploy',
      ext: '.zip',
    });
    assert.deepEqual(extractAllowedArchiveExt('my.app.web.BDM'), {
      baseRaw: 'my.app',
      ext: '.web.BDM',
    });
    assert.deepEqual(extractAllowedArchiveExt('class-timer.flutter.BDM'), {
      baseRaw: 'class-timer',
      ext: '.flutter.BDM',
    });
    assert.deepEqual(extractAllowedArchiveExt('my.app.zip'), {
      baseRaw: 'my.app',
      ext: '.zip',
    });
    for (const bad of [
      'payload.exe',
      'run.bat',
      'script.ps1',
      'drop.msi',
      'shortcut.lnk',
      'app.com.bat',
      'no-extension',
      '',
    ]) {
      assert.equal(extractAllowedArchiveExt(bad), null, `must reject ${bad}`);
    }
  });

  it('wires extractAllowedArchiveExt strictly inside export:saveArchive in main.ts', () => {
    assert.match(mainSrc, /const allowedExt = extractAllowedArchiveExt\(filename\);/);
    assert.match(mainSrc, /허용되지 않은 아카이브 확장자입니다/);
  });
});

describe('CDK-R5-02 (P2): mainWindow sandbox: true & safe external HTTP URL check', () => {
  it('enables sandbox: true on mainWindow and uses isSafeExternalHttpUrl for shell.openExternal', () => {
    const createMainMatch = mainSrc.match(/function createMainWindow\(\): void \{([\s\S]*?)\n\}/);
    assert.ok(createMainMatch, 'createMainWindow must exist');
    const body = createMainMatch[1];
    assert.match(body, /sandbox:\s*true/);
    assert.match(body, /isSafeExternalHttpUrl\(url\)/);
  });

  it('accepts normal http/https URLs and rejects userinfo, non-http schemes, and control chars', () => {
    assert.equal(isSafeExternalHttpUrl('https://github.com/hiJiwho/Codock'), true);
    assert.equal(isSafeExternalHttpUrl('http://example.com/docs'), true);
    assert.equal(isSafeExternalHttpUrl('https://user:pass@example.com/'), false);
    assert.equal(isSafeExternalHttpUrl('file:///etc/passwd'), false);
    assert.equal(isSafeExternalHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalHttpUrl('https://example.com/\r\ninjected'), false);
    assert.equal(isSafeExternalHttpUrl(''), false);
  });
});

describe('CDK-R5-03 & CDK-R5-04 (P3): IPC bounds & backslash/NUL extension guard', () => {
  it('validates cli:sendInput size cap, cli:kill/export:cancel types, and export:saveArchive outDir type', () => {
    assert.match(mainSrc, /if \(typeof requestId !== 'string' \|\| !requestId\.trim\(\)\) return false;/);
    assert.match(mainSrc, /if \(typeof input !== 'string' \|\| input\.length > 65536\)/);
    assert.match(mainSrc, /const safeOutDir = typeof outDir === 'string' && outDir\.trim\(\)/);
  });

  it('rejects backslash and NUL bytes in resolveCollisionSafePath extension', () => {
    assert.throws(
      () => resolveCollisionSafePath(process.cwd(), 'test', '\\evil.zip'),
      (err) => err && err.code === 'UNSAFE_PATH'
    );
    assert.throws(
      () => resolveCollisionSafePath(process.cwd(), 'test', '.zip\0.exe'),
      (err) => err && err.code === 'UNSAFE_PATH'
    );
  });
});

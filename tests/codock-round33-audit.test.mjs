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

describe('Codock Round 33 flutterBdmExporter, exportSafety & PreviewPane regressions', () => {
  it('CDK-R33-01: findBuiltinEvcCompilerDir and findFlutterExecutable skip NUL-byte paths', () => {
    const { findBuiltinEvcCompilerDir, findFlutterExecutable } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'),
    );
    const seen = [];
    const deps = {
      existsSync: (p) => {
        seen.push(p);
        return false;
      },
      statSync: () => ({ isFile: () => false, isDirectory: () => false }),
    };

    findBuiltinEvcCompilerDir({
      resourcesPath: '/bad\0resources',
      cwd: os.tmpdir(),
      deps,
    });
    findFlutterExecutable({
      flutterRoot: '/bad\0flutter',
      pathEnv: `/bad\0bin${path.delimiter}/ok/bin`,
      homeDir: os.tmpdir(),
      deps,
    });
    assert.ok(seen.length > 0);
    assert.ok(seen.every((p) => !p.includes('\0')), 'no candidate path should contain NUL byte');
  });

  it('CDK-R33-02: exportFlutterBdm rejects non-file or empty module.evc with EVC_MISSING', () => {
    const src = readTextLf('electron/exporters/flutterBdmExporter.ts');
    assert.ok(src.includes('!safeExists(fs.existsSync, outEvc) || !safeIsFile(fs.statSync, outEvc)'));
    assert.ok(src.includes('if (evcBytes.length === 0)'));
    assert.ok(src.includes("errorCode: 'EVC_MISSING'"));
  });

  it('CDK-R33-03: resolveCollisionSafePath rejects non-string, blank, and NUL-byte dir with UNSAFE_PATH', () => {
    const { resolveCollisionSafePath } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js'),
    );
    for (const badDir of [null, undefined, 123, '', '   ', '/tmp/bad\0dir']) {
      assert.throws(
        () => resolveCollisionSafePath(badDir, 'app', '.web.BDM'),
        (err) => err && err.code === 'UNSAFE_PATH',
      );
    }
  });

  it('CDK-R33-04: PreviewPane safely coerces postMessage log fields and resets autoScrollLogsRef on clear', () => {
    const src = readTextLf('src/panels/PreviewPane.tsx');
    assert.ok(src.includes('const safeText = (raw: unknown, fallback = \'\'): string => {'));
    assert.ok(src.includes("safeText(ev.data.level, 'info')"));
    assert.ok(src.includes("safeText(ev.data.source, kind === 'toast' ? 'toast' : 'runtime').slice(0, 80)"));
    assert.ok(src.includes("safeText(ev.data.msg, '').slice(0, 2000)"));

    const clearIdx = src.indexOf('data-testid="codock-log-clear"');
    assert.ok(clearIdx > -1);
    assert.ok(src.slice(clearIdx, clearIdx + 180).includes('autoScrollLogsRef.current = true;'));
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

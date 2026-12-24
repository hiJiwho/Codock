import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  sanitizeExportFilename,
  resolveCollisionSafePath,
  assertWithinBundleSizeLimit,
  classifyExportFsError,
} = require('../dist-electron/electron/exporters/exportSafety.js');

test('sanitizeExportFilename strips trailing dots/hyphens after 80-char truncation', () => {
  const longWithTrailingDotAt80 = `${'a'.repeat(79)}.extra`;
  const result = sanitizeExportFilename(longWithTrailingDotAt80);
  assert.equal(result.length, 79);
  assert.ok(!result.endsWith('.'), `should not end with dot: ${result}`);
  assert.ok(!result.endsWith('-'), `should not end with hyphen: ${result}`);
});

test('resolveCollisionSafePath rejects path traversal in ext and works safely across directories', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-export-safety-'));
  try {
    assert.throws(
      () => resolveCollisionSafePath(tmpDir, 'demo', '/../evil.zip'),
      (err) => err && err.code === 'UNSAFE_PATH',
    );
    assert.throws(
      () => resolveCollisionSafePath(tmpDir, 'demo', '\\..\\evil.zip'),
      (err) => err && err.code === 'UNSAFE_PATH',
    );

    const first = resolveCollisionSafePath(tmpDir, 'demo', '.web.BDM', { avoidCollision: true });
    assert.equal(first.renamed, false);
    assert.equal(path.dirname(first.filePath), tmpDir);
    fs.writeFileSync(first.filePath, 'ok');

    const second = resolveCollisionSafePath(tmpDir, 'demo', '.web.BDM', { avoidCollision: true });
    assert.equal(second.renamed, true);
    assert.ok(second.filePath.endsWith('demo-2.web.BDM'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('assertWithinBundleSizeLimit rejects NaN, negative, and Infinity byte counts', () => {
  assert.doesNotThrow(() => assertWithinBundleSizeLimit(0, 1024));
  assert.doesNotThrow(() => assertWithinBundleSizeLimit(1024, 1024));
  for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(
      () => assertWithinBundleSizeLimit(bad, 1024),
      (err) => err && err.code === 'BUNDLE_TOO_LARGE',
    );
  }
});

test('classifyExportFsError returns actionable Korean messages for EBUSY and EMFILE/ENFILE', () => {
  const busy = classifyExportFsError(Object.assign(new Error('busy'), { code: 'EBUSY' }));
  assert.equal(busy.code, 'EBUSY');
  assert.equal(busy.canceled, false);
  assert.match(busy.message, /사용 중/);

  const emfile = classifyExportFsError(Object.assign(new Error('too many'), { code: 'EMFILE' }));
  assert.equal(emfile.code, 'EMFILE');
  assert.match(emfile.message, /열린 파일/);
});

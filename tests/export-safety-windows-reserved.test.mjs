import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeExportFilename } from '../dist-electron/electron/exporters/exportSafety.js';

test('sanitizeExportFilename rejects Windows reserved device names with or without extensions', () => {
  const reservedCases = [
    'CON',
    'con',
    'PRN',
    'aux',
    'NUL',
    'COM1',
    'lpt9',
    'CON.app',
    'nul.web',
    'COM1.v2',
    'LPT1.test',
    'prn.tar.gz',
    'aux.bdm',
  ];

  for (const input of reservedCases) {
    assert.equal(
      sanitizeExportFilename(input),
      'codock-app',
      `expected "${input}" to fall back safely`,
    );
  }

  // Leading dots stripped into a reserved name still gets hashed fallback, never a reserved device name
  const dottedReserved = sanitizeExportFilename('...CON.app');
  assert.match(dottedReserved, /^codock-app-[0-9a-f]{8}$/);
});

test('sanitizeExportFilename preserves valid filenames that merely start with reserved prefixes', () => {
  assert.equal(sanitizeExportFilename('console-app'), 'console-app');
  assert.equal(sanitizeExportFilename('aux-helper'), 'aux-helper');
  assert.equal(sanitizeExportFilename('my-com10'), 'my-com10');
  assert.equal(sanitizeExportFilename('com10.app'), 'com10.app');
  assert.equal(sanitizeExportFilename('nullify.web'), 'nullify.web');
});

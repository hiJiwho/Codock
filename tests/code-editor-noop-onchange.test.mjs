import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeLineEndings } = require('../dist-electron/src/logic/tsDivergenceGuard.js');

const ROOT = process.cwd();
const CODE_EDITOR_SRC = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');

describe('CodeEditor no-op / EOL-only onChange guard for dart, html, and css tabs', () => {
  it('guards dart, html, and css branches in handleChange against no-op or CRLF-only edits', () => {
    const start = CODE_EDITOR_SRC.indexOf('const handleChange = (val: string | undefined) => {');
    assert.ok(start > -1, 'handleChange must exist in CodeEditor.tsx');
    const slice = CODE_EDITOR_SRC.slice(start, start + 700);

    assert.ok(
      slice.includes('if (normalizeLineEndings(next) === normalizeLineEndings(tsCode)) return;'),
      'typescript no-op guard must remain intact'
    );
    const valueGuardCount = (
      slice.match(/if \(normalizeLineEndings\(next\) === normalizeLineEndings\(value\)\) return;/g) || []
    ).length;
    assert.equal(
      valueGuardCount,
      3,
      'dart, html, and css branches must all guard against no-op / CRLF-only onChange so auto-generated preview code is not frozen into custom overrides'
    );
  });

  it('treats CRLF-converted auto-generated HTML/CSS/Dart as identical to LF value', () => {
    const autoHtmlLf = '<div class="page">\n  <h1>Hello</h1>\n</div>\n';
    const monacoCrlf = '<div class="page">\r\n  <h1>Hello</h1>\r\n</div>\r\n';
    assert.equal(normalizeLineEndings(monacoCrlf) === normalizeLineEndings(autoHtmlLf), true);
    assert.equal(
      normalizeLineEndings('<div class="page">\r\n  <h1>Edited</h1>\r\n</div>\r\n') ===
        normalizeLineEndings(autoHtmlLf),
      false
    );
  });
});

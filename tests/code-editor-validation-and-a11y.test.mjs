import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const codeEditorSrc = fs.readFileSync(path.resolve('src/editor/CodeEditor.tsx'), 'utf8');

test('CodeEditor isValidUiJsonObject requires a plain ROOT object node', () => {
  assert.match(
    codeEditorSrc,
    /export function isValidUiJsonObject\(raw: string\): boolean[\s\S]*?parsed\.ROOT\s*&&[\s\S]*?typeof parsed\.ROOT === 'object'[\s\S]*?!Array\.isArray\(parsed\.ROOT\)/,
    'isValidUiJsonObject must verify parsed.ROOT is a non-array object'
  );
  assert.match(
    codeEditorSrc,
    /ROOT 노드가 없습니다/,
    'ui.json validation error message should mention missing ROOT node'
  );
});

test('CodeEditor tabs and editor stage implement WAI-ARIA tab/tabpanel linkage', () => {
  for (const tabId of ['code-tab-typescript', 'code-tab-dart', 'code-tab-html', 'code-tab-css', 'code-tab-json']) {
    assert.ok(
      codeEditorSrc.includes(`id="${tabId}"`),
      `Expected tab button id="${tabId}"`
    );
  }
  const controlsMatches = codeEditorSrc.match(/aria-controls="codock-code-editor-panel"/g) ?? [];
  assert.equal(controlsMatches.length, 5, 'All 5 code tabs should set aria-controls="codock-code-editor-panel"');
  assert.match(
    codeEditorSrc,
    /id="codock-code-editor-panel"[\s\S]*?role="tabpanel"[\s\S]*?aria-labelledby=\{`code-tab-\$\{lang\}`\}/,
    'Editor stage should declare role="tabpanel" linked to the active tab'
  );
});

test('CodeEditor compIds pills use collision-safe React keys and accessible labels', () => {
  assert.match(
    codeEditorSrc,
    /compIds\.map\(\(c, idx\) => \([\s\S]*?key=\{`\$\{c\.compId\}-\$\{idx\}`\}[\s\S]*?aria-label=\{`\$\{c\.compId\} ID 복사`\}/,
    'compIds buttons should avoid duplicate key warnings and expose aria-label'
  );
});

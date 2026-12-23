import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function loadTsModule(relPath) {
  const fullPath = path.resolve(relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, () => {
    throw new Error('unexpected require');
  }, mod);
  return mod.exports;
}

const { extractCompIdsFromUiJson, STARTER_WIDGET_UI_JSON } = loadTsModule('src/utils/uiTreeUtils.ts');

test('extractCompIdsFromUiJson returns empty array for empty, invalid, or non-object JSON', () => {
  assert.deepEqual(extractCompIdsFromUiJson(''), []);
  assert.deepEqual(extractCompIdsFromUiJson(null), []);
  assert.deepEqual(extractCompIdsFromUiJson(123), []);
  assert.deepEqual(extractCompIdsFromUiJson('{bad json'), []);
  assert.deepEqual(extractCompIdsFromUiJson('[]'), []);
  assert.deepEqual(extractCompIdsFromUiJson('"str"'), []);
  assert.deepEqual(extractCompIdsFromUiJson('null'), []);
});

test('extractCompIdsFromUiJson deduplicates trimmed compIds and skips invalid/empty entries', () => {
  const json = JSON.stringify({
    nullNode: null,
    noId: { type: 'CodockText', props: { text: 'no id' } },
    blankId: { type: 'CodockText', props: { compId: '   ', text: 'blank' } },
    first: { type: { resolvedName: 'CodockButton' }, props: { compId: ' btn_1 ', label: '저장' } },
    dup: { type: { resolvedName: 'CodockButton' }, props: { compId: 'btn_1', label: '중복' } },
  });
  assert.deepEqual(extractCompIdsFromUiJson(json), [
    { compId: 'btn_1', type: 'CodockButton', label: '저장' },
  ]);
});

test('extractCompIdsFromUiJson trims whitespace-only label/title/text and falls back to compId', () => {
  const json = JSON.stringify({
    n1: { type: 'CardBox', props: { compId: 'card_1', label: '   ', title: '  카드 제목  ', text: '본문' } },
    n2: { type: { resolvedName: '' }, displayName: 'FallbackView', props: { compId: 'view_1', label: '', title: '  ', text: '   ' } },
    n3: { type: {}, props: { compId: 'long_1', text: 'abcdefghijklmnopqrstuvwxyz123456' } },
  });
  assert.deepEqual(extractCompIdsFromUiJson(json), [
    { compId: 'card_1', type: 'CardBox', label: '카드 제목' },
    { compId: 'view_1', type: 'FallbackView', label: 'view_1' },
    { compId: 'long_1', type: 'Component', label: 'abcdefghijklmnopqrstuvwx' },
  ]);
});

test('STARTER_WIDGET_UI_JSON parses cleanly and exposes expected starter compIds', () => {
  const entries = extractCompIdsFromUiJson(STARTER_WIDGET_UI_JSON);
  assert.deepEqual(
    entries.map((e) => e.compId),
    ['widget_card', 'widget_status', 'widget_open_btn']
  );
  for (const entry of entries) {
    assert.ok(entry.label.trim().length > 0);
  }
});

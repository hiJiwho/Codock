import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const craftCanvasSrc = fs.readFileSync(path.resolve('src/builder/CraftCanvas.tsx'), 'utf8');

test('CraftCanvas component palette quickAdd keyboard handler guards Korean IME composition', () => {
  assert.match(
    craftCanvasSrc,
    /onKeyDown=\{\(e\) => \{\s*if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;\s*if \(e\.key === 'Enter' \|\| e\.key === ' '\) \{\s*e\.preventDefault\(\);\s*quickAdd\(def\);/,
    'palette quickAdd onKeyDown should ignore IME composition events'
  );
});

test('CraftCanvas layer delete button exposes layer-specific accessible aria-label and title', () => {
  assert.match(
    craftCanvasSrc,
    /title=\{`\$\{layer\.name\} 레이어 삭제`\}\s*aria-label="레이어 삭제"/,
    'layer delete button should identify which layer will be deleted for screen readers'
  );
});

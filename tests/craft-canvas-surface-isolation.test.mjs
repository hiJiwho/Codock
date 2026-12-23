import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/builder/CraftCanvas.tsx'),
  'utf8'
);

test('CraftCanvas resets lastEmittedRef on main/widget surface switch and never routes widget edits to onChangeUiJson', () => {
  assert.match(
    source,
    /const prevSurfaceRef = useRef<'main' \| 'widget'>\(activeSurface\);\s*if \(prevSurfaceRef\.current !== activeSurface\) \{\s*prevSurfaceRef\.current = activeSurface;\s*lastEmittedRef\.current = activeJson;\s*\}/
  );

  const editorIdx = source.indexOf('onNodesChange={(query) => {');
  assert.ok(editorIdx >= 0);
  const editorBlock = source.slice(editorIdx, editorIdx + 420);
  assert.match(editorBlock, /if\s*\(activeSurface === 'widget'\)\s*\{\s*onChangeWidgetUiJson\?\.\(serialized\);\s*\}\s*else\s*\{\s*onChangeUiJson\(serialized\);\s*\}/);
});

test('CraftCanvas KeyboardShortcutsBridge ignores IME keyCode 229 composition events', () => {
  const kbIdx = source.indexOf('const KeyboardShortcutsBridge: React.FC = () => {');
  assert.ok(kbIdx >= 0);
  const kbHead = source.slice(kbIdx, kbIdx + 360);
  assert.match(kbHead, /if\s*\(e\.isComposing \|\| e\.keyCode === 229\)\s*return;/);
});

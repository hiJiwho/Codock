import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.resolve(process.cwd(), 'src/builder/CraftCanvas.tsx'),
  'utf8',
);

test('CraftCanvas layer tree implements WAI-ARIA roving tabindex and ArrowUp/ArrowDown/Home/End focus navigation', () => {
  assert.match(
    src,
    /const\s+layerRowRefs\s*=\s*useRef<Record<string,\s*HTMLDivElement\s*\|\s*null>>\(\{\}\)/,
    'PaletteAndLayers must store DOM refs for layer treeitem rows',
  );
  assert.match(
    src,
    /const\s+rovingLayerId\s*=[\s\S]*layerTree\.some\([\s\S]*layerTree\[0\]\?\.id/,
    'rovingLayerId must fall back to the first visible layer when nothing is selected',
  );
  assert.match(
    src,
    /role="treeitem"\s+tabIndex=\{isRovingFocusTarget\s*\?\s*0\s*:\s*-1\}/,
    'treeitem rows must use roving tabindex (0 for active target, -1 for others)',
  );
  assert.match(
    src,
    /e\.key\s*===\s*'ArrowDown'[\s\S]*focusLayerAt\(layerIdx\s*\+\s*1\)/,
    'ArrowDown must move selection and focus to the next visible layer row',
  );
  assert.match(
    src,
    /e\.key\s*===\s*'ArrowUp'[\s\S]*focusLayerAt\(layerIdx\s*-\s*1\)/,
    'ArrowUp must move selection and focus to the previous visible layer row',
  );
  assert.match(
    src,
    /e\.key\s*===\s*'Home'[\s\S]*focusLayerAt\(0\)[\s\S]*e\.key\s*===\s*'End'[\s\S]*focusLayerAt\(layerTree\.length\s*-\s*1\)/,
    'Home and End must move selection and focus to first and last visible layer rows',
  );
  assert.match(
    src,
    /layerRowRefs\.current\[target\.id\]\?\.focus\(\)/,
    'focusLayerAt must move DOM focus to the newly selected treeitem',
  );
});

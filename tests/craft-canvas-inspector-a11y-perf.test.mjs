import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');

test('Inspector updateProp throttles Craft.js history entries to avoid per-keystroke undo flooding', () => {
  assert.match(src, /const INSPECTOR_HISTORY_THROTTLE_MS\s*=\s*\d+;/);
  assert.match(
    src,
    /actions\.history\.throttle\(INSPECTOR_HISTORY_THROTTLE_MS\)\.setProp\(selected\.id,/,
    'updateProp must route through actions.history.throttle(...).setProp'
  );
});

test('PaletteAndLayers tablist implements WAI-ARIA roving tabindex, keyboard navigation, IME guard, and tabpanel linkage', () => {
  assert.match(src, /const LEFT_PANEL_TABS\s*=\s*\['layers',\s*'palette',\s*'assets'\]\s*as const;/);
  assert.match(src, /onKeyDown=\{handleTabListKeyDown\}/);
  assert.match(src, /e\.nativeEvent\.isComposing \|\| e\.keyCode === 229/);
  assert.match(src, /e\.key === 'ArrowRight'[\s\S]*e\.key === 'ArrowLeft'[\s\S]*e\.key === 'Home'[\s\S]*e\.key === 'End'/);
  assert.match(src, /tabRefs\.current\[nextIndex\]\?\.focus\(\)/);
  assert.match(src, /tabIndex=\{tab === 'layers' \? 0 : -1\}/);
  assert.match(src, /tabIndex=\{tab === 'palette' \? 0 : -1\}/);
  assert.match(src, /tabIndex=\{tab === 'assets' \? 0 : -1\}/);
  assert.match(src, /aria-controls="fb-left-tabpanel"/);
  assert.match(src, /id="fb-left-tabpanel"[\s\S]*role="tabpanel"[\s\S]*aria-labelledby=\{`fb-left-tab-\$\{tab\}`\}/);
});

test('Layer tree uses WAI-ARIA role="treeitem", aria-expanded, and ArrowLeft/ArrowRight expand/collapse', () => {
  const treeBlockStart = src.indexOf('role="tree"');
  assert.ok(treeBlockStart !== -1, 'role="tree" must exist');
  const treeBlock = src.slice(treeBlockStart, treeBlockStart + 1800);
  assert.match(treeBlock, /role="treeitem"/);
  assert.doesNotMatch(treeBlock, /<div[\s\S]{0,120}role="button"/);
  assert.match(treeBlock, /aria-expanded=\{layer\.hasChildren \? !isCollapsed : undefined\}/);
  assert.match(treeBlock, /e\.key === 'ArrowRight' && layer\.hasChildren && isCollapsed/);
  assert.match(treeBlock, /e\.key === 'ArrowLeft' && layer\.hasChildren && !isCollapsed/);
});

test('CanvasSelectionOverlay coalesces resize events via rAF and bails out of redundant setBox updates', () => {
  assert.match(src, /const isSameOverlayBox = \(a: OverlayBox \| null, b: OverlayBox \| null\): boolean =>/);
  assert.match(src, /setBox\(\(prev\) => \(isSameOverlayBox\(prev, nextBox\) \? prev : nextBox\)\)/);
  assert.match(src, /const scheduleCompute = \(\) => \{\s*if \(rafId\) return;\s*rafId = window\.requestAnimationFrame/);
  assert.match(src, /window\.addEventListener\('resize', scheduleCompute\)/);
  assert.match(src, /window\.removeEventListener\('resize', scheduleCompute\)/);
  assert.match(src, /if \(rafId\) window\.cancelAnimationFrame\(rafId\)/);
});

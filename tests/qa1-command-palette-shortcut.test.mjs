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

const shortcuts = loadTsModule('src/utils/shortcutLabels.ts');
const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');

test('isMacPlatform detects macOS vs Windows/Linux cleanly', () => {
  assert.equal(shortcuts.isMacPlatform('MacIntel', ''), true);
  assert.equal(shortcuts.isMacPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), false);
  assert.equal(shortcuts.isMacPlatform('Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)'), false);
});

test('shortcut label helpers show Ctrl+Shift+P on Windows/Linux and ⌘K on macOS', () => {
  assert.equal(shortcuts.getCommandPaletteShortcutLabel(true), '⌘K');
  assert.equal(shortcuts.getCommandPaletteShortcutLabel(false), 'Ctrl+Shift+P');
  assert.equal(shortcuts.getCommandPaletteShortcutTooltip(true), '⌘K / ⌘⇧P');
  assert.equal(shortcuts.getCommandPaletteShortcutTooltip(false), 'Ctrl+Shift+P / Ctrl+K');
  assert.equal(shortcuts.formatModShortcut('1~4', true), '⌘1~4');
  assert.equal(shortcuts.formatModShortcut('1~4', false), 'Ctrl+1~4');
});

test('isCommandPaletteShortcut matches Ctrl+K, Cmd+K, Ctrl+Shift+P, and Cmd+Shift+P', () => {
  assert.equal(shortcuts.isCommandPaletteShortcut({ key: 'k', ctrlKey: true }), true);
  assert.equal(shortcuts.isCommandPaletteShortcut({ key: 'K', metaKey: true }), true);
  assert.equal(shortcuts.isCommandPaletteShortcut({ key: 'P', ctrlKey: true, shiftKey: true }), true);
  assert.equal(shortcuts.isCommandPaletteShortcut({ key: 'p', metaKey: true, shiftKey: true }), true);
  assert.equal(shortcuts.isCommandPaletteShortcut({ key: 'p', ctrlKey: true, shiftKey: false }), false);
  assert.equal(shortcuts.isCommandPaletteShortcut({ key: 'k', ctrlKey: true, altKey: true }), false);
});

test('App.tsx wires capture-phase keydown, isCommandPaletteShortcut, platform labels, and palette input id/name', () => {
  assert.match(appSource, /if \(isCommandPaletteShortcut\(e\)\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/);
  assert.match(appSource, /window\.addEventListener\('keydown', onKeyDown, true\)/);
  assert.match(appSource, /getCommandPaletteShortcutLabel\(isMac\)/);
  assert.match(appSource, /getCommandPaletteShortcutTooltip\(isMac\)/);
  assert.match(appSource, /id="ide-palette-search"\s+name="paletteSearch"/);
});

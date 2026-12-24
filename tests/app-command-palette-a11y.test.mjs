import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
const cssSrc = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf8');

test('Command Palette implements WAI-ARIA combobox/listbox/option semantics and active descendant', () => {
  assert.match(appSrc, /id="ide-palette-search"[\s\S]*?role="combobox"/);
  assert.match(appSrc, /aria-controls="ide-palette-listbox"/);
  assert.match(appSrc, /aria-activedescendant=\{activeOptionId\}/);
  assert.match(appSrc, /id="ide-palette-listbox"[\s\S]*?role="listbox"/);
  assert.match(appSrc, /role="option"[\s\S]*?aria-selected=\{idx === clampedActiveIdx\}/);
  assert.match(appSrc, /className="ide-palette-empty" role="status"/);
});

test('Command Palette supports ArrowDown/ArrowUp/Home/End/Enter navigation with Korean IME guard', () => {
  assert.match(appSrc, /const \[paletteActiveIndex, setPaletteActiveIndex\] = useState\(0\)/);
  assert.match(
    appSrc,
    /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;[\s\S]*?e\.key === 'ArrowDown'[\s\S]*?e\.key === 'ArrowUp'[\s\S]*?e\.key === 'Home'[\s\S]*?e\.key === 'End'[\s\S]*?e\.key === 'Enter'/,
  );
  assert.match(cssSrc, /\.ide-palette-item:hover,\s*\.ide-palette-item\.active/);
});

test('Command Palette uses platform-aware formatModShortcut instead of hardcoded macOS symbols', () => {
  const paletteSectionStart = appSrc.indexOf('const filteredPaletteCommands = [');
  const paletteSectionEnd = appSrc.indexOf('.filter((cmd) =>', paletteSectionStart);
  assert.ok(paletteSectionStart > 0 && paletteSectionEnd > paletteSectionStart);
  const cmdBlock = appSrc.slice(paletteSectionStart, paletteSectionEnd);
  assert.doesNotMatch(cmdBlock, /shortcut:\s*'⌘/);
  assert.match(cmdBlock, /formatModShortcut\('1', isMac\)/);
  assert.match(cmdBlock, /formatModShortcut\('S', isMac\)/);
  assert.match(cmdBlock, /formatModShortcut\('E', isMac\)/);
  assert.match(cmdBlock, /formatModShortcut\('B', isMac\)/);
  assert.match(cmdBlock, /isMac \? '⇧F5' : 'Shift\+F5'/);
});

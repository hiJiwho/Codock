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

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  computePaletteScrollTop,
  syncPaletteScrollToActiveOption,
} = require('../dist-electron/src/utils/commandPaletteScroll.js');

test('Command Palette tracks scroll on End/Home/Arrow keyboard navigation without pointer jump', () => {
  assert.match(appSrc, /paletteListRef\s*=\s*useRef<HTMLDivElement>\(null\)/);
  assert.match(appSrc, /paletteNavSourceRef\s*=\s*useRef<'keyboard' \| 'pointer'>\('keyboard'\)/);
  assert.match(appSrc, /syncPaletteScrollToActiveOption\(listEl,\s*activeEl\)/);
  assert.match(appSrc, /ref=\{paletteListRef\}[\s\S]*?id="ide-palette-listbox"/);
  assert.match(appSrc, /e\.key === 'End'[\s\S]*?paletteNavSourceRef\.current = 'keyboard'[\s\S]*?setPaletteActiveIndex\(filteredPaletteCommands\.length - 1\)[\s\S]*?setPaletteScrollSeq/);
  assert.match(appSrc, /onMouseEnter=\{\(\) => \{\s*paletteNavSourceRef\.current = 'pointer';/);

  // Simulate pressing End when list (clientHeight 320, scrollHeight 580) is at scrollTop 0
  // and last option sits below the visible viewport (top 540, bottom 574 relative to list top 100)
  const listEl = {
    scrollTop: 0,
    scrollHeight: 580,
    clientHeight: 320,
    getBoundingClientRect: () => ({ top: 100, bottom: 420 }),
  };
  const lastOptionEl = {
    getBoundingClientRect: () => ({ top: 640, bottom: 674 }),
  };
  const endScrollTop = syncPaletteScrollToActiveOption(listEl, lastOptionEl);
  assert.equal(endScrollTop, 260, 'End key must scroll listbox to bottom so last option is visible');
  assert.equal(listEl.scrollTop, 260);

  // Simulate pressing Home from bottom (scrollTop 260) when first option is above viewport
  const firstOptionEl = {
    getBoundingClientRect: () => ({ top: -154, bottom: -120 }),
  };
  const homeScrollTop = syncPaletteScrollToActiveOption(listEl, firstOptionEl);
  assert.equal(homeScrollTop, 0, 'Home key must scroll listbox back to top');
  assert.equal(listEl.scrollTop, 0);

  // Option already fully visible inside viewport should not change scrollTop
  const midScroll = computePaletteScrollTop({
    listTop: 100,
    listBottom: 420,
    listScrollTop: 80,
    listScrollHeight: 580,
    listClientHeight: 320,
    itemTop: 200,
    itemBottom: 236,
  });
  assert.equal(midScroll, 80);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');

test('App.tsx notify clears previous toast timer and cleans up on unmount', () => {
  assert.match(
    appSource,
    /const toastTimerRef = useRef<number \| null>\(null\);/,
    'toastTimerRef must be declared to track the active toast timer'
  );
  assert.match(
    appSource,
    /if \(toastTimerRef\.current !== null\) \{\s*window\.clearTimeout\(toastTimerRef\.current\);\s*\}/,
    'notify must clear any pending toast timer before scheduling a new one'
  );
  assert.match(
    appSource,
    /useEffect\(\(\) => \{\s*return \(\) => \{\s*if \(toastTimerRef\.current !== null\) \{\s*window\.clearTimeout\(toastTimerRef\.current\);\s*toastTimerRef\.current = null;\s*\}\s*\};\s*\}, \[\]\);/,
    'App must clear pending toast timer on unmount'
  );
});

test('App.tsx global IDE keyboard shortcut listener guards IME composition', () => {
  assert.match(
    appSource,
    /\/\/ Global IDE keyboard shortcuts[\s\S]*?const onKeyDown = \(e: KeyboardEvent\) => \{\s*if \(e\.isComposing \|\| e\.keyCode === 229\) return;/,
    'Global shortcut onKeyDown must ignore IME composing events'
  );
});

test('App.tsx mode-tabs tablist guards IME and moves DOM focus to newly selected tab', () => {
  const modeTabsBlock = appSource.match(/className="mode-tabs"[\s\S]*?<button[\s\S]*?role="tab"/);
  assert.ok(modeTabsBlock, 'mode-tabs block must exist');
  const snippet = modeTabsBlock[0];
  assert.match(
    snippet,
    /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/,
    'mode-tabs keydown handler must ignore IME composing events'
  );
  assert.match(
    snippet,
    /e\.currentTarget\.querySelectorAll<HTMLButtonElement>\('\[role="tab"\]'\)\[nextIdx\]\?\.focus\(\);/,
    'mode-tabs arrow/Home/End navigation must move DOM focus to the selected tab'
  );
});

test('App.tsx ai-dock-tabs implements WAI-ARIA roving tabindex, arrow navigation, IME guard, and focus sync', () => {
  const aiTabsBlock = appSource.match(/className="ai-dock-tabs"[\s\S]*?Antigravity CLI[\s\S]*?<\/button>/);
  assert.ok(aiTabsBlock, 'ai-dock-tabs block must exist');
  const snippet = aiTabsBlock[0];
  assert.match(
    snippet,
    /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/,
    'ai-dock-tabs keydown handler must ignore IME composing events'
  );
  assert.match(
    snippet,
    /tabIndex=\{aiTab === 'mcp' \? 0 : -1\}/,
    'MCP tab must use roving tabindex'
  );
  assert.match(
    snippet,
    /tabIndex=\{aiTab === 'antigravity' \? 0 : -1\}/,
    'Antigravity tab must use roving tabindex'
  );
  assert.match(
    snippet,
    /e\.currentTarget\.querySelectorAll<HTMLButtonElement>\('\[role="tab"\]'\)\[nextIdx\]\?\.focus\(\);/,
    'ai-dock-tabs keyboard navigation must move DOM focus to the selected tab'
  );
});

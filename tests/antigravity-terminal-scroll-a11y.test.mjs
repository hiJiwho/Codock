import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const panelPath = path.resolve(process.cwd(), 'src/panels/AntigravityPanel.tsx');
const src = fs.readFileSync(panelPath, 'utf8');

test('AntigravityPanel uses container-scoped smart auto-scroll instead of scrollIntoView', () => {
  assert.doesNotMatch(
    src,
    /scrollIntoView\s*\(/,
    'AntigravityPanel must not call scrollIntoView, which hijacks ancestor scroll and user scroll-back',
  );
  assert.match(
    src,
    /const\s+terminalRef\s*=\s*useRef<HTMLDivElement\s*\|\s*null>\(null\)/,
    'AntigravityPanel must attach a ref directly to the terminal output container',
  );
  assert.match(
    src,
    /const\s+autoScrollRef\s*=\s*useRef\(true\)/,
    'AntigravityPanel must track whether the terminal is pinned to the bottom',
  );
  assert.match(
    src,
    /const\s+distanceFromBottom\s*=\s*el\.scrollHeight\s*-\s*el\.scrollTop\s*-\s*el\.clientHeight/,
    'handleTerminalScroll must pause auto-scroll when the user scrolls up past the bottom threshold',
  );
  assert.match(
    src,
    /if\s*\(!el\s*\|\|\s*!autoScrollRef\.current\)\s*return;[\s\S]*el\.scrollTo\(\{\s*top:\s*el\.scrollHeight,\s*behavior:\s*reduceMotion\s*\?\s*'auto'\s*:\s*'smooth'\s*\}\)/,
    'lines effect must only scroll the terminal container when autoScrollRef is true while respecting prefers-reduced-motion',
  );
  assert.match(
    src,
    /ref=\{terminalRef\}\s+onScroll=\{handleTerminalScroll\}/s,
    'terminal-output container must wire terminalRef and handleTerminalScroll',
  );
});

test('AntigravityPanel exposes launching state with disabled and aria-busy on launch buttons', () => {
  assert.match(
    src,
    /const\s+\[launching,\s*setLaunching\]\s*=\s*useState\(false\)/,
    'AntigravityPanel must track launching state for UI and screen reader feedback',
  );
  assert.match(
    src,
    /setLaunching\(true\)[\s\S]*finally\s*\{[\s\S]*if\s*\(isMountedRef\.current\)\s*setLaunching\(false\)/,
    'launch() must clear launching state in finally only when still mounted',
  );
  const busyButtons = src.match(/disabled=\{launching\}\s+aria-busy=\{launching\}/g) ?? [];
  assert.equal(
    busyButtons.length,
    3,
    'all 3 launch buttons (Antigravity CLI, Shell, Prompt) must set disabled={launching} and aria-busy={launching}',
  );
});

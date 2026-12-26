import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

const {
  createInitialPreviewState,
  commitCompiledPreview,
  getIframeMountProps,
  requestRestart,
  requestScenarioSwitch,
} = require('../dist-electron/src/panels/previewState.js');

const PREVIEW_SRC = fs.readFileSync(path.join(ROOT, 'src/panels/PreviewPane.tsx'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
const BLOCKLY_SRC = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
const CRAFT_SRC = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
const EDITOR_SRC = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');

describe('C-3: Split preview debounce, stable iframe key, React.memo & lazy Blockly mount', () => {
  it('keeps iframe key stable across docVersion updates (no remount on typing) while changing on scenario/restart', () => {
    let state = createInitialPreviewState('meal-ok');
    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 1, html: '<h1>v1</h1>' }, 1);
    const m1 = getIframeMountProps(state);
    assert.equal(m1.key, 'meal-ok:0');

    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 2, html: '<h1>v2</h1>' }, 2);
    const m2 = getIframeMountProps(state);
    assert.equal(m2.key, 'meal-ok:0', 'docVersion change must not alter iframe key');
    assert.equal(m2.srcDoc, '<h1>v2</h1>');

    state = requestRestart(state);
    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 3, html: '<h1>v3</h1>' }, 3);
    assert.equal(getIframeMountProps(state).key, 'meal-ok:1', 'restart must bump iframe key');

    state = requestScenarioSwitch(state, 'meal-empty');
    state = commitCompiledPreview(state, { scenario: 'meal-empty', docVersion: 4, html: '<h1>empty</h1>' }, 4);
    assert.equal(getIframeMountProps(state).key, 'meal-empty:1', 'scenario switch must change iframe key');
  });

  it('debounces PreviewPane live rebuilds with 350~500ms timeout and cancels pending timers on re-edit', () => {
    const match = PREVIEW_SRC.match(/PREVIEW_BUILD_DEBOUNCE_MS\s*=\s*(\d+)/);
    assert.ok(match, 'PREVIEW_BUILD_DEBOUNCE_MS constant must be defined');
    const ms = Number(match[1]);
    assert.ok(ms >= 350 && ms <= 500, `debounce must be 350~500ms, got ${ms}`);
    assert.ok(PREVIEW_SRC.includes('window.setTimeout('), 'PreviewPane must debounce buildLivePreviewHtml');
    assert.ok(PREVIEW_SRC.includes('window.clearTimeout(timerId)'), 'PreviewPane cleanup must clear pending debounce timer');
  });

  it('memoizes BlocklyWorkspace, CraftCanvas, CodeEditor, and PreviewPane and defers Blockly mount until first visit', () => {
    assert.ok(BLOCKLY_SRC.includes('React.memo('), 'BlocklyWorkspace must be wrapped in React.memo');
    assert.ok(CRAFT_SRC.includes('React.memo('), 'CraftCanvas must be wrapped in React.memo');
    assert.ok(EDITOR_SRC.includes('React.memo('), 'CodeEditor must be wrapped in React.memo');
    assert.ok(PREVIEW_SRC.includes('React.memo('), 'PreviewPane must be wrapped in React.memo');

    assert.ok(APP_SRC.includes('const [hasMountedBlocks, setHasMountedBlocks] = useState(false);'));
    assert.match(APP_SRC, /\{hasMountedBlocks && (?:mode !== 'split' && )?\(/, 'BlocklyWorkspace must defer mount until blocks tab is visited');
    assert.ok(APP_SRC.includes('const handleChangeTs = useCallback('));
    assert.ok(APP_SRC.includes('const handleSyncFromBlocks = useCallback('));
  });
});

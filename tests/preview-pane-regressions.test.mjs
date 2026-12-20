import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  createInitialPreviewState,
  requestScenarioSwitch,
  requestRestart,
  requestStop,
  commitCompiledPreview,
  getIframeMountProps,
} = require('../dist-electron/src/panels/previewState.js');

test('CDX-9 Defect 2: split-view initial entry does not mount iframe before srcDoc is ready', () => {
  const initial = createInitialPreviewState('meal-ok');
  const beforeReady = getIframeMountProps(initial);
  assert.equal(beforeReady.shouldMount, false);
  assert.equal(beforeReady.key, null);
  assert.equal(beforeReady.srcDoc, '');

  const afterReady = commitCompiledPreview(
    initial,
    { scenario: 'meal-ok', docVersion: 1, html: '<html><body>meal-ok</body></html>' },
    1
  );
  const mounted = getIframeMountProps(afterReady);
  assert.equal(mounted.shouldMount, true);
  assert.equal(mounted.srcDoc, '<html><body>meal-ok</body></html>');
  assert.equal(mounted.key, 'meal-ok:1:0');
});

test('CDX-9 Defect 1: scenario switch unmounts stale doc immediately and commits new doc atomically with fresh key', () => {
  let state = createInitialPreviewState('meal-ok');
  state = commitCompiledPreview(
    state,
    { scenario: 'meal-ok', docVersion: 1, html: '<html>meal-ok</html>' },
    1
  );
  const firstMount = getIframeMountProps(state);
  assert.equal(firstMount.shouldMount, true);
  assert.equal(firstMount.key, 'meal-ok:1:0');

  // Switch scenario: must NOT mount iframe with stale meal-ok HTML
  state = requestScenarioSwitch(state, 'meal-empty');
  const midSwitch = getIframeMountProps(state);
  assert.equal(midSwitch.shouldMount, false);
  assert.equal(midSwitch.srcDoc, '');
  assert.equal(midSwitch.key, null);

  // Commit compiled meal-empty document atomically
  state = commitCompiledPreview(
    state,
    { scenario: 'meal-empty', docVersion: 2, html: '<html>meal-empty</html>' },
    2
  );
  const secondMount = getIframeMountProps(state);
  assert.equal(secondMount.shouldMount, true);
  assert.equal(secondMount.srcDoc, '<html>meal-empty</html>');
  assert.equal(secondMount.key, 'meal-empty:2:0');
  assert.notEqual(secondMount.key, firstMount.key);
});

test('CDX-9 race guard: ignores out-of-order stale async compile results across rapid scenario switches', () => {
  let state = createInitialPreviewState('meal-ok');
  state = requestScenarioSwitch(state, 'meal-empty'); // active version 2
  state = requestScenarioSwitch(state, 'meal-error'); // active version 3

  // Late response from version 2 (meal-empty) arrives after version 3 (meal-error) was requested
  state = commitCompiledPreview(
    state,
    { scenario: 'meal-empty', docVersion: 2, html: '<html>stale-empty</html>' },
    3
  );
  assert.equal(getIframeMountProps(state).shouldMount, false);

  // Version 3 resolves
  state = commitCompiledPreview(
    state,
    { scenario: 'meal-error', docVersion: 3, html: '<html>fresh-error</html>' },
    3
  );
  assert.equal(getIframeMountProps(state).shouldMount, true);
  assert.equal(getIframeMountProps(state).srcDoc, '<html>fresh-error</html>');

  // Very late version 1 response arrives
  state = commitCompiledPreview(
    state,
    { scenario: 'meal-ok', docVersion: 1, html: '<html>ancient-ok</html>' },
    3
  );
  assert.equal(getIframeMountProps(state).srcDoc, '<html>fresh-error</html>');
  assert.equal(getIframeMountProps(state).key, 'meal-error:3:0');
});

test('CDX-9 lifecycle: stop cancels in-flight compile and restart bumps key cleanly', () => {
  let state = createInitialPreviewState('meal-ok');
  state = requestStop(state);
  state = commitCompiledPreview(
    state,
    { scenario: 'meal-ok', docVersion: 1, html: '<html>late-after-stop</html>' },
    1
  );
  assert.equal(state.stopped, true);
  assert.equal(getIframeMountProps(state).shouldMount, false);

  state = requestRestart(state);
  assert.equal(state.stopped, false);
  assert.equal(getIframeMountProps(state).shouldMount, false);

  state = commitCompiledPreview(
    state,
    { scenario: 'meal-ok', docVersion: 2, html: '<html>restarted</html>' },
    2
  );
  const mounted = getIframeMountProps(state);
  assert.equal(mounted.shouldMount, true);
  assert.equal(mounted.key, 'meal-ok:2:1');
});

test('PreviewPane.tsx wires atomic previewState, mount guard, and fail-closed message source check', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/panels/PreviewPane.tsx'), 'utf-8');
  assert.match(src, /getIframeMountProps\(previewState\)/);
  assert.match(src, /commitCompiledPreview\(/);
  assert.match(src, /shouldMount && iframeKey/);
  assert.match(src, /key=\{iframeKey\}/);
  assert.match(src, /srcDoc=\{srcDoc\}/);
  assert.match(src, /stoppedRef\.current \|\| !cw \|\| ev\.source !== cw/);
});

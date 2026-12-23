import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  commitCompiledPreview,
  createInitialPreviewState,
  getIframeMountProps,
  setPreviewPaused,
} = require('../dist-electron/src/panels/previewState.js');

describe('PreviewRuntimeState resets paused flag when committing a freshly remounted doc', () => {
  it('clears paused=true when a new docVersion commits and changes iframeKey', () => {
    let state = createInitialPreviewState('meal-ok');
    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 1, html: '<h1>v1</h1>' }, 1);
    const mount1 = getIframeMountProps(state);
    assert.equal(mount1.shouldMount, true);
    assert.equal(state.paused, false);

    // User pauses preview
    state = setPreviewPaused(state, true);
    assert.equal(state.paused, true);

    // User edits code -> new docVersion=2 compiles and remounts a fresh running iframe
    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 2, html: '<h1>v2</h1>' }, 2);
    const mount2 = getIframeMountProps(state);
    assert.equal(mount2.key, mount1.key, 'editing same scenario keeps iframe key stable without remount');
    assert.equal(mount2.srcDoc, '<h1>v2</h1>', 'new docVersion updates srcDoc');
    assert.equal(
      state.paused,
      false,
      'paused badge/state must reset to false when a fresh running iframe is mounted'
    );
  });

  it('keeps paused=true if a stale out-of-order compile commit is ignored', () => {
    let state = createInitialPreviewState('meal-ok');
    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 2, html: '<h1>v2</h1>' }, 2);
    state = setPreviewPaused(state, true);

    // Stale docVersion=1 arrives while activeDocVersion=2 -> ignored
    state = commitCompiledPreview(state, { scenario: 'meal-ok', docVersion: 1, html: '<h1>v1</h1>' }, 2);
    assert.equal(state.paused, true);
    assert.equal(state.committed?.docVersion, 2);
  });
});

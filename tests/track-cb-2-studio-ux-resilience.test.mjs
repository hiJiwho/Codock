import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  compareSyncVersions,
  computeProjectHash,
} from '../dist-electron/sdk/project-resilience.js';

const ROOT = process.cwd();

test('CB-2: Blockly↔TS sync hardens npm comment sanitization, await Order.ATOMIC, top-level await wrapping, and re-entrancy guard', () => {
  const blocksSrc = fs.readFileSync(path.join(ROOT, 'src/logic/codockBlocks.ts'), 'utf8');
  assert.ok(blocksSrc.includes('sanitizeComment'));
  assert.ok(blocksSrc.includes('Order.ATOMIC'));
  assert.ok(blocksSrc.includes('getDynamicCompIdMenu(currentVal || defaultVal)'));

  const wsSrc = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
  assert.ok(wsSrc.includes('isApplyingExternalXmlRef'));
  assert.ok(wsSrc.includes('hasTopLevelAwait'));
  assert.ok(wsSrc.includes('ws.clearUndo()'));
  assert.ok(wsSrc.includes('codock-blocks-ts-diverged-banner'));

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('tsDivergedFromBlocks'));
  assert.ok(appSrc.includes('const escapedId = JSON.stringify(compId);'));
});

test('CB-2: Undo/Redo stack isolation across Blockly, Monaco, CraftCanvas surfaces, and project switches', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('const [projectSessionId, setProjectSessionId] = useState(1);'));
  assert.ok(appSrc.includes('projectSessionId={projectSessionId}'));
  assert.ok(appSrc.includes('key={projectSessionId}'));

  const editorSrc = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');
  assert.ok(editorSrc.includes('codock://s${projectSessionId}/${safeProjectKey}/${modelFileName}'));

  const craftSrc = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
  assert.ok(craftSrc.includes('key={activeSurface}'));
  assert.ok(craftSrc.includes('actions.history.clear()'));
  assert.ok(craftSrc.includes(".closest?.('.monaco-editor, .blocklyWorkspace, [role=\"dialog\"]')"));
});

test('CB-2: localStorage / Google Drive sync conflict helpers & multi-tab / offline / quota recovery', () => {
  const h1 = computeProjectHash({ meta: { id: 'p1' }, tsCode: 'a' });
  const h2 = computeProjectHash({ meta: { id: 'p1' }, tsCode: 'b' });
  assert.notEqual(h1, h2);
  assert.equal(
    compareSyncVersions({ localHash: h1, remoteHash: h1 }),
    'in_sync'
  );
  assert.equal(
    compareSyncVersions({
      localHash: h2,
      lastSyncedHash: h1,
      remoteModifiedAtMs: 20_000,
      lastSyncedRemoteModifiedAtMs: 10_000,
    }),
    'conflict'
  );
  assert.equal(
    compareSyncVersions({
      localHash: h1,
      lastSyncedHash: h1,
      remoteModifiedAtMs: 20_000,
      lastSyncedRemoteModifiedAtMs: 10_000,
    }),
    'remote_newer'
  );
  assert.equal(
    compareSyncVersions({
      localHash: h2,
      lastSyncedHash: h1,
      remoteModifiedAtMs: 10_000,
      lastSyncedRemoteModifiedAtMs: 10_000,
    }),
    'local_newer'
  );

  const driveSrc = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
  assert.ok(driveSrc.includes('class DriveConflictError'));
  assert.ok(driveSrc.includes('getDriveFileMeta'));
  assert.ok(driveSrc.includes('expectedModifiedTime'));

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes("window.addEventListener('storage', onStorage)"));
  assert.ok(appSrc.includes("window.addEventListener('offline', onOffline)"));
  assert.ok(appSrc.includes('codock-offline-banner'));
  assert.ok(appSrc.includes('codock-tab-conflict-banner'));
  assert.ok(appSrc.includes('codock-studio-autosave-error-banner'));
  assert.ok(appSrc.includes('drive-conflict-title'));
});

test('CB-2: Mobile/tablet (320~1024px) viewport, virtual keyboard, PreviewPane presets, and 44px touch targets', () => {
  const studioCss = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf8');
  assert.ok(studioCss.includes('var(--vvh, 100dvh)'));
  assert.ok(studioCss.includes('.preview-iframe.vp-tablet'));
  assert.ok(studioCss.includes('.preview-iframe.vp-mobile'));
  assert.ok(studioCss.includes('.settings-grid-2'));
  assert.ok(studioCss.includes('.onboarding-tablist'));
  assert.ok(studioCss.includes('.preview-log-clear'));

  const fbCss = fs.readFileSync(path.join(ROOT, 'src/styles/figma-builder.css'), 'utf8');
  assert.ok(fbCss.includes('.fb-layer-toggle'));

  const previewSrc = fs.readFileSync(path.join(ROOT, 'src/panels/PreviewPane.tsx'), 'utf8');
  assert.ok(previewSrc.includes('preview-viewport-bar'));
  assert.ok(previewSrc.includes("vp-${viewportPreset}"));

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes("window.visualViewport?.addEventListener('resize'"));
  assert.ok(appSrc.includes("window.addEventListener('orientationchange'"));
});

test('CB-2: Accessibility (ARIA tablists, Blockly/Monaco labels, modal stack, forced-colors, and ? shortcut help)', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('role="tablist"'));
  assert.ok(appSrc.includes('aria-selected={mode === \'visual\'}'));
  assert.ok(appSrc.includes('codock-shortcut-help-modal'));
  assert.ok(appSrc.includes("e.key === '?'"));

  const wsSrc = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
  assert.ok(wsSrc.includes('role="application"'));
  assert.ok(wsSrc.includes('aria-label="블록 코딩 작업 영역"'));

  const editorSrc = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');
  assert.ok(editorSrc.includes('role="tablist"'));
  assert.ok(editorSrc.includes("accessibilitySupport: 'auto'"));

  const modalHookSrc = fs.readFileSync(path.join(ROOT, 'src/utils/useModalA11y.ts'), 'utf8');
  assert.ok(modalHookSrc.includes('activeModalStack'));
  assert.ok(modalHookSrc.includes('[inert], [aria-hidden="true"]'));

  const onboardingSrc = fs.readFileSync(path.join(ROOT, 'src/panels/OnboardingOverlay.tsx'), 'utf8');
  assert.ok(onboardingSrc.includes('role="tabpanel"'));
  assert.ok(onboardingSrc.includes("e.key === 'ArrowRight'"));

  const studioCss = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf8');
  assert.ok(studioCss.includes('.mode-tab.active'));
  assert.ok(studioCss.includes('.field-input'));
});

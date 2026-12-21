import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  CODOCK_PROJECT_SCHEMA_VERSION,
  DRAFT_STORAGE_KEY,
  classifyStorageError,
  formatStorageErrorKo,
  migrateAndSanitizeProject,
  safeReadLocalDraft,
  safeWriteLocalDraft,
} from '../dist-electron/sdk/project-resilience.js';
import {
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  formatReviewPolicyKo,
  validateForStorePr,
} from '../dist-electron/sdk/bdm-manifest.js';
import { isValidCraftUiJson } from '../dist-electron/sdk/ir-core.js';
import { buildBrowserWebBdmPackage } from '../dist-electron/sdk/web-bdm-browser.js';
import {
  loadProjectFromDir,
  loadRecoverySnapshotFromDir,
  saveProjectToDir,
  saveRecoverySnapshotToDir,
  clearRecoverySnapshotFromDir,
} from '../dist-electron/electron/mcp/mcpServer.js';
import {
  resolveCollisionSafePath,
  sanitizeExportFilename,
} from '../dist-electron/electron/exporters/exportSafety.js';
import { exportWebBdm } from '../dist-electron/electron/exporters/webBdmExporter.js';
import { exportElectronApp } from '../dist-electron/electron/exporters/electronExporter.js';

const VALID_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'Container' },
    isCanvas: true,
    props: { padding: 16 },
    displayName: 'Container',
    nodes: ['node-1'],
  },
  'node-1': {
    type: { resolvedName: 'Text' },
    props: { text: 'Hello Codock', compId: 'txt_hello' },
    displayName: 'Text',
    nodes: [],
  },
});

function makeValidProject(overrides = {}) {
  return {
    schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
    meta: {
      id: 'sample-resilience-app',
      name: '복원력 테스트 앱',
      version: '1.0.0',
      author: 'Codock Tester',
      description: 'Track P regression test fixture',
      category: 'tools',
      projectKind: 'bodock-web',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
      ...(overrides.meta || {}),
    },
    uiJson: overrides.uiJson ?? VALID_UI_JSON,
    widgetUiJson: overrides.widgetUiJson ?? '',
    customHtml: overrides.customHtml ?? '',
    customCss: overrides.customCss ?? '',
    tsCode: overrides.tsCode ?? 'console.log("ready");',
    dartCode: overrides.dartCode ?? '',
    blocklyXml: overrides.blocklyXml ?? '',
    assets: overrides.assets ?? [],
  };
}

function createMockStorage(options = {}) {
  const store = new Map();
  let quotaFailOnce = Boolean(options.quotaFailOnce);
  const alwaysThrow = options.alwaysThrow ?? null;
  return {
    _store: store,
    get length() {
      return store.size;
    },
    key(i) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k) {
      if (alwaysThrow === 'security') {
        const err = new Error('Storage access denied');
        err.name = 'SecurityError';
        throw err;
      }
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      if (alwaysThrow === 'security') {
        const err = new Error('Storage access denied');
        err.name = 'SecurityError';
        throw err;
      }
      if (alwaysThrow === 'quota') {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      if (quotaFailOnce) {
        quotaFailOnce = false;
        const err = new Error('Quota exceeded once');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

/* ============================================================================
   P-1: Offline, Autosave & Corrupt State Resilience
   ============================================================================ */

test('P-1: migrateAndSanitizeProject upgrades v1 schema and repairs corrupt fields', () => {
  const fallback = makeValidProject();
  const legacyRaw = {
    meta: { id: 'legacy-app', name: '레거시 앱' },
    uiJson: '{broken-json',
    tsCode: 12345,
    assets: [{ id: 'ok', name: 'a.png', mimeType: 'image/png', dataUri: 'data:image/png;base64,AA==' }, null, 'bad'],
  };
  const { project, migratedFrom, repairedFields } = migrateAndSanitizeProject(legacyRaw, fallback);
  assert.equal(migratedFrom, 1);
  assert.ok(repairedFields.length > 0);
  assert.equal(project.schemaVersion, CODOCK_PROJECT_SCHEMA_VERSION);
  assert.equal(project.meta.id, 'legacy-app');
  assert.equal(project.meta.version, fallback.meta.version);
  assert.equal(isValidCraftUiJson(project.uiJson), true);
  assert.equal(typeof project.tsCode, 'string');
  assert.equal(project.assets?.length, 1);
});

test('P-1: isValidCraftUiJson rejects arrays, nulls, and corrupt node structures', () => {
  assert.equal(isValidCraftUiJson('[]'), false);
  assert.equal(isValidCraftUiJson('null'), false);
  assert.equal(isValidCraftUiJson('{"ROOT": null}'), false);
  assert.equal(isValidCraftUiJson('{"ROOT": {"nodes": "not-an-array"}}'), false);
  assert.equal(isValidCraftUiJson(VALID_UI_JSON), true);
});

test('P-1: safeReadLocalDraft restores backup when primary draft JSON is corrupt', () => {
  const storage = createMockStorage();
  const fallback = makeValidProject();
  const validDraft = makeValidProject({ meta: { id: 'saved-ok', name: '정상 저장본' } });

  const writeRes = safeWriteLocalDraft(storage, validDraft);
  assert.equal(writeRes.ok, true);
  // Write a second time so rolling backup holds validDraft
  safeWriteLocalDraft(storage, makeValidProject({ meta: { id: 'saved-v2', name: '2차 저장본' } }));

  // Corrupt primary key
  storage.setItem(DRAFT_STORAGE_KEY, '{corrupt-json!!!');

  const readRes = safeReadLocalDraft(storage, fallback);
  assert.equal(readRes.recoveredFromBackup, true);
  assert.equal(readRes.project.meta.id, 'saved-ok');
  assert.ok(readRes.message && readRes.message.includes('백업'));
});

test('P-1: safeWriteLocalDraft retries after QuotaExceededError and surfaces Korean SecurityError', () => {
  const storageRetry = createMockStorage({ quotaFailOnce: true });
  const draft = makeValidProject();
  const retryRes = safeWriteLocalDraft(storageRetry, draft);
  assert.equal(retryRes.ok, true);

  const storageBlocked = createMockStorage({ alwaysThrow: 'security' });
  const blockedRes = safeWriteLocalDraft(storageBlocked, draft);
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.code, 'SECURITY_ERROR');
  assert.match(blockedRes.message || '', /저장소/);

  const quotaErr = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
  assert.equal(classifyStorageError(quotaErr), 'QUOTA_EXCEEDED');
  assert.match(formatStorageErrorKo('QUOTA_EXCEEDED'), /저장 공간/);
});

test('P-1: Electron mcpServer atomic save, corrupt quarantine + .bak fallback, and recovery snapshot', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p1-mcp-'));
  try {
    const p1 = makeValidProject({ meta: { id: 'proj-v1', name: '1차 프로젝트' } });
    const p2 = makeValidProject({ meta: { id: 'proj-v2', name: '2차 프로젝트' } });

    saveProjectToDir(tmpDir, p1);
    saveProjectToDir(tmpDir, p2);

    const bakPath = path.join(tmpDir, 'codock.project.json.bak');
    assert.equal(fs.existsSync(bakPath), true);

    // Corrupt main file
    fs.writeFileSync(path.join(tmpDir, 'codock.project.json'), '{broken-main-json', 'utf8');
    const loaded = loadProjectFromDir(tmpDir);
    assert.ok(loaded);
    assert.equal(loaded.meta.id, 'proj-v1');

    const files = fs.readdirSync(tmpDir);
    assert.ok(files.some((f) => f.startsWith('codock.project.json.corrupt.')));
    assert.equal(files.some((f) => f.includes('.tmp-')), false);

    // Recovery snapshot roundtrip
    const snapRes = saveRecoverySnapshotToDir(tmpDir, p2);
    assert.equal(snapRes.ok, true);
    const loadedSnap = loadRecoverySnapshotFromDir(tmpDir);
    assert.ok(loadedSnap && loadedSnap.project);
    assert.equal(loadedSnap.project.meta.id, 'proj-v2');
    clearRecoverySnapshotFromDir(tmpDir);
    assert.equal(loadRecoverySnapshotFromDir(tmpDir).project, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

/* ============================================================================
   P-2: Export & Build Failure Handling + Integrity
   ============================================================================ */

test('P-2: Store PR blocks Codock itself from being submitted to Bo-dock Store and formats Korean messages', () => {
  const codockManifest = buildBdmManifest(
    makeValidProject({ meta: { id: 'codock', name: 'Codock Studio' } }),
    { kind: 'web' }
  );
  const storeCheck = validateForStorePr(codockManifest);
  assert.equal(storeCheck.valid, false);
  assert.ok(storeCheck.errors.some((e) => e.includes('Codock')));

  const codockChildManifest = buildBdmManifest(
    makeValidProject({ meta: { id: 'codock-helper', name: 'Codock Helper' } }),
    { kind: 'web' }
  );
  const childCheck = validateForStorePr(codockChildManifest);
  assert.equal(childCheck.valid, false);

  assert.match(formatMissingBdmMetaKo(['id', 'author']), /모듈 ID/);
  assert.match(formatReviewPolicyKo('auto-merge'), /자동/);
});

test('P-2: checkEmptyProject detects empty project and opt-in rejectEmpty blocks export', async () => {
  const emptyProject = makeValidProject({
    uiJson: JSON.stringify({
      ROOT: { type: { resolvedName: 'Container' }, isCanvas: true, props: {}, nodes: [] },
    }),
    tsCode: '   ',
    dartCode: '',
    customHtml: '',
  });
  const emptyCheck = checkEmptyProject(emptyProject);
  assert.equal(emptyCheck.empty, true);
  assert.ok(emptyCheck.reason);

  const rejected = await buildBrowserWebBdmPackage(emptyProject, { rejectEmpty: true });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.errorCode, 'EMPTY_PROJECT');
  }
});

test('P-2: sanitizeExportFilename & resolveCollisionSafePath prevent traversal and overwrite', () => {
  assert.equal(sanitizeExportFilename('../../etc/passwd'), 'etc-passwd');
  assert.equal(sanitizeExportFilename('CON'), 'codock-app');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p2-col-'));
  try {
    const first = resolveCollisionSafePath(tmpDir, 'my-mod', '.web.BDM', { avoidCollision: true });
    assert.equal(first.renamed, false);
    fs.writeFileSync(first.filePath, 'v1');

    const second = resolveCollisionSafePath(tmpDir, 'my-mod', '.web.BDM', { avoidCollision: true });
    assert.equal(second.renamed, true);
    assert.ok(second.filePath.endsWith('my-mod-2.web.BDM'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P-2: exportWebBdm handles AbortSignal, bundle size cap, collision avoidance, and leaves zero .tmp files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p2-web-'));
  try {
    const proj = makeValidProject();
    const snapshotBefore = JSON.stringify(proj);

    // 1) Aborted signal
    const ac = new AbortController();
    ac.abort();
    const abortedRes = await exportWebBdm(proj, tmpDir, { signal: ac.signal });
    assert.equal(abortedRes.ok, false);
    assert.equal(abortedRes.canceled, true);
    assert.equal(abortedRes.errorCode, 'EXPORT_ABORTED');

    // 2) Size limit exceeded
    const bigRes = await exportWebBdm(proj, tmpDir, { maxBundleBytes: 64 });
    assert.equal(bigRes.ok, false);
    assert.equal(bigRes.errorCode, 'BUNDLE_TOO_LARGE');

    // 3) Successful export + collision-safe second export
    const ok1 = await exportWebBdm(proj, tmpDir, { avoidCollision: true });
    assert.equal(ok1.ok, true);
    const ok2 = await exportWebBdm(proj, tmpDir, { avoidCollision: true });
    assert.equal(ok2.ok, true);
    assert.notEqual(ok1.outputPath, ok2.outputPath);

    // Verify no leaked temp files and project object untouched
    const entries = fs.readdirSync(tmpDir);
    assert.equal(entries.some((f) => f.includes('.tmp-') || f.includes('.staging-')), false);
    assert.equal(JSON.stringify(proj), snapshotBefore);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P-2: exportElectronApp sanitizes traversal ID and handles read-only output directory gracefully', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p2-elec-'));
  const roDir = path.join(tmpDir, 'readonly-out');
  fs.mkdirSync(roDir, { recursive: true });
  try {
    const traversalProj = makeValidProject({
      meta: { id: '../../escape-app', projectKind: 'electron-app' },
    });
    const okRes = await exportElectronApp(traversalProj, ['linux-x64'], tmpDir, false);
    assert.equal(okRes.length, 1);
    assert.equal(okRes[0].ok, true);
    assert.ok(okRes[0].outputPath.startsWith(tmpDir + path.sep));

    // Test read-only dir (skip chmod check if running as root)
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      fs.chmodSync(roDir, 0o555);
      const permRes = await exportWebBdm(makeValidProject(), roDir);
      assert.equal(permRes.ok, false);
      assert.equal(permRes.errorCode, 'EACCES');
      assert.match(permRes.message, /권한/);
      assert.equal(fs.readdirSync(roDir).some((f) => f.includes('.tmp-')), false);
    }
  } finally {
    try {
      fs.chmodSync(roDir, 0o755);
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

/* ============================================================================
   P-3: Secondary A11y, Keyboard Navigation & CSS Contrast/Motion Contracts
   ============================================================================ */

test('P-3: A11y hooks, builder ARIA/keyboard, and contrast/forced-colors/reduced-motion CSS are wired', () => {
  const root = path.resolve(process.cwd());

  const modalHook = fs.readFileSync(path.join(root, 'src/utils/useModalA11y.ts'), 'utf8');
  assert.match(modalHook, /onCloseRef/);
  assert.match(modalHook, /getComputedStyle/);

  const craftCanvas = fs.readFileSync(path.join(root, 'src/builder/CraftCanvas.tsx'), 'utf8');
  assert.match(craftCanvas, /role="toolbar"/);
  assert.match(craftCanvas, /role="tablist"/);
  assert.match(craftCanvas, /role="tree"/);
  assert.match(craftCanvas, /actions\.history\.undo/);
  assert.match(craftCanvas, /e\.key === 'Escape'/);

  const onboarding = fs.readFileSync(path.join(root, 'src/panels/OnboardingOverlay.tsx'), 'utf8');
  assert.match(onboarding, /role="progressbar"/);
  assert.match(onboarding, /role="tablist"/);

  const studioCss = fs.readFileSync(path.join(root, 'src/styles/studio.css'), 'utf8');
  assert.match(studioCss, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(studioCss, /@media\s*\(forced-colors:\s*active\)/);
  assert.match(studioCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const figmaCss = fs.readFileSync(path.join(root, 'src/styles/figma-builder.css'), 'utf8');
  assert.match(figmaCss, /\.fb-layer-row:focus-within\s+\.fb-layer-del/);

  const blocklyCss = fs.readFileSync(path.join(root, 'src/styles/blockly-entry.css'), 'utf8');
  assert.match(blocklyCss, /\.codock-blockly-comp-chip:focus-visible/);
  assert.match(blocklyCss, /@media\s*\(forced-colors:\s*active\)/);
});

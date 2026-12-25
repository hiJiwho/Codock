import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');

function readNormalized(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n?/g, '\n');
}

function loadShouldEmitSaveToast() {
  const src = readNormalized('src/utils/saveFeedback.ts');
  const start = src.indexOf('export const SAVE_TOAST_COOLDOWN_MS');
  const end = src.indexOf('\nexport function formatLocalSaveToastMessage', start);
  const code = src
    .slice(start, end)
    .replace(/export const /g, 'const ')
    .replace(
      'export function shouldEmitSaveToast(\n  lastToastAt: number,\n  now: number,\n  cooldownMs: number = SAVE_TOAST_COOLDOWN_MS,\n): boolean',
      'function shouldEmitSaveToast(lastToastAt, now, cooldownMs = SAVE_TOAST_COOLDOWN_MS)',
    );
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${code}; this.fn = shouldEmitSaveToast;`, ctx);
  return ctx.fn;
}

describe('Codock Round 24 App, HomeScreen, FreeCanvas, pack-self-bdm & saveFeedback regressions', () => {
  it('CDK-R24-01: App.tsx clearLocalDraft clears backup keys via clearLocalDraftStorage', () => {
    const src = readNormalized('src/App.tsx');
    const start = src.indexOf('const clearLocalDraft = useCallback(');
    const end = src.indexOf('}, []);', start);
    assert.ok(start >= 0 && end > start, 'clearLocalDraft block must exist');
    const body = src.slice(start, end);
    assert.ok(body.includes('clearLocalDraftStorage(window.localStorage);'));
    assert.ok(body.includes('lastWrittenDraftHashRef.current = null;'));
    assert.ok(!body.includes("localStorage.removeItem('codock_draft_project')"));
  });

  it('CDK-R24-02: App.tsx handleOpenFolder catches IPC errors and sanitizes loaded projects', () => {
    const src = readNormalized('src/App.tsx');
    const start = src.indexOf('const handleOpenFolder = async () =>');
    const end = src.indexOf('const handleSave =', start);
    assert.ok(start >= 0 && end > start, 'handleOpenFolder block must exist');
    const body = src.slice(start, end);
    assert.ok(body.includes('try {'));
    assert.ok(body.includes('migrateAndSanitizeProject(raw, INITIAL_PROJECT)'));
    assert.ok(body.includes('catch (err)'));
  });

  it('CDK-R24-03: App.tsx handleRunPopup guards preview errors and escapes </style in customCss', () => {
    const src = readNormalized('src/App.tsx');
    const start = src.indexOf('const handleRunPopup = async () =>');
    const end = src.indexOf('const handleJumpToCode =', start);
    assert.ok(start >= 0 && end > start, 'handleRunPopup block must exist');
    const body = src.slice(start, end);
    assert.ok(body.includes("replace(/<\\/style/gi, '<\\\\/style')"));
    assert.ok(body.includes('if (!popup.closed) popup.close();'));
    assert.ok(body.includes('팝업 실행 실패:'));
  });

  it('CDK-R24-04: App.tsx and HomeScreen guard draft/autosave age against future clock skew', () => {
    const appSrc = readNormalized('src/App.tsx');
    const homeSrc = readNormalized('src/panels/HomeScreen.tsx');
    assert.ok(appSrc.includes('if (ageMs >= 0 && ageMs < 60_000) return \'방금 자동 저장됨\';'));
    assert.ok(homeSrc.includes('return ageMs >= 0 && ageMs < 60_000'));
  });

  it('CDK-R24-05: FreeCanvas and FreeItem sanitize numeric CSS props and avoid Enter+blur double commit', () => {
    const src = readNormalized('src/builder/components/FreeCanvas.tsx');
    assert.ok(src.includes('const safeHeight = Math.max(0, safeFiniteNumber(height, 360));'));
    assert.ok(src.includes('const safeX = Math.max(0, safeFiniteNumber(x, 0));'));
    assert.ok(src.includes('const safeWidth = Math.max(48, safeFiniteNumber(width, 180));'));
    assert.ok(src.includes('{compId} · {safeWidth}×{safeHeight} ({safeX},{safeY})'));
    assert.ok(src.includes('skipBlurCommitRef.current = false;'));
    const enterIdx = src.indexOf("if (e.key === 'Enter')");
    const enterBlock = src.slice(enterIdx, enterIdx + 260);
    assert.ok(enterBlock.includes('skipBlurCommitRef.current = true;'));
  });

  it('CDK-R24-06: pack-self-bdm rejects traversal segments, backslashes, and NUL bytes', async () => {
    const mod = await import(pathToFileURL(path.join(ROOT, 'scripts/pack-self-bdm.mjs')).href);
    assert.equal(mod.resolveAuxiliaryBundlePath('assets/index-abc.js', 'assets/ts.worker-123.js'), 'ts.worker-123.js');
    assert.equal(mod.resolveAuxiliaryBundlePath('assets/index-abc.js', '../secret.js'), '');
    assert.equal(mod.resolveAuxiliaryBundlePath('assets/index-abc.js', 'assets/foo\\..\\..\\evil.js'), '');
    assert.equal(mod.resolveAuxiliaryBundlePath('assets/index-abc.js', 'assets/bad\0.js'), '');
    assert.deepEqual(
      mod.extractReferencedRelativeAssets('<script src="../escape.js"></script><img src="./ok.png" />'),
      ['ok.png'],
    );
  });

  it('CDK-R24-07: shouldEmitSaveToast resets cooldown when system clock jumps backward', () => {
    const shouldEmitSaveToast = loadShouldEmitSaveToast();
    assert.equal(shouldEmitSaveToast(10_000, 10_500, 1500), false);
    assert.equal(shouldEmitSaveToast(10_000, 11_500, 1500), true);
    assert.equal(shouldEmitSaveToast(10_000, 9_000, 1500), true);
    assert.equal(shouldEmitSaveToast(0, 100, 1500), true);
    assert.equal(shouldEmitSaveToast(NaN, 100, 1500), true);
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});

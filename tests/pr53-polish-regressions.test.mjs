import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  buildBdmManifest,
  normalizeBdmCategory,
  validateForStorePr,
} = require('../dist-electron/sdk/bdm-manifest.js');
const {
  CLASSROOM_EXTRA_PRESETS,
  createMealNotifierProject,
} = require('../dist-electron/sdk/starter-templates.js');
const {
  ELECTRON_RUNTIME_DOWNLOAD_FALLBACK_GUIDANCE,
  extractElectronPlatformFromMessage,
  getElectronRuntimeFallbackAction,
} = require('../dist-electron/src/panels/exportResultHelpers.js');
const Blockly = require('blockly');

describe('PR #53 Task 1: default category education & legacy classroom normalization', () => {
  it('uses standard "education" category on starter templates with zero category warnings', () => {
    const mealProject = createMealNotifierProject();
    assert.equal(mealProject.meta.category, 'education');
    const mealManifest = buildBdmManifest(mealProject);
    assert.equal(mealManifest.category, 'education');
    const mealCheck = validateForStorePr(mealManifest);
    assert.equal(
      mealCheck.warnings.some((w) => w.includes('표준 스토어 카테고리')),
      false,
      `unexpected category warning: ${mealCheck.warnings.join('; ')}`
    );

    for (const preset of CLASSROOM_EXTRA_PRESETS) {
      assert.equal(preset.meta.category, 'education', `${preset.id} should use education`);
      const manifest = buildBdmManifest({
        meta: preset.meta,
        widgetUiJson: preset.widgetUiJson,
        tsCode: preset.tsCode,
      });
      assert.equal(manifest.category, 'education');
      const check = validateForStorePr(manifest);
      assert.equal(
        check.warnings.some((w) => w.includes('표준 스토어 카테고리')),
        false,
        `${preset.id} should not emit category warning`
      );
    }
  });

  it('normalizes legacy "classroom" category to "education" without warning while still warning on unknown values', () => {
    assert.equal(normalizeBdmCategory('classroom'), 'education');
    assert.equal(normalizeBdmCategory('  Classroom  '), 'education');
    assert.equal(normalizeBdmCategory('foo'), 'foo');

    const legacyManifest = buildBdmManifest({
      meta: {
        id: 'legacy-classroom-app',
        name: '레거시 교실 앱',
        version: '1.0.0.0',
        author: '교사',
        description: '기존 저장 프로젝트',
        category: 'classroom',
      },
      tsCode: 'codock.ui.setText("title", "hi");',
    });
    assert.equal(legacyManifest.category, 'education');
    const legacyCheck = validateForStorePr(legacyManifest);
    assert.equal(legacyCheck.warnings.some((w) => w.includes('표준 스토어 카테고리')), false);

    // Direct validation of a legacy raw manifest JSON also avoids category warning
    const rawLegacyCheck = validateForStorePr({ ...legacyManifest, category: 'classroom' });
    assert.equal(rawLegacyCheck.warnings.some((w) => w.includes('표준 스토어 카테고리')), false);

    // Arbitrary unknown category still warns
    const unknownManifest = buildBdmManifest({
      meta: {
        id: 'custom-cat-app',
        name: '임의 카테고리 앱',
        version: '1.0.0.0',
        author: '교사',
        description: '테스트',
        category: 'foo',
      },
      tsCode: 'codock.ui.setText("title", "hi");',
    });
    assert.equal(unknownManifest.category, 'foo');
    const unknownCheck = validateForStorePr(unknownManifest);
    assert.equal(
      unknownCheck.warnings.some((w) => w.includes('category("foo")') && w.includes('표준 스토어 카테고리')),
      true,
      'unknown category "foo" must still trigger a non-standard category warning'
    );
  });

  it('has no default category: "classroom" left in App, HomeScreen, or starter-templates', () => {
    for (const relPath of ['src/App.tsx', 'src/panels/HomeScreen.tsx', 'sdk/starter-templates.ts']) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf-8');
      assert.equal(
        /category:\s*['"]classroom['"]/.test(src),
        false,
        `${relPath} should not contain category: 'classroom'`
      );
    }
  });
});

describe('PR #53 Task 2: Blockly on-screen Undo/Redo buttons & headless undo/redo', () => {
  it('wires Undo/Redo buttons in BlocklyWorkspace without global keydown listeners and documents Windows shortcuts in App.tsx', () => {
    const wsSrc = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf-8');
    assert.match(wsSrc, /data-testid="codock-blockly-undo-btn"/);
    assert.match(wsSrc, /data-testid="codock-blockly-redo-btn"/);
    assert.match(wsSrc, /title="실행 취소 \(Ctrl\+Z\)"/);
    assert.match(wsSrc, /title="다시 실행 \(Ctrl\+Shift\+Z \/ Ctrl\+Y\)"/);
    assert.match(wsSrc, /aria-label="실행 취소"/);
    assert.match(wsSrc, /aria-label="다시 실행"/);
    assert.match(wsSrc, /ws\.undo\(false\)/);
    assert.match(wsSrc, /ws\.undo\(true\)/);
    assert.match(wsSrc, /ws\.getUndoStack\(\)/);
    assert.match(wsSrc, /ws\.getRedoStack\(\)/);
    assert.equal(
      /(?:window|document)\.addEventListener\(\s*['"]keydown['"]/.test(wsSrc),
      false,
      'BlocklyWorkspace must not register a global keydown listener'
    );

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf-8');
    assert.match(appSrc, /⌘Z \/ ⌘⇧Z.*Ctrl\+Z \/ Ctrl\+Shift\+Z \/ Ctrl\+Y/);
  });

  it('performs undo(false) and redo(true) cleanly on a headless Blockly workspace', async () => {
    if (!Blockly.Blocks['pr53_test_toast']) {
      Blockly.defineBlocksWithJsonArray([
        {
          type: 'pr53_test_toast',
          message0: '알림 %1',
          args0: [{ type: 'field_input', name: 'MSG', text: 'hello' }],
          previousStatement: null,
          nextStatement: null,
          colour: '#10B981',
        },
      ]);
    }

    const ws = new Blockly.Workspace();
    try {
      assert.equal(ws.getUndoStack().length, 0);
      assert.equal(ws.getRedoStack().length, 0);

      while (!Blockly.Events.isEnabled()) Blockly.Events.enable();
      Blockly.Events.setRecordUndo(true);
      Blockly.Events.setGroup(false);
      ws.newBlock('pr53_test_toast', 'b1');
      await new Promise((resolve) => setTimeout(resolve, 25));

      assert.equal(ws.getAllBlocks(false).length, 1);
      assert.ok(ws.getUndoStack().length > 0, 'undo stack should populate after block creation');
      assert.equal(ws.getRedoStack().length, 0);

      ws.undo(false);
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(ws.getAllBlocks(false).length, 0, 'undo(false) should remove the created block');
      assert.equal(ws.getUndoStack().length, 0);
      assert.ok(ws.getRedoStack().length > 0, 'redo stack should populate after undo');

      ws.undo(true);
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(ws.getAllBlocks(false).length, 1, 'undo(true) should restore the undone block');
      assert.ok(ws.getUndoStack().length > 0);
      assert.equal(ws.getRedoStack().length, 0);
    } finally {
      ws.dispose();
    }
  });
});

describe('PR #53 Task 3: Electron auto-download failure fallback UX', () => {
  it('shows fallback action with guidance and parsed platform for RUNTIME_DOWNLOAD_FAILED', () => {
    const res = getElectronRuntimeFallbackAction({
      ok: false,
      target: 'electron',
      errorCode: 'RUNTIME_DOWNLOAD_FAILED',
      message: '[win32-x64] Electron 런타임 자동 다운로드 실패: HTTP 503',
    });
    assert.equal(res.showFallback, true);
    assert.equal(res.platform, 'win32-x64');
    assert.equal(res.guidance, ELECTRON_RUNTIME_DOWNLOAD_FALLBACK_GUIDANCE);

    assert.equal(extractElectronPlatformFromMessage('[darwin-arm64] 실패'), 'darwin-arm64');
    assert.equal(extractElectronPlatformFromMessage('[linux-x64] 실패'), 'linux-x64');
    assert.equal(extractElectronPlatformFromMessage('일반 오류 메시지'), undefined);
  });

  it('does not show fallback action for generic failures or successful exports', () => {
    assert.deepEqual(
      getElectronRuntimeFallbackAction({
        ok: false,
        target: 'electron',
        message: 'Electron 내보내기 실패: 디스크 공간 부족',
      }),
      { showFallback: false }
    );
    assert.deepEqual(
      getElectronRuntimeFallbackAction({
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'COMPILER_NOT_CONFIGURED',
        message: 'CODOCK_EVC_COMPILER 미설정',
      }),
      { showFallback: false }
    );
    assert.deepEqual(
      getElectronRuntimeFallbackAction({
        ok: true,
        target: 'electron',
        message: '[win32-x64] 완료',
      }),
      { showFallback: false }
    );
  });

  it('wires fallback guidance and bundle ZIP button in ExportModal while preserving retry and open folder', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf-8');
    assert.match(modalSrc, /getElectronRuntimeFallbackAction/);
    assert.match(modalSrc, /data-testid="codock-electron-bundle-fallback-btn"/);
    assert.match(modalSrc, /번들 ZIP으로 대체 내보내기/);
    assert.match(modalSrc, /autoDownload:\s*false/);
    assert.match(modalSrc, /data-testid="codock-electron-runtime-fallback-notice"/);
    assert.match(modalSrc, /data-testid="codock-export-retry-btn"/);
    assert.match(modalSrc, /폴더 열기/);
  });
});

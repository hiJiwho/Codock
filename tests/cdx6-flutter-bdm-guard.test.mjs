import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  getFlutterBdmAvailability,
  FLUTTER_BDM_WEB_UNAVAILABLE_REASON,
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
} = require('../dist-electron/sdk/conversion-rules.js');
const {
  exportFlutterBdm,
  resolveEvcCompiler,
} = require('../dist-electron/electron/exporters/flutterBdmExporter.js');

describe('CDX-6: .flutter.BDM availability helper & desktop/web UI consistency', () => {
  it('blocks web/electron projects with blocked-kind status', () => {
    for (const kind of ['bodock-web', 'electron-app']) {
      const res = getFlutterBdmAvailability({
        projectKind: kind,
        isElectronEnv: true,
        evcCompilerConfigured: true,
      });
      assert.equal(res.available, false);
      assert.equal(res.status, 'blocked-kind');
      assert.equal(res.badgeLabel, undefined);
      assert.match(res.reason, /웹 프로젝트는 Flutter/);
    }
  });

  it('marks .flutter.BDM as 준비 중 on web environment with clear compiler/desktop reason', () => {
    const res = getFlutterBdmAvailability({
      projectKind: 'bodock-flutter',
      isElectronEnv: false,
      evcCompilerConfigured: false,
    });
    assert.equal(res.available, false);
    assert.equal(res.status, 'coming-soon-web');
    assert.equal(res.badgeLabel, '준비 중');
    assert.equal(res.reason, FLUTTER_BDM_WEB_UNAVAILABLE_REASON);
    assert.match(res.reason, /준비 중/);
    assert.match(res.reason, /CODOCK_EVC_COMPILER/);
    assert.match(res.reason, /\.web\.BDM만 생성 가능/);
    assert.match(res.reason, /setx CODOCK_EVC_COMPILER/);
    assert.match(res.reason, /재시작/);
    assert.match(res.reason, /Flutter 독립 앱/);
    assert.match(res.reason, /\.web\.BDM/);
  });

  it('marks .flutter.BDM as 준비 중 on desktop when CODOCK_EVC_COMPILER is unset', () => {
    const res = getFlutterBdmAvailability({
      projectKind: 'bodock-flutter',
      isElectronEnv: true,
      evcCompilerConfigured: false,
    });
    assert.equal(res.available, false);
    assert.equal(res.status, 'coming-soon-compiler');
    assert.equal(res.badgeLabel, '준비 중');
    assert.equal(res.reason, FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON);
    assert.match(res.reason, /준비 중\(컴파일러 미설정\)/);
    assert.match(res.reason, /CODOCK_EVC_COMPILER/);
    assert.match(res.reason, /setx CODOCK_EVC_COMPILER/);
    assert.match(res.reason, /재시작/);
    assert.match(res.reason, /Flutter 독립 앱/);
    assert.match(res.reason, /\.web\.BDM/);
  });

  it('enables .flutter.BDM only on desktop when CODOCK_EVC_COMPILER is configured', () => {
    const res = getFlutterBdmAvailability({
      projectKind: 'bodock-flutter',
      isElectronEnv: true,
      evcCompilerConfigured: true,
    });
    assert.equal(res.available, true);
    assert.equal(res.status, 'ready');
    assert.equal(res.badgeLabel, undefined);
    assert.equal(res.reason, undefined);
  });

  it('wires getFlutterBdmAvailability with disabled state, badge, tooltip, and reason in ExportModal and HomeScreen', () => {
    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    const homeSrc = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');

    assert.match(exportSrc, /getFlutterBdmAvailability\(/);
    assert.match(exportSrc, /data-testid="codock-export-flutter-bdm-badge"/);
    assert.match(exportSrc, /data-testid="codock-export-flutter-bdm-btn"/);
    assert.match(exportSrc, /data-testid="codock-export-flutter-bdm-notice"/);
    assert.match(exportSrc, /aria-disabled=\{flutterBdmDisabled\}/);
    assert.match(exportSrc, /title=\{flutterBdmUnavailableReason\}/);
    assert.match(exportSrc, /cursor:\s*'not-allowed'/);
    assert.match(exportSrc, /FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON/);
    assert.match(exportSrc, /FLUTTER_BDM_WEB_UNAVAILABLE_REASON/);

    assert.match(homeSrc, /getFlutterBdmAvailability\(/);
    assert.match(homeSrc, /data-testid="codock-home-branch-flutter-bdm-badge"/);
    assert.match(homeSrc, /data-testid="codock-home-branch-flutter-bdm-notice"/);
    assert.match(homeSrc, /disabled=\{isFlutterBdmDisabled\}/);
    assert.match(homeSrc, /title=\{disabledReason\}/);
    assert.match(homeSrc, /준비 중 \(컴파일러 미설정\)/);
  });

  it('returns clear 준비 중 + CODOCK_EVC_COMPILER message when no compiler or Flutter SDK is available', async () => {
    const disabled = resolveEvcCompiler({ envValue: undefined, disableBuiltin: true });
    assert.equal(disabled.configured, false);
    assert.equal(disabled.status, 'unset');
    assert.equal(disabled.reason, FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON);

    const prev = process.env.CODOCK_EVC_COMPILER;
    delete process.env.CODOCK_EVC_COMPILER;
    try {
      const detected = resolveEvcCompiler({ envValue: undefined });
      if (detected.configured && detected.mode === 'builtin-flutter') {
        assert.equal(detected.status, 'ready');
        return;
      }
      const res = await exportFlutterBdm(
        {
          meta: {
            id: 'cdx6-flutter-guard',
            name: 'CDX-6 테스트',
            version: '1.0.0',
            author: 'tester',
            description: 'desc',
            category: 'tools',
            projectKind: 'bodock-flutter',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
          },
          uiJson: '{}',
          tsCode: '',
          dartCode: '',
        },
        path.join(ROOT, 'dist-electron'),
      );
      assert.equal(res.ok, false);
      assert.equal(res.target, 'flutter-bdm');
      assert.equal(res.errorCode, 'COMPILER_NOT_CONFIGURED');
      assert.match(res.message, /준비 중/);
      assert.match(res.message, /CODOCK_EVC_COMPILER/);
      assert.match(res.message, /setx CODOCK_EVC_COMPILER/);
      assert.match(res.message, /재시작/);
      assert.match(res.message, /Flutter 독립 앱/);
      assert.match(res.message, /\.web\.BDM/);
    } finally {
      if (prev !== undefined) process.env.CODOCK_EVC_COMPILER = prev;
    }
  });

  it('documents .flutter.BDM 준비 중 status and CODOCK_EVC_COMPILER requirement in README & docs', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const localBuildDoc = fs.readFileSync(path.join(ROOT, 'docs/FLUTTER_LOCAL_BUILD.md'), 'utf8');
    const apiDoc = fs.readFileSync(path.join(ROOT, 'docs/CODOCK_API_REFERENCE.md'), 'utf8');

    assert.match(readme, /CODOCK_EVC_COMPILER/);
    assert.match(readme, /준비 중/);
    assert.match(localBuildDoc, /CODOCK_EVC_COMPILER/);
    assert.match(localBuildDoc, /준비 중/);
    assert.match(localBuildDoc, /setx CODOCK_EVC_COMPILER/);
    assert.match(localBuildDoc, /재시작/);
    assert.match(apiDoc, /CODOCK_EVC_COMPILER/);
    assert.match(apiDoc, /준비 중/);
    assert.match(apiDoc, /setx CODOCK_EVC_COMPILER/);
    assert.match(apiDoc, /재시작/);
  });
});

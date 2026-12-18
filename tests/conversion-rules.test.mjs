import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const {
  canExportTarget,
  assertExportTargetAllowed,
  canConvertProjectKind,
  CONVERSION_RULES_SUMMARY,
} = require('../dist-electron/sdk/conversion-rules.js');
const { exportFlutterBdm } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');

const SAMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    props: { background: '#F8FAFC', padding: 16 },
    nodes: ['text_1'],
  },
  text_1: {
    type: { resolvedName: 'CodockText' },
    props: { text: 'Conversion Rules Test', fontSize: 16 },
    nodes: [],
  },
});

describe('sdk/conversion-rules.ts — canExportTarget & assertExportTargetAllowed', () => {
  it('allows bodock-web → web-bdm, web-deploy, electron and blocks flutter targets', () => {
    assert.equal(canExportTarget('bodock-web', 'web-bdm').allowed, true);
    assert.equal(canExportTarget('bodock-web', 'web-deploy').allowed, true);
    assert.equal(canExportTarget('bodock-web', 'electron').allowed, true);

    const fBdm = canExportTarget('bodock-web', 'flutter-bdm');
    assert.equal(fBdm.allowed, false);
    assert.ok(fBdm.reason && fBdm.reason.includes('웹 프로젝트는 Flutter'));

    const fApp = canExportTarget('bodock-web', 'flutter-app');
    assert.equal(fApp.allowed, false);
    assert.ok(fApp.reason && fApp.reason.includes('웹 프로젝트는 Flutter'));

    assert.throws(() => assertExportTargetAllowed('bodock-web', 'flutter-bdm'), /웹 프로젝트는 Flutter/);
    assert.doesNotThrow(() => assertExportTargetAllowed('bodock-web', 'electron'));
  });

  it('allows electron-app → electron, web-bdm, web-deploy and blocks flutter targets', () => {
    assert.equal(canExportTarget('electron-app', 'electron').allowed, true);
    assert.equal(canExportTarget('electron-app', 'web-bdm').allowed, true);
    assert.equal(canExportTarget('electron-app', 'web-deploy').allowed, true);

    assert.equal(canExportTarget('electron-app', 'flutter-bdm').allowed, false);
    assert.equal(canExportTarget('electron-app', 'flutter-app').allowed, false);
  });

  it('allows bodock-flutter → flutter-app, flutter-bdm and blocks web/electron targets', () => {
    assert.equal(canExportTarget('bodock-flutter', 'flutter-app').allowed, true);
    assert.equal(canExportTarget('bodock-flutter', 'flutter-bdm').allowed, true);

    assert.equal(canExportTarget('bodock-flutter', 'web-bdm').allowed, false);
    assert.equal(canExportTarget('bodock-flutter', 'web-deploy').allowed, false);
    assert.equal(canExportTarget('bodock-flutter', 'electron').allowed, false);
  });

  it('keeps legacy undefined projectKind allowed for backwards compatibility', () => {
    assert.equal(canExportTarget(undefined, 'flutter-bdm').allowed, true);
    assert.equal(canExportTarget(undefined, 'flutter-app').allowed, true);
    assert.equal(canExportTarget(undefined, 'web-bdm').allowed, true);
    assert.equal(canExportTarget(undefined, 'electron').allowed, true);
  });

  it('exports CONVERSION_RULES_SUMMARY with all three Korean rule badges', () => {
    assert.ok(Array.isArray(CONVERSION_RULES_SUMMARY));
    const labels = CONVERSION_RULES_SUMMARY.map((r) => r.label);
    assert.ok(labels.some((l) => l.includes('웹 → 일렉트론 허용')));
    assert.ok(labels.some((l) => l.includes('플러터 앱 ↔ 플러터 BDM 허용')));
    assert.ok(labels.some((l) => l.includes('웹 → 플러터 전환 차단')));
  });
});

describe('sdk/conversion-rules.ts — canConvertProjectKind', () => {
  it('allows bodock-web ↔ electron-app and same-kind transitions', () => {
    assert.equal(canConvertProjectKind('bodock-web', 'electron-app').allowed, true);
    assert.equal(canConvertProjectKind('electron-app', 'bodock-web').allowed, true);
    assert.equal(canConvertProjectKind('bodock-web', 'bodock-web').allowed, true);
    assert.equal(canConvertProjectKind('bodock-flutter', 'bodock-flutter').allowed, true);
  });

  it('blocks web/electron → flutter and flutter → web/electron conversions with Korean reasons', () => {
    const webToFlutter = canConvertProjectKind('bodock-web', 'bodock-flutter');
    assert.equal(webToFlutter.allowed, false);
    assert.ok(webToFlutter.reason && webToFlutter.reason.includes('Flutter'));

    const electronToFlutter = canConvertProjectKind('electron-app', 'bodock-flutter');
    assert.equal(electronToFlutter.allowed, false);
    assert.ok(electronToFlutter.reason && electronToFlutter.reason.includes('Flutter'));

    const flutterToWeb = canConvertProjectKind('bodock-flutter', 'bodock-web');
    assert.equal(flutterToWeb.allowed, false);
    assert.ok(flutterToWeb.reason && flutterToWeb.reason.includes('Flutter 프로젝트는 웹'));

    const flutterToElectron = canConvertProjectKind('bodock-flutter', 'electron-app');
    assert.equal(flutterToElectron.allowed, false);
  });
});

describe('electron/exporters/flutterBdmExporter.ts — conversion guard', () => {
  it('rejects projectKind: bodock-web with { ok: false } and Korean reason', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'codock-conv-test-'));
    try {
      const res = await exportFlutterBdm(
        {
          meta: {
            id: 'web-only-mod',
            name: 'Web Only Module',
            version: '1.0.0.0',
            author: 'tester',
            description: 'should be blocked',
            category: 'tools',
            projectKind: 'bodock-web',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
          },
          uiJson: SAMPLE_UI_JSON,
          tsCode: '',
          dartCode: '',
        },
        tmpDir,
      );
      assert.equal(res.ok, false);
      assert.equal(res.target, 'flutter-bdm');
      assert.ok(res.message.includes('웹 프로젝트는 Flutter'));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects projectKind: electron-app with { ok: false } and Korean reason', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'codock-conv-test-'));
    try {
      const res = await exportFlutterBdm(
        {
          meta: {
            id: 'electron-only-mod',
            name: 'Electron Only Module',
            version: '1.0.0.0',
            author: 'tester',
            description: 'should be blocked',
            category: 'tools',
            projectKind: 'electron-app',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
          },
          uiJson: SAMPLE_UI_JSON,
          tsCode: '',
          dartCode: '',
        },
        tmpDir,
      );
      assert.equal(res.ok, false);
      assert.equal(res.target, 'flutter-bdm');
      assert.ok(res.message.includes('웹 프로젝트는 Flutter'));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('UI enforcement, local build helper & docs', () => {
  it('ExportModal.tsx enforces canExportTarget, passes project.tsCode, and bundles local Flutter build helpers', () => {
    const src = readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.ok(src.includes('canExportTarget'));
    assert.ok(src.includes('CONVERSION_RULES_SUMMARY'));
    assert.ok(src.includes('buildLiveFlutterDartPreview('));
    assert.ok(src.includes('buildLiveFlutterStandaloneDartPreview('));
    assert.ok(src.includes('project.tsCode'));
    assert.ok(src.includes("zip.file('build-local.ps1'"));
    assert.ok(src.includes("zip.file('build-local.sh'"));
    assert.ok(src.includes("zip.file('BUILD_LOCAL.md'"));
  });

  it('ProjectSettingsModal.tsx enforces canConvertProjectKind', () => {
    const src = readFileSync(path.join(ROOT, 'src/panels/ProjectSettingsModal.tsx'), 'utf8');
    assert.ok(src.includes('canConvertProjectKind'));
    assert.ok(src.includes('projectKind'));
    assert.ok(src.includes('전환 불가'));
  });

  it('docs/FLUTTER_LOCAL_BUILD.md and scripts/build-flutter-local.mjs exist and CLI --help works', () => {
    const docPath = path.join(ROOT, 'docs/FLUTTER_LOCAL_BUILD.md');
    const scriptPath = path.join(ROOT, 'scripts/build-flutter-local.mjs');
    assert.ok(existsSync(docPath), 'docs/FLUTTER_LOCAL_BUILD.md must exist');
    assert.ok(existsSync(scriptPath), 'scripts/build-flutter-local.mjs must exist');

    const doc = readFileSync(docPath, 'utf8');
    assert.ok(doc.includes('웹 → 일렉트론'));
    assert.ok(doc.includes('플러터 앱 ↔ 플러터 BDM'));
    assert.ok(doc.includes('웹 → 플러터 전환 차단'));
    assert.ok(doc.includes('.github/workflows/build.yml'));

    const cliHelp = spawnSync(process.execPath, [scriptPath, '--help'], { encoding: 'utf8' });
    assert.equal(cliHelp.status, 0, cliHelp.stderr);
    assert.ok(cliHelp.stdout.includes('Codock Minimal Local Flutter Build Helper'));
  });
});

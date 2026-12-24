import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  analyzeDualRuntimeCompliance,
  buildDualBranchTemplateSnippet,
} = require('../dist-electron/sdk/dual-runtime-guard.js');
const { createCodockSDK } = require('../dist-electron/sdk/codock-sdk.js');
const { buildBrowserWebBdmPackage } = require('../dist-electron/sdk/web-bdm-browser.js');
const {
  buildWebBundleFiles,
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/electron/exporters/irTranspiler.js');
const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');
const { exportFlutterBdm } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
const { exportElectronApp } = require('../dist-electron/electron/exporters/electronExporter.js');

const ROOT = process.cwd();

const SAMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '공통 테스트 앱' },
    nodes: ['txt1', 'btn1'],
  },
  txt1: {
    type: { resolvedName: 'CodockText' },
    props: { compId: 'status_label', text: '준비' },
    nodes: [],
  },
  btn1: {
    type: { resolvedName: 'CodockButton' },
    props: { compId: 'run_btn', label: '실행' },
    nodes: [],
  },
});

function makeProject(tsCode, projectKind = 'bodock-web') {
  return {
    meta: {
      id: 'dual-runtime-demo',
      name: 'Dual Runtime Demo',
      version: '1.0.0',
      author: 'Codock',
      description: 'BDM + Standalone 공통 실행 테스트',
      category: 'education',
      projectKind,
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: SAMPLE_UI_JSON,
    tsCode,
  };
}

describe('Dual-Runtime (BDM + Standalone) Static Compliance Guard', () => {
  it('allows pure common API code as unified-common without branching', () => {
    const code = `
      codock.onStart(async () => {
        const saved = await codock.storage.get('count') ?? 0;
        codock.ui.setText('status_label', String(saved));
        codock.toast('공통 실행 완료');
      });
    `;
    const report = analyzeDualRuntimeCompliance(code);
    assert.equal(report.compliant, true);
    assert.equal(report.mode, 'unified-common');
    assert.deepEqual(report.hostApisUsed, []);
    assert.deepEqual(report.nodeApisUsed, []);
    assert.equal(report.violations.length, 0);
  });

  it('rejects unbranched Bo-dock Host-Only APIs (school, neis, timetable, cloud, kv, tbp, sysApi, widget, module.open, bodockCall)', () => {
    const cases = [
      ['codock.school.getInfo()', 'school'],
      ['codock.neis.getMeal({ offsetDays: 0 })', 'neis'],
      ['codock.timetable.getToday()', 'timetable'],
      ['codock.cloud.get("k")', 'cloud'],
      ['codock.kv.set("k", 1)', 'cloud'],
      ['codock.tbp.call("sync")', 'tbp'],
      ['codock.sysApi.call("auth", "me")', 'tbp'],
      ['codock.widget.getSize()', 'widget'],
      ['codock.module.open("calendar")', 'module'],
      ['bodockCall("school.getInfo", "{}")', 'dart-host'],
    ];

    for (const [expr, expectedCategory] of cases) {
      const report = analyzeDualRuntimeCompliance(`async function run() { return await ${expr}; }`);
      assert.equal(report.compliant, false, `Expected violation for ${expr}`);
      assert.equal(report.mode, 'violation');
      assert.ok(
        report.violations.some((v) => v.kind === 'unbranched-host-api' && v.category === expectedCategory),
        `Expected unbranched-host-api (${expectedCategory}) for ${expr}, got ${JSON.stringify(report.violations)}`
      );
    }
  });

  it('rejects unbranched codock.node.* usage when enforcing dual runtime', () => {
    const report = analyzeDualRuntimeCompliance(`
      async function saveLocal() {
        await codock.node.writeFile('./memo.txt', 'hello');
      }
    `);
    assert.equal(report.compliant, false);
    assert.ok(report.violations.some((v) => v.kind === 'unbranched-node-api' && v.category === 'node'));
  });

  it('accepts properly 2-branched codock.dual({ bdm, standalone }) with fallback fn or unsupported popup', () => {
    const codeWithFallback = `
      codock.onClick('run_btn', async () => {
        const info = await codock.dual({
          feature: '학교 정보',
          bdm: async () => await codock.school.getInfo(),
          standalone: async () => ({ schoolName: '로컬 설정 학교' }),
        });
        codock.ui.setText('status_label', info?.schoolName ?? '없음');
      });
    `;
    const r1 = analyzeDualRuntimeCompliance(codeWithFallback);
    assert.equal(r1.compliant, true, `Unexpected violations: ${JSON.stringify(r1.violations)}`);
    assert.equal(r1.mode, 'dual-branched');
    assert.equal(r1.dualBlockCount, 1);

    const codeWithUnsupported = `
      codock.onClick('run_btn', async () => {
        await codock.dual({
          feature: 'TBP 동기화',
          bdm: async () => await codock.tbp.call('sync', { ok: true }),
          standalone: 'unsupported',
        });
      });
    `;
    const r2 = analyzeDualRuntimeCompliance(codeWithUnsupported);
    assert.equal(r2.compliant, true, `Unexpected violations: ${JSON.stringify(r2.violations)}`);
    assert.equal(r2.mode, 'dual-branched');
    assert.equal(r2.dualBlockCount, 1);
  });

  it('rejects incomplete codock.dual (missing standalone or bdm) and cross-contaminated branches', () => {
    const missingStandalone = analyzeDualRuntimeCompliance(`
      codock.dual({ bdm: async () => await codock.timetable.getToday() });
    `);
    assert.equal(missingStandalone.compliant, false);
    assert.ok(missingStandalone.violations.some((v) => v.kind === 'missing-standalone-branch'));

    const missingBdm = analyzeDualRuntimeCompliance(`
      codock.dual({ standalone: async () => await codock.node.readFile('a.txt') });
    `);
    assert.equal(missingBdm.compliant, false);
    assert.ok(missingBdm.violations.some((v) => v.kind === 'missing-bdm-branch'));

    const hostInStandalone = analyzeDualRuntimeCompliance(`
      codock.dual({
        bdm: async () => await codock.school.getInfo(),
        standalone: async () => await codock.cloud.get('x'),
      });
    `);
    assert.equal(hostInStandalone.compliant, false);
    assert.ok(hostInStandalone.violations.some((v) => v.kind === 'host-api-in-standalone'));

    const nodeInBdm = analyzeDualRuntimeCompliance(`
      codock.dual({
        bdm: async () => await codock.node.readFile('a.txt'),
        standalone: async () => 'ok',
      });
    `);
    assert.equal(nodeInBdm.compliant, false);
    assert.ok(nodeInBdm.violations.some((v) => v.kind === 'node-api-in-bdm'));
  });

  it('accepts two-sided if (codock.env.isBdm) ... else ... and rejects one-sided if without else', () => {
    const twoSided = analyzeDualRuntimeCompliance(`
      async function loadTimetable() {
        if (codock.env.isBdm) {
          return await codock.timetable.getToday();
        } else {
          codock.showUnsupportedPopup('시간표 조회');
          return null;
        }
      }
    `);
    assert.equal(twoSided.compliant, true, `Unexpected violations: ${JSON.stringify(twoSided.violations)}`);
    assert.equal(twoSided.mode, 'dual-branched');

    const oneSided = analyzeDualRuntimeCompliance(`
      async function loadTimetable() {
        if (codock.env.isBdm) {
          return await codock.timetable.getToday();
        }
      }
    `);
    assert.equal(oneSided.compliant, false);
    assert.ok(oneSided.violations.some((v) => v.kind === 'missing-standalone-branch'));
  });

  it('prevents comment-delimiter spoofing inside strings while ignoring real comments/strings', () => {
    const spoofed = analyzeDualRuntimeCompliance(`
      const a = "/*";
      const school = await codock.school.getInfo();
      const b = "*/";
    `);
    assert.equal(spoofed.compliant, false);
    assert.ok(spoofed.violations.some((v) => v.kind === 'unbranched-host-api' && v.category === 'school'));

    const safeCommentAndString = analyzeDualRuntimeCompliance(`
      // codock.school.getInfo() is documented here
      const hint = "codock.timetable.getToday()";
      codock.toast(hint);
    `);
    assert.equal(safeCommentAndString.compliant, true);
    assert.equal(safeCommentAndString.mode, 'unified-common');

    const snippet = buildDualBranchTemplateSnippet('codock.school.getInfo');
    assert.ok(snippet.includes('codock.dual('));
    assert.ok(snippet.includes('bdm:'));
    assert.ok(snippet.includes('standalone:'));
  });
});

describe('Dual-Runtime SDK & Web Shim Behavior', () => {
  it('routes codock.dual to standalone/popup when BodockSDK is absent and to bdm when BodockSDK is present', async () => {
    const prevWindow = globalThis.window;
    const alerts = [];
    try {
      // 1) Standalone environment (no BodockSDK)
      globalThis.window = {
        alert: (msg) => alerts.push(msg),
        location: { search: '', hash: '' },
      };
      const standaloneSdk = createCodockSDK();
      assert.equal(standaloneSdk.env.mode, 'standalone');
      assert.equal(standaloneSdk.env.isBdm, false);
      assert.equal(standaloneSdk.env.isStandalone, true);

      let bdmCalled = false;
      const fallbackRes = await standaloneSdk.dual({
        bdm: async () => {
          bdmCalled = true;
          return 'from-bdm';
        },
        standalone: async () => 'from-standalone',
      });
      assert.equal(fallbackRes, 'from-standalone');
      assert.equal(bdmCalled, false);

      const unsupportedRes = await standaloneSdk.dual({
        feature: '시간표 조회',
        bdm: async () => 'from-bdm',
        standalone: 'unsupported',
      });
      assert.equal(unsupportedRes, null);
      assert.ok(alerts.some((m) => String(m).includes('시간표 조회') && String(m).includes('Bo-dock')));

      // 2) Bo-dock BDM environment (BodockSDK present)
      globalThis.window = {
        BodockSDK: { version: '2.0.0' },
        location: { search: '', hash: '' },
      };
      const bdmSdk = createCodockSDK();
      assert.equal(bdmSdk.env.mode, 'bdm');
      assert.equal(bdmSdk.env.isBdm, true);
      assert.equal(bdmSdk.env.isStandalone, false);

      let standaloneCalled = false;
      const bdmRes = await bdmSdk.dual({
        bdm: async () => 'from-bdm',
        standalone: async () => {
          standaloneCalled = true;
          return 'from-standalone';
        },
      });
      assert.equal(bdmRes, 'from-bdm');
      assert.equal(standaloneCalled, false);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }
  });

  it('embeds env, showUnsupportedPopup, dual, cloud, and tbp into generated Web bundle shim', () => {
    const bundle = buildWebBundleFiles({
      id: 'dual-shim-test',
      name: 'Dual Shim Test',
      projectKind: 'bodock-web',
      uiJson: SAMPLE_UI_JSON,
      tsCode: `codock.onStart(() => codock.toast(codock.env.mode));`,
    });
    assert.ok(bundle.js.includes('showUnsupportedPopup'), 'Web shim must include showUnsupportedPopup');
    assert.ok(bundle.js.includes('async dual(handlers)'), 'Web shim must include dual()');
    assert.ok(bundle.js.includes('cloud: {'), 'Web shim must include cloud namespace');
    assert.ok(bundle.js.includes('tbp: {'), 'Web shim must include tbp namespace');
  });
});

describe('Dual-Runtime Flutter BDM & Flutter Standalone Codegen', () => {
  it('compiles codock.dual, codock.env, codock.showUnsupportedPopup, school, timetable, cloud, and tbp across BDM and Standalone Dart', () => {
    const tsCode = `
      codock.onClick('run_btn', async () => {
        const res = await codock.dual({
          feature: '학교 시간표',
          bdm: async () => {
            const info = await codock.school.getInfo();
            const tt = await codock.timetable.getToday();
            await codock.cloud.set('last', info);
            await codock.tbp.call('ping', { ok: true });
            return tt;
          },
          standalone: 'unsupported',
        });
        if (codock.env.isBdm) {
          codock.ui.setText('status_label', String(res));
        } else {
          codock.showUnsupportedPopup('학교 시간표');
        }
      });
    `;

    const bdmDart = buildFlutterDartSource({ name: 'Dual Flutter', uiJson: SAMPLE_UI_JSON, tsCode });
    assert.ok(bdmDart.includes('const bool _kCodockEmbeddedHost = true;'), 'BDM Dart must set _kCodockEmbeddedHost = true');
    assert.ok(bdmDart.includes('Future<dynamic> _codockDual('), 'BDM Dart must emit _codockDual helper');
    assert.ok(bdmDart.includes('void _codockShowUnsupportedPopup('), 'BDM Dart must emit _codockShowUnsupportedPopup');
    assert.ok(bdmDart.includes("Future<dynamic> _bodockHostCall("), 'BDM Dart must emit _bodockHostCall');
    assert.ok(bdmDart.includes("_bodockHostCall('school.getInfo'"), 'BDM Dart must compile codock.school.getInfo');
    assert.ok(bdmDart.includes("_bodockHostCall('timetable.getToday'"), 'BDM Dart must compile codock.timetable.getToday');
    assert.ok(bdmDart.includes("_bodockHostCall('cloud.set'"), 'BDM Dart must compile codock.cloud.set');
    assert.ok(bdmDart.includes("_bodockHostCall('tbp.call'"), 'BDM Dart must compile codock.tbp.call');

    const standaloneDart = buildFlutterStandaloneDartSource({ name: 'Dual Flutter', uiJson: SAMPLE_UI_JSON, tsCode });
    assert.ok(standaloneDart.includes('const bool _kCodockEmbeddedHost = false;'), 'Standalone Dart must set _kCodockEmbeddedHost = false');
    assert.ok(standaloneDart.includes('Future<dynamic> _codockDual('), 'Standalone Dart must include _codockDual helper');
    assert.ok(standaloneDart.includes('showDialog<void>('), 'Standalone Dart must include Material AlertDialog popup');
  });
});

describe('Exporters & ExportModal Dual-Runtime Gate', () => {
  it('blocks unbranched host APIs with DUAL_RUNTIME_REQUIRED when enforceDualRuntime is true and allows unified/dual code', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-dual-test-'));
    try {
      const unbranchedWeb = makeProject(`codock.onStart(async () => { await codock.school.getInfo(); });`, 'bodock-web');
      const branchedWeb = makeProject(
        `codock.onStart(async () => {
          await codock.dual({
            feature: '학교 정보',
            bdm: async () => await codock.school.getInfo(),
            standalone: 'unsupported',
          });
        });`,
        'bodock-web'
      );

      // 1) Browser Web BDM
      const bFail = await buildBrowserWebBdmPackage(unbranchedWeb, { enforceDualRuntime: true });
      assert.equal(bFail.ok, false);
      assert.equal(bFail.errorCode, 'DUAL_RUNTIME_REQUIRED');

      const bPass = await buildBrowserWebBdmPackage(branchedWeb, { enforceDualRuntime: true });
      assert.equal(bPass.ok, true, `Expected browser web.BDM pass, got: ${bPass.ok ? '' : bPass.message}`);

      // 2) Desktop Web BDM
      const wFail = await exportWebBdm(unbranchedWeb, tmpDir, { enforceDualRuntime: true });
      assert.equal(wFail.ok, false);
      assert.equal(wFail.errorCode, 'DUAL_RUNTIME_REQUIRED');

      const wPass = await exportWebBdm(branchedWeb, tmpDir, { enforceDualRuntime: true });
      assert.equal(wPass.ok, true, `Expected desktop web.BDM pass, got: ${wPass.message}`);

      // 3) Flutter BDM
      const unbranchedFlutter = makeProject(`codock.onStart(async () => { await codock.timetable.getToday(); });`, 'bodock-flutter');
      const fFail = await exportFlutterBdm(unbranchedFlutter, tmpDir, { enforceDualRuntime: true });
      assert.equal(fFail.ok, false);
      assert.equal(fFail.errorCode, 'DUAL_RUNTIME_REQUIRED');

      // 4) Electron Standalone
      const unbranchedElectron = makeProject(`codock.onStart(async () => { await codock.tbp.call('sync'); });`, 'electron-app');
      const eFail = await exportElectronApp(unbranchedElectron, ['linux-x64'], tmpDir, false, { enforceDualRuntime: true });
      assert.equal(eFail[0].ok, false);
      assert.equal(eFail[0].errorCode, 'DUAL_RUNTIME_REQUIRED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('wires dual-runtime status card, toggle, snippet button, and DUAL_RUNTIME_REQUIRED gate in ExportModal.tsx', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('analyzeDualRuntimeCompliance'));
    assert.ok(modalSrc.includes('buildDualBranchTemplateSnippet'));
    assert.ok(modalSrc.includes('data-testid="codock-export-dual-runtime-card"'));
    assert.ok(modalSrc.includes('id="export-enforce-dual-runtime"'));
    assert.ok(modalSrc.includes("errorCode: 'DUAL_RUNTIME_REQUIRED'"));
  });
});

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
const { buildBrowserWebBdmPackage, buildWebDeployBundleFiles } = require('../dist-electron/sdk/web-bdm-browser.js');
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

  it('treats codock.kv.* as a universal common API (allowed without branching)', () => {
    const kvReport = analyzeDualRuntimeCompliance(`
      codock.onClick('run_btn', async () => {
        await codock.kv.set('theme', 'dark');
        const v = await codock.kv.get('theme');
        codock.ui.setText('status_label', v ?? 'none');
      });
    `);
    assert.equal(kvReport.compliant, true, `Unexpected kv violations: ${JSON.stringify(kvReport.violations)}`);
    assert.equal(kvReport.mode, 'unified-common');
    assert.deepEqual(kvReport.hostApisUsed, []);
  });

  it('rejects unbranched Bo-dock Host-Only APIs (school, neis, timetable, cloud, tbp, sysApi, widget, module.open, bodockCall)', () => {
    const cases = [
      ['codock.school.getInfo()', 'school'],
      ['codock.neis.getMeal({ offsetDays: 0 })', 'neis'],
      ['codock.timetable.getToday()', 'timetable'],
      ['codock.cloud.get("k")', 'cloud'],
      ['codock.tbp.call("sync")', 'tbp'],
      ['codock.sysApi.call("auth", "me")', 'tbp'],
      ['codock.widget.getSize()', 'widget'],
      ['codock.module.open("calendar")', 'module'],
      ['bodockCall("ipc.call", "{}")', 'dart-host'],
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
      assert.ok(alerts.some((m) => String(m).includes('시간표 조회') && String(m).includes('BDM 환경 전용')));

      // 2) Standalone kernel injecting lightweight BodockSDK with hostMode: 'standalone'
      const injectedKvStore = new Map();
      globalThis.window = {
        alert: (msg) => alerts.push(msg),
        BodockSDK: {
          version: '2.1.0',
          hostMode: 'standalone',
          capabilities: ['kv', 'toast'],
          can: (f) => f === 'kv' || f === 'toast',
          kv: {
            get: async (k) => injectedKvStore.get(k) ?? null,
            set: async (k, v) => { injectedKvStore.set(k, v); },
            remove: async (k) => { injectedKvStore.delete(k); },
          },
        },
        location: { search: '', hash: '' },
      };
      const standaloneInjectedSdk = createCodockSDK();
      assert.equal(standaloneInjectedSdk.env.mode, 'standalone');
      assert.equal(standaloneInjectedSdk.env.hostMode, 'standalone');
      assert.equal(standaloneInjectedSdk.env.isBdm, false);
      assert.equal(standaloneInjectedSdk.env.isStandalone, true);
      assert.equal(standaloneInjectedSdk.env.can('kv'), true);
      assert.equal(standaloneInjectedSdk.env.can('neis'), false);
      await standaloneInjectedSdk.kv.set('k1', 'v1');
      assert.equal(await standaloneInjectedSdk.kv.get('k1'), 'v1');
      const injectedDualRes = await standaloneInjectedSdk.dual({
        bdm: async () => 'from-bdm',
        standalone: async () => 'from-standalone-injected',
      });
      assert.equal(injectedDualRes, 'from-standalone-injected');

      // 3) Bo-dock BDM environment (legacy kernel omitting hostMode defaults to 'full')
      const ipcCalls = [];
      globalThis.window = {
        BodockSDK: { version: '2.0.0' },
        bodockCall: async (action, payloadJson) => {
          ipcCalls.push({ action, payload: JSON.parse(payloadJson) });
          return JSON.stringify({ ok: true, data: { synced: true } });
        },
        location: { search: '', hash: '' },
      };
      const bdmSdk = createCodockSDK();
      assert.equal(bdmSdk.env.mode, 'bdm');
      assert.equal(bdmSdk.env.hostMode, 'full');
      assert.equal(bdmSdk.env.isBdm, true);
      assert.equal(bdmSdk.env.isStandalone, false);
      const cloudVal = await bdmSdk.cloud.get('profile');
      const tbpVal = await bdmSdk.tbp.call('ping', { ok: 1 });
      assert.deepEqual(cloudVal, { synced: true });
      assert.deepEqual(tbpVal, { synced: true });
      assert.equal(ipcCalls[0].action, 'ipc.call');
      assert.equal(ipcCalls[0].payload.channel, 'cloud-core.get');
      assert.equal(ipcCalls[1].action, 'ipc.call');
      assert.equal(ipcCalls[1].payload.channel, 'sys-tbp.ping');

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
    assert.ok(bundle.js.includes("'cloud-core.get'"), 'Web shim must route cloud via ipc.call cloud-core.*');
    assert.ok(bundle.js.includes("'sys-tbp.'"), 'Web shim must route tbp via ipc.call sys-tbp.*');
    assert.ok(!bundle.js.includes('sys.cloud-core.'), 'Web shim must not keep legacy sys.cloud-core.* calls');
    assert.ok(!bundle.js.includes('sys.tbp.'), 'Web shim must not keep legacy sys.tbp.* calls');
  });
});

describe('Dual-Runtime Flutter BDM & Flutter Standalone Codegen', () => {
  it('uses runtime _codockIsHost() and kernel-contract ipc.call across BDM and Standalone Dart with zero legacy actions', () => {
    const tsCode = `
      codock.onClick('run_btn', async () => {
        const res = await codock.dual({
          feature: '학교 시간표',
          bdm: async () => {
            const info = await codock.school.getInfo();
            const meal = await codock.neis.getMeal({ offsetDays: 0 });
            const tt = await codock.timetable.getToday();
            await codock.cloud.set('last', info);
            await codock.tbp.call('ping', { ok: true });
            return meal ?? tt;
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
    assert.ok(bdmDart.includes("import 'dart:convert';"), 'BDM Dart must import dart:convert');
    assert.ok(!bdmDart.includes('_kCodockEmbeddedHost'), 'BDM Dart must NOT emit _kCodockEmbeddedHost constant');
    assert.ok(bdmDart.includes("bodockCallSync('bridge.hostMode', '{}')"), 'BDM Dart must query bridge.hostMode at runtime');
    assert.ok(bdmDart.includes("decoded['hostMode'] == 'full'"), 'BDM Dart must check hostMode == full');
    assert.ok(bdmDart.includes('Future<dynamic> _bodockIpcCall('), 'BDM Dart must emit _bodockIpcCall');
    assert.ok(bdmDart.includes("bodockCall(\n      'ipc.call',\n      jsonEncode("), 'BDM Dart must invoke kernel ipc.call with jsonEncode');
    assert.ok(bdmDart.includes("code == 'E_HOST_API_UNAVAILABLE'"), 'BDM Dart must handle E_HOST_API_UNAVAILABLE');
    assert.ok(bdmDart.includes('_showUnavailable('), 'BDM Dart must route unavailable responses to _showUnavailable');
    assert.ok(!bdmDart.includes("bodockCall('neis."), 'BDM Dart must NOT emit legacy bodockCall(neis.*) action');
    assert.ok(!bdmDart.includes("bodockCall('sysApi."), 'BDM Dart must NOT emit legacy bodockCall(sysApi.*) action');
    assert.ok(!bdmDart.includes("bodockCall('kv."), 'BDM Dart must NOT emit legacy bodockCall(kv.*) action');
    assert.ok(bdmDart.includes('Future<dynamic> _codockDual('), 'BDM Dart must emit _codockDual helper');
    assert.ok(bdmDart.includes("_bodockHostCall('school.getInfo'"), 'BDM Dart must compile codock.school.getInfo');
    assert.ok(bdmDart.includes("_bodockHostCall('timetable.getToday'"), 'BDM Dart must compile codock.timetable.getToday');
    assert.ok(bdmDart.includes("_bodockHostCall('cloud.set'"), 'BDM Dart must compile codock.cloud.set');
    assert.ok(bdmDart.includes("_bodockHostCall('tbp.call'"), 'BDM Dart must compile codock.tbp.call');

    const standaloneDart = buildFlutterStandaloneDartSource({ name: 'Dual Flutter', uiJson: SAMPLE_UI_JSON, tsCode });
    assert.ok(!standaloneDart.includes('_kCodockEmbeddedHost'), 'Standalone Dart must NOT emit _kCodockEmbeddedHost');
    assert.ok(standaloneDart.includes('{"ok":true,"hostMode":"standalone"}'), 'Standalone stub must return hostMode standalone');
    assert.ok(standaloneDart.includes('E_HOST_API_UNAVAILABLE'), 'Standalone async stub must return E_HOST_API_UNAVAILABLE');
    assert.ok(standaloneDart.includes('Future<dynamic> _codockDual('), 'Standalone Dart must include _codockDual helper');
    assert.ok(standaloneDart.includes('showDialog<void>('), 'Standalone Dart must include Material AlertDialog popup');
  });
});

describe('Exporters, IPC, CLI, MCP & Starter/Block Dual-Runtime Enforcement', () => {
  it('enforces dual-runtime by default (omitted opts) and supports explicit opt-out across all exporters', async () => {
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

      // 1) Browser Web BDM (default ON, explicit opt-out works)
      const bFailDefault = await buildBrowserWebBdmPackage(unbranchedWeb);
      assert.equal(bFailDefault.ok, false);
      assert.equal(bFailDefault.errorCode, 'DUAL_RUNTIME_REQUIRED');

      const bOptOut = await buildBrowserWebBdmPackage(unbranchedWeb, { enforceDualRuntime: false });
      assert.equal(bOptOut.ok, true, `Expected opt-out browser web.BDM pass, got: ${bOptOut.ok ? '' : bOptOut.message}`);

      const bPass = await buildBrowserWebBdmPackage(branchedWeb);
      assert.equal(bPass.ok, true, `Expected browser web.BDM pass, got: ${bPass.ok ? '' : bPass.message}`);

      // 2) Desktop Web BDM (default ON)
      const wFailDefault = await exportWebBdm(unbranchedWeb, tmpDir);
      assert.equal(wFailDefault.ok, false);
      assert.equal(wFailDefault.errorCode, 'DUAL_RUNTIME_REQUIRED');

      const wPass = await exportWebBdm(branchedWeb, tmpDir);
      assert.equal(wPass.ok, true, `Expected desktop web.BDM pass, got: ${wPass.message}`);

      // 3) Flutter BDM (default ON)
      const unbranchedFlutter = makeProject(`codock.onStart(async () => { await codock.timetable.getToday(); });`, 'bodock-flutter');
      const fFailDefault = await exportFlutterBdm(unbranchedFlutter, tmpDir);
      assert.equal(fFailDefault.ok, false);
      assert.equal(fFailDefault.errorCode, 'DUAL_RUNTIME_REQUIRED');

      // 4) Electron Standalone (default ON)
      const unbranchedElectron = makeProject(`codock.onStart(async () => { await codock.tbp.call('sync'); });`, 'electron-app');
      const eFailDefault = await exportElectronApp(unbranchedElectron, ['linux-x64'], tmpDir, false);
      assert.equal(eFailDefault[0].ok, false);
      assert.equal(eFailDefault[0].errorCode, 'DUAL_RUNTIME_REQUIRED');

      // 5) Web Deploy bundle (default ON, explicit opt-out works, branched passes)
      await assert.rejects(
        () => buildWebDeployBundleFiles(unbranchedWeb),
        (err) => err && err.errorCode === 'DUAL_RUNTIME_REQUIRED',
        'buildWebDeployBundleFiles must enforce dual-runtime by default'
      );
      await assert.rejects(
        () => buildWebDeployBundleFiles(unbranchedWeb, { enforceDualRuntime: true }),
        (err) => err && err.errorCode === 'DUAL_RUNTIME_REQUIRED',
        'buildWebDeployBundleFiles must reject unbranched host API when enforceDualRuntime=true'
      );
      const deployOptOut = await buildWebDeployBundleFiles(unbranchedWeb, { enforceDualRuntime: false });
      assert.ok(deployOptOut.files['index.html'] && deployOptOut.files['app.js']);
      const deployBranched = await buildWebDeployBundleFiles(branchedWeb);
      assert.ok(deployBranched.files['index.html'] && deployBranched.files['app.js']);

      // 6) Web Deploy bundle blocks bodock-flutter & Electron-only codock.node.* even with opt-out
      const flutterProject = makeProject(`codock.onStart(() => {});`, 'bodock-flutter');
      await assert.rejects(
        () => buildWebDeployBundleFiles(flutterProject, { enforceDualRuntime: false }),
        (err) => err && err.errorCode === 'UNSUPPORTED_TARGET',
        'buildWebDeployBundleFiles must reject bodock-flutter projects'
      );
      const nodeOnlyProject = makeProject(
        `codock.onStart(async () => { await codock.node.readFile('a.txt'); });`,
        'electron-app'
      );
      await assert.rejects(
        () => buildWebDeployBundleFiles(nodeOnlyProject, { enforceDualRuntime: false }),
        (err) => err && err.errorCode === 'WEB_INCOMPATIBLE',
        'buildWebDeployBundleFiles must reject Electron-only codock.node.* projects'
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('forwards enforceDualRuntime through ExportModal, Electron IPC, CLI, and MCP without bypasses', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('analyzeDualRuntimeCompliance'));
    assert.ok(modalSrc.includes('buildDualBranchTemplateSnippet'));
    assert.ok(modalSrc.includes('data-testid="codock-export-dual-runtime-card"'));
    assert.ok(modalSrc.includes('id="export-enforce-dual-runtime"'));
    assert.ok(modalSrc.includes("errorCode: 'DUAL_RUNTIME_REQUIRED'"));
    assert.ok(modalSrc.includes('{ storePrFolder: true, enforceDualRuntime }'));
    assert.ok(modalSrc.includes('{ signal, enforceDualRuntime }'));
    assert.ok(modalSrc.includes('{ enforceDualRuntime }'));
    assert.ok(modalSrc.includes('buildWebDeployBundleFiles(project, { enforceDualRuntime })'));

    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    assert.ok(mainSrc.includes('enforceDualRuntime: opts?.enforceDualRuntime !== false'));

    const cliSrc = fs.readFileSync(path.join(ROOT, 'sdk/codock-cli.mjs'), 'utf8');
    assert.ok(cliSrc.includes('--allow-unbranched-host-api'));
    assert.ok(cliSrc.includes('{ enforceDualRuntime }'));
    assert.ok(cliSrc.includes("cmd === 'pack-web-deploy'"));
    assert.ok(cliSrc.includes('buildWebDeployBundleFiles(project, { enforceDualRuntime })'));

    const mcpSrc = fs.readFileSync(path.join(ROOT, 'electron/mcp/mcpServer.ts'), 'utf8');
    assert.ok(mcpSrc.includes('enforceDualRuntime = args.enforceDualRuntime !== false'));
  });
});

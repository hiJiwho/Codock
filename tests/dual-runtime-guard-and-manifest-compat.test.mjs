import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { analyzeDualRuntimeCompliance } = require('../dist-electron/sdk/dual-runtime-guard.js');
const { createCodockSDK } = require('../dist-electron/sdk/codock-sdk.js');
const { assembleWebBundleFiles } = require('../dist-electron/sdk/ir-core.js');
const { buildFlutterDartSource } = require('../dist-electron/sdk/ir-core.js');
const {
  buildBdmManifest,
  validateBdmManifest,
  validateForStorePr,
  inferPermissionsFromCode,
  DEFAULT_EVC_FORMAT,
  DEFAULT_BRIDGE_PROTOCOL,
} = require('../dist-electron/sdk/bdm-manifest.js');

describe('Dual-Runtime Guard: else-if chains & ternary expressions', () => {
  it('accepts if (codock.env.isBdm) ... else if (codock.env.isStandalone) ...', () => {
    const code = `
      codock.onStart(async () => {
        if (codock.env.isBdm) {
          await codock.school.getProfile();
        } else if (codock.env.isStandalone) {
          codock.showUnsupportedPopup('학교 프로필');
        }
      });
    `;
    const report = analyzeDualRuntimeCompliance(code);
    assert.equal(report.compliant, true, report.summaryKo);
    assert.equal(report.mode, 'dual-branched');
    assert.equal(report.dualBlockCount, 1);
  });

  it('accepts if (codock.env.isBdm) ... else if (flag) ... else ...', () => {
    const code = `
      async function run(flag) {
        if (codock.env.isBdm) {
          return await codock.neis.getMeal({ offsetDays: 0 });
        } else if (flag) {
          return await codock.node.readFile('meal.json');
        } else {
          return null;
        }
      }
    `;
    const report = analyzeDualRuntimeCompliance(code);
    assert.equal(report.compliant, true, report.summaryKo);
    assert.equal(report.mode, 'dual-branched');
  });

  it('flags host API mistakenly placed inside else-if standalone branch', () => {
    const code = `
      async function run(flag) {
        if (codock.env.isBdm) {
          return await codock.school.getProfile();
        } else if (flag) {
          return await codock.neis.getMeal({ offsetDays: 0 });
        } else {
          return null;
        }
      }
    `;
    const report = analyzeDualRuntimeCompliance(code);
    assert.equal(report.compliant, false);
    assert.ok(
      report.violations.some((v) => v.kind === 'host-api-in-standalone' && v.api === 'codock.neis.getMeal'),
      `Expected host-api-in-standalone violation, got: ${JSON.stringify(report.violations)}`
    );
  });

  it('flags incomplete else-if chain without final else as missing-standalone-branch', () => {
    const code = `
      async function run(flag) {
        if (codock.env.isBdm) {
          return await codock.school.getProfile();
        } else if (flag) {
          return 'partial';
        }
      }
    `;
    const report = analyzeDualRuntimeCompliance(code);
    assert.equal(report.compliant, false);
    assert.ok(
      report.violations.some((v) => v.kind === 'missing-standalone-branch' && v.api === 'codock.school.getProfile'),
      `Expected missing-standalone-branch violation, got: ${JSON.stringify(report.violations)}`
    );
  });

  it('accepts ternary dual-runtime branching for JS/TS and Dart _codockIsHost()', () => {
    const jsCode = `
      const profile = codock.env.isBdm ? await codock.school.getProfile() : null;
      const data = !codock.env.isBdm ? await codock.node.readFile('a.txt') : await codock.cloud.get('a');
      const tt = (codock.env.isStandalone) ? [] : await codock.timetable.getToday();
    `;
    const jsReport = analyzeDualRuntimeCompliance(jsCode);
    assert.equal(jsReport.compliant, true, jsReport.summaryKo);
    assert.equal(jsReport.mode, 'dual-branched');
    assert.equal(jsReport.dualBlockCount, 3);

    const dartCode = `final res = _codockIsHost() ? await bodockCall('ipc.call', '{}') : 'standalone';`;
    const dartReport = analyzeDualRuntimeCompliance(dartCode);
    assert.equal(dartReport.compliant, true, dartReport.summaryKo);
    assert.equal(dartReport.dualBlockCount, 1);
  });

  it('flags host API in standalone branch of ternary and rejects OR-weakened ternary', () => {
    const swapped = `const x = codock.env.isBdm ? null : await codock.school.getProfile();`;
    const swappedReport = analyzeDualRuntimeCompliance(swapped);
    assert.equal(swappedReport.compliant, false);
    assert.ok(
      swappedReport.violations.some((v) => v.kind === 'host-api-in-standalone'),
      `Expected host-api-in-standalone, got: ${JSON.stringify(swappedReport.violations)}`
    );

    const orWeakened = `const x = allowBypass || codock.env.isBdm ? await codock.school.getProfile() : null;`;
    const orReport = analyzeDualRuntimeCompliance(orWeakened);
    assert.equal(orReport.compliant, false);
    assert.ok(
      orReport.violations.some((v) => v.kind === 'unbranched-host-api'),
      `Expected unbranched-host-api for OR-weakened ternary, got: ${JSON.stringify(orReport.violations)}`
    );
  });

  it('stops semicolon-free ternary alternate at ASI newline boundary', () => {
    const code = `
      const a = codock.env.isBdm
        ? await codock.school.getProfile()
        : null
      const leaked = await codock.neis.getMeal({ offsetDays: 0 })
    `;
    const report = analyzeDualRuntimeCompliance(code);
    assert.equal(report.compliant, false);
    assert.ok(
      report.violations.some((v) => v.kind === 'unbranched-host-api' && v.api === 'codock.neis.getMeal'),
      `Expected unbranched-host-api on line after ASI ternary, got: ${JSON.stringify(report.violations)}`
    );
  });
});

describe('E_HOST_API_UNAVAILABLE response parsing consistency', () => {
  it('parses E_HOST_API_UNAVAILABLE, generic error envelopes, empty strings, and plain text safely in codock-sdk', async () => {
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevWarn = console.warn;
    const responses = [
      '{"ok":false,"code":"E_HOST_API_UNAVAILABLE"}',
      '{"ok":false,"code":"E_PERMISSION_DENIED"}',
      'plain-non-json-response',
      '',
      '{"ok":true,"data":{"saved":true}}',
    ];
    let idx = 0;
    const popups = [];

    try {
      console.warn = (...args) => popups.push(args.join(' '));
      globalThis.window = {
        BodockSDK: {
          env: { hostMode: 'full', capabilities: ['cloud', 'tbp'] },
        },
        bodockCall: async () => responses[idx++],
      };
      delete globalThis.document;

      const sdk = createCodockSDK('compat-test');
      const r1 = await sdk.cloud.get('k1');
      assert.equal(r1, null);
      assert.equal(popups.length, 1);
      assert.match(popups[0], /cloud-core\.get/);

      const r2 = await sdk.cloud.get('k2');
      assert.equal(r2, null);
      assert.equal(popups.length, 1, 'Non-unavailable error must not trigger unsupported popup');

      const r3 = await sdk.tbp.call('ping');
      assert.equal(r3, 'plain-non-json-response');

      const r4 = await sdk.cloud.get('k4');
      assert.equal(r4, null);

      const r5 = await sdk.cloud.get('k5');
      assert.deepEqual(r5, { saved: true });
    } finally {
      console.warn = prevWarn;
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    }
  });

  it('emits shared parseHostIpcResponse in web shim and null/empty guard in Flutter _bodockIpcCall', () => {
    const bundle = assembleWebBundleFiles(
      {
        id: 'ipc-test',
        name: 'Ipc Test',
        uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'CanvasRoot' }, nodes: [] } }),
        tsCode: `codock.onStart(() => {});`,
      },
      `codock.onStart(() => {});`
    );
    assert.ok(bundle.js.includes('const parseHostIpcResponse = (raw, featureLabel) =>'), 'Web shim must define parseHostIpcResponse');
    assert.ok(bundle.js.includes("return parseHostIpcResponse(raw, '클라우드 저장소')"), 'Web cloud.get must use parseHostIpcResponse');
    assert.match(bundle.js, /return parseHostIpcResponse\(raw, 'TBP \(' \+ (?:String\(action\)|cleanAction) \+ '\)'\)/, 'Web tbp.call must use parseHostIpcResponse');

    const dart = buildFlutterDartSource({
      name: 'Ipc Flutter',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'CanvasRoot' }, nodes: [] } }),
      tsCode: `
        codock.onStart(async () => {
          await codock.dual({
            feature: '클라우드',
            bdm: async () => await codock.cloud.get('k'),
            standalone: 'unsupported',
          });
        });
      `,
    });
    assert.ok(
      dart.includes('if (raw == null || (raw is String && raw.isEmpty)) return null;'),
      'Flutter _bodockIpcCall must return null on null or empty string'
    );
  });
});

describe('bdm-manifest compat (CG-6) & inferPermissionsFromCode cloud/tbp (CG-8)', () => {
  it('populates binary compatibility compat fields for web and flutter manifests and validates them', () => {
    const baseProject = {
      meta: {
        id: 'sample-compat-mod',
        name: 'Compat Mod',
        version: '1.0.0',
        author: 'Tester',
        description: 'Compat test module',
        category: 'utility',
      },
      tsCode: `codock.onStart(() => codock.toast('hi'));`,
    };

    const webManifest = buildBdmManifest(baseProject, { kind: 'web' });
    assert.deepEqual(webManifest.compat, {
      minKernelVersion: webManifest.minKernelVersion,
      runtime: 'web',
      bridgeProtocol: DEFAULT_BRIDGE_PROTOCOL,
      dualRuntime: true,
    });
    assert.deepEqual(validateBdmManifest(webManifest), []);

    const flutterManifest = buildBdmManifest(baseProject, { kind: 'flutter' });
    assert.deepEqual(flutterManifest.compat, {
      minKernelVersion: flutterManifest.minKernelVersion,
      runtime: 'flutter_eval',
      evcFormat: DEFAULT_EVC_FORMAT,
      bridgeProtocol: DEFAULT_BRIDGE_PROTOCOL,
      dualRuntime: true,
    });
    assert.deepEqual(validateBdmManifest(flutterManifest), []);

    const badRuntimeErrors = validateBdmManifest({
      ...flutterManifest,
      compat: { ...flutterManifest.compat, runtime: 'web' },
    });
    assert.ok(badRuntimeErrors.some((e) => e.includes('compat.runtime')), `Expected runtime mismatch error, got: ${badRuntimeErrors}`);

    const badEvcErrors = validateBdmManifest({
      ...flutterManifest,
      compat: { ...flutterManifest.compat, evcFormat: 'invalid format!' },
    });
    assert.ok(badEvcErrors.some((e) => e.includes('compat.evcFormat')), `Expected evcFormat error, got: ${badEvcErrors}`);
  });

  it('infers cloud-core and ipc permissions for cloud/tbp/sysApi host APIs without false positives on public APIs', () => {
    assert.ok(inferPermissionsFromCode(`await codock.cloud.get('k');`).includes('cloud-core'));
    assert.ok(inferPermissionsFromCode(`await BodockSDK.cloud.set('k', 1);`).includes('cloud-core'));
    assert.ok(inferPermissionsFromCode(`await _bodockHostCall('cloud.get', {'key': 'k'});`).includes('cloud-core'));

    assert.ok(inferPermissionsFromCode(`await codock.tbp.call('sync', {});`).includes('ipc'));
    assert.ok(inferPermissionsFromCode(`await codock.sysApi.call('auth', 'me');`).includes('ipc'));
    assert.ok(inferPermissionsFromCode(`await _bodockHostCall('tbp.call', {'action': 'sync'});`).includes('ipc'));

    const publicOnlyPerms = inferPermissionsFromCode(`
      await codock.school.getProfile();
      await codock.neis.getMeal({ offsetDays: 0 });
      await codock.timetable.getToday();
      await codock.kv.get('k');
    `);
    assert.ok(!publicOnlyPerms.includes('cloud-core'));
    assert.ok(!publicOnlyPerms.includes('ipc'));

    const storeManifest = buildBdmManifest(
      {
        meta: {
          id: 'cloud-tbp-mod',
          name: 'Cloud TBP Mod',
          version: '1.0.0',
          author: 'Tester',
          description: 'Uses cloud and tbp',
          category: 'utility',
        },
        tsCode: `await codock.cloud.get('k'); await codock.tbp.call('sync');`,
      },
      { kind: 'web' }
    );
    assert.ok(storeManifest.permissions.includes('cloud-core'));
    assert.ok(storeManifest.permissions.includes('ipc'));
    const prCheck = validateForStorePr(storeManifest);
    assert.equal(prCheck.valid, false);
    assert.equal(prCheck.reviewPolicy, 'rejected');
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

const extensionModule = () => require(path.join(ROOT, 'dist-electron/sdk/codock-sdk-extension.js'));
const studioModule = () => require(path.join(ROOT, 'dist-electron/sdk/studio-mode.js'));
const blockifyModule = () => require(path.join(ROOT, 'dist-electron/sdk/library-blockify.js'));
const registryModule = () => require(path.join(ROOT, 'dist-electron/sdk/sdk-registry.js'));

// Same helper the R70/R71 tests use to exercise `src/logic/codockBlocks.ts` (not part of the
// electron tsconfig build) against the real `blockly` package installed in node_modules.
function loadTsModule(relPath) {
  const ts = require('typescript');
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', outputText);
  fn((spec) => require(spec), mod.exports, mod);
  return mod.exports;
}

const loadSampleManifest = () => JSON.parse(readLf('samples/codock-sdk-sample/codock-sdk.json'));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

describe('Round 80 — Studio switch keeps workspace block definitions/generators (CDK-R80-01)', () => {
  it('CDK-R80-01a: BlocklyWorkspace syncs all installed SDK extensions in studio mode while the toolbox stays filtered', () => {
    const ws = readLf('src/logic/BlocklyWorkspace.tsx');
    // R79 source contract (tests/codock-round79-sdk-studio.test.mjs:922) must stay intact.
    assert.match(ws, /syncDynamicSdkExtensions\(sdkExtensions\)/);
    assert.match(ws, /CDK-R80-01/);
    assert.match(
      ws,
      /if \(studioMode === undefined\) \{\s*syncDynamicSdkExtensions\(sdkExtensions\);\s*\} else \{\s*syncDynamicSdkExtensions\(installedSdkExtensions\);\s*\}/,
    );
    // The toolbox (and project key) still use the studio-filtered list.
    assert.match(ws, /filterExtensionsForStudio<InstalledCodockSdkExtension>\(installedSdkExtensions, studioMode\)/);
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions\)\);/);
    assert.match(ws, /toolbox: getCodockToolbox\(projectKind, sdkExtensions\)/);
  });

  it('CDK-R80-01b: a web-only SDK block keeps its JS generator when the Flutter studio filters it out (no workspaceToCode throw)', () => {
    const sm = studioModule();
    const ext = extensionModule();
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    const Blockly = require('blockly');
    const { javascriptGenerator } = require('blockly/javascript');

    const validated = ext.validateCodockSdkManifest({
      schemaVersion: 1,
      id: 'web-only',
      name: 'Web Only',
      version: '1.0.0',
      blocks: [
        {
          type: 'ext_web_only_go',
          label: 'go',
          color: '#2563EB',
          shape: 'statement',
          platform: 'web',
          args: [],
          codeTemplate: 'go();\n',
        },
      ],
    });
    assert.equal(validated.valid, true, validated.errors.join('\n'));
    const installed = [
      {
        sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/web-only/HEAD/codock-sdk.json',
        loadedAt: '2026-12-27T00:00:00.000Z',
        manifest: validated.manifest,
      },
    ];

    const flutterExtensions = sm.filterExtensionsForStudio(installed, 'flutter');
    assert.equal(flutterExtensions.length, 0, 'the web-only extension is hidden from the Flutter toolbox');

    let ws = null;
    try {
      // Web studio: the block is registered and placed on the workspace.
      blocks.syncDynamicSdkExtensions(installed);
      assert.equal(typeof Blockly.Blocks['ext_web_only_go']?.init, 'function');
      assert.equal(typeof javascriptGenerator.forBlock['ext_web_only_go'], 'function');

      ws = new Blockly.Workspace();
      const dom = Blockly.utils.xml.textToDom(
        '<xml xmlns="https://developers.google.com/blockly/xml"><block type="ext_web_only_go"></block></xml>',
      );
      Blockly.Xml.domToWorkspace(dom, ws);
      assert.equal(ws.getTopBlocks(false).length, 1);
      assert.match(javascriptGenerator.workspaceToCode(ws), /go\(\);/);

      // Pre-R80 behaviour: syncing only the filtered Flutter list deleted the block definition and
      // its generator even though the block instance stayed on the workspace.
      blocks.syncDynamicSdkExtensions(flutterExtensions);
      assert.equal(Object.prototype.hasOwnProperty.call(Blockly.Blocks, 'ext_web_only_go'), false);
      assert.equal(typeof javascriptGenerator.forBlock['ext_web_only_go'], 'undefined');
      assert.throws(
        () => javascriptGenerator.workspaceToCode(ws),
        /does not know how to generate code for block type/,
        'a missing generator makes workspaceToCode throw inside the edit listener and freezes blocks → TS sync',
      );

      // CDK-R80-01 fix: studio mode now syncs the full installed extension list, so the generator
      // is (re)registered and the block already on the workspace generates code again.
      blocks.syncDynamicSdkExtensions(installed);
      assert.equal(typeof javascriptGenerator.forBlock['ext_web_only_go'], 'function');
      assert.match(javascriptGenerator.workspaceToCode(ws), /go\(\);/);
    } finally {
      if (ws) ws.dispose();
      blocks.syncDynamicSdkExtensions([]);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(Blockly.Blocks, 'ext_web_only_go'), false);
    assert.equal(typeof javascriptGenerator.forBlock['ext_web_only_go'], 'undefined');
  });
});

describe('Round 80 — SDK manifest validator platform ↔ template parity (CDK-R80-04)', () => {
  it('CDK-R80-04a: platform:"web" without codeTemplate is rejected (WEB_BLOCK_MISSING_WEB_TEMPLATE parity)', () => {
    const ext = extensionModule();
    const sm = studioModule();
    const baseline = loadSampleManifest();
    assert.equal(ext.validateCodockSdkManifest(baseline).valid, true);

    const missing = clone(baseline);
    delete missing.blocks[1].codeTemplate;
    const r1 = ext.validateCodockSdkManifest(missing);
    assert.equal(r1.valid, false, 'a web-only block without codeTemplate must be rejected');
    assert.ok(r1.errors.some((e) => e.includes('Web 전용') && e.includes('codeTemplate')), r1.errors.join('\n'));
    assert.equal(
      sm.validateBlockPlatformConsistency(missing.blocks[1]).issues[0].code,
      'WEB_BLOCK_MISSING_WEB_TEMPLATE',
    );

    for (const blank of ['', '   \n\t ']) {
      const blankTemplate = clone(baseline);
      blankTemplate.blocks[1].codeTemplate = blank;
      const r = ext.validateCodockSdkManifest(blankTemplate);
      assert.equal(r.valid, false, `blank codeTemplate ${JSON.stringify(blank)} must be rejected`);
      assert.ok(r.errors.some((e) => e.includes('Web 전용') && e.includes('codeTemplate')), r.errors.join('\n'));
    }
  });

  it('CDK-R80-04b: valid web blocks stay accepted and R79 platform rules are unchanged', () => {
    const ext = extensionModule();
    const sm = studioModule();
    const sample = ext.validateCodockSdkManifest(loadSampleManifest());
    assert.equal(sample.valid, true, sample.errors.join('\n'));
    assert.equal(sample.manifest.blocks[1].platform, 'web');
    assert.equal(sample.manifest.blocks[1].codeTemplate, 'navigator.clipboard.writeText({{TEXT}});\n');

    const webWithDart = loadSampleManifest();
    webWithDart.blocks[1].dartCodeTemplate = 'x();\n';
    assert.equal(ext.validateCodockSdkManifest(webWithDart).valid, false);
    assert.ok(
      sm.validateBlockPlatformConsistency(webWithDart.blocks[1]).issues.some((i) => i.code === 'WEB_BLOCK_HAS_DART_TEMPLATE'),
    );

    // Legacy manifest without any platform stays valid and platform-less (R79-04a contract).
    const legacy = ext.validateCodockSdkManifest(JSON.parse(readLf('examples/bodock-sdk/codock-sdk.json')));
    assert.equal(legacy.valid, true, legacy.errors.join('\n'));
    assert.equal(legacy.manifest.blocks.every((b) => b.platform === undefined), true);

    // A standalone web-only block with a template is valid; without one it is not — exactly like
    // validateBlockPlatformConsistency.
    const block = { platform: 'web', args: [], codeTemplate: 'next();\n' };
    assert.equal(sm.validateBlockPlatformConsistency(block).ok, true);
    const manifest = {
      schemaVersion: 1,
      id: 'web-parity',
      name: 'Web Parity',
      version: '1.0.0',
      blocks: [{ type: 'ext_web_parity_next', label: 'next', color: '#2563EB', shape: 'statement', ...block }],
    };
    assert.equal(ext.validateCodockSdkManifest(manifest).valid, true);
    const noTemplate = clone(manifest);
    delete noTemplate.blocks[0].codeTemplate;
    assert.equal(sm.validateBlockPlatformConsistency(noTemplate.blocks[0]).ok, false);
    assert.equal(ext.validateCodockSdkManifest(noTemplate).valid, false);
  });
});

describe('Round 80 — blockifyCustomSpec self-validation (CDK-R80-06)', () => {
  it('CDK-R80-06a: custom specs the SDK validator rejects come back as ok:false instead of ok:true', () => {
    const lb = blockifyModule();

    const longDefault = lb.blockifyCustomSpec({ ecosystem: 'npm', packageName: 'over-long', argDefault: 'x'.repeat(121) });
    assert.equal(longDefault.ok, false);
    assert.match(longDefault.error, /스키마 검증/);
    assert.equal(longDefault.manifest, undefined);

    const htmlLabel = lb.blockifyCustomSpec({ ecosystem: 'npm', packageName: 'html-label', label: '<b>bold</b> %1' });
    assert.equal(htmlLabel.ok, false);
    assert.match(htmlLabel.error, /스키마 검증/);

    for (const fnName of ['importScripts', 'atob', 'fetch']) {
      const res = lb.blockifyCustomSpec({ ecosystem: 'npm', packageName: `bad-fn-${fnName.toLowerCase()}`, fnName });
      assert.equal(res.ok, false, `fnName=${fnName} must be rejected by the self-check`);
      assert.match(res.error, /스키마 검증/);
    }
  });

  it('CDK-R80-06b: valid custom specs still succeed and every ok:true custom manifest passes validateCodockSdkManifest', () => {
    const lb = blockifyModule();
    const ext = extensionModule();
    const inputs = [
      'npm:my-cool-lib',
      { ecosystem: 'npm', packageName: 'axios', fnName: 'getData', argName: 'URL', argDefault: 'https://example.com' },
      {
        ecosystem: 'pub.dev',
        packageName: 'flutter_animate',
        fnName: 'animateFadeIn',
        label: '[flutter_animate] 페이드 인 %1',
        argName: 'DURATION',
        argDefault: '300',
        sdkId: 'flutter-animate',
      },
      'npm:some-brand-new-package',
    ];
    for (const input of inputs) {
      const res = lb.blockifyCustomSpec(input);
      assert.equal(res.ok, true, `${JSON.stringify(input)} → ${res.error}`);
      const validated = ext.validateCodockSdkManifest(res.manifest);
      assert.equal(validated.valid, true, `${JSON.stringify(input)}: ${validated.errors.join('\n')}`);
    }
    // The query-level route inherits the same self-check.
    const query = lb.blockifyFromQuery('npm:some-other-new-package');
    assert.equal(query.ok, true, query.error);
    assert.equal(query.source.kind, 'custom');
    assert.equal(ext.validateCodockSdkManifest(query.manifest).valid, true);
  });
});

describe('Round 80 — platforms[] array form is normalized by the manifest validator (CDK-R80-07)', () => {
  function manifestWithPlatforms(platforms, extra = {}) {
    const manifest = {
      schemaVersion: 1,
      id: 'platform-array',
      name: 'Platform Array',
      version: '1.0.0',
      blocks: [
        {
          type: 'ext_platform_array_demo',
          label: 'demo',
          color: '#0EA5E9',
          shape: 'statement',
          args: [],
          ...extra,
        },
      ],
    };
    if (platforms !== undefined) manifest.blocks[0].platforms = platforms;
    return manifest;
  }

  it('CDK-R80-07a: platforms:["web","flutter"] is normalized to platform:"common" and no longer silently dropped', () => {
    const ext = extensionModule();
    const sm = studioModule();
    const res = ext.validateCodockSdkManifest(
      manifestWithPlatforms(['web', 'flutter'], { codeTemplate: 'demo();\n', dartCodeTemplate: 'demo();\n' }),
    );
    assert.equal(res.valid, true, res.errors.join('\n'));
    assert.equal(res.manifest.blocks[0].platform, 'common');
    assert.equal('platforms' in res.manifest.blocks[0], false, 'normalized blocks keep only the canonical platform key');
    assert.equal(sm.validateBlockPlatformConsistency(res.manifest.blocks[0]).platform, 'common');
    assert.match(readLf('docs/CODOCK_SDK_SPEC.md'), /`platforms: \["web", "flutter"\]` 배열 형태도 허용하며.*정규화/s);
  });

  it('CDK-R80-07b: single-platform arrays normalize to web/flutter and enforce the same template rules', () => {
    const ext = extensionModule();
    const sm = studioModule();

    const web = ext.validateCodockSdkManifest(manifestWithPlatforms(['web'], { codeTemplate: 'demo();\n' }));
    assert.equal(web.valid, true, web.errors.join('\n'));
    assert.equal(web.manifest.blocks[0].platform, 'web');
    assert.equal(sm.isBlockAvailableInStudio(web.manifest.blocks[0], 'web'), true);
    assert.equal(sm.isBlockAvailableInStudio(web.manifest.blocks[0], 'flutter'), false);

    const webMissing = ext.validateCodockSdkManifest(manifestWithPlatforms(['web'], {}));
    assert.equal(webMissing.valid, false, 'platforms:["web"] without codeTemplate must be rejected');
    assert.ok(webMissing.errors.some((e) => e.includes('Web 전용') && e.includes('codeTemplate')), webMissing.errors.join('\n'));

    const webWithDart = ext.validateCodockSdkManifest(
      manifestWithPlatforms(['web'], { codeTemplate: 'demo();\n', dartCodeTemplate: 'demo();\n' }),
    );
    assert.equal(webWithDart.valid, false, 'platforms:["web"] with dartCodeTemplate must be rejected');

    const flutter = ext.validateCodockSdkManifest(manifestWithPlatforms(['flutter'], { dartCodeTemplate: 'demo();\n' }));
    assert.equal(flutter.valid, true, flutter.errors.join('\n'));
    assert.equal(flutter.manifest.blocks[0].platform, 'flutter');

    const flutterMissing = ext.validateCodockSdkManifest(manifestWithPlatforms(['flutter'], {}));
    assert.equal(flutterMissing.valid, false);
    assert.ok(flutterMissing.errors.some((e) => e.includes('Flutter 전용')), flutterMissing.errors.join('\n'));

    const flutterWithWeb = ext.validateCodockSdkManifest(
      manifestWithPlatforms(['flutter'], { codeTemplate: 'demo();\n', dartCodeTemplate: 'demo();\n' }),
    );
    assert.equal(flutterWithWeb.valid, false);
  });

  it('CDK-R80-07c: empty/unknown arrays fall back to common (still validated), aliases resolve like resolveBlockPlatform, and non-arrays are rejected', () => {
    const ext = extensionModule();
    const sm = studioModule();
    assert.equal(sm.resolveBlockPlatform({ platforms: [] }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platforms: ['desktop'] }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platforms: ['npm', 'dart'] }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platforms: ['npm'] }), 'web');

    for (const platforms of [[], ['desktop'], ['common']]) {
      const okRes = ext.validateCodockSdkManifest(
        manifestWithPlatforms(platforms, { codeTemplate: 'demo();\n', dartCodeTemplate: 'demo();\n' }),
      );
      assert.equal(okRes.valid, true, `${JSON.stringify(platforms)}: ${okRes.errors.join('\n')}`);
      assert.equal(okRes.manifest.blocks[0].platform, 'common');
      const missingDart = ext.validateCodockSdkManifest(manifestWithPlatforms(platforms, { codeTemplate: 'demo();\n' }));
      assert.equal(missingDart.valid, false, `${JSON.stringify(platforms)} must require the common dart template`);
    }

    const alias = ext.validateCodockSdkManifest(manifestWithPlatforms(['npm'], { codeTemplate: 'demo();\n' }));
    assert.equal(alias.valid, true, alias.errors.join('\n'));
    assert.equal(alias.manifest.blocks[0].platform, 'web');

    const notArray = ext.validateCodockSdkManifest(manifestWithPlatforms('web', { codeTemplate: 'demo();\n' }));
    assert.equal(notArray.valid, false);
    assert.ok(notArray.errors.some((e) => e.includes('.platforms')), notArray.errors.join('\n'));

    // The canonical `platform` wins when both forms are present (same precedence as resolveBlockPlatform).
    const both = manifestWithPlatforms(['flutter'], { platform: 'web', codeTemplate: 'demo();\n' });
    assert.equal(sm.resolveBlockPlatform(both.blocks[0]), 'web');
    const bothRes = ext.validateCodockSdkManifest(both);
    assert.equal(bothRes.valid, true, bothRes.errors.join('\n'));
    assert.equal(bothRes.manifest.blocks[0].platform, 'web');

    // Legacy blocks without either key remain valid and platform-less (R79 contract).
    const legacy = ext.validateCodockSdkManifest(manifestWithPlatforms(undefined, { codeTemplate: 'demo();\n' }));
    assert.equal(legacy.valid, true, legacy.errors.join('\n'));
    assert.equal(legacy.manifest.blocks[0].platform, undefined);
  });

  it('CDK-R80-07d: buildSdkRegistryEntryFromManifest derives platforms through resolveBlockPlatform (array form + aliases)', () => {
    const reg = registryModule();
    const rawFlutter = {
      schemaVersion: 1,
      id: 'array-flutter',
      name: 'Array Flutter',
      version: '1.0.0',
      blocks: [
        {
          type: 'ext_array_flutter_demo',
          label: 'demo',
          color: '#0EA5E9',
          shape: 'statement',
          platforms: ['flutter'],
          args: [],
          dartCodeTemplate: 'demo();\n',
        },
      ],
    };
    const built = reg.buildSdkRegistryEntryFromManifest(rawFlutter, { repoUrl: 'https://github.com/hiJiwho/array-flutter' });
    assert.equal(built.valid, true, built.errors.join('\n'));
    assert.deepEqual(built.value.platforms, ['flutter']);

    const rawAliasWeb = {
      schemaVersion: 1,
      id: 'alias-web',
      name: 'Alias Web',
      version: '1.0.0',
      blocks: [
        {
          type: 'ext_alias_web_demo',
          label: 'demo',
          color: '#2563EB',
          shape: 'statement',
          platform: 'npm',
          args: [],
          codeTemplate: 'demo();\n',
        },
      ],
    };
    const aliasBuilt = reg.buildSdkRegistryEntryFromManifest(rawAliasWeb, { repoUrl: 'https://github.com/hiJiwho/alias-web' });
    assert.equal(aliasBuilt.valid, true, aliasBuilt.errors.join('\n'));
    assert.deepEqual(aliasBuilt.value.platforms, ['web']);
  });
});

describe('Round 80 — immutable safety contracts preserved', () => {
  it('CDK-R80-invariants: CDK-R37-03 warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch, workflows untouched', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected =
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
    for (const rel of [
      'sdk/codock-sdk-extension.ts',
      'sdk/library-blockify.ts',
      'sdk/sdk-registry.ts',
      'src/logic/BlocklyWorkspace.tsx',
      'tests/codock-round80-audit.test.mjs',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    assert.equal(JSON.parse(readLf('package.json')).version, '0.9.8');
    assert.deepEqual(fs.readdirSync(path.join(ROOT, '.github/workflows')).sort(), ['build.yml']);
  });
});

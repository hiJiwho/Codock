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

const SAMPLE_MANIFEST_PATH = 'samples/codock-sdk-sample/codock-sdk.json';
const SAMPLE_ENTRY_PATH = 'samples/codock-sdk-sample/registry-entry.json';
const loadSampleManifest = () => JSON.parse(readLf(SAMPLE_MANIFEST_PATH));
const loadSampleEntry = () => JSON.parse(readLf(SAMPLE_ENTRY_PATH));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

describe('Round 79 — Studio mode (Web / Flutter) model (CDK-R79-01)', () => {
  it('CDK-R79-01a: studio & layout descriptors expose the Web/Flutter and classic/figma contract', () => {
    const sm = studioModule();
    assert.deepEqual([...sm.STUDIO_MODES], ['web', 'flutter']);
    assert.deepEqual([...sm.EDITOR_LAYOUT_MODES], ['classic', 'figma']);
    assert.equal(sm.DEFAULT_STUDIO_MODE, 'web');
    assert.equal(sm.DEFAULT_EDITOR_LAYOUT, 'classic');
    assert.equal(sm.getStudioModeDescriptor('web').packageManager, 'npm');
    assert.equal(sm.getStudioModeDescriptor('web').language, 'typescript');
    assert.equal(sm.getStudioModeDescriptor('web').fileExtension, '.ts');
    assert.equal(sm.getStudioModeDescriptor('flutter').packageManager, 'pub.dev');
    assert.equal(sm.getStudioModeDescriptor('flutter').language, 'dart');
    assert.equal(sm.getStudioModeDescriptor('flutter').fileExtension, '.dart');
    assert.equal(sm.getStudioLanguage('flutter'), 'dart');
    assert.equal(sm.getStudioTargetPlatform('flutter'), 'flutter-bdm');
    assert.equal(sm.getStudioTargetPlatform('web'), 'web-bdm');
    assert.equal(sm.getStudioPackageManager('nope'), 'npm');
  });

  it('CDK-R79-01b: classic is a 3-pane layout, figma adds free canvas + layer tree + right inspector + prototype toggle', () => {
    const sm = studioModule();
    const classic = sm.getEditorLayoutDescriptor('classic');
    const figma = sm.getEditorLayoutDescriptor('figma');
    assert.equal(classic.panes.length, 3);
    assert.equal(classic.hasFreeCanvas, false);
    assert.equal(classic.hasPrototypeToggle, false);
    assert.equal(figma.hasFreeCanvas, true);
    assert.equal(figma.hasLayerTree, true);
    assert.equal(figma.hasRightInspector, true);
    assert.equal(figma.hasPrototypeToggle, true);
    assert.equal(sm.describeStudioState('flutter', 'figma').prototypeToggleVisible, true);
    assert.equal(sm.describeStudioState('web', 'classic').prototypeToggleVisible, false);
  });

  it('CDK-R79-01c: normalize / toggle accept canonical values, aliases, and fall back safely on garbage', () => {
    const sm = studioModule();
    assert.equal(sm.normalizeStudioMode('flutter'), 'flutter');
    assert.equal(sm.normalizeStudioMode('  DART '), 'flutter');
    assert.equal(sm.normalizeStudioMode('pub.dev'), 'flutter');
    assert.equal(sm.normalizeStudioMode('REACT'), 'web');
    assert.equal(sm.normalizeStudioMode('npm'), 'web');
    assert.equal(sm.normalizeStudioMode(''), 'web');
    assert.equal(sm.normalizeStudioMode(null), 'web');
    assert.equal(sm.normalizeStudioMode({}), 'web');
    assert.equal(sm.normalizeStudioMode(123), 'web');
    assert.equal(sm.normalizeEditorLayout('FIGMA'), 'figma');
    assert.equal(sm.normalizeEditorLayout('free-canvas'), 'figma');
    assert.equal(sm.normalizeEditorLayout('3-pane'), 'classic');
    assert.equal(sm.normalizeEditorLayout(undefined), 'classic');
    assert.equal(sm.toggleStudioMode('web'), 'flutter');
    assert.equal(sm.toggleStudioMode('flutter'), 'web');
    assert.equal(sm.toggleStudioMode(undefined), 'flutter');
    assert.equal(sm.toggleEditorLayout('classic'), 'figma');
    assert.equal(sm.toggleEditorLayout('figma'), 'classic');
  });

  it('CDK-R79-01d: studio preferences persist as JSON and never throw on corrupt input', () => {
    const sm = studioModule();
    assert.equal(sm.STUDIO_PREFERENCES_STORAGE_KEY, 'codock.studio.preferences.v1');
    assert.equal(sm.serializeStudioPreferences({ studioMode: 'flutter', editorLayout: 'figma', prototypePreview: true }),
      '{"studioMode":"flutter","editorLayout":"figma","prototypePreview":true}');
    const roundtrip = sm.parseStudioPreferences(sm.serializeStudioPreferences({ studioMode: 'flutter', editorLayout: 'figma', prototypePreview: true }));
    assert.deepEqual(roundtrip, { studioMode: 'flutter', editorLayout: 'figma', prototypePreview: true });
    assert.deepEqual(sm.parseStudioPreferences('{not-json'), { studioMode: 'web', editorLayout: 'classic', prototypePreview: false });
    assert.deepEqual(sm.parseStudioPreferences(null), { studioMode: 'web', editorLayout: 'classic', prototypePreview: false });
    assert.deepEqual(sm.parseStudioPreferences(['flutter']), { studioMode: 'web', editorLayout: 'classic', prototypePreview: false });
    assert.deepEqual(sm.parseStudioPreferences({ studioMode: 'dart', prototypePreview: 'yes' }), { studioMode: 'flutter', editorLayout: 'classic', prototypePreview: false });
    assert.deepEqual(sm.parseStudioPreferences(JSON.stringify({ studioMode: 'bogus', editorLayout: 'canvas', prototypePreview: 1 })), { studioMode: 'web', editorLayout: 'figma', prototypePreview: false });
  });
});

describe('Round 79 — Block platform classification & studio filtering (CDK-R79-02)', () => {
  it('CDK-R79-02a: resolveBlockPlatform reads platform, aliases, and platforms[]; defaults to common', () => {
    const sm = studioModule();
    assert.equal(sm.resolveBlockPlatform({ platform: 'common' }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platform: 'web' }), 'web');
    assert.equal(sm.resolveBlockPlatform({ platform: ' FLUTTER ' }), 'flutter');
    assert.equal(sm.resolveBlockPlatform({ platform: 'all' }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platform: 'both' }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platform: 'npm' }), 'web');
    assert.equal(sm.resolveBlockPlatform({ platform: 'dart' }), 'flutter');
    assert.equal(sm.resolveBlockPlatform({ platforms: ['web', 'flutter'] }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platforms: ['web'] }), 'web');
    assert.equal(sm.resolveBlockPlatform({ platforms: ['flutter'] }), 'flutter');
    assert.equal(sm.resolveBlockPlatform({ platforms: [] }), 'common');
    assert.equal(sm.resolveBlockPlatform({ platform: 'unknown' }), 'common');
    assert.equal(sm.resolveBlockPlatform({}), 'common');
    assert.equal(sm.resolveBlockPlatform(null), 'common');
    assert.equal(sm.resolveBlockPlatform(42), 'common');
    assert.equal(sm.resolveBlockPlatform([]), 'common');
  });

  it('CDK-R79-02b: isBlockAvailableInStudio hides exclusive blocks only in the other studio', () => {
    const sm = studioModule();
    const common = { platform: 'common' };
    const web = { platform: 'web' };
    const flutter = { platform: 'flutter' };
    assert.equal(sm.isBlockAvailableInStudio(common, 'web'), true);
    assert.equal(sm.isBlockAvailableInStudio(common, 'flutter'), true);
    assert.equal(sm.isBlockAvailableInStudio(web, 'web'), true);
    assert.equal(sm.isBlockAvailableInStudio(web, 'flutter'), false);
    assert.equal(sm.isBlockAvailableInStudio(flutter, 'flutter'), true);
    assert.equal(sm.isBlockAvailableInStudio(flutter, 'web'), false);
    assert.equal(sm.isBlockAvailableInStudio({}, 'flutter'), true);
  });

  it('CDK-R79-02c: sample manifest filters to 2 blocks in Web studio and 1 block in Flutter studio', () => {
    const sm = studioModule();
    const blocks = loadSampleManifest().blocks;
    const webVisible = sm.filterBlocksForStudio(blocks, 'web').map((b) => b.type);
    const flutterVisible = sm.filterBlocksForStudio(blocks, 'flutter').map((b) => b.type);
    assert.deepEqual(webVisible, ['ext_codock_sdk_sample_show_toast', 'ext_codock_sdk_sample_web_copy_text']);
    assert.deepEqual(flutterVisible, ['ext_codock_sdk_sample_show_toast']);
    assert.deepEqual(sm.hiddenBlocksForStudio(blocks, 'flutter').map((b) => b.type), ['ext_codock_sdk_sample_web_copy_text']);
    assert.deepEqual(sm.filterBlocksForStudio(null, 'web'), []);
    assert.deepEqual(sm.filterBlocksForStudio({ length: 2 }, 'flutter'), []);
    assert.deepEqual(sm.filterBlocksForStudio('blocks', 'web'), []);
    assert.deepEqual(sm.countStudioBlocks(blocks), { total: 2, common: 1, webOnly: 1, flutterOnly: 0, visibleInWeb: 2, visibleInFlutter: 1 });
    assert.deepEqual(sm.countStudioBlocks(undefined), { total: 0, common: 0, webOnly: 0, flutterOnly: 0, visibleInWeb: 0, visibleInFlutter: 0 });
  });

  it('CDK-R79-02d: filterManifestForStudio returns a filtered copy without mutating the source manifest', () => {
    const sm = studioModule();
    const manifest = loadSampleManifest();
    const snapshot = clone(manifest);
    const web = sm.filterManifestForStudio(manifest, 'web');
    const flutter = sm.filterManifestForStudio(manifest, 'flutter');
    assert.equal(web.manifest.blocks.length, 2);
    assert.equal(flutter.manifest.blocks.length, 1);
    assert.equal(flutter.hiddenBlocks.length, 1);
    assert.equal(flutter.hiddenBlocks[0].type, 'ext_codock_sdk_sample_web_copy_text');
    assert.equal(flutter.counts.common, 1);
    assert.deepEqual(manifest, snapshot, 'source manifest must not be mutated');
  });

  it('CDK-R79-02e: filterExtensionsForStudio filters blocks, drops all-hidden extensions, and keeps legacy callers untouched', () => {
    const sm = studioModule();
    const ext = extensionModule();
    const validated = ext.validateCodockSdkManifest(loadSampleManifest());
    assert.equal(validated.valid, true);
    const installed = [{
      sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/codock-sdk-sample/HEAD/codock-sdk.json',
      loadedAt: '2026-12-27T00:00:00.000Z',
      manifest: validated.manifest,
    }];
    const webOnlyExt = {
      sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/web-only/HEAD/codock-sdk.json',
      loadedAt: '2026-12-27T00:00:00.000Z',
      manifest: {
        schemaVersion: 1,
        id: 'web-only',
        name: 'Web Only',
        version: '1.0.0',
        blocks: [{ type: 'ext_web_only_go', label: 'go', color: '#2563EB', shape: 'statement', platform: 'web', args: [], codeTemplate: 'go();\n' }],
      },
    };
    const all = [...installed, webOnlyExt, null, { manifest: null }];

    const untouched = sm.filterExtensionsForStudio(all, undefined);
    assert.equal(untouched.length, 4, 'undefined mode preserves the input list (legacy behaviour)');

    const flutter = sm.filterExtensionsForStudio(all, 'flutter');
    assert.equal(flutter.length, 1);
    assert.deepEqual(flutter[0].manifest.blocks.map((b) => b.type), ['ext_codock_sdk_sample_show_toast']);
    assert.equal(installed[0].manifest.blocks.length, 2, 'input extension manifest must not be mutated');

    const web = sm.filterExtensionsForStudio(all, 'web');
    assert.equal(web.length, 2);
    assert.equal(web[1].manifest.blocks.length, 1);
    assert.deepEqual(sm.filterExtensionsForStudio(null, 'web'), []);
    assert.deepEqual(sm.filterExtensionsForStudio('nope', 'flutter'), []);
  });
});

describe('Round 79 — Common block auto-conversion rendering TS ↔ Dart (CDK-R79-03)', () => {
  it('CDK-R79-03a: the common sample block renders TS in Web studio and Dart in Flutter studio', () => {
    const sm = studioModule();
    const common = loadSampleManifest().blocks[0];
    const web = sm.renderBlockCodeForStudio(common, 'web');
    const dart = sm.renderBlockCodeForStudio(common, 'flutter');
    assert.equal(web.ok, true);
    assert.equal(web.language, 'typescript');
    assert.equal(web.templateSource, 'codeTemplate');
    assert.equal(web.code, 'codock.toast("안녕하세요, 코독 SDK!", "info");\n');
    assert.equal(dart.ok, true);
    assert.equal(dart.language, 'dart');
    assert.equal(dart.templateSource, 'dartCodeTemplate');
    assert.equal(dart.code, "codock.toast('안녕하세요, 코독 SDK!', 'info');\n");
  });

  it('CDK-R79-03b: Web rendering escapes quotes/HTML/markup and numbers/booleans safely', () => {
    const sm = studioModule();
    const block = {
      type: 'ext_demo_echo',
      label: 'echo %1 %2 %3 %4',
      color: '#000000',
      shape: 'statement',
      platform: 'common',
      args: [
        { name: 'TEXT', type: 'string' },
        { name: 'COUNT', type: 'number' },
        { name: 'FLAG', type: 'boolean' },
        { name: 'MODE', type: 'dropdown', options: [['A', 'a'], ['B', 'b']] },
      ],
      codeTemplate: 'echo({{TEXT}}, {{COUNT}}, {{FLAG}}, {{MODE}});\n',
      dartCodeTemplate: 'echo({{TEXT}}, {{COUNT}}, {{FLAG}}, {{MODE}});\n',
    };
    const web = sm.renderBlockCodeForStudio(block, 'web', {
      TEXT: 'hi "</script>\u2028\nline',
      COUNT: '12.5',
      FLAG: true,
      MODE: 'b',
    });
    assert.equal(web.ok, true);
    assert.ok(!web.code.includes('</script>'), 'raw HTML tag must be escaped');
    assert.ok(web.code.includes('\\u003c'));
    assert.ok(web.code.includes('\\u2028'));
    assert.ok(web.code.includes('12.5'));
    assert.ok(web.code.includes('true'));
    assert.ok(web.code.includes('"b"'));
    const inf = sm.renderBlockCodeForStudio(block, 'web', { COUNT: Number.POSITIVE_INFINITY, FLAG: 'TRUE' });
    assert.ok(inf.code.includes('echo("", 0, true, "")'), inf.code);
  });

  it('CDK-R79-03c: Dart rendering escapes single quotes, $, backslashes and newlines; ${{ARG}} interpolates as body text', () => {
    const sm = studioModule();
    const block = {
      type: 'ext_demo_dart_escape',
      label: 'dart %1 %2',
      color: '#000000',
      shape: 'statement',
      platform: 'common',
      args: [
        { name: 'TEXT', type: 'string' },
        { name: 'NAME', type: 'string' },
      ],
      codeTemplate: 'show({{TEXT}}, {{NAME}});\n',
      dartCodeTemplate: "show({{TEXT}}, 'hello ${{NAME}}!');\n",
    };
    const res = sm.renderBlockCodeForStudio(block, 'flutter', { TEXT: "it's $100 \\ \n end", NAME: "O'Brien" });
    assert.equal(res.ok, true);
    assert.equal(res.code, "show('it\\'s \\$100 \\\\ \\n end', 'hello $O\\'Brien!');\n");
  });

  it('CDK-R79-03d: Flutter falls back to irHint.dartEquivalent when dartCodeTemplate is absent', () => {
    const sm = studioModule();
    const block = {
      type: 'ext_demo_legacy',
      label: 'legacy %1',
      color: '#000000',
      shape: 'value',
      output: 'String',
      args: [{ name: 'DAY', type: 'dropdown', default: 'mon', options: [['월', 'mon']] }],
      codeTemplate: 'getDay({{DAY}})',
      irHint: { dartEquivalent: 'getDay({{DAY}})' },
    };
    const dart = sm.renderBlockCodeForStudio(block, 'flutter');
    assert.equal(dart.ok, true);
    assert.equal(dart.templateSource, 'irHint.dartEquivalent');
    assert.equal(dart.code, "getDay('mon')");
    const legacy = { type: 'ext_demo_plain', label: 'x', color: '#000000', shape: 'statement', args: [], codeTemplate: 'x();\n' };
    const missing = sm.renderBlockCodeForStudio(legacy, 'flutter');
    assert.equal(missing.ok, false);
    assert.equal(missing.templateSource, 'none');
    assert.match(missing.error, /Dart 템플릿/);
  });

  it('CDK-R79-03e: rendering reports missing templates, unknown placeholders and invalid blocks without throwing', () => {
    const sm = studioModule();
    const webOnly = loadSampleManifest().blocks[1];
    const asFlutter = sm.renderBlockCodeForStudio(webOnly, 'flutter');
    assert.equal(asFlutter.ok, false);
    assert.equal(asFlutter.code, '');
    const broken = {
      type: 'ext_demo_broken',
      label: 'broken %1',
      color: '#000000',
      shape: 'statement',
      platform: 'common',
      args: [{ name: 'A', type: 'string', default: 'a' }],
      codeTemplate: 'run({{A}}, {{MISSING}});\n',
      dartCodeTemplate: 'run({{A}});\n',
    };
    const res = sm.renderBlockCodeForStudio(broken, 'web');
    assert.equal(res.ok, false);
    assert.deepEqual(res.unknownArgs, ['MISSING']);
    assert.match(res.error, /MISSING/);
    for (const bad of [null, undefined, 3, 'block', []]) {
      const out = sm.renderBlockCodeForStudio(bad, 'web');
      assert.equal(out.ok, false);
      assert.equal(out.templateSource, 'none');
    }
  });

  it('CDK-R79-03f: validateBlockPlatformConsistency accepts the sample and flags illegal platform/template mixes', () => {
    const sm = studioModule();
    const sample = loadSampleManifest();
    for (const block of sample.blocks) {
      const check = sm.validateBlockPlatformConsistency(block);
      assert.equal(check.ok, true, `${block.type}: ${JSON.stringify(check.issues)}`);
      assert.equal(check.declared, true);
    }
    const webWithDart = { platform: 'web', codeTemplate: 'x();', dartCodeTemplate: 'x();' };
    assert.equal(sm.validateBlockPlatformConsistency(webWithDart).issues[0].code, 'WEB_BLOCK_HAS_DART_TEMPLATE');
    const webMissing = { platform: 'web', args: [] };
    assert.equal(sm.validateBlockPlatformConsistency(webMissing).issues[0].code, 'WEB_BLOCK_MISSING_WEB_TEMPLATE');
    const flutterMissing = { platform: 'flutter', args: [] };
    assert.equal(sm.validateBlockPlatformConsistency(flutterMissing).issues[0].code, 'FLUTTER_BLOCK_MISSING_DART_TEMPLATE');
    const flutterWithWeb = { platform: 'flutter', codeTemplate: 'x();', dartCodeTemplate: 'x();' };
    assert.equal(sm.validateBlockPlatformConsistency(flutterWithWeb).issues[0].code, 'FLUTTER_BLOCK_HAS_WEB_TEMPLATE');
    const commonMissingDart = { platform: 'common', codeTemplate: 'x();' };
    assert.equal(sm.validateBlockPlatformConsistency(commonMissingDart).issues[0].code, 'COMMON_BLOCK_MISSING_DART_TEMPLATE');
    const commonMissingWeb = { platform: 'common', dartCodeTemplate: 'x();' };
    assert.equal(sm.validateBlockPlatformConsistency(commonMissingWeb).issues[0].code, 'COMMON_BLOCK_MISSING_WEB_TEMPLATE');
    const commonWithEquivalent = { platform: 'common', codeTemplate: 'x();', irHint: { dartEquivalent: 'x();' } };
    assert.equal(sm.validateBlockPlatformConsistency(commonWithEquivalent).ok, true);
    const legacy = { type: 'ext_legacy_x', label: 'x', color: '#000000', shape: 'statement', args: [], codeTemplate: 'x();' };
    assert.equal(sm.validateBlockPlatformConsistency(legacy).declared, false);
    assert.equal(sm.validateBlockPlatformConsistency(legacy).ok, true);
    assert.equal(sm.validateBlockPlatformConsistency(null).issues[0].code, 'INVALID_BLOCK');
  });
});

describe('Round 79 — SDK manifest validator platform & dartCodeTemplate rules (CDK-R79-04)', () => {
  it('CDK-R79-04a: the sample manifest validates and keeps platform + dartCodeTemplate after sanitization', () => {
    const ext = extensionModule();
    const res = ext.validateCodockSdkManifest(loadSampleManifest());
    assert.equal(res.valid, true, res.errors.join('\n'));
    assert.equal(res.manifest.id, 'codock-sdk-sample');
    assert.equal(res.manifest.blocks.length, 2);
    assert.equal(res.manifest.blocks[0].platform, 'common');
    assert.equal(res.manifest.blocks[0].dartCodeTemplate, "codock.toast({{MESSAGE}}, 'info');\n");
    assert.equal(res.manifest.blocks[0].codeTemplate, 'codock.toast({{MESSAGE}}, "info");\n');
    assert.equal(res.manifest.blocks[1].platform, 'web');
    assert.equal(res.manifest.blocks[1].dartCodeTemplate, undefined);
    // legacy manifest without platform stays valid and emits no platform field
    const legacy = ext.validateCodockSdkManifest(JSON.parse(readLf('examples/bodock-sdk/codock-sdk.json')));
    assert.equal(legacy.valid, true, legacy.errors.join('\n'));
    assert.equal(legacy.manifest.blocks.every((b) => b.platform === undefined), true);
  });

  it('CDK-R79-04b: invalid platform values are rejected', () => {
    const ext = extensionModule();
    for (const bad of ['desktop', 'WEB', 'both', 1, true, null, {}]) {
      const manifest = loadSampleManifest();
      manifest.blocks[0].platform = bad;
      const res = ext.validateCodockSdkManifest(manifest);
      assert.equal(res.valid, false, `platform=${JSON.stringify(bad)} must be rejected`);
      assert.ok(res.errors.some((e) => e.includes('.platform')), res.errors.join('\n'));
    }
  });

  it('CDK-R79-04c: platform ↔ template mismatches are rejected by validateCodockSdkManifest', () => {
    const ext = extensionModule();
    const webWithDart = loadSampleManifest();
    webWithDart.blocks[1].dartCodeTemplate = 'navigator.clipboard.writeText({{TEXT}});\n';
    const r1 = ext.validateCodockSdkManifest(webWithDart);
    assert.equal(r1.valid, false);
    assert.ok(r1.errors.some((e) => e.includes('Web 전용')), r1.errors.join('\n'));

    const webWithEquivalent = loadSampleManifest();
    webWithEquivalent.blocks[1].irHint.dartEquivalent = 'clip({{TEXT}})';
    assert.equal(ext.validateCodockSdkManifest(webWithEquivalent).valid, false);

    const flutterWithWeb = loadSampleManifest();
    flutterWithWeb.blocks.push({
      type: 'ext_codock_sdk_sample_flutter_only',
      label: 'Flutter only',
      color: '#0EA5E9',
      shape: 'statement',
      platform: 'flutter',
      args: [],
      codeTemplate: 'x();\n',
      dartCodeTemplate: 'x();\n',
    });
    const r3 = ext.validateCodockSdkManifest(flutterWithWeb);
    assert.equal(r3.valid, false);
    assert.ok(r3.errors.some((e) => e.includes('Flutter 전용')), r3.errors.join('\n'));

    const flutterNoDart = loadSampleManifest();
    flutterNoDart.blocks.push({
      type: 'ext_codock_sdk_sample_flutter_missing',
      label: 'Flutter missing dart',
      color: '#0EA5E9',
      shape: 'statement',
      platform: 'flutter',
      args: [],
    });
    const r4 = ext.validateCodockSdkManifest(flutterNoDart);
    assert.equal(r4.valid, false);
    assert.ok(r4.errors.some((e) => e.includes('dartCodeTemplate 또는 irHint.dartEquivalent')), r4.errors.join('\n'));

    const commonNoDart = loadSampleManifest();
    delete commonNoDart.blocks[0].dartCodeTemplate;
    delete commonNoDart.blocks[0].irHint.dartEquivalent;
    const r5 = ext.validateCodockSdkManifest(commonNoDart);
    assert.equal(r5.valid, false);
    assert.ok(r5.errors.some((e) => e.includes('공통 블록')), r5.errors.join('\n'));
  });

  it('CDK-R79-04d: dartCodeTemplate security rules reject imports, dart:io, quoted/undeclared placeholders and >512 chars', () => {
    const ext = extensionModule();
    const cases = [
      ['import 문', "import 'package:evil/evil.dart';\n", /import/],
      ['dart:io', 'final f = File({{MESSAGE}}); dart:io.\n', /Dart import URI|Dart platform library/],
      ['quoted placeholder', "x('{{MESSAGE}}');\n", /따옴표/],
      ['undeclared placeholder', 'x({{NOPE}});\n', /선언되지 않은 인자/],
      ['eval', 'eval({{MESSAGE}});\n', /eval/],
      ['script markup', '<script>x</script>{{MESSAGE}}\n', /script|HTML|금지/],
      ['prototype token', 'x(__proto__, {{MESSAGE}});\n', /proto/],
      ['too long', `${'a'.repeat(510)}{{MESSAGE}}`, /512자/],
    ];
    for (const [label, template, pattern] of cases) {
      const manifest = loadSampleManifest();
      manifest.blocks[0].dartCodeTemplate = template;
      const res = ext.validateCodockSdkManifest(manifest);
      assert.equal(res.valid, false, `${label} must be rejected`);
      assert.ok(res.errors.some((e) => e.includes('.dartCodeTemplate') && pattern.test(e)), `${label}: ${res.errors.join('\n')}`);
    }
    const ok = loadSampleManifest();
    ok.blocks[0].dartCodeTemplate = "codock.toast('${{MESSAGE}}', 'info');\n";
    const res = ext.validateCodockSdkManifest(ok);
    assert.equal(res.valid, true, res.errors.join('\n'));
    assert.equal(res.manifest.blocks[0].dartCodeTemplate, "codock.toast('${{MESSAGE}}', 'info');\n");
  });
});

describe('Round 79 — Sample SDK + spec docs (CDK-R79-05)', () => {
  it('CDK-R79-05a: samples/codock-sdk-sample is a working minimal SDK (common block 1 + web-only block 1 + manifest + README)', () => {
    const ext = extensionModule();
    const sm = studioModule();
    const manifest = loadSampleManifest();
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.id, 'codock-sdk-sample');
    assert.equal(manifest.blocks.length, 2);
    assert.deepEqual(manifest.blocks.map((b) => b.platform), ['common', 'web']);
    const validated = ext.validateCodockSdkManifest(manifest);
    assert.equal(validated.valid, true, validated.errors.join('\n'));
    for (const block of validated.manifest.blocks) {
      assert.equal(sm.validateBlockPlatformConsistency(block).ok, true);
    }
    const common = validated.manifest.blocks[0];
    assert.equal(sm.renderBlockCodeForStudio(common, 'web').ok, true);
    assert.equal(sm.renderBlockCodeForStudio(common, 'flutter').ok, true);
    assert.equal(sm.renderBlockCodeForStudio(validated.manifest.blocks[1], 'flutter').ok, false);
    const readme = readLf('samples/codock-sdk-sample/README.md');
    assert.match(readme, /CODOCK_SDK_SPEC\.md/);
    assert.match(readme, /platform: "common"/);
    assert.match(readme, /platform: "web"/);
    assert.match(readme, /registry-entry\.json/);
    assert.match(readme, /\+ 확장\(SDK\) 추가/);
    assert.equal(fs.existsSync(path.join(ROOT, 'samples/codock-sdk-sample/codock-sdk.json')), true);
    assert.equal(fs.existsSync(path.join(ROOT, 'samples/codock-sdk-sample/README.md')), true);
  });

  it('CDK-R79-05b: the sample registry entry validates against the registry submission schema', () => {
    const reg = registryModule();
    const manifest = loadSampleManifest();
    const entry = loadSampleEntry();
    const res = reg.validateSdkRegistryEntry(entry);
    assert.equal(res.valid, true, res.errors.join('\n'));
    assert.equal(res.value.id, manifest.id);
    assert.deepEqual(res.value.platforms, ['web', 'flutter']);
    assert.equal(res.value.blockCount, manifest.blocks.length);
    assert.equal(res.value.manifestUrl, 'https://raw.githubusercontent.com/hiJiwho/codock-sdk-sample/HEAD/codock-sdk.json');
    assert.equal(res.value.manifestUrl, reg.buildSdkManifestRawUrl(entry.repoUrl, entry.ref));
  });

  it('CDK-R79-05c: docs/CODOCK_SDK_SPEC.md documents blocks, exporters, device/protocol, platform rules, registry schema and the how-to guide', () => {
    const spec = readLf('docs/CODOCK_SDK_SPEC.md');
    assert.match(spec, /# 코독 공식 SDK 규격/);
    assert.match(spec, /schemaVersion: 1/);
    assert.match(spec, /### 블록 정의|## 2\. 블록 정의/);
    assert.match(spec, /## 3\. 공통 블록 vs 전용 블록 \(Web-only \/ Flutter-only\)/);
    assert.match(spec, /## 4\. 출력물 \/ 익스포터 추가 규칙/);
    assert.match(spec, /## 5\. 디바이스 \/ 프로토콜 확장/);
    assert.match(spec, /## 6\. 스토어 `registry\.json` PR 제출 스키마/);
    assert.match(spec, /## 7\. 「코독 호환 SDK 만드는 방법」 가이드/);
    assert.ok(spec.includes('https://sdks.codock.753210.xyz/registry.json'));
    for (const id of ['bodock-sdk', 'microbit', 'spike-prime', 'arduino']) {
      assert.ok(spec.includes(`\`${id}\``), `spec must list official registry entry ${id}`);
    }
    assert.match(spec, /dartCodeTemplate/);
    assert.match(spec, /platform.*common.*web.*flutter/s);
    assert.match(spec, /bridgeProtocol/);
    assert.match(spec, /web-bdm/);
    assert.match(spec, /flutter-bdm/);
    const guide = readLf('docs/codock_sdk_guide.md');
    assert.match(guide, /CODOCK_SDK_SPEC\.md/);
    assert.match(guide, /dartCodeTemplate/);
  });
});

describe('Round 79 — SDK registry model (CDK-R79-06)', () => {
  it('CDK-R79-06a: official seeds include bodock-sdk (available) + microbit, spike-prime, arduino (roadmap) and form a valid index', () => {
    const reg = registryModule();
    assert.equal(reg.CODOCK_SDK_REGISTRY_URL, 'https://sdks.codock.753210.xyz/registry.json');
    const ids = reg.OFFICIAL_SDK_REGISTRY_SEEDS.map((e) => e.id);
    assert.deepEqual(ids, ['bodock-sdk', 'microbit', 'spike-prime', 'arduino']);
    const statuses = Object.fromEntries(reg.OFFICIAL_SDK_REGISTRY_SEEDS.map((e) => [e.id, e.status]));
    assert.equal(statuses['bodock-sdk'], 'available');
    assert.equal(statuses.microbit, 'roadmap');
    assert.equal(statuses['spike-prime'], 'roadmap');
    assert.equal(statuses.arduino, 'roadmap');
    for (const entry of reg.OFFICIAL_SDK_REGISTRY_SEEDS) {
      assert.equal(entry.official, true);
      assert.deepEqual(entry.platforms, ['web', 'flutter']);
    }
    const index = {
      schemaVersion: 1,
      updatedAt: '2026-12-27T09:00:00.000Z',
      entries: clone(reg.OFFICIAL_SDK_REGISTRY_SEEDS),
    };
    const res = reg.validateSdkRegistryIndex(index);
    assert.equal(res.valid, true, res.errors.join('\n'));
    assert.equal(res.value.entries.length, 4);
  });

  it('CDK-R79-06b: parseGitHubRepoUrl / buildSdkManifestRawUrl only accept safe https GitHub repository URLs', () => {
    const reg = registryModule();
    assert.equal(reg.parseGitHubRepoUrl('https://github.com/hiJiwho/codock-sdk-sample').repoUrl, 'https://github.com/hiJiwho/codock-sdk-sample');
    assert.equal(reg.parseGitHubRepoUrl('https://github.com/hiJiwho/Codock.git/').repoUrl, 'https://github.com/hiJiwho/Codock');
    const rejected = [
      'http://github.com/a/b',
      'https://gitlab.com/a/b',
      'https://user@github.com/a/b',
      'https://github.com:8443/a/b',
      'https://github.com/a/b?x=1',
      'https://github.com/a/b#x',
      'https://github.com/a',
      'https://github.com/a/b/c',
      'https://github.com/a/..',
      'javascript:alert(1)',
      '',
      null,
      123,
    ];
    for (const raw of rejected) {
      assert.equal(reg.parseGitHubRepoUrl(raw), null, `${String(raw)} must be rejected`);
    }
    assert.equal(reg.buildSdkManifestRawUrl('https://github.com/a/b', 'v1.2.3'), 'https://raw.githubusercontent.com/a/b/v1.2.3/codock-sdk.json');
    assert.equal(reg.buildSdkManifestRawUrl('https://github.com/a/b', '..'), 'https://raw.githubusercontent.com/a/b/HEAD/codock-sdk.json');
    assert.equal(reg.buildSdkManifestRawUrl('https://github.com/a/b', 'bad ref'), 'https://raw.githubusercontent.com/a/b/HEAD/codock-sdk.json');
    assert.equal(reg.buildSdkManifestRawUrl('not a url'), '');
  });

  it('CDK-R79-06c: validateSdkRegistryEntry rejects malformed entries', () => {
    const reg = registryModule();
    const base = loadSampleEntry();
    const mutate = (fn) => {
      const entry = clone(base);
      fn(entry);
      return reg.validateSdkRegistryEntry(entry);
    };
    assert.equal(mutate(() => {}).valid, true);
    assert.equal(mutate((e) => { e.id = 'sys-evil'; }).valid, false);
    assert.equal(mutate((e) => { e.id = 'A'; }).valid, false);
    assert.equal(mutate((e) => { e.version = 'v1'; }).valid, false);
    assert.equal(mutate((e) => { e.repoUrl = 'http://github.com/a/b'; }).valid, false);
    assert.equal(mutate((e) => { e.manifestUrl = 'https://raw.githubusercontent.com/a/b/HEAD/codock-sdk.json'; }).valid, false);
    assert.equal(mutate((e) => { e.platforms = []; }).valid, false);
    assert.equal(mutate((e) => { e.platforms = ['desktop']; }).valid, false);
    assert.equal(mutate((e) => { e.category = 'unknown'; }).valid, false);
    assert.equal(mutate((e) => { e.status = 'soon'; }).valid, false);
    assert.equal(mutate((e) => { e.official = 'yes'; }).valid, false);
    assert.equal(mutate((e) => { e.tags = ['UPPER']; }).valid, false);
    assert.equal(mutate((e) => { e.tags = Array.from({ length: 9 }, (_, i) => `t${i}`); }).valid, false);
    assert.equal(mutate((e) => { e.homepage = 'http://example.com'; }).valid, false);
    assert.equal(mutate((e) => { e.submittedBy = 'x'.repeat(40); }).valid, false);
    assert.equal(mutate((e) => { e.ref = '..'; }).valid, false);
    assert.equal(mutate((e) => { e.name = '<b>evil</b>'; }).valid, false);
    assert.equal(reg.validateSdkRegistryEntry(null).valid, false);
    assert.equal(reg.validateSdkRegistryEntry([]).valid, false);
  });

  it('CDK-R79-06d: validateSdkRegistryIndex enforces schemaVersion, updatedAt, unique id and unique repoUrl', () => {
    const reg = registryModule();
    const good = () => ({ schemaVersion: 1, updatedAt: '2026-12-27T09:00:00.000Z', entries: clone(reg.OFFICIAL_SDK_REGISTRY_SEEDS) });
    assert.equal(reg.validateSdkRegistryIndex(good()).valid, true);
    const badVersion = good();
    badVersion.schemaVersion = 2;
    assert.equal(reg.validateSdkRegistryIndex(badVersion).valid, false);
    const badDate = good();
    badDate.updatedAt = 'yesterday';
    assert.equal(reg.validateSdkRegistryIndex(badDate).valid, false);
    const dupId = good();
    dupId.entries[1].id = 'bodock-sdk';
    assert.equal(reg.validateSdkRegistryIndex(dupId).valid, false);
    const dupRepo = good();
    dupRepo.entries[1].repoUrl = 'https://github.com/hiJiwho/codock-sdk-sample';
    dupRepo.entries[1].id = 'codock-sdk-sample';
    dupRepo.entries[1].manifestUrl = 'https://raw.githubusercontent.com/hiJiwho/codock-sdk-sample/HEAD/codock-sdk.json';
    dupRepo.entries[1].official = false;
    dupRepo.entries[1].category = 'community';
    dupRepo.entries[1].status = 'available';
    dupRepo.entries[1].tags = ['sample'];
    dupRepo.entries.push({ ...dupRepo.entries[1], id: 'another-copy' });
    assert.equal(reg.validateSdkRegistryIndex(dupRepo).valid, false);
    assert.equal(reg.validateSdkRegistryIndex({ schemaVersion: 1, updatedAt: '2026-12-27T09:00:00.000Z', entries: [] }).valid, false);
    assert.equal(reg.validateSdkRegistryIndex('nope').valid, false);
  });

  it('CDK-R79-06e: buildSdkRegistryEntryFromManifest derives platforms from blocks; filterSdkRegistryEntries filters by mode/official/roadmap/query', () => {
    const reg = registryModule();
    const ext = extensionModule();
    const manifest = ext.validateCodockSdkManifest(loadSampleManifest()).manifest;
    const built = reg.buildSdkRegistryEntryFromManifest(manifest, {
      repoUrl: 'https://github.com/hiJiwho/codock-sdk-sample',
      submittedBy: 'hiJiwho',
      submittedAt: '2026-12-27T00:30:00.000Z',
    });
    assert.equal(built.valid, true, built.errors.join('\n'));
    assert.deepEqual(built.value.platforms, ['web', 'flutter']);
    assert.equal(built.value.blockCount, 2);
    assert.equal(built.value.official, false);
    assert.equal(built.value.category, 'community');

    const webOnlyManifest = clone(manifest);
    webOnlyManifest.blocks = webOnlyManifest.blocks.filter((b) => b.platform !== 'common');
    const webOnly = reg.buildSdkRegistryEntryFromManifest(webOnlyManifest, { repoUrl: 'https://github.com/a/web-only-sdk' });
    assert.equal(webOnly.valid, true, webOnly.errors.join('\n'));
    assert.deepEqual(webOnly.value.platforms, ['web']);

    const seeds = reg.OFFICIAL_SDK_REGISTRY_SEEDS;
    assert.equal(reg.filterSdkRegistryEntries(seeds, { officialOnly: true }).length, 4);
    assert.equal(reg.filterSdkRegistryEntries(seeds, { includeRoadmap: false }).map((e) => e.id).join(','), 'bodock-sdk');
    assert.equal(reg.filterSdkRegistryEntries(seeds, { studioMode: 'flutter' }).length, 4);
    assert.equal(reg.filterSdkRegistryEntries(seeds, { query: 'SPIKE' }).length, 1);
    assert.equal(reg.filterSdkRegistryEntries(seeds, { query: 'microbit hardware' }).length, 1);
    assert.equal(reg.filterSdkRegistryEntries(seeds, { studioMode: 'web', query: 'nothing-matches' }).length, 0);
    assert.deepEqual(reg.filterSdkRegistryEntries(null, {}), []);
  });
});

describe('Round 79 — Library → block instant blockify (CDK-R79-07)', () => {
  it('CDK-R79-07a: every offline catalog entry blockifies into a schema-valid, platform-consistent block with a snippet', () => {
    const lb = blockifyModule();
    const ext = extensionModule();
    const sm = studioModule();
    assert.ok(lb.LIBRARY_CATALOG.length >= 12);
    assert.equal(new Set(lb.LIBRARY_CATALOG.map((item) => item.id)).size, lb.LIBRARY_CATALOG.length, 'catalog ids must be unique');
    assert.equal(lb.LIBRARY_CATALOG.some((i) => i.studioMode === 'web' && i.ecosystem === 'npm'), true);
    assert.equal(lb.LIBRARY_CATALOG.some((i) => i.studioMode === 'flutter' && i.ecosystem === 'pub.dev'), true);
    for (const item of lb.LIBRARY_CATALOG) {
      const res = lb.blockifyCatalogItem(item.id);
      assert.equal(res.ok, true, `${item.id}: ${res.error}`);
      assert.equal(res.block.platform, item.studioMode);
      assert.ok(res.block.type.startsWith(`ext_${res.manifest.id.replace(/-/g, '_')}_`));
      const validated = ext.validateCodockSdkManifest(res.manifest);
      assert.equal(validated.valid, true, `${item.id}: ${validated.errors.join('\n')}`);
      assert.equal(sm.validateBlockPlatformConsistency(res.block).ok, true, item.id);
      assert.equal(res.snippets.length, 1);
      assert.equal(res.snippets[0].language, item.studioMode === 'web' ? 'typescript' : 'dart');
      assert.ok(res.snippets[0].code.includes(res.snippets[0].importLine.split('\n')[0].slice(0, 10)));
      if (item.studioMode === 'web') {
        assert.ok(res.block.codeTemplate && !res.block.dartCodeTemplate, item.id);
      } else {
        assert.ok(res.block.dartCodeTemplate && !res.block.codeTemplate, item.id);
      }
    }
    const missing = lb.blockifyCatalogItem('npm:not-in-catalog#nope');
    assert.equal(missing.ok, false);
    assert.match(missing.error, /찾을 수 없습니다/);
  });

  it('CDK-R79-07b: searchLibraryCatalog filters by studio mode, matches query tokens, honours limit and tolerates non-strings', () => {
    const lb = blockifyModule();
    const web = lb.listLibraryCatalog('web');
    const flutter = lb.listLibraryCatalog('flutter');
    assert.ok(web.length > 0 && flutter.length > 0);
    assert.equal(web.every((i) => i.studioMode === 'web'), true);
    assert.equal(flutter.every((i) => i.studioMode === 'flutter'), true);
    assert.equal(lb.listLibraryCatalog().length, web.length + flutter.length);
    assert.equal(lb.searchLibraryCatalog('axios', { studioMode: 'web' })[0].packageName, 'axios');
    assert.equal(lb.searchLibraryCatalog('axios', { studioMode: 'flutter' }).length, 0);
    assert.equal(lb.searchLibraryCatalog('pub.dev:http').some((i) => i.packageName === 'http'), true);
    assert.equal(lb.searchLibraryCatalog('date format').some((i) => i.blockKey === 'format_date'), true);
    assert.equal(lb.searchLibraryCatalog('shared_preferences').length, 2);
    assert.equal(lb.searchLibraryCatalog('', { limit: 3 }).length, 3);
    assert.equal(lb.searchLibraryCatalog(null, { studioMode: 'flutter' }).length, flutter.length);
    assert.equal(lb.searchLibraryCatalog('zzzz-no-match').length, 0);
  });

  it('CDK-R79-07c: parseLibraryQuery and normalizePackageName accept safe npm/pub.dev specs and reject traversal/proto input', () => {
    const lb = blockifyModule();
    assert.deepEqual(lb.parseLibraryQuery('npm:axios'), { ecosystem: 'npm', packageName: 'axios' });
    assert.deepEqual(lb.parseLibraryQuery('  NPM:@TanStack/React-Query@5.0.0 '), { ecosystem: 'npm', packageName: '@tanstack/react-query' });
    assert.deepEqual(lb.parseLibraryQuery('pub.dev:http'), { ecosystem: 'pub.dev', packageName: 'http' });
    assert.deepEqual(lb.parseLibraryQuery('flutter:shared_preferences'), { ecosystem: 'pub.dev', packageName: 'shared_preferences' });
    assert.deepEqual(lb.parseLibraryQuery('https://www.npmjs.com/package/clsx?activeTab=readme'), { ecosystem: 'npm', packageName: 'clsx' });
    assert.deepEqual(lb.parseLibraryQuery('https://pub.dev/packages/intl'), { ecosystem: 'pub.dev', packageName: 'intl' });
    for (const raw of ['axios', '', '   ', null, 3, 'npm:', 'npm:../evil', 'npm:a b', 'npm:__proto__', 'npm:constructor', 'pub.dev:Bad-Name', 'pub.dev:9lives', 'https://evil.com/package/x']) {
      assert.equal(lb.parseLibraryQuery(raw), null, `${String(raw)} must not parse as a package query`);
    }
    assert.equal(lb.normalizePackageName('@scope/pkg', 'npm'), '@scope/pkg');
    assert.equal(lb.normalizePackageName('pkg@1.2.3', 'npm'), 'pkg');
    assert.equal(lb.normalizePackageName('..', 'npm'), '');
    assert.equal(lb.normalizePackageName('a\\b', 'npm'), '');
    assert.equal(lb.normalizePackageName('shared_preferences', 'pub.dev'), 'shared_preferences');
  });

  it('CDK-R79-07d: blockifyCatalogItem honours custom sdkId and rejects reserved or oversized ids', () => {
    const lb = blockifyModule();
    const ext = extensionModule();
    const custom = lb.blockifyCatalogItem('npm:axios#get_text', { sdkId: 'my-axios', sdkName: 'My Axios', version: '2.1.0' });
    assert.equal(custom.ok, true, custom.error);
    assert.equal(custom.block.type, 'ext_my_axios_get_text');
    assert.equal(custom.manifest.version, '2.1.0');
    assert.equal(ext.validateCodockSdkManifest(custom.manifest).valid, true);
    const reserved = lb.blockifyCatalogItem('npm:axios#get_text', { sdkId: 'sys-evil' });
    assert.equal(reserved.ok, false);
    const tooLong = lb.blockifyCatalogItem('npm:axios#get_text', { sdkId: 'a'.repeat(40) });
    assert.equal(tooLong.ok, false);
    const badVersion = lb.blockifyCatalogItem('npm:axios#get_text', { version: 'not-semver' });
    assert.equal(badVersion.ok, true);
    assert.equal(badVersion.manifest.version, '1.0.0');
    const nonString = lb.blockifyCatalogItem(null);
    assert.equal(nonString.ok, false);
  });

  it('CDK-R79-07e: curated Web+Flutter pairs merge into one common block with both templates and both snippets', () => {
    const lb = blockifyModule();
    const ext = extensionModule();
    const sm = studioModule();
    assert.ok(lb.LIBRARY_COMMON_PAIRS.length >= 3);
    for (const pair of lb.LIBRARY_COMMON_PAIRS) {
      const res = lb.buildCommonPairBlockify(pair.id);
      assert.equal(res.ok, true, `${pair.id}: ${res.error}`);
      assert.equal(res.block.platform, 'common');
      assert.ok(res.block.codeTemplate);
      assert.ok(res.block.dartCodeTemplate);
      assert.equal(ext.validateCodockSdkManifest(res.manifest).valid, true, `${pair.id}: ${ext.validateCodockSdkManifest(res.manifest).errors.join('\n')}`);
      assert.equal(sm.validateBlockPlatformConsistency(res.block).ok, true, pair.id);
      assert.deepEqual(res.snippets.map((s) => s.language), ['typescript', 'dart']);
      assert.equal(sm.renderBlockCodeForStudio(res.block, 'web').ok, true);
      assert.equal(sm.renderBlockCodeForStudio(res.block, 'flutter').ok, true);
      assert.equal(res.source.kind, 'common-pair');
      assert.equal(res.notes.length, 2);
    }
    const datePair = lb.buildCommonPairBlockify('format-date');
    assert.equal(datePair.block.type, 'ext_common_format_date_format_date');
    assert.equal(lb.buildCommonPairBlockify('no-such-pair').ok, false);
    assert.equal(lb.findLibraryCommonPair('pair:http-get-text').id, 'http-get-text');
  });

  it('CDK-R79-07f: blockifyCustomSpec turns undocumented npm/pub.dev packages into generic studio-exclusive blocks', () => {
    const lb = blockifyModule();
    const ext = extensionModule();
    const npmRes = lb.blockifyCustomSpec('npm:my-cool-lib');
    assert.equal(npmRes.ok, true, npmRes.error);
    assert.equal(npmRes.block.platform, 'web');
    assert.equal(npmRes.block.type, 'ext_my_cool_lib_my_cool_lib');
    assert.equal(ext.validateCodockSdkManifest(npmRes.manifest).valid, true, ext.validateCodockSdkManifest(npmRes.manifest).errors.join('\n'));
    assert.ok(npmRes.snippets[0].code.includes("import myCoolLib from 'my-cool-lib';"));
    assert.equal(npmRes.source.kind, 'custom');

    const objRes = lb.blockifyCustomSpec({
      ecosystem: 'pub.dev',
      packageName: 'flutter_animate',
      fnName: 'animateFadeIn',
      label: '[flutter_animate] 페이드 인 %1',
      argName: 'DURATION',
      argDefault: '300',
      sdkId: 'flutter-animate',
    });
    assert.equal(objRes.ok, true, objRes.error);
    assert.equal(objRes.block.platform, 'flutter');
    assert.equal(objRes.block.type, 'ext_flutter_animate_animate_fade_in');
    assert.equal(objRes.block.args[0].name, 'DURATION');
    assert.ok(objRes.snippets[0].code.includes("import 'package:flutter_animate/flutter_animate.dart';"));
    assert.equal(ext.validateCodockSdkManifest(objRes.manifest).valid, true, ext.validateCodockSdkManifest(objRes.manifest).errors.join('\n'));

    assert.equal(lb.blockifyCustomSpec('npm:constructor').ok, false);
    assert.equal(lb.blockifyCustomSpec({ ecosystem: 'npm', packageName: 'axios', fnName: 'bad name' }).ok, false);
    assert.equal(lb.blockifyCustomSpec({ ecosystem: 'cargo', packageName: 'x' }).ok, false);
    assert.equal(lb.blockifyCustomSpec('axios').ok, false);
    assert.equal(lb.blockifyCustomSpec(null).ok, false);
  });

  it('CDK-R79-07g: blockifyFromQuery routes catalog ids, common pairs, package specs, free-text search and errors', () => {
    const lb = blockifyModule();
    const exact = lb.blockifyFromQuery('npm:axios#get_text');
    assert.equal(exact.ok, true);
    assert.equal(exact.source.kind, 'catalog');

    const pair = lb.blockifyFromQuery('common:format-date');
    assert.equal(pair.ok, true);
    assert.equal(pair.block.platform, 'common');

    const barePair = lb.blockifyFromQuery('http-get-text');
    assert.equal(barePair.ok, true);
    assert.equal(barePair.block.platform, 'common');

    const singleHit = lb.blockifyFromQuery('axios');
    assert.equal(singleHit.ok, true);
    assert.equal(singleHit.block.type, 'ext_axios_get_text');

    const multi = lb.blockifyFromQuery('pub.dev:shared_preferences');
    assert.equal(multi.ok, false);
    assert.equal(multi.candidates.length, 2);
    assert.deepEqual(multi.candidates.map((c) => c.blockKey).sort(), ['get_string', 'set_string']);

    const textMulti = lb.blockifyFromQuery('date');
    assert.equal(textMulti.ok, false);
    assert.ok(textMulti.candidates.length >= 2);

    const custom = lb.blockifyFromQuery('npm:some-brand-new-package');
    assert.equal(custom.ok, true);
    assert.equal(custom.source.kind, 'custom');

    const unknown = lb.blockifyFromQuery('totally-unknown-lib-xyz');
    assert.equal(unknown.ok, false);
    assert.match(unknown.error, /npm:<패키지>|pub\.dev:<패키지>/);

    assert.equal(lb.blockifyFromQuery('').ok, false);
    assert.equal(lb.blockifyFromQuery('   ').ok, false);
    assert.equal(lb.blockifyFromQuery(null).ok, false);
    assert.equal(lb.blockifyFromQuery(42).ok, false);
  });

  it('CDK-R79-07h: blockify output is deterministic and formatBlockJson never throws', () => {
    const lb = blockifyModule();
    const a = lb.blockifyFromQuery('common:format-date');
    const b = lb.blockifyFromQuery('common:format-date');
    assert.deepEqual(a, b, 'blockify must be deterministic (no Date.now / random)');
    const json = lb.formatBlockJson(a.block);
    assert.equal(json, JSON.stringify(a.block, null, 2));
    assert.equal(lb.formatBlockJson(null), '{}');
    assert.equal(lb.formatBlockJson('x'), '{}');
    const circular = {};
    circular.self = circular;
    assert.equal(lb.formatBlockJson(circular), '{}');
    for (const rel of ['sdk/library-blockify.ts', 'sdk/studio-mode.ts', 'sdk/sdk-registry.ts']) {
      const raw = readLf(rel);
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      assert.doesNotMatch(src, /\bDate\.now\s*\(|\bMath\.random\s*\(|\bfetch\s*\(/, `${rel} must stay deterministic and offline`);
      assert.doesNotMatch(raw, /from ['"](?:node:|fs|path|os|http|https)['"]/, `${rel} must stay a pure module (no Node imports)`);
    }
  });
});

describe('Round 79 — Studio UI wiring & static guards (CDK-R79-08)', () => {
  it('CDK-R79-08a: StudioModeBar and LibraryBlockifyPanel exist with accessible controls and data-testids', () => {
    const bar = readLf('src/panels/StudioModeBar.tsx');
    assert.match(bar, /data-testid="codock-studio-mode-bar"/);
    assert.match(bar, /data-testid=\{`codock-studio-mode-\$\{mode\}`\}/);
    assert.match(bar, /data-testid=\{`codock-editor-layout-\$\{layout\}`\}/);
    assert.match(bar, /codock-prototype-preview-toggle/);
    assert.match(bar, /codock-open-library-blockify/);
    assert.match(bar, /aria-pressed=\{active\}/);
    assert.match(bar, /STUDIO_MODES/);
    assert.match(bar, /EDITOR_LAYOUT_MODES/);
    const panel = readLf('src/panels/LibraryBlockifyPanel.tsx');
    assert.match(panel, /blockifyFromQuery/);
    assert.match(panel, /buildCommonPairBlockify/);
    assert.match(panel, /useModalA11y/);
    assert.match(panel, /useBackdropDismiss/);
    assert.match(panel, /data-testid="codock-library-blockify-panel"/);
    assert.match(panel, /data-testid="codock-library-copy-block"/);
    assert.match(panel, /role="dialog"/);
    assert.doesNotMatch(panel, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'panel must not contain an empty catch');
  });

  it('CDK-R79-08b: App wires studio preferences, StudioModeBar, LibraryBlockifyPanel and passes studioMode to BlocklyWorkspace', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /import \{ StudioModeBar \} from '\.\/panels\/StudioModeBar';/);
    assert.match(app, /import \{ LibraryBlockifyPanel \} from '\.\/panels\/LibraryBlockifyPanel';/);
    assert.match(app, /from '\.\.\/sdk\/studio-mode'/);
    assert.match(app, /parseStudioPreferences/);
    assert.match(app, /serializeStudioPreferences/);
    assert.match(app, /STUDIO_PREFERENCES_STORAGE_KEY/);
    assert.match(app, /studio-shell--layout-\$\{editorLayout\}/);
    assert.match(app, /data-studio-mode=\{studioMode\}/);
    assert.match(app, /<StudioModeBar/);
    assert.match(app, /<LibraryBlockifyPanel/);
    assert.match(app, /onOpenLibraryBlockify=\{\(\) => setLibraryBlockifyOpen\(true\)\}/);
    const workspaceProps = app.match(/sdkExtensions=\{project\.sdkExtensions \?\? \[\]\}\n\s+studioMode=\{studioMode\}/g) ?? [];
    assert.equal(workspaceProps.length, 2, 'both BlocklyWorkspace instances must receive studioMode');
    assert.match(app, /스튜디오 모드 전환/);
    assert.match(app, /에디터 레이아웃 전환/);
  });

  it('CDK-R79-08c: BlocklyWorkspace filters SDK extensions through filterExtensionsForStudio for toolbox and sync', () => {
    const ws = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(ws, /import \{ filterExtensionsForStudio, type StudioMode \} from '\.\.\/\.\.\/sdk\/studio-mode';/);
    assert.match(ws, /studioMode\?: StudioMode;/);
    assert.match(ws, /const sdkExtensions = useMemo\(/);
    assert.match(ws, /filterExtensionsForStudio<InstalledCodockSdkExtension>\(installedSdkExtensions, studioMode\)/);
    assert.match(ws, /syncDynamicSdkExtensions\(sdkExtensions\)/);
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions\)\)/);
    assert.match(ws, /toolbox: getCodockToolbox\(projectKind, sdkExtensions\)/);
    assert.match(ws, /\}, \[projectKind, sdkExtensions, compIdSignature\]\);/);
  });

  it('CDK-R79-08d: studio.css defines the studio mode bar, figma layout and blockify panel styles with mobile fallbacks', () => {
    const css = readLf('src/styles/studio.css');
    assert.match(css, /\.studio-mode-bar\s*\{/);
    assert.match(css, /\.studio-mode-chip\.active\s*\{/);
    assert.match(css, /\.studio-layout-chip\.active\s*\{/);
    assert.match(css, /\.studio-shell--layout-figma\s+\.studio-body\[data-prototype-preview='on'\]/);
    assert.match(css, /\.library-blockify-panel\s*\{/);
    assert.match(css, /\.library-blockify-pre\s*\{/);
    assert.match(css, /@media \(max-width: 960px\)\s*\{[\s\S]*?\.studio-mode-bar/);
  });

  it('CDK-R79-08e: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(lines[133].includes(expected), `line 134 must keep the OAuth transition warn: ${lines[133]}`);
    assert.ok(lines[401].includes(expected), `line 402 must keep the OAuth transition warn: ${lines[401]}`);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    const changed = [
      'sdk/studio-mode.ts',
      'sdk/library-blockify.ts',
      'sdk/sdk-registry.ts',
      'sdk/codock-sdk-extension.ts',
      'src/panels/StudioModeBar.tsx',
      'src/panels/LibraryBlockifyPanel.tsx',
      'src/App.tsx',
      'src/logic/BlocklyWorkspace.tsx',
    ];
    for (const rel of changed) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
    }
    for (const rel of [
      'sdk/studio-mode.ts',
      'sdk/library-blockify.ts',
      'sdk/sdk-registry.ts',
      'src/panels/StudioModeBar.tsx',
      'src/panels/LibraryBlockifyPanel.tsx',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    const app = readLf('src/App.tsx');
    assert.match(app, /Blocked storage access — fall back to the default studio preferences\./);
    assert.match(app, /Storage quota \/ private mode — the studio preference simply stays in memory\./);
    assert.equal(JSON.parse(readLf('package.json')).version, '0.9.8');
  });
});

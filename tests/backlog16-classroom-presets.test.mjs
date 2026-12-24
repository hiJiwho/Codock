import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const {
  CLASSROOM_EXTRA_PRESETS,
  MEAL_NOTIFIER_TS,
  MEAL_NOTIFIER_UI_JSON,
  MEAL_NOTIFIER_WIDGET_JSON,
  createMealNotifierProject,
  toStarterProjectInput,
} = require('../dist-electron/sdk/starter-templates.js');

const {
  buildBdmManifest,
  inferPermissionsFromCode,
  validateBdmManifest,
  validateForStorePr,
} = require('../dist-electron/sdk/bdm-manifest.js');

const {
  buildBrowserWebBdmPackage,
  buildBrowserStorePrBundle,
} = require('../dist-electron/sdk/web-bdm-browser.js');

const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');

function extractCompIds(uiJsonStr) {
  const tree = JSON.parse(uiJsonStr);
  assert.ok(tree && typeof tree === 'object' && tree.ROOT, 'Craft.js JSON must have ROOT node');
  const ids = new Set();
  for (const [nodeKey, node] of Object.entries(tree)) {
    assert.ok(node && typeof node === 'object', `node ${nodeKey} must be an object`);
    if (node.props && typeof node.props.compId === 'string' && node.props.compId.trim()) {
      ids.add(node.props.compId.trim());
    }
    if (Array.isArray(node.nodes)) {
      for (const childKey of node.nodes) {
        assert.ok(tree[childKey], `child node "${childKey}" referenced by "${nodeKey}" must exist`);
      }
    }
  }
  return ids;
}

function extractReferencedUiIds(tsCode) {
  const regex = /codock\.ui\.(?:getText|setText|getValue|setValue|setVisible|setStyle|addClass|removeClass|onClick|onChange)\(\s*['"]([^'"]+)['"]/g;
  const ids = new Set();
  let m;
  while ((m = regex.exec(tsCode)) !== null) {
    ids.add(m[1]);
  }
  return ids;
}

function extractCodockMonacoDts() {
  const src = fs.readFileSync(path.join(ROOT, 'src/editor/codockMonacoTypes.ts'), 'utf8');
  const match = src.match(/export const CODOCK_MONACO_DTS = `([\s\S]*?)`;/);
  assert.ok(match, 'CODOCK_MONACO_DTS template literal must be present in codockMonacoTypes.ts');
  return match[1];
}

function typecheckPresetTs(filename, tsCode, codockDts) {
  const options = {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    lib: ['lib.es2020.d.ts', 'lib.dom.d.ts'],
  };
  const defaultHost = ts.createCompilerHost(options, true);
  const virtualFiles = new Map([
    ['/virtual/codock.d.ts', codockDts],
    [`/virtual/${filename}`, tsCode],
  ]);

  const host = {
    ...defaultHost,
    fileExists: (f) => virtualFiles.has(f) || defaultHost.fileExists(f),
    readFile: (f) => virtualFiles.get(f) ?? defaultHost.readFile(f),
    getSourceFile: (f, langVersion) => {
      const content = virtualFiles.get(f);
      if (content !== undefined) {
        return ts.createSourceFile(f, content, langVersion, true);
      }
      return defaultHost.getSourceFile(f, langVersion);
    },
  };

  const program = ts.createProgram(['/virtual/codock.d.ts', `/virtual/${filename}`], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program, program.getSourceFile(`/virtual/${filename}`));
  return diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('Backlog #16: Classroom Starter Presets Expansion (8~10 presets)', () => {
  it('expands HomeScreen STARTER_TEMPLATES to 9 presets (within 8~10) while preserving all 5 originals', () => {
    const homeSrc = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');
    const starterBlockMatch = homeSrc.match(/export const STARTER_TEMPLATES[\s\S]*?^\];$/m);
    assert.ok(starterBlockMatch, 'STARTER_TEMPLATES declaration must exist in HomeScreen.tsx');
    const inlineIds = [...starterBlockMatch[0].matchAll(/^\s{4}id:\s*'([a-z0-9-]+)',$/gm)].map((m) => m[1]);
    const extraIds = CLASSROOM_EXTRA_PRESETS.map((p) => p.id);
    const allIds = [...inlineIds, ...extraIds];

    assert.equal(inlineIds.length, 5, 'existing 5 inline presets in HomeScreen.tsx must remain intact');
    assert.deepEqual(inlineIds, [
      'meal-notifier',
      'class-timer',
      'local-memo',
      'monthly-meal-allergy',
      'class-notice-board',
    ]);
    assert.ok(homeSrc.includes('...CLASSROOM_EXTRA_PRESETS.map('), 'HomeScreen must wire CLASSROOM_EXTRA_PRESETS into STARTER_TEMPLATES');

    assert.ok(
      allIds.length >= 8 && allIds.length <= 10,
      `total starter presets must be 8~10, got ${allIds.length}: ${allIds.join(', ')}`
    );
    assert.equal(new Set(allIds).size, allIds.length, 'all starter preset IDs must be unique');

    for (const requiredId of ['group-maker', 'supplies-check', 'quiz-buzzer', 'class-timetable']) {
      assert.ok(extraIds.includes(requiredId), `expected classroom preset "${requiredId}" to be included`);
    }
  });

  it('validates required metadata, Craft.js UI/widget trees, and compId references for every classroom preset', () => {
    const presetsToCheck = [
      {
        id: 'meal-notifier',
        name: '오늘의 급식 알리미',
        badge: 'Bo-dock 웹 · NEIS + 위젯',
        desc: 'codock.neis.getMeal',
        kind: 'bodock-web',
        coding: 'typescript',
        meta: createMealNotifierProject().meta,
        uiJson: MEAL_NOTIFIER_UI_JSON,
        widgetUiJson: MEAL_NOTIFIER_WIDGET_JSON,
        tsCode: MEAL_NOTIFIER_TS,
      },
      ...CLASSROOM_EXTRA_PRESETS,
    ];

    for (const preset of presetsToCheck) {
      assert.match(preset.id, /^[a-z0-9][a-z0-9-]{1,63}$/, `${preset.id}: valid kebab-case id`);
      assert.ok(preset.name.trim().length > 0, `${preset.id}: name required`);
      assert.ok(preset.badge.trim().length > 0, `${preset.id}: badge required`);
      assert.ok(preset.desc.trim().length > 0, `${preset.id}: desc required`);
      assert.equal(preset.kind, 'bodock-web', `${preset.id}: classroom preset must target bodock-web`);
      assert.equal(preset.coding, 'typescript', `${preset.id}: coding preference must be typescript`);
      assert.equal(preset.meta.category, 'education', `${preset.id}: category must be education`);
      assert.equal(preset.meta.widgetEnabled, true, `${preset.id}: widgetEnabled should be true`);
      assert.ok(preset.meta.defaultSpanX >= 1 && preset.meta.defaultSpanX <= 6, `${preset.id}: valid defaultSpanX`);
      assert.ok(preset.meta.defaultSpanY >= 1 && preset.meta.defaultSpanY <= 6, `${preset.id}: valid defaultSpanY`);

      const uiIds = extractCompIds(preset.uiJson);
      const widgetIds = extractCompIds(preset.widgetUiJson);
      const combinedIds = new Set([...uiIds, ...widgetIds]);
      const referencedIds = extractReferencedUiIds(preset.tsCode);

      assert.ok(referencedIds.size > 0, `${preset.id}: tsCode should interact with UI compIds`);
      for (const refId of referencedIds) {
        assert.ok(
          combinedIds.has(refId),
          `${preset.id}: tsCode references compId "${refId}" which is missing from uiJson/widgetUiJson`
        );
      }
    }
  });

  it('enforces valid manifest, safe/allowed third permissions, and BodockSDK v2.0.0 signatures', () => {
    const allowedThirdPerms = new Set(['storage', 'theme', 'toast', 'kv', 'neis', 'timetable', 'school']);

    for (const preset of CLASSROOM_EXTRA_PRESETS) {
      const project = toStarterProjectInput(preset);
      const inferred = inferPermissionsFromCode(project.tsCode);
      assert.ok(inferred.length > 0, `${preset.id}: should use at least one Codock SDK permission`);

      for (const perm of inferred) {
        assert.ok(
          allowedThirdPerms.has(perm),
          `${preset.id}: permission "${perm}" is not in allowed third-tier SDK v2.0.0 permissions`
        );
      }

      // Guard against legacy v1/forbidden SDK patterns
      assert.doesNotMatch(project.tsCode, /getMeal\(\{\s*schoolName/);
      assert.doesNotMatch(project.tsCode, /getMeal\(\{\s*date\s*:/);
      assert.doesNotMatch(project.tsCode, /codock\.(node|net|os)\./);

      const manifest = buildBdmManifest(project, { kind: 'web', hasCustomWidget: true });
      const manifestErrors = validateBdmManifest(manifest);
      assert.deepEqual(manifestErrors, [], `${preset.id}: manifest must pass validateBdmManifest`);
      assert.equal(manifest.tier, 'third');
      assert.equal(manifest.hasWidget, true);

      const storeCheck = validateForStorePr(manifest);
      assert.equal(storeCheck.valid, true, `${preset.id}: must pass Store PR validation (${storeCheck.errors.join(', ')})`);

      if (['group-maker', 'supplies-check', 'quiz-buzzer'].includes(preset.id)) {
        assert.equal(
          storeCheck.reviewPolicy,
          'auto-merge',
          `${preset.id}: safe-permission preset should qualify for auto-merge`
        );
      }
    }
  });

  it('parses and typechecks every classroom preset tsCode cleanly against CODOCK_MONACO_DTS', () => {
    const codockDts = extractCodockMonacoDts();
    const samples = [
      { id: 'meal-notifier', tsCode: MEAL_NOTIFIER_TS },
      ...CLASSROOM_EXTRA_PRESETS.map((p) => ({ id: p.id, tsCode: p.tsCode })),
    ];

    for (const sample of samples) {
      const errors = typecheckPresetTs(`${sample.id}.ts`, sample.tsCode, codockDts);
      assert.deepEqual(
        errors,
        [],
        `${sample.id}: TypeScript diagnostics found:\n${errors.join('\n')}`
      );
    }
  });

  it('builds valid .web.BDM packages (browser & desktop) and Store PR bundles for all new classroom presets', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-backlog16-'));
    try {
      for (const preset of CLASSROOM_EXTRA_PRESETS) {
        const project = toStarterProjectInput(preset);

        // 1) Browser .web.BDM builder
        const pkg = await buildBrowserWebBdmPackage(project);
        assert.equal(pkg.ok, true, `${preset.id}: buildBrowserWebBdmPackage failed: ${pkg.ok ? '' : pkg.message}`);
        assert.equal(pkg.manifest.id, preset.id);
        assert.equal(pkg.manifest.hasWidget, true);

        for (const requiredFile of ['manifest.json', 'index.html', 'styles.css', 'app.js', 'widget.html', 'widget.css']) {
          assert.ok(pkg.zip.files[requiredFile], `${preset.id}: browser .web.BDM missing ${requiredFile}`);
        }

        const appJs = await pkg.zip.files['app.js'].async('string');
        assert.doesNotThrow(() => new Function(appJs), `${preset.id}: transpiled app.js must parse as valid JS`);

        // 2) Browser Store PR bundle
        const prBundle = await buildBrowserStorePrBundle(project);
        assert.equal(prBundle.ok, true, `${preset.id}: buildBrowserStorePrBundle failed: ${prBundle.ok ? '' : prBundle.message}`);
        assert.equal(prBundle.bundleDir, `third/${preset.id}`);

        // 3) Desktop .web.BDM exporter
        const exported = await exportWebBdm(project, tmpDir);
        assert.equal(exported.ok, true, `${preset.id}: exportWebBdm failed: ${exported.message}`);
        assert.ok(exported.outputPath && fs.existsSync(exported.outputPath), `${preset.id}: .web.BDM file should exist`);

        const diskZip = await JSZip.loadAsync(fs.readFileSync(exported.outputPath));
        const diskManifest = JSON.parse(await diskZip.files['manifest.json'].async('string'));
        assert.equal(diskManifest.id, preset.id);
        assert.equal(diskManifest.hasWidget, true);
        assert.ok(diskZip.files['widget.html'], `${preset.id}: desktop .web.BDM missing widget.html`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

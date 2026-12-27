import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  FLUTTER_BDM_WEB_UNAVAILABLE_REASON,
  getFlutterBdmAvailability,
} = require('../dist-electron/sdk/conversion-rules.js');
const {
  BODOCK_VALID_CATEGORIES,
  buildBdmManifest,
  normalizeBdmCategory,
  validateBdmManifest,
  validateForStorePr,
} = require('../dist-electron/sdk/bdm-manifest.js');
const {
  buildFlutterStandalonePubspecYaml,
  sanitizeDartPackageName,
} = require('../dist-electron/sdk/flutter-pubspec.js');
const {
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/sdk/ir-core.js');
const { compileTsToFlutterDart } = require('../dist-electron/sdk/flutter-logic-codegen.js');

const TEST_REL = path.join('tests', 'codock-round84-t27-polish.test.mjs');
const PATCHED_SOURCE_RELS = [
  path.join('sdk', 'conversion-rules.ts'),
  path.join('sdk', 'flutter-pubspec.ts'),
  path.join('sdk', 'bdm-manifest.ts'),
  path.join('src', 'logic', 'codockBlocks.ts'),
  path.join('docs', 'FLUTTER_LOCAL_BUILD.md'),
  path.join('docs', 'CODOCK_API_REFERENCE.md'),
  'README.md',
  TEST_REL,
];

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

const SAMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 20, gap: 12 },
    displayName: 'Page',
    custom: {},
    hidden: false,
    nodes: ['lbl_count', 'btn_inc', 'input_team', 'lbl_team'],
    linkedNodes: {},
  },
  lbl_count: { type: { resolvedName: 'CodockText' }, props: { compId: 'lbl_count', text: '0', fontSize: 28, bold: true } },
  btn_inc: { type: { resolvedName: 'CodockButton' }, props: { compId: 'btn_inc', label: '+1', variant: 'primary' } },
  input_team: { type: { resolvedName: 'CodockInput' }, props: { compId: 'input_team', placeholder: '모둠 이름' } },
  lbl_team: { type: { resolvedName: 'CodockText' }, props: { compId: 'lbl_team', text: '모둠: ' } },
});

const ON_CHANGE_TS = `codock.ui.onChange('input_team', async (): Promise<void> => {\n  codock.ui.setText('lbl_team', String('모둠: ') + String(codock.ui.getValue('input_team')));\n});\n`;

describe('Round 84 — Track 34 F3: .flutter.BDM guidance includes the built-in EVC compiler path', () => {
  it('CDK-R84-01a: both unavailable-reason constants describe the built-in tools/evc_compiler + Flutter SDK path', () => {
    for (const [label, reason] of [
      ['web', FLUTTER_BDM_WEB_UNAVAILABLE_REASON],
      ['compiler', FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON],
    ]) {
      assert.match(reason, /tools\/evc_compiler/, `${label}: built-in compiler directory must be named`);
      assert.match(reason, /flutter pub get/, `${label}: first-run pub get requirement must be stated`);
      assert.match(reason, /Flutter SDK/, `${label}: Flutter SDK requirement must be stated`);
      assert.match(reason, /FLUTTER_ROOT/, `${label}: FLUTTER_ROOT lookup must be stated`);
      assert.match(reason, /PATH/, `${label}: PATH lookup must be stated`);
      // Existing external-compiler guidance stays intact (cdx6 / p1a / pr52 contracts).
      assert.match(reason, /CODOCK_EVC_COMPILER/, `${label}: external compiler env var must remain`);
      assert.match(reason, /setx CODOCK_EVC_COMPILER/, `${label}: Windows setx example must remain`);
      assert.match(reason, /재시작/, `${label}: restart guidance must remain`);
      assert.match(reason, /Flutter 독립 앱/, `${label}: standalone app fallback must remain`);
      assert.match(reason, /\.web\.BDM/, `${label}: web BDM fallback must remain`);
    }
    assert.match(FLUTTER_BDM_WEB_UNAVAILABLE_REASON, /\.web\.BDM만 생성 가능/);
    assert.match(FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON, /준비 중\(컴파일러 미설정\)/);
  });

  it('CDK-R84-01b: availability reasons surface the built-in compiler guidance on web and desktop, and docs mention it too', () => {
    const webRes = getFlutterBdmAvailability({ projectKind: 'bodock-flutter', isElectronEnv: false, evcCompilerConfigured: false });
    assert.equal(webRes.status, 'coming-soon-web');
    assert.match(webRes.reason, /tools\/evc_compiler/);

    const desktopRes = getFlutterBdmAvailability({ projectKind: 'bodock-flutter', isElectronEnv: true, evcCompilerConfigured: false });
    assert.equal(desktopRes.status, 'coming-soon-compiler');
    assert.match(desktopRes.reason, /tools\/evc_compiler/);

    for (const rel of ['docs/FLUTTER_LOCAL_BUILD.md', 'docs/CODOCK_API_REFERENCE.md']) {
      const doc = readLf(rel);
      assert.match(doc, /tools\/evc_compiler/, `${rel}: built-in compiler path must be documented`);
      assert.match(doc, /flutter pub get/, `${rel}: first-run pub get must be documented`);
      assert.match(doc, /FLUTTER_ROOT/, `${rel}: Flutter SDK lookup must be documented`);
      // Existing cdx6 doc contract stays intact.
      assert.match(doc, /setx CODOCK_EVC_COMPILER/);
      assert.match(doc, /재시작/);
    }
    assert.match(readLf('README.md'), /tools\/evc_compiler/);
  });
});

describe('Round 84 — Track 34 F5: Flutter 3.50.4 material.dart info + pubspec http constraint', () => {
  it('CDK-R84-02a: generated Dart keeps package:flutter/material.dart (EVC/flutter_eval 1.0.1 compatible) and suppresses deprecated_member_use', () => {
    const bdmDart = buildFlutterDartSource({
      id: 'r84-material-check',
      name: 'Round 84 검증',
      projectKind: 'bodock-flutter',
      uiJson: SAMPLE_UI_JSON,
      tsCode: ON_CHANGE_TS,
    });
    const standaloneDart = buildFlutterStandaloneDartSource({
      id: 'r84-material-check',
      name: 'Round 84 검증',
      projectKind: 'bodock-flutter',
      uiJson: SAMPLE_UI_JSON,
      tsCode: ON_CHANGE_TS,
    });

    for (const [label, src] of [
      ['bdm', bdmDart],
      ['standalone', standaloneDart],
    ]) {
      assert.ok(src.includes("import 'package:flutter/material.dart';"), `${label}: material.dart import must stay`);
      assert.ok(!/^\s*import\s+['"]package:material_ui\//m.test(src), `${label}: material_ui must not be imported (flutter_eval 1.0.1 cannot compile it)`);
      assert.match(
        src,
        /^\/\/ ignore_for_file:[^\n]*\bdeprecated_member_use\b[^\n]*$/m,
        `${label}: Flutter 3.50.4 material.dart deprecation info must be suppressed via ignore_for_file`
      );
      assert.ok(src.includes("import 'dart:convert';"), `${label}: dart:convert import must remain`);
    }
  });

  it('CDK-R84-02b: standalone pubspec drops the unused "http: any" dependency and keeps a valid minimal Flutter pubspec', () => {
    const yaml = buildFlutterStandalonePubspecYaml({ packageName: 'demo-app', description: 'Round 84 앱' });
    assert.doesNotMatch(yaml, /^\s*http\s*:/m, 'http dependency must be gone');
    assert.doesNotMatch(yaml, /:\s*any\s*$/m, 'no unconstrained ": any" version constraints may remain');
    assert.match(yaml, /^name: demo_app$/m);
    assert.match(yaml, /^publish_to: none$/m);
    assert.match(yaml, /^dependencies:$/m);
    assert.match(yaml, /^  flutter:$/m);
    assert.match(yaml, /^    sdk: flutter$/m);
    assert.match(yaml, /^flutter:\n  uses-material-design: true$/m);
    const depsBlock = yaml.split('\ndependencies:\n')[1].split('\nflutter:\n')[0];
    assert.equal(depsBlock.trim(), 'flutter:\n    sdk: flutter', 'only the Flutter SDK dependency should be declared');

    // "http" stays a reserved package name so a project id can never collide with it (CDK-R35-07).
    assert.equal(sanitizeDartPackageName('http'), 'codock_http');
  });
});

describe('Round 84 — Track 34 F7: Korean store category labels map to canonical English categories', () => {
  const KOREAN_CATEGORY_CASES = [
    ['교육', 'education'],
    ['교육 / 수업', 'education'],
    ['생산성', 'productivity'],
    ['유틸리티', 'utility'],
    ['도구', 'tool'],
    ['게임', 'game'],
    ['미디어', 'media'],
    ['소통', 'communication'],
    ['참고 자료', 'reference'],
    ['참고자료', 'reference'],
    ['생활', 'lifestyle'],
    ['개발자', 'developer'],
    ['기타', 'other'],
  ];

  it('CDK-R84-03a: normalizeBdmCategory maps Korean labels (and legacy classroom) to BODOCK_VALID_CATEGORIES entries', () => {
    for (const [ko, en] of KOREAN_CATEGORY_CASES) {
      assert.equal(normalizeBdmCategory(ko), en, `${ko} must map to ${en}`);
      assert.ok(BODOCK_VALID_CATEGORIES.includes(en), `${en} must be a canonical store category`);
    }
    assert.equal(normalizeBdmCategory('  교육  '), 'education');
    assert.equal(normalizeBdmCategory('classroom'), 'education');
    // Unknown values and Object.prototype keys are untouched (existing guard stays).
    assert.equal(normalizeBdmCategory('foo'), 'foo');
    assert.equal(normalizeBdmCategory('constructor'), 'constructor');
    assert.equal(normalizeBdmCategory('toString'), 'toString');
  });

  it('CDK-R84-03b: project category "교육" builds an "education" manifest with no category warning, while unknown values still warn', () => {
    const manifest = buildBdmManifest({
      meta: {
        id: 'korean-category-app',
        name: '한국어 카테고리 앱',
        version: '1.0.0.0',
        author: '교사',
        description: '한국어 카테고리 매핑 검증',
        category: '교육',
      },
      tsCode: 'codock.ui.setText("title", "hi");',
    });
    assert.equal(manifest.category, 'education');
    assert.equal(validateBdmManifest(manifest).length, 0);
    const check = validateForStorePr(manifest);
    assert.equal(
      check.warnings.some((w) => w.includes('표준 스토어 카테고리')),
      false,
      'Korean category mapped to education must not warn'
    );

    // Raw manifest JSON carrying the Korean label directly is normalized for validation too.
    const rawCheck = validateForStorePr({ ...manifest, category: '교육' });
    assert.equal(rawCheck.warnings.some((w) => w.includes('표준 스토어 카테고리')), false);

    // Unknown categories still warn (and keep the pre-existing message shape).
    const unknownCheck = validateForStorePr({ ...manifest, category: 'foo' });
    assert.equal(
      unknownCheck.warnings.some((w) => w.includes('category("foo")') && w.includes('표준 스토어 카테고리')),
      true
    );
  });
});

describe('Round 84 — Track 34 F9: codock_on_change value guidance and callback contract', () => {
  it('CDK-R84-04a: codock_on_change tooltip points to the 값 가져오기 block and the generated callback signature stays zero-arg', () => {
    const src = readLf(path.join('src', 'logic', 'codockBlocks.ts'));
    const blockIdx = src.indexOf("type: 'codock_on_change'");
    assert.ok(blockIdx > 0, 'codock_on_change block definition must exist');
    const blockDef = src.slice(blockIdx, blockIdx + 700);
    assert.match(
      blockDef,
      /tooltip: '[^']*바뀐 값[^']*값 가져오기[^']*'/,
      'tooltip must explain that the changed value is read with the 값 가져오기 block'
    );

    // Generator contract: callback stays zero-arg (never shadows user variables named `value`).
    assert.match(
      src,
      /javascriptGenerator\.forBlock\['codock_on_change'\] = \(b, g\) =>\s*`codock\.ui\.onChange\(\$\{JSON\.stringify\(b\.getFieldValue\('COMP_ID'\) \|\| 'input_1'\)\}, async \(\): Promise<void> => \{\\n\$\{g\.statementToCode\(b, 'DO'\)\}\}\);\\n`;/
    );

    // Web runtime passes the changed value to onChange handlers (so hand-written handlers can use it).
    assert.match(readLf(path.join('sdk', 'ir-core.ts')), /const listener = \(\) => \{ if \(!__codockPaused\) fn\(readVal\(\)\); \};/);
    assert.match(readLf(path.join('sdk', 'codock-sdk.ts')), /void Promise\.resolve\(\)\.then\(\(\) => handler\(el\.value\)\)/);
  });

  it('CDK-R84-04b: the codock_on_change block TS converts to a Flutter change handler that reads the value with _getValue', () => {
    const compiled = compileTsToFlutterDart(ON_CHANGE_TS);
    assert.match(compiled.handlersDart, /Future<void> _onChange_input_team\(String _value\) async \{/);
    assert.ok(compiled.handlersDart.includes("_setText('lbl_team', _add(_toText('모둠: '), _toText(_getValue('input_team'))))"));
    assert.match(compiled.handlersDart, /case 'input_team':\s*_onChange_input_team\(value\);\s*break;/);
  });
});

describe('Round 84 — invariants', () => {
  it('CDK-R84-05: patched files and this test contain no lookbehind, empty catch, eval/new Function, secrets or emails', () => {
    for (const rel of PATCHED_SOURCE_RELS) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel} must not call new Function`);
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel} must not call eval`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel} must not embed emails`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel} must not embed secrets`);
    }

    // sdk/ir-core.ts has pre-existing empty catch blocks, so only the Round 84 header snippet is checked there.
    const irCoreSrc = readLf(path.join('sdk', 'ir-core.ts'));
    const headerIdx = irCoreSrc.indexOf('// ignore_for_file: unused_element, unused_element_parameter, unused_field, dead_code, deprecated_member_use');
    assert.ok(headerIdx > 0, 'ir-core.ts must emit deprecated_member_use ignore header');
    const headerSlice = irCoreSrc.slice(headerIdx - 80, headerIdx + 500);
    assert.doesNotMatch(headerSlice, /\(\?<[=!]|catch\s*(?:\([^)]*\))?\s*\{\s*\}|\bnew\s+Function\s*\(|\beval\s*\(/);
  });

  it('CDK-R84-06: immutable safety contracts (CDK-R37-03 warn lines 134/402 + 2 fixture hashes) stay untouched', async () => {
    const lines = readLf(path.join('src', 'utils', 'googleDriveSync.ts')).split('\n');
    assert.equal(
      lines[133].trim(),
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');"
    );
    assert.equal(
      lines[401].trim(),
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');"
    );
    const crypto = await import('node:crypto');
    const fixtureHashes = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, expected] of Object.entries(fixtureHashes)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name));
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), expected, `${name} must be unchanged`);
    }
  });
});

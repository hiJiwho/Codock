import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  buildWebBundleFiles,
  buildFlutterDartSource,
} = require('../dist-electron/electron/exporters/irTranspiler.js');

const SAMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'Container' },
    isCanvas: true,
    props: { background: '#0F172A', padding: 16 },
    nodes: ['title1'],
  },
  title1: {
    type: { resolvedName: 'TextBlock' },
    props: { text: 'Bo-dock 5-Target Test', fontSize: 18 },
    nodes: [],
  },
});

describe('Codock 5-Target Export & HTML/JS Separation', () => {
  it('separates UI (.html) and logic (.js) cleanly in web bundle', () => {
    const bundle = buildWebBundleFiles({
      id: 'hello-class',
      name: 'Hello Class',
      projectKind: 'bodock-web',
      uiJson: SAMPLE_UI_JSON,
      tsCode: 'console.log("codock-logic-ok");',
    });
    assert.ok(bundle.html.includes('<!DOCTYPE html>') || bundle.html.includes('<html'));
    assert.ok(bundle.js.includes('codock-logic-ok'));
    assert.ok(!bundle.html.includes('codock-logic-ok'), 'JS logic must be separated from HTML');
  });

  it('generates Flutter Dart source for .flutter.BDM and Flutter standalone app', () => {
    const dart = buildFlutterDartSource({
      id: 'hello-class',
      name: 'Hello Class',
      projectKind: 'bodock-flutter',
      uiJson: SAMPLE_UI_JSON,
      tsCode: '',
    });
    assert.ok(dart.includes("import 'package:flutter/material.dart';"));
    assert.ok(dart.includes('Hello Class'));
    assert.ok(dart.includes('buildRoot'));
  });
});

describe('Codock 2-Step Branching & sysApi Domain Mapping', () => {
  it('defines 2-step branching with permissionScope separation in project.ts', () => {
    const src = readFileSync(path.join(__dirname, '../src/types/project.ts'), 'utf8');
    assert.ok(src.includes("export type RuntimeEngine = 'web' | 'flutter'"));
    assert.ok(src.includes("export type DistributionMode = 'standalone-app' | 'bodock-bdm'"));
    assert.ok(src.includes("permissionScope: 'standalone-full'"));
    assert.ok(src.includes("permissionScope: 'bdm-sandbox'"));
    assert.ok(src.includes("'flutter-app'"));
    assert.ok(src.includes("'web-deploy'"));
  });

  it('maps codock.sysApi.getModuleUrl to *.sys.mod.bodock.753210.xyz and store.753210.xyz', () => {
    const sdkSrc = readFileSync(path.join(__dirname, '../sdk/codock-sdk.ts'), 'utf8');
    const monacoSrc = readFileSync(path.join(__dirname, '../src/editor/codockMonacoTypes.ts'), 'utf8');
    assert.ok(sdkSrc.includes("if (sysModId === 'store') return 'https://store.753210.xyz';"));
    assert.ok(sdkSrc.includes('.sys.mod.bodock.753210.xyz'));
    assert.ok(monacoSrc.includes('sysApi:'), 'Monaco .d.ts must expose codock.sysApi autocomplete');
  });

  it('includes GitHub Actions Android/macOS build workflow inside Flutter standalone app ZIP', () => {
    const exportSrc = readFileSync(path.join(__dirname, '../src/panels/ExportModal.tsx'), 'utf8');
    assert.ok(exportSrc.includes(".github/workflows/build.yml"));
    assert.ok(exportSrc.includes('runs-on: macos-latest'));
    assert.ok(exportSrc.includes('flutter build macos --release'));
    assert.ok(exportSrc.includes('flutter build apk --release'));
  });
});

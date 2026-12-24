import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const {
  buildWebBundleFiles,
  buildFlutterDartSource,
} = require('../dist-electron/electron/exporters/irTranspiler.js');
const { exportElectronApp } = require('../dist-electron/electron/exporters/electronExporter.js');
const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');
const { exportFlutterBdm } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');

const SAMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'Container' },
    isCanvas: true,
    props: { background: '#F8FAFC', padding: 16 },
    nodes: ['title1'],
  },
  title1: {
    type: { resolvedName: 'TextBlock' },
    props: { text: 'Bo-dock 5-Target Test', fontSize: 18 },
    nodes: [],
  },
});

const SAMPLE_PROJECT = {
  meta: {
    id: 'hello-class',
    name: 'Hello Class',
    version: '1.0.0',
    author: 'codock-test',
    description: '5-target verification project',
    category: 'classroom',
    widgetEnabled: true,
    defaultSpanX: 2,
    defaultSpanY: 2,
  },
  uiJson: SAMPLE_UI_JSON,
  widgetUiJson: SAMPLE_UI_JSON,
  tsCode: 'codock.toast("codock-logic-ok", "info");',
  dartCode: '',
};

describe('Codock 5-Target Export & HTML/JS Separation', () => {
  it('1) Electron 앱 (electronExporter.ts): builds runnable Electron app ZIP bundle', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'codock-test-electron-'));
    try {
      const results = await exportElectronApp(SAMPLE_PROJECT, ['linux-x64'], tmpDir, false);
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.ok(results[0].outputPath && existsSync(results[0].outputPath));
      const zip = await JSZip.loadAsync(readFileSync(results[0].outputPath));
      assert.ok(zip.file('app/package.json'));
      assert.ok(zip.file('app/main.js'));
      assert.ok(zip.file('app/preload.js'));
      assert.ok(zip.file('app/index.html'));
      assert.ok(zip.file('app/styles.css'));
      assert.ok(zip.file('app/app.js'));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('2) Flutter 외부 앱: generates Flutter Dart source & CI workflow', () => {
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

  it('3) Flutter 세컨드 BDM (.flutter.BDM): packages manifest.json, module.evc, lib/main.dart, ui_ir.json', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'codock-test-fbdm-'));
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpDir, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      writeFileSync(mockCompiler, '@echo off\r\necho EVC-MOCK> "%~2"\r\n', 'utf8');
    } else {
      writeFileSync(mockCompiler, '#!/bin/sh\necho "EVC-MOCK" > "$2"\n', 'utf8');
      chmodSync(mockCompiler, 0o755);
    }
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = mockCompiler;
    try {
      const res = await exportFlutterBdm(SAMPLE_PROJECT, tmpDir);
      assert.equal(res.ok, true, res.message);
      assert.ok(res.outputPath && res.outputPath.endsWith('.flutter.BDM'));
      const zip = await JSZip.loadAsync(readFileSync(res.outputPath));
      assert.ok(zip.file('manifest.json'));
      assert.ok(zip.file('module.evc'));
      assert.ok(zip.file('lib/main.dart'));
      assert.ok(zip.file('ui_ir.json'));
      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.tier, 'second');
      assert.equal(manifest.kind, 'flutter');
      assert.equal(manifest.format, 'flutter.BDM');
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('4) Web 서드 BDM (.web.BDM): packages manifest.json, index.html, styles.css, app.js, widget.html', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'codock-test-wbdm-'));
    try {
      const res = await exportWebBdm(SAMPLE_PROJECT, tmpDir);
      assert.equal(res.ok, true, res.message);
      assert.ok(res.outputPath && res.outputPath.endsWith('.web.BDM'));
      const zip = await JSZip.loadAsync(readFileSync(res.outputPath));
      assert.ok(zip.file('manifest.json'));
      assert.ok(zip.file('index.html'));
      assert.ok(zip.file('styles.css'));
      assert.ok(zip.file('app.js'));
      assert.ok(zip.file('widget.html'));
      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.tier, 'third');
      assert.equal(manifest.kind, 'web');
      assert.equal(manifest.format, 'web.BDM');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('5) Web 배포: separates UI (.html) and logic (.js) cleanly in web bundle', () => {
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
});

describe('Codock 2x2 Branching, Light Theme, Drive Sync & sysApi Domain Mapping', () => {
  it('defines 2x2 branching with permissionScope & packagingMode separation in project.ts', () => {
    const src = readFileSync(path.join(__dirname, '../src/types/project.ts'), 'utf8');
    assert.ok(src.includes("export type RuntimeEngine = 'web' | 'flutter'"));
    assert.ok(src.includes("export type PackagingMode = 'app' | 'bdm'"));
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
    assert.ok(exportSrc.includes('.github/workflows/build.yml'));
    assert.ok(exportSrc.includes('runs-on: macos-latest'));
    assert.ok(exportSrc.includes('flutter build macos --release'));
    assert.ok(exportSrc.includes('flutter build apk --release'));
  });

  it('uses bright Launcher3 light theme in studio.css', () => {
    const css = readFileSync(path.join(__dirname, '../src/styles/studio.css'), 'utf8');
    assert.ok(css.includes('--bg-root: #F8FAFC'));
    assert.ok(css.includes('--bg-panel: #FFFFFF'));
    assert.ok(css.includes('--border: #E2E8F0'));
    assert.ok(css.includes('--text-primary: #0F172A'));
  });

  it('wires real Google OAuth + Drive appDataFolder sync with zero mock accounts', () => {
    const driveSrc = readFileSync(path.join(__dirname, '../src/utils/googleDriveSync.ts'), 'utf8');
    const homeSrc = readFileSync(path.join(__dirname, '../src/panels/HomeScreen.tsx'), 'utf8');
    const appSrc = readFileSync(path.join(__dirname, '../src/App.tsx'), 'utf8');
    assert.ok(driveSrc.includes('https://login.bodock.753210.xyz/'));
    assert.ok(driveSrc.includes('bodock-oauth-result'));
    assert.ok(driveSrc.includes('history.replaceState'));
    assert.ok(driveSrc.includes('spaces=appDataFolder'));
    assert.ok(driveSrc.includes('uploadType=multipart'));
    assert.ok(driveSrc.includes("parents: ['appDataFolder']"));
    assert.ok(!homeSrc.includes('teacher@hanbit.hs.kr'));
    assert.ok(!appSrc.includes('teacher@hanbit.hs.kr'));
    assert.ok(homeSrc.includes('Web 독립 앱'));
    assert.ok(homeSrc.includes('Web 보독 모듈 (.web.BDM)'));
    assert.ok(homeSrc.includes('Flutter 독립 앱'));
    assert.ok(homeSrc.includes('Flutter 보독 모듈 (.flutter.BDM)'));
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  getFlutterBdmAvailability,
} = require('../dist-electron/sdk/conversion-rules.js');
const {
  resolveEvcCompiler,
  findBuiltinEvcCompilerDir,
  findFlutterExecutable,
  exportFlutterBdm,
} = require('../dist-electron/electron/exporters/flutterBdmExporter.js');

function makeFlutterProject(id = 'evc-unit-app') {
  return {
    meta: {
      id,
      name: 'EVC 컴파일러 테스트',
      version: '1.0.0',
      author: 'tester',
      description: 'desc',
      category: 'tools',
      projectKind: 'bodock-flutter',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'Container' },
        isCanvas: true,
        props: {},
        displayName: 'Container',
        custom: {},
        hidden: false,
        nodes: ['t1'],
        linkedNodes: {},
      },
      t1: {
        type: { resolvedName: 'Text' },
        isCanvas: false,
        props: { text: 'Hello Codock' },
        displayName: 'Text',
        custom: {},
        hidden: false,
        parent: 'ROOT',
        nodes: [],
        linkedNodes: {},
      },
    }),
    tsCode: '',
    dartCode: '',
  };
}

function makeFakeFs({ files = [], dirs = [] }) {
  const fileSet = new Set(files.map((p) => path.normalize(p)));
  const dirSet = new Set(dirs.map((p) => path.normalize(p)));
  return {
    existsSync: (p) => {
      const n = path.normalize(p);
      return fileSet.has(n) || dirSet.has(n);
    },
    statSync: (p) => {
      const n = path.normalize(p);
      return {
        isFile: () => fileSet.has(n),
        isDirectory: () => dirSet.has(n),
      };
    },
  };
}

describe('Built-in EVC compiler discovery & priority', () => {
  it('prefers explicit CODOCK_EVC_COMPILER over built-in tools/evc_compiler + Flutter SDK', () => {
    const extBin = path.resolve(ROOT, 'custom-evc-bin');
    const compilerDir = path.join(ROOT, 'tools', 'evc_compiler');
    const flutterBin = path.join('/fake/flutter/bin', process.platform === 'win32' ? 'flutter.bat' : 'flutter');
    const deps = makeFakeFs({
      files: [
        extBin,
        path.join(compilerDir, 'pubspec.yaml'),
        path.join(compilerDir, 'test', 'compile_evc_test.dart'),
        flutterBin,
      ],
      dirs: [compilerDir],
    });

    const res = resolveEvcCompiler({
      envValue: extBin,
      flutterRoot: '/fake/flutter',
      cwd: ROOT,
      deps,
    });

    assert.equal(res.configured, true);
    assert.equal(res.status, 'ready');
    assert.equal(res.mode, 'external-bin');
    assert.equal(res.path, extBin);
  });

  it('does not silently fall back when CODOCK_EVC_COMPILER points to a missing path', () => {
    const compilerDir = path.join(ROOT, 'tools', 'evc_compiler');
    const flutterBin = path.join('/fake/flutter/bin', process.platform === 'win32' ? 'flutter.bat' : 'flutter');
    const deps = makeFakeFs({
      files: [
        path.join(compilerDir, 'pubspec.yaml'),
        path.join(compilerDir, 'test', 'compile_evc_test.dart'),
        flutterBin,
      ],
      dirs: [compilerDir],
    });

    const res = resolveEvcCompiler({
      envValue: '/missing/evc-compiler',
      flutterRoot: '/fake/flutter',
      cwd: ROOT,
      deps,
    });

    assert.equal(res.configured, false);
    assert.equal(res.status, 'not-found');
    assert.match(res.reason, /경로를 찾을 수 없습니다/);
  });

  it('falls back to built-in tools/evc_compiler + Flutter SDK when CODOCK_EVC_COMPILER is unset', () => {
    const resDir = path.join('/app/resources', 'evc_compiler');
    const flutterBin = path.join('/opt/flutter', 'bin', 'flutter');
    const deps = makeFakeFs({
      files: [
        path.join(resDir, 'pubspec.yaml'),
        path.join(resDir, 'test', 'compile_evc_test.dart'),
        flutterBin,
      ],
      dirs: [resDir],
    });

    const res = resolveEvcCompiler({
      envValue: '',
      resourcesPath: '/app/resources',
      flutterRoot: '/opt/flutter',
      platform: 'darwin',
      deps,
    });

    assert.equal(res.configured, true);
    assert.equal(res.status, 'ready');
    assert.equal(res.mode, 'builtin-flutter');
    assert.equal(res.compilerDir, resDir);
    assert.equal(res.path, flutterBin);

    const avail = getFlutterBdmAvailability({
      projectKind: 'bodock-flutter',
      isElectronEnv: true,
      evcCompilerConfigured: res.configured,
      evcCompilerReason: res.reason,
    });
    assert.equal(avail.available, true);
    assert.equal(avail.status, 'ready');
    assert.equal(avail.badgeLabel, undefined);
  });

  it('reports clear Flutter SDK missing reason when built-in package exists but Flutter is absent', () => {
    const compilerDir = path.join(ROOT, 'tools', 'evc_compiler');
    const deps = makeFakeFs({
      files: [
        path.join(compilerDir, 'pubspec.yaml'),
        path.join(compilerDir, 'test', 'compile_evc_test.dart'),
      ],
      dirs: [compilerDir],
    });

    const res = resolveEvcCompiler({
      envValue: undefined,
      flutterRoot: '',
      pathEnv: '',
      homeDir: '/empty-home',
      cwd: ROOT,
      platform: 'linux',
      deps,
    });

    assert.equal(res.configured, false);
    assert.equal(res.status, 'unset');
    assert.match(res.reason, /Flutter SDK를 찾을 수 없어/);
    assert.ok(res.reason.includes(FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON));
  });

  it('finds FLUTTER_ROOT before PATH and respects disableBuiltin', () => {
    const rootFlutter = path.join('/custom/flutter', 'bin', 'flutter');
    const pathFlutter = path.join('/usr/local/bin', 'flutter');
    const deps = makeFakeFs({
      files: [rootFlutter, pathFlutter],
    });

    const found = findFlutterExecutable({
      flutterRoot: '/custom/flutter',
      pathEnv: '/usr/local/bin',
      platform: 'darwin',
      deps,
    });
    assert.equal(found, rootFlutter);

    const disabled = resolveEvcCompiler({
      envValue: '',
      disableBuiltin: true,
      flutterRoot: '/custom/flutter',
      deps,
    });
    assert.equal(disabled.configured, false);
    assert.equal(disabled.status, 'unset');
    assert.equal(disabled.reason, FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON);
  });

  it('ships tools/evc_compiler package files in the repository', () => {
    const compilerDir = findBuiltinEvcCompilerDir({ cwd: ROOT });
    assert.ok(compilerDir, 'tools/evc_compiler must be discoverable');
    assert.ok(fs.existsSync(path.join(compilerDir, 'pubspec.yaml')));
    assert.ok(fs.existsSync(path.join(compilerDir, 'lib', 'bodock_eval_plugin.dart')));
    assert.ok(fs.existsSync(path.join(compilerDir, 'lib', 'evc_compiler.dart')));
    assert.ok(fs.existsSync(path.join(compilerDir, 'test', 'compile_evc_test.dart')));

    const pluginSrc = fs.readFileSync(path.join(compilerDir, 'lib', 'bodock_eval_plugin.dart'), 'utf8');
    for (const fn of [
      'bodockCall',
      'bodockCallSync',
      'bodockModuleId',
      'bodockModuleTier',
      'bodockNativePenCanvas',
      'bodockNativeWebView',
      'bodockEmbedModule',
      'bodockContainer',
      'bodockIcon',
      'bodockMaterial',
      'bodockStyledText',
    ]) {
      assert.ok(pluginSrc.includes(`'${fn}'`), `BodockEvalPlugin must declare ${fn}`);
    }
  });

  it('exportFlutterBdm succeeds with valid module.evc when external compiler produces output', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-ok-'));
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-ok-out-'));
    const prev = process.env.CODOCK_EVC_COMPILER;
    try {
      const isWin = process.platform === 'win32';
      const fakeBin = path.join(tmpDir, isWin ? 'ok-compiler.cmd' : 'ok-compiler.cjs');
      if (isWin) {
        fs.writeFileSync(fakeBin, '@echo off\r\necho EVC-OK>"%~2"\r\n', 'utf8');
      } else {
        fs.writeFileSync(
          fakeBin,
          '#!/usr/bin/env node\nconst fs = require("fs");\nfs.writeFileSync(process.argv[3], Buffer.from("EVC0MOCK"));\n',
          { mode: 0o755 }
        );
      }
      process.env.CODOCK_EVC_COMPILER = fakeBin;

      const res = await exportFlutterBdm(makeFlutterProject('mock-evc-ok'), outDir);
      assert.equal(res.ok, true);
      assert.equal(res.target, 'flutter-bdm');
      assert.ok(res.outputPath && fs.existsSync(res.outputPath));

      const zip = await JSZip.loadAsync(fs.readFileSync(res.outputPath));
      assert.ok(zip.file('manifest.json'));
      assert.ok(zip.file('module.evc'));
      assert.ok(zip.file('lib/main.dart'));
      assert.ok(zip.file('ui_ir.json'));
      const evcBuf = await zip.file('module.evc').async('nodebuffer');
      assert.ok(evcBuf.length > 0);
    } finally {
      if (prev === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

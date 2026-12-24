import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportFlutterBdm } from '../dist-electron/electron/exporters/flutterBdmExporter.js';

const ROOT = process.cwd();
const FLUTTER_BDM_SRC = fs.readFileSync(path.join(ROOT, 'electron/exporters/flutterBdmExporter.ts'), 'utf8');

const MINIMAL_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { padding: 16, gap: 8, background: '#ffffff' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

describe('flutterBdmExporter tmpDir cleanup safety', () => {
  it('wraps fs.rmSync(tmpDir) in try/catch inside finally so cleanup errors never mask compile/abort failures', () => {
    const finallyIdx = FLUTTER_BDM_SRC.indexOf('fs.rmSync(tmpDir, { recursive: true, force: true });');
    assert.ok(finallyIdx > -1, 'tmpDir cleanup must exist');
    const surrounding = FLUTTER_BDM_SRC.slice(Math.max(0, finallyIdx - 80), finallyIdx + 180);
    assert.ok(surrounding.includes('finally {'), 'cleanup must live in finally block');
    assert.ok(surrounding.includes('try {') && surrounding.includes('} catch {'), 'cleanup must be guarded by try/catch');
  });

  it('preserves EVC_COMPILE_FAILED result when compiler exits with non-zero status', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-fail-test-'));
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-out-test-'));
    const prevEnv = process.env.CODOCK_EVC_COMPILER;
    try {
      const isWin = process.platform === 'win32';
      const fakeCompiler = path.join(tmpDir, isWin ? 'fake-compiler.cmd' : 'fake-compiler.mjs');
      if (isWin) {
        fs.writeFileSync(fakeCompiler, '@echo off\r\nexit /b 2\r\n', 'utf8');
      } else {
        fs.writeFileSync(fakeCompiler, '#!/usr/bin/env node\nprocess.exit(2);\n', { mode: 0o755 });
      }
      process.env.CODOCK_EVC_COMPILER = fakeCompiler;

      const res = await exportFlutterBdm(
        {
          meta: {
            id: 'evc-fail-app',
            name: 'EVC Fail App',
            version: '0.1.0.0',
            author: 'Tester',
            description: 'Compiler failure test',
            category: 'education',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
            projectKind: 'bodock-flutter',
          },
          uiJson: MINIMAL_UI_JSON,
          tsCode: '',
        },
        outDir
      );

      assert.equal(res.ok, false);
      assert.equal(res.errorCode, 'EVC_COMPILE_FAILED');
    } finally {
      if (prevEnv === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

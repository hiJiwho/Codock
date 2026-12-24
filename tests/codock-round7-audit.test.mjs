import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const { buildFlutterDartSource } = require('../dist-electron/electron/exporters/irTranspiler.js');

const BASE_UI = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: {},
    nodes: ['lbl'],
    linkedNodes: {},
  },
  lbl: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'lbl', text: 'hi' },
    parent: 'ROOT',
    nodes: [],
    linkedNodes: {},
  },
});

describe('Round 7: Bodock bridge contract & Electron IPC hardening', () => {
  it('CDK-R7-01: emits event key matching BodockRootBridge.invokeBridgeSync for event.emit', () => {
    const codegenSrc = fs.readFileSync(path.join(ROOT, 'sdk/flutter-logic-codegen.ts'), 'utf8');
    assert.match(codegenSrc, /_bodockSync\('event\.emit',\s*<String, dynamic>\{'event':/);
    assert.doesNotMatch(codegenSrc, /_bodockSync\('event\.emit',\s*<String, dynamic>\{'topic':/);
  });

  it('CDK-R7-02: unwraps both data and value fields in _bodockIpcCall responses', () => {
    const dart = buildFlutterDartSource({
      id: 'r7_kv_unwrap',
      name: 'KV Unwrap',
      uiJson: BASE_UI,
      tsCode: 'codock.onStart(async () => { const v = await codock.storage.get("k"); codock.ui.setText("lbl", v || ""); });',
    });
    assert.ok(dart.includes("if (decoded.containsKey('data'))"));
    assert.ok(dart.includes("if (decoded.containsKey('value'))"));
  });

  it('matches Bodock PR #310 clipboard.write sync bridge contract', () => {
    const dart = buildFlutterDartSource({
      id: 'r7_clipboard',
      name: 'Clipboard',
      uiJson: BASE_UI,
      tsCode: 'codock.ui.onClick("lbl", async () => { const text = codock.ui.getText("lbl"); if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); } });',
    });
    assert.ok(dart.includes("bodockCallSync('clipboard.write', jsonEncode(<String, dynamic>{'text':"));
  });

  it('CDK-R7-04: guards outDir with typeof string checks across all export IPC handlers', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    const matches = mainSrc.match(/typeof outDir === 'string' && outDir\.trim\(\)/g) || [];
    assert.ok(matches.length >= 4, `Expected >= 4 outDir string guards in electron/main.ts, got ${matches.length}`);
  });
});

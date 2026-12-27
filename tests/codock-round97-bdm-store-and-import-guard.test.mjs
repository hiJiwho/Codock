// Round 97 (Track 72) — Bo-dock Store BDM compatibility validator + external import boundary guard
// (CDK-R97-01 validator module · CDK-R97-02 validate-bdm-for-store.mjs CLI ·
//  CDK-R97-03 external-import-guard platform boundary)
//
// Node 22 only. All filesystem work uses os.tmpdir() synthetic ZIPs; no network access.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

globalThis.fetch = async () => {
  throw new Error('Real network access is forbidden in round97 tests');
};

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));

const JSZip = require(path.join(ROOT, 'node_modules/jszip'));
const validator = require(path.join(ROOT, 'dist-electron/sdk/bdm-store-validator.js'));
const guard = require(path.join(ROOT, 'dist-electron/sdk/external-import-guard.js'));
const bdm = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

/* ───────────────────────────── shared fixtures ───────────────────────────── */

const baseWebManifest = (overrides = {}) => ({
  schemaVersion: 3,
  id: 'demo-app',
  name: '데모 수업 앱',
  version: '1.0.0',
  tier: 'third',
  format: 'web.BDM',
  kind: 'web',
  category: 'education',
  description: '테스트용 웹 수업 앱입니다.',
  author: 'Codock 테스트',
  developer: { name: 'Codock 테스트' },
  entry: 'index.html',
  permissions: ['theme', 'toast'],
  modes: ['classroom', 'teacher', 'student'],
  minKernelVersion: '0.8.0.0',
  compat: {
    minKernelVersion: '0.8.0.0',
    runtime: 'web',
    bridgeProtocol: 'bodock-ipc-v2',
    dualRuntime: true,
  },
  hasWidget: false,
  ...overrides,
});

const baseFlutterManifest = (overrides = {}) => ({
  schemaVersion: 3,
  id: 'demo-flutter-app',
  name: '데모 플러터 앱',
  version: '1.0.0',
  tier: 'second',
  format: 'flutter.BDM',
  kind: 'flutter',
  category: 'education',
  description: '테스트용 Flutter 수업 앱입니다.',
  author: 'Codock 테스트',
  developer: { name: 'Codock 테스트' },
  entry: 'module.evc',
  permissions: ['theme', 'toast'],
  modes: ['classroom', 'teacher', 'student'],
  minKernelVersion: '0.8.0.0',
  compat: {
    minKernelVersion: '0.8.0.0',
    runtime: 'flutter_eval',
    evcFormat: 'dart_eval-0.7',
    bridgeProtocol: 'bodock-ipc-v2',
    dualRuntime: true,
  },
  hasWidget: false,
  ...overrides,
});

const CLEAN_WEB_APP_JS = [
  '// Codock Runtime Shim (test fixture)',
  'const hasDesktop = typeof window !== "undefined" && !!window.codockDesktop;',
  'net: { fetchText(url) { return fetch(url); } }',
  'const cap = codock.net; const loc = localStorage;',
  '// Auto-generated from Codock Blocks (TypeScript)',
  'codock.ui.setText("txt_a", "hello");',
  'codock.toast("ok", "info");',
].join('\n');

const CLEAN_WEB_INDEX = [
  '<!doctype html><html><body><div id="app"></div>',
  '<script>',
  '// Codock Runtime Shim (test fixture)',
  'window.codockDesktop?.nodeReadFile;',
  '// Auto-generated from Codock Blocks (TypeScript)',
  'codock.ui.setText("txt_a", "hello");',
  '</script>',
  '<script data-codock-titlebar="1">',
  'const wc = (window.codockElectron && window.codockElectron.windowControls) || (window.codockDesktop && window.codockDesktop.windowControls) || null;',
  'window.open("about:blank");',
  '</script>',
  '</body></html>',
].join('\n');

const CLEAN_DART = [
  "import 'dart:convert';",
  "import 'dart:async';",
  "import 'dart:math' as math;",
  "import 'package:flutter/material.dart';",
  "import 'package:bodock_root/bridge.dart';",
  'Widget buildRoot() => const SizedBox();',
].join('\n');

function makeWebArchive(manifestOverrides = {}, opts = {}) {
  const manifest = opts.manifest ?? baseWebManifest(manifestOverrides);
  const files = {
    'manifest.json': opts.rawManifest ?? JSON.stringify(manifest, null, 2),
    'index.html': CLEAN_WEB_INDEX,
    'styles.css': 'body { margin: 0; }',
    'app.js': CLEAN_WEB_APP_JS,
    ...(opts.files ?? {}),
  };
  for (const rem of opts.remove ?? []) delete files[rem];
  const entries = Object.entries(files)
    .filter(([, text]) => typeof text === 'string')
    .map(([p, text]) => ({ path: p, size: Buffer.byteLength(text), text }));
  if (opts.extraEntries) entries.push(...opts.extraEntries);
  return {
    fileName: opts.fileName ?? 'demo-app.web.BDM',
    archiveBytes: opts.archiveBytes ?? 64000,
    entries,
  };
}

function makeFlutterArchive(manifestOverrides = {}, opts = {}) {
  const manifest = opts.manifest ?? baseFlutterManifest(manifestOverrides);
  const files = {
    'manifest.json': opts.rawManifest ?? JSON.stringify(manifest, null, 2),
    'lib/main.dart': CLEAN_DART,
    'ui_ir.json': '{"ROOT":{"type":{"resolvedName":"Page"},"nodes":[]}}',
    ...(opts.files ?? {}),
  };
  for (const rem of opts.remove ?? []) delete files[rem];
  const entries = Object.entries(files)
    .filter(([, text]) => typeof text === 'string')
    .map(([p, text]) => ({ path: p, size: Buffer.byteLength(text), text }));
  if (!opts.removeEvc) {
    entries.push({
      path: 'module.evc',
      size: opts.evcSize ?? 850000,
      headBytes: opts.evcHead ?? [0x58, 0x56, 0x43, 0x00, 0x6b, 0x00, 0x00, 0x39],
    });
  }
  if (opts.extraEntries) entries.push(...opts.extraEntries);
  return {
    fileName: opts.fileName ?? 'demo-flutter-app.flutter.BDM',
    archiveBytes: opts.archiveBytes ?? 160000,
    entries,
  };
}

function checkById(report, id) {
  return report.checks.find((c) => c.id === id);
}

function runCli(args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts/validate-bdm-for-store.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

async function writeSyntheticBdm(dir, fileName, kind, manifestOverrides = {}) {
  const zip = new JSZip();
  if (kind === 'web') {
    const manifest = baseWebManifest(manifestOverrides);
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file('index.html', CLEAN_WEB_INDEX);
    zip.file('styles.css', 'body { margin: 0; }');
    zip.file('app.js', CLEAN_WEB_APP_JS);
  } else {
    const manifest = baseFlutterManifest(manifestOverrides);
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file('module.evc', Buffer.from([0x58, 0x56, 0x43, 0x00, 0x6b, 0x00, 0x00, 0x39, ...Buffer.alloc(2048, 7)]));
    zip.file('lib/main.dart', CLEAN_DART);
    zip.file('ui_ir.json', '{"ROOT":{"type":{"resolvedName":"Page"},"nodes":[]}}');
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, buf);
  return filePath;
}

/* ───────────────────────────── CDK-R97-01 validator ───────────────────────────── */

describe('CDK-R97-01 Bo-dock Store BDM validator', () => {
  it('CDK-R97-01a: valid web.BDM passes all checks with auto-merge verdict and third/<id>/ store path', () => {
    const report = validator.validateBdmArchiveForStore(makeWebArchive());
    assert.equal(report.eligible, true);
    assert.equal(report.verdict, 'submittable-auto-merge');
    assert.match(report.verdictKo, /스토어 제출 가능/);
    assert.match(report.verdictKo, /자동 병합/);
    assert.equal(report.reviewPolicy, 'auto-merge');
    assert.equal(report.recommendedStorePath, 'third/demo-app/');
    assert.equal(report.appId, 'demo-app');
    assert.equal(report.stats.entryCount, 4);
    assert.equal(report.errors.length, 0);
    for (const id of [
      'archive:entries',
      'archive:paths',
      'archive:size',
      'manifest:present',
      'manifest:schema',
      'manifest:store-policy',
      'format:extension',
      'entry:exists',
      'layout:files',
      'permission:declared',
      'permission:inferred',
      'security:scan',
    ]) {
      const check = checkById(report, id);
      assert.ok(check, `missing check ${id}`);
      assert.ok(['pass', 'warn'].includes(check.status), `${id} should not fail: ${check?.detail}`);
    }
    assert.equal(report.securityFindings.length, 0);
    assert.equal(report.manifest.schemaVersion, 3);
  });

  it('CDK-R97-01b: valid flutter.BDM passes with EV C magic check and needs-maintainer-review verdict', () => {
    const report = validator.validateBdmArchiveForStore(makeFlutterArchive());
    assert.equal(report.eligible, true);
    assert.equal(report.verdict, 'submittable-review');
    assert.match(report.verdictKo, /관리자 검토/);
    assert.equal(report.reviewPolicy, 'needs-maintainer-review');
    assert.equal(report.recommendedStorePath, null);
    const evc = checkById(report, 'module:evc');
    assert.ok(evc && evc.status === 'pass');
    assert.match(evc.detail, /XVC 헤더 확인/);
    assert.match(evc.detail, /dart_eval-0\.7/);
    assert.equal(report.securityFindings.length, 0);
    assert.equal(checkById(report, 'entry:exists').status, 'pass');
    assert.match(checkById(report, 'entry:exists').detail, /module\.evc/);
  });

  it('CDK-R97-01c: missing, invalid-JSON, non-object or non-text manifest.json is rejected without throwing', () => {
    const missing = validator.validateBdmArchiveForStore(makeWebArchive({}, { remove: ['manifest.json'] }));
    assert.equal(missing.eligible, false);
    assert.equal(missing.verdict, 'rejected');
    assert.equal(checkById(missing, 'manifest:present').status, 'fail');
    assert.match(checkById(missing, 'manifest:present').detail, /manifest\.json/);

    const badJson = validator.validateBdmArchiveForStore(makeWebArchive({}, { rawManifest: '{ "id": ' }));
    assert.equal(badJson.eligible, false);
    assert.equal(checkById(badJson, 'manifest:present').status, 'fail');
    assert.match(checkById(badJson, 'manifest:present').detail, /JSON/);

    const arrayJson = validator.validateBdmArchiveForStore(makeWebArchive({}, { rawManifest: '[]' }));
    assert.equal(arrayJson.eligible, false);
    assert.equal(checkById(arrayJson, 'manifest:present').status, 'fail');
    assert.match(checkById(arrayJson, 'manifest:present').detail, /객체/);

    const nonText = makeWebArchive();
    nonText.entries = nonText.entries.map((e) => (e.path === 'manifest.json' ? { path: e.path, size: 10 } : e));
    const nonTextReport = validator.validateBdmArchiveForStore(nonText);
    assert.equal(nonTextReport.eligible, false);
    assert.equal(checkById(nonTextReport, 'manifest:present').status, 'fail');
  });

  it('CDK-R97-01d: manifest schema v3 errors (id/semver/tier-kind/format/entry/forbidden prototype) are reported', () => {
    const bad = baseWebManifest({
      id: 'Bad_ID',
      version: 'one',
      tier: 'third',
      kind: 'flutter',
      format: 'web.BDM',
      entry: '../escape.html',
      modes: ['unknown-mode'],
      permissions: 'theme',
    });
    const report = validator.validateBdmArchiveForStore(makeWebArchive({}, { manifest: bad }));
    assert.equal(report.eligible, false);
    const schema = checkById(report, 'manifest:schema');
    assert.equal(schema.status, 'fail');
    assert.match(schema.detail, /id/);
    assert.match(schema.detail, /version/);
    assert.match(report.errors.join(' '), /매니페스트 오류/);

    const protoManifest = JSON.parse('{"__proto__":{"polluted":true},"schemaVersion":3}');
    const protoReport = validator.validateBdmArchiveForStore(makeWebArchive({}, { manifest: protoManifest }));
    assert.equal(protoReport.eligible, false);
    assert.match(protoReport.errors.join(' '), /프로토타입|id|version|tier|entry/);
  });

  it('CDK-R97-01e: Store PR policy boundary — forbidden perms/tier/required/self-module reject; kv/second review; safe third auto', () => {
    const cases = [
      { overrides: { permissions: ['theme', 'fs'] }, pattern: /fs/ },
      { overrides: { permissions: ['auth'] }, pattern: /auth/ },
      { overrides: { permissions: ['os.shell'] }, pattern: /os\.shell/ },
      { overrides: { tier: 'first', kind: 'flutter', format: 'flutter.BDM', entry: 'module.evc' }, pattern: /first|second.*third/i },
      { overrides: { tier: 'system', kind: 'sys', format: 'sys.BDM' }, pattern: /system|first/i },
      { overrides: { required: true }, pattern: /required/ },
      { overrides: { id: 'codock-helper', name: 'Codock Studio' }, pattern: /Codock|코독|자체 모듈/ },
    ];
    for (const c of cases) {
      const report = validator.validateBdmArchiveForStore(makeWebArchive({}, { manifest: baseWebManifest(c.overrides) }));
      assert.equal(report.eligible, false, `expected reject for ${JSON.stringify(c.overrides)}`);
      assert.equal(report.verdict, 'rejected');
      assert.match(report.errors.join(' '), c.pattern);
    }

    const kvWeb = validator.validateBdmArchiveForStore(makeWebArchive({ permissions: ['kv', 'theme', 'toast'] }));
    assert.equal(kvWeb.eligible, true);
    assert.equal(kvWeb.verdict, 'submittable-review');
    assert.equal(kvWeb.reviewPolicy, 'needs-maintainer-review');
    assert.match(kvWeb.warnings.join(' '), /공개 API 권한\(kv\)/);

    const sdkExt = validator.validateBdmArchiveForStore(
      makeWebArchive({
        sdkExtensions: [
          {
            id: 'demo-ext',
            name: 'Demo Ext',
            version: '1.0.0',
            sourceUrl: 'https://github.com/example/demo-ext/blob/main/manifest.json',
          },
        ],
      })
    );
    assert.equal(sdkExt.eligible, true);
    assert.equal(sdkExt.reviewPolicy, 'needs-maintainer-review');
    assert.match(sdkExt.warnings.join(' '), /sdkExtensions|SDK 확장|관리자 리뷰/);
  });

  it('CDK-R97-01f: archive path safety rejects traversal/absolute/backslash/hidden/executable/duplicate entries', () => {
    const unsafeEntries = [
      { path: '../evil.js', size: 10, text: 'x' },
      { path: '/etc/passwd', size: 10, text: 'x' },
      { path: 'assets\\evil.js', size: 10, text: 'x' },
      { path: '.env', size: 10, text: 'SECRET=1' },
      { path: 'payload.exe', size: 10, text: 'MZ' },
    ];
    const report = validator.validateBdmArchiveForStore(makeWebArchive({}, { extraEntries: unsafeEntries }));
    assert.equal(report.eligible, false);
    const paths = checkById(report, 'archive:paths');
    assert.equal(paths.status, 'fail');
    assert.match(paths.detail, /안전하지 않은 경로|금지 확장자/);
    assert.match(paths.detail, /\.\.\/evil\.js/);

    const dup = makeWebArchive();
    dup.entries.push({ path: 'app.js', size: 5, text: 'dup' });
    const dupReport = validator.validateBdmArchiveForStore(dup);
    assert.equal(dupReport.eligible, false);
    assert.match(checkById(dupReport, 'archive:paths').detail, /중복 경로/);

    const reserved = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { extraEntries: [{ path: 'assets/CON.txt', size: 3, text: 'x' }] })
    );
    assert.equal(reserved.eligible, false);
    assert.match(checkById(reserved, 'archive:paths').detail, /안전하지 않은 경로/);

    const dirEntry = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { extraEntries: [{ path: 'assets/', size: 0, isDirectory: true }] })
    );
    assert.equal(dirEntry.eligible, true, 'safe directory entries should be ignored');
  });

  it('CDK-R97-01g: entry/layout checks catch missing entry, missing index.html/module.evc, and warn on companion/extra files', () => {
    const missingEntry = validator.validateBdmArchiveForStore(makeWebArchive({}, { remove: ['index.html'] }));
    assert.equal(missingEntry.eligible, false);
    assert.equal(checkById(missingEntry, 'entry:exists').status, 'fail');
    assert.equal(checkById(missingEntry, 'layout:files').status, 'fail');
    assert.match(checkById(missingEntry, 'layout:files').detail, /index\.html/);

    const missingCompanions = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { remove: ['app.js', 'styles.css'], files: { 'notes.txt': '추가 메모' } })
    );
    assert.equal(missingCompanions.eligible, true);
    assert.equal(checkById(missingCompanions, 'layout:files').status, 'warn');
    assert.match(checkById(missingCompanions, 'layout:files').detail, /예상 외 파일/);

    const widgetMissing = validator.validateBdmArchiveForStore(
      makeWebArchive({
        hasWidget: true,
        widget: {
          id: 'default',
          name: '위젯',
          enabled: true,
          entry: 'widget.html',
          defaultSpanX: 2,
          defaultSpanY: 2,
          minSpanX: 1,
          minSpanY: 1,
          maxSpanX: 6,
          maxSpanY: 6,
          refreshSec: 300,
        },
      })
    );
    assert.equal(widgetMissing.eligible, false);
    assert.equal(checkById(widgetMissing, 'layout:widget').status, 'fail');

    const flutterNoEvc = validator.validateBdmArchiveForStore(makeFlutterArchive({}, { removeEvc: true }));
    assert.equal(flutterNoEvc.eligible, false);
    assert.equal(checkById(flutterNoEvc, 'entry:exists').status, 'fail');
    assert.equal(checkById(flutterNoEvc, 'layout:files').status, 'fail');
    assert.equal(checkById(flutterNoEvc, 'module:evc').status, 'fail');

    const flutterWarn = validator.validateBdmArchiveForStore(makeFlutterArchive({}, { remove: ['lib/main.dart'] }));
    assert.equal(flutterWarn.eligible, true);
    assert.equal(checkById(flutterWarn, 'layout:files').status, 'warn');
    assert.match(checkById(flutterWarn, 'layout:files').detail, /lib\/main\.dart/);

    const flutterWidgetWarn = validator.validateBdmArchiveForStore(makeFlutterArchive({ hasWidget: true }));
    assert.equal(flutterWidgetWarn.eligible, true);
    assert.equal(checkById(flutterWidgetWarn, 'layout:files').status, 'warn');
    assert.match(checkById(flutterWidgetWarn, 'layout:files').detail, /widget_ir\.json/);
  });

  it('CDK-R97-01h: web security scan flags privileged APIs/Node/exec/network/imports but ignores the Codock runtime shim and titlebar', () => {
    const clean = validator.validateBdmArchiveForStore(makeWebArchive());
    assert.equal(clean.eligible, true, 'runtime shim + titlebar should not trigger false positives');
    assert.equal(clean.securityFindings.length, 0);

    const maliciousApp = [
      '// Codock Runtime Shim (test)',
      '// Auto-generated from Codock Blocks (TypeScript)',
      'codock.node.exec("whoami");',
      'const cp = require("child_process");',
      'const p = require("node:path");',
      'eval("1+1");',
      'new Function("return 1")();',
      'fetch("https://example.invalid/data");',
      'const ws = new WebSocket("wss://example.invalid");',
      'document.cookie = "a=b";',
      'import("https://example.invalid/mod.js");',
      '// @codock-npm: dayjs@^1.11.0',
      'import React from "react";',
    ].join('\n');
    const maliciousIndex = [
      '<!doctype html><html><body>',
      '<script src="https://example.invalid/app.js"></script>',
      '<iframe src="https://example.invalid/embed"></iframe>',
      '<link href="https://example.invalid/a.css" rel="stylesheet">',
      '<script>',
      '// Auto-generated from Codock Blocks (TypeScript)',
      'codock.net.fetchJson("https://example.invalid/x");',
      '</script></body></html>',
    ].join('\n');
    const report = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { files: { 'app.js': maliciousApp, 'index.html': maliciousIndex } })
    );
    assert.equal(report.eligible, false);
    assert.equal(checkById(report, 'security:scan').status, 'fail');
    const rules = new Set(report.securityFindings.map((f) => f.rule));
    for (const rule of [
      'privileged-api',
      'node-builtin',
      'dynamic-exec',
      'network-api',
      'document-cookie',
      'dynamic-import',
      'npm-marker',
      'external-package-import',
      'external-script',
      'iframe-embed',
      'external-stylesheet',
    ]) {
      assert.ok(rules.has(rule), `expected security rule ${rule}; got ${[...rules].join(', ')}`);
    }
    assert.ok(report.securityFindings.every((f) => f.count >= 1 && f.sample.length > 0));
    assert.match(checkById(report, 'security:scan').detail, /고위험 패턴/);
  });

  it('CDK-R97-01i: flutter security scan allows built-in Dart/Flutter imports and flags external pub/widget/npm imports', () => {
    const allowed = validator.validateBdmArchiveForStore(makeFlutterArchive());
    assert.equal(allowed.eligible, true);
    assert.equal(allowed.securityFindings.length, 0);

    const disallowedDart = [
      "import 'dart:async';",
      "import 'dart:io';",
      "import 'package:flutter/material.dart';",
      "import 'package:http/http.dart' as http;",
      "import 'package:provider/provider.dart';",
      "import 'package:bodock_root/bridge.dart';",
      '// @codock-npm: dayjs@^1.11.0',
      'void main() {}',
    ].join('\n');
    const report = validator.validateBdmArchiveForStore(
      makeFlutterArchive({}, { files: { 'lib/main.dart': disallowedDart } })
    );
    assert.equal(report.eligible, false);
    const rules = new Set(report.securityFindings.map((f) => f.rule));
    assert.ok(rules.has('flutter-unsupported-import'));
    assert.ok(rules.has('flutter-npm-marker'));
    const patterns = report.securityFindings.map((f) => f.pattern).join(' ');
    assert.match(patterns, /dart:io/);
    assert.match(patterns, /package:http\/http\.dart/);
    assert.match(patterns, /package:provider\/provider\.dart/);
    assert.equal(patterns.includes('dart:async'), false, 'dart:async is allowed');
    assert.equal(patterns.includes('package:flutter/material.dart'), false, 'material is allowed');
    assert.equal(patterns.includes('package:bodock_root/bridge.dart'), false, 'bodock bridge is allowed');
  });

  it('CDK-R97-01j: size limits fail over max, warn on large single entry, and track largest entry stats', () => {
    const over = validator.validateBdmArchiveForStore(makeWebArchive({}, { archiveBytes: 60 * 1024 * 1024 }));
    assert.equal(over.eligible, false);
    assert.equal(checkById(over, 'archive:size').status, 'fail');
    assert.match(checkById(over, 'archive:size').detail, /초과/);

    const overUncompressed = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { archiveBytes: 1000, extraEntries: [{ path: 'assets/big.txt', size: 60 * 1024 * 1024, text: 'x' }] })
    );
    assert.equal(overUncompressed.eligible, false);
    assert.equal(checkById(overUncompressed, 'archive:size').status, 'fail');

    const warnEntry = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { archiveBytes: 1000, extraEntries: [{ path: 'assets/large.png', size: 12 * 1024 * 1024, headBytes: [1, 2, 3] }] })
    );
    assert.equal(warnEntry.eligible, true);
    assert.equal(checkById(warnEntry, 'archive:size').status, 'warn');
    assert.equal(warnEntry.stats.largestEntry.path, 'assets/large.png');
    assert.equal(warnEntry.stats.largestEntry.size, 12 * 1024 * 1024);

    const customCap = validator.validateBdmArchiveForStore(makeWebArchive(), { maxPackageBytes: 1000 });
    assert.equal(customCap.eligible, false);

    const empty = validator.validateBdmArchiveForStore({ fileName: 'empty.web.BDM', archiveBytes: 0, entries: [] });
    assert.equal(empty.eligible, false);
    assert.equal(checkById(empty, 'archive:entries').status, 'fail');
  });

  it('CDK-R97-01k: extension ↔ manifest.format parity handles mismatch, case-insensitivity, unknown/missing names', () => {
    const mismatch = validator.validateBdmArchiveForStore(makeWebArchive({}, { fileName: 'demo-app.flutter.BDM' }));
    assert.equal(mismatch.eligible, false);
    assert.equal(checkById(mismatch, 'format:extension').status, 'fail');
    assert.match(checkById(mismatch, 'format:extension').detail, /일치하지 않습니다/);

    const upper = validator.validateBdmArchiveForStore(makeWebArchive({}, { fileName: 'DEMO.WEB.BDM' }));
    assert.equal(upper.eligible, true);
    assert.equal(checkById(upper, 'format:extension').status, 'pass');

    const unknownExt = validator.validateBdmArchiveForStore(makeWebArchive({}, { fileName: 'demo.zip' }));
    assert.equal(unknownExt.eligible, false);
    assert.equal(checkById(unknownExt, 'format:extension').status, 'fail');

    const unknownName = validator.validateBdmArchiveForStore({ ...makeWebArchive(), fileName: undefined });
    assert.equal(unknownName.eligible, true);
    assert.match(checkById(unknownName, 'format:extension').detail, /생략/);

    const sysMismatch = validator.validateBdmArchiveForStore(makeWebArchive({}, { fileName: 'demo.sys.BDM' }));
    assert.equal(sysMismatch.eligible, false);
  });

  it('CDK-R97-01l: permission inference warns when code uses undeclared permission and fails on forbidden inferred permission', () => {
    const undeclared = validator.validateBdmArchiveForStore(
      makeWebArchive(
        { permissions: ['theme'] },
        { files: { 'app.js': CLEAN_WEB_APP_JS + '\ncodock.storage.get("k");\n' } }
      )
    );
    assert.equal(undeclared.eligible, true);
    assert.equal(checkById(undeclared, 'permission:inferred').status, 'warn');
    assert.match(checkById(undeclared, 'permission:inferred').detail, /storage/);

    const forbiddenInferred = validator.validateBdmArchiveForStore(
      makeWebArchive({}, { files: { 'app.js': CLEAN_WEB_APP_JS + '\nconst f = require("fs");\n' } })
    );
    assert.equal(forbiddenInferred.eligible, false);
    assert.equal(checkById(forbiddenInferred, 'permission:inferred').status, 'fail');
    assert.match(checkById(forbiddenInferred, 'permission:inferred').detail, /fs/);

    const matched = validator.validateBdmArchiveForStore(makeWebArchive({ permissions: ['kv', 'theme', 'toast'] }, { files: { 'app.js': CLEAN_WEB_APP_JS + '\ncodock.kv.get("k");\n' } }));
    assert.equal(checkById(matched, 'permission:inferred').status, 'pass');
    assert.match(checkById(matched, 'permission:inferred').detail, /kv/);
  });

  it('CDK-R97-01m: report is deterministic, JSON-serializable, has unique check ids and a Korean summary table', () => {
    const web = validator.validateBdmArchiveForStore(makeWebArchive());
    const flutter = validator.validateBdmArchiveForStore(makeFlutterArchive());
    for (const report of [web, flutter]) {
      const ids = report.checks.map((c) => c.id);
      assert.equal(new Set(ids).size, ids.length, 'check ids must be unique');
      const roundTrip = JSON.parse(JSON.stringify(report));
      assert.deepEqual(roundTrip, report);
      assert.match(report.verdictKo, /스토어/);
    }
    const table = validator.formatBdmStoreValidationTableKo([web, flutter]);
    assert.match(table, /^파일 \| 앱 ID \| 형식\/tier \| 권한 \| 심사 예상 \| 보안 \| 크기\(압축\/해제\) \| 판정/m);
    assert.match(table, /demo-app \| web\.BDM\/third/);
    assert.match(table, /demo-flutter-app \| flutter\.BDM\/second/);
    assert.match(table, /자동 병합 예정/);
    assert.match(table, /관리자 검토 필요/);
    assert.equal(table.split('\n').length, 4);
  });

  it('CDK-R97-01n: helper units — extractWebAppCode, stripCodockTitlebarScript, path safety, byte formatting', () => {
    const src = 'shim codockDesktop\n// Auto-generated from Codock Blocks (TypeScript)\napp code';
    assert.equal(validator.extractWebAppCode(src), '// Auto-generated from Codock Blocks (TypeScript)\napp code');
    assert.equal(validator.extractWebAppCode('no marker'), 'no marker');
    const html = '<script>a</script><script data-codock-titlebar="1">const c = window.codockDesktop;</script><script>b</script>';
    assert.equal(validator.stripCodockTitlebarScript(html), '<script>a</script><script>b</script>');
    assert.equal(validator.isUnsafeBdmArchivePath('assets/ok.png'), false);
    assert.equal(validator.isUnsafeBdmArchivePath('../x'), true);
    assert.equal(validator.isUnsafeBdmArchivePath('a//b'), true);
    assert.equal(validator.isUnsafeBdmArchivePath('.hidden/file'), true);
    assert.equal(validator.isUnsafeBdmArchivePath('C:/x'), true);
    assert.equal(validator.isUnsafeBdmArchivePath('x\u0000y'), true);
    assert.equal(validator.formatBdmBytes(512), '512 B');
    assert.match(validator.formatBdmBytes(2048), /2\.0 KB/);
    assert.match(validator.formatBdmBytes(2 * 1024 * 1024), /2\.00 MB/);
  });
});

/* ───────────────────────────── CDK-R97-02 CLI ───────────────────────────── */

describe('CDK-R97-02 validate-bdm-for-store.mjs CLI', () => {
  it('CDK-R97-02a: CLI validates synthetic .web.BDM and .flutter.BDM ZIPs and prints the Korean table (exit 0)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r97-cli-'));
    try {
      const web = await writeSyntheticBdm(dir, 'demo-app.web.BDM', 'web');
      const flutter = await writeSyntheticBdm(dir, 'demo-flutter-app.flutter.BDM', 'flutter', { permissions: ['kv', 'theme', 'toast'] });
      const res = runCli([web, flutter]);
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.match(res.stdout, /demo-app\.web\.BDM \| demo-app \| web\.BDM\/third/);
      assert.match(res.stdout, /스토어 제출 가능 · 자동 병합 예정/);
      assert.match(res.stdout, /demo-flutter-app\.flutter\.BDM \| demo-flutter-app \| flutter\.BDM\/second/);
      assert.match(res.stdout, /스토어 제출 가능 · 관리자 검토 필요/);
      assert.match(res.stdout, /\[PASS\] module:evc/);
      assert.match(res.stdout, /요약: 총 2개 · 제출 가능 2개/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CDK-R97-02b: CLI --json emits parseable structured reports with checks/verdict/stats', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r97-json-'));
    try {
      const web = await writeSyntheticBdm(dir, 'demo-app.web.BDM', 'web');
      const res = runCli(['--json', web]);
      assert.equal(res.status, 0, res.stderr);
      const payload = JSON.parse(res.stdout);
      assert.equal(payload.files.length, 1);
      const report = payload.files[0];
      assert.equal(report.appId, 'demo-app');
      assert.equal(report.verdict, 'submittable-auto-merge');
      assert.equal(report.eligible, true);
      assert.ok(Array.isArray(report.checks) && report.checks.length >= 10);
      assert.equal(report.stats.entryCount, 4);
      assert.deepEqual(payload.readErrors, []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CDK-R97-02c: CLI exits 1 for rejected packages and --strict turns warnings into exit 1', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r97-fail-'));
    try {
      const bad = await writeSyntheticBdm(dir, 'bad-app.web.BDM', 'web', { permissions: ['fs'] });
      const resBad = runCli([bad]);
      assert.equal(resBad.status, 1);
      assert.match(resBad.stdout, /스토어 제출 불가/);
      assert.match(resBad.stdout, /\[FAIL\]/);
      assert.match(resBad.stdout, /fs/);

      const warned = await writeSyntheticBdm(dir, 'warn-app.flutter.BDM', 'flutter');
      // Remove lib/main.dart from the zip to trigger a layout warning only.
      const zip = await JSZip.loadAsync(fs.readFileSync(warned));
      zip.remove('lib/main.dart');
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const warnPath = path.join(dir, 'warn-app.flutter.BDM');
      fs.writeFileSync(warnPath, buf);
      const resNormal = runCli([warnPath]);
      assert.equal(resNormal.status, 0, resNormal.stdout);
      assert.match(resNormal.stdout, /\[WARN\] layout:files/);
      const resStrict = runCli(['--strict', warnPath]);
      assert.equal(resStrict.status, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CDK-R97-02d: CLI scans directories, ignores non-BDM files, and handles usage/missing/corrupt inputs', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r97-dir-'));
    try {
      await writeSyntheticBdm(dir, 'a-app.web.BDM', 'web');
      await writeSyntheticBdm(dir, 'b-app.flutter.BDM', 'flutter');
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a bdm');
      const resDir = runCli([dir]);
      assert.equal(resDir.status, 0, resDir.stdout);
      assert.match(resDir.stdout, /a-app\.web\.BDM/);
      assert.match(resDir.stdout, /b-app\.flutter\.BDM/);
      assert.equal(resDir.stdout.includes('notes.txt'), false);

      const usage = runCli([]);
      assert.equal(usage.status, 2);
      assert.match(usage.stdout, /사용법/);

      const missing = runCli([path.join(dir, 'does-not-exist.web.BDM')]);
      assert.equal(missing.status, 1);
      assert.match(missing.stderr, /찾을 수 없습니다/);

      const corrupt = path.join(dir, 'corrupt.web.BDM');
      fs.writeFileSync(corrupt, 'not a zip archive');
      const resCorrupt = runCli([corrupt]);
      assert.equal(resCorrupt.status, 1);
      assert.match(resCorrupt.stderr, /ZIP|읽을 수 없습니다/);

      const help = runCli(['--help']);
      assert.equal(help.status, 0);
      assert.match(help.stdout, /--json/);
      assert.match(help.stdout, /--strict/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CDK-R97-02e: CLI + validator sources are LF-clean, contain no secrets/emails, and keep the documented boundary', () => {
    for (const rel of [
      'sdk/bdm-store-validator.ts',
      'sdk/external-import-guard.ts',
      'scripts/validate-bdm-for-store.mjs',
      'tests/codock-round97-bdm-store-and-import-guard.test.mjs',
    ]) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(LF(raw).includes('\r'), false, `${rel} must be LF-clean`);
      assert.equal(/[\u2028\u2029]/.test(raw), false, `${rel} must not contain JS line separators`);
      assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(raw), false, `${rel} must not contain emails`);
      assert.equal(/ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/.test(raw), false, `${rel} must not contain tokens`);
    }
    const cli = readTextLf('scripts/validate-bdm-for-store.mjs');
    assert.ok(cli.startsWith('#!/usr/bin/env node\n'));
    assert.match(cli, /bdm-store-validator\.js/);
    assert.match(cli, /--json/);
    assert.match(cli, /--strict/);
    assert.match(cli, /process\.exit\(3\)/);
    assert.equal(/console\.log\([^)]*process\.env/.test(cli), false);
    const validatorSrc = readTextLf('sdk/bdm-store-validator.ts');
    assert.match(validatorSrc, /export const BDM_STORE_MAX_PACKAGE_BYTES = 50 \* 1024 \* 1024/);
    assert.match(validatorSrc, /export const BDM_STORE_EVC_MAGIC_BYTES: readonly number\[\] = \[0x58, 0x56, 0x43, 0x00\]/);
    assert.match(validatorSrc, /validateForStorePr/);
    assert.match(validatorSrc, /validateBdmManifest/);
  });
});

/* ───────────────────────────── CDK-R97-03 import guard ───────────────────────────── */

describe('CDK-R97-03 external import boundary guard', () => {
  it('CDK-R97-03a: specifier classification covers React/npm/Node/Flutter bridge/pub/dart ecosystems', () => {
    const c = guard.classifyExternalSpecifier;
    assert.equal(c('react').category, 'react-ui');
    assert.equal(c('react-dom/client').category, 'react-ui');
    assert.equal(c('framer-motion').category, 'react-ui');
    assert.equal(c('lodash').category, 'npm-package');
    assert.equal(c('@scope/pkg/subpath').packageName, '@scope/pkg');
    assert.equal(c('@scope/pkg/subpath').category, 'npm-package');
    assert.equal(c('node:fs').category, 'node-builtin');
    assert.equal(c('node:fs').ecosystem, 'node');
    assert.equal(c('fs/promises').category, 'node-builtin');
    assert.equal(c('child_process').category, 'node-builtin');
    assert.equal(c('path').category, 'node-builtin');
    assert.equal(c('dart:convert').category, 'dart-core');
    assert.equal(c('dart:convert').isBuiltinAllowed, true);
    assert.equal(c('package:flutter/material.dart').category, 'flutter-sdk');
    assert.equal(c('package:flutter/material.dart').packageName, 'flutter');
    assert.equal(c('package:flutter/material.dart').isBuiltinAllowed, true);
    assert.equal(c('package:bodock_root/bridge.dart').category, 'bodock-bridge');
    assert.equal(c('package:bodock_root/bridge.dart').isBuiltinAllowed, true);
    assert.equal(c('package:http/http.dart').category, 'pub-package');
    assert.equal(c('package:http/http.dart').ecosystem, 'flutter');
    assert.equal(c('package:provider/provider.dart').category, 'flutter-widget');
    assert.equal(c('package:flutter_svg/flutter_svg.dart').category, 'flutter-widget');
    assert.equal(c('package:flutter_lints/flutter.yaml').category, 'pub-package');
    assert.equal(c('file:./local.tgz').category, 'unknown');
    assert.equal(guard.isNodeBuiltinSpecifier('node:test'), true);
    assert.equal(guard.isNodeBuiltinSpecifier('./fs'), false);
    assert.equal(guard.isNodeBuiltinSpecifier('package:http'), false);
    assert.equal(guard.isRelativeOrUrlSpecifier('./x'), true);
    assert.equal(guard.isRelativeOrUrlSpecifier('https://example.invalid/x.js'), true);
    assert.equal(guard.isRelativeOrUrlSpecifier('react'), false);
  });

  it('CDK-R97-03b: detects JS/TS static imports, re-exports, dynamic imports, require, npm markers with line numbers', () => {
    const code = [
      '// comment import ignored from "ignored-comment"',
      'import React, {',
      '  useState,',
      '} from "react";',
      'import type { Foo } from "lodash";',
      'import * as ns from "@scope/pkg/sub";',
      'import "./relative.css";',
      'export { bar } from "framer-motion";',
      'const a = require("child_process");',
      'const b = await import("axios");',
      'const c = "https://example.invalid/not-import";',
      '/* require("ignored-block") */',
      '// @codock-npm: dayjs@^1.11.0',
    ].join('\n');
    const items = guard.detectExternalImports(code);
    const map = new Map(items.map((i) => [i.packageName, i]));
    assert.equal(map.get('react').form, 'import');
    assert.equal(map.get('react').line, 2);
    assert.equal(map.get('lodash').form, 'import');
    assert.equal(map.get('@scope/pkg').packageName, '@scope/pkg');
    assert.equal(map.get('framer-motion').form, 'export');
    assert.equal(map.get('child_process').form, 'require');
    assert.equal(map.get('child_process').category, 'node-builtin');
    assert.equal(map.get('axios').form, 'dynamic-import');
    assert.equal(map.get('dayjs').form, 'npm-marker');
    assert.equal(map.get('dayjs').version, '^1.11.0');
    assert.equal(map.has('ignored-comment'), false);
    assert.equal(map.has('ignored-block'), false);
    assert.equal(map.has('./relative.css'), false);
    assert.equal(items.some((i) => i.specifier.includes('example.invalid')), false);
    const builtinsOnly = guard.detectExternalImports("import 'dart:convert';\nimport 'package:flutter/material.dart';", {
      includeBuiltins: false,
    });
    assert.equal(builtinsOnly.length, 0);
  });

  it('CDK-R97-03c: detects Dart import/export directives and ignores relative imports/comments', () => {
    const dart = [
      "// import 'package:commented_out/commented_out.dart';",
      "import 'dart:convert';",
      "import 'dart:async';",
      "import 'package:flutter/material.dart';",
      "import 'package:bodock_root/bridge.dart';",
      "import 'package:http/http.dart' as http show get;",
      "export 'package:provider/provider.dart';",
      "import 'local_helper.dart';",
      "/* import 'package:ignored/ignored.dart'; */",
    ].join('\n');
    const items = guard.detectExternalImports(dart);
    const specs = items.map((i) => i.specifier);
    assert.ok(specs.includes('dart:convert'));
    assert.ok(specs.includes('package:flutter/material.dart'));
    assert.ok(specs.includes('package:bodock_root/bridge.dart'));
    assert.ok(specs.includes('package:http/http.dart'));
    assert.ok(specs.includes('package:provider/provider.dart'));
    assert.equal(specs.some((s) => s.includes('commented_out') || s.includes('ignored') || s.includes('local_helper')), false);
    const httpItem = items.find((i) => i.packageName === 'http');
    assert.equal(httpItem.form, 'dart-import');
    assert.equal(httpItem.category, 'pub-package');
    assert.equal(items.find((i) => i.packageName === 'provider').form, 'dart-export');
  });

  it('CDK-R97-03d: package.json parser reads runtime/dev/peer/optional deps and reports malformed JSON safely', () => {
    const pkg = JSON.stringify(
      {
        dependencies: { react: '^18.3.1', lodash: '^4.17.21', http: '^1.0.0' },
        devDependencies: { '@types/react': '^18.0.0', vitest: '^1.0.0' },
        peerDependencies: { axios: '^1.6.0' },
        optionalDependencies: { fsevents: '^2.3.0' },
      },
      null,
      2
    );
    const parsed = guard.parsePackageJsonExternalDependencies(pkg);
    assert.deepEqual(parsed.errors, []);
    const names = parsed.items.map((i) => i.packageName);
    for (const n of ['react', 'lodash', 'http', '@types/react', 'vitest', 'axios', 'fsevents']) {
      assert.ok(names.includes(n), `missing ${n}`);
    }
    assert.equal(parsed.items.find((i) => i.packageName === 'react').category, 'react-ui');
    assert.equal(parsed.items.find((i) => i.packageName === 'react').isDevDependency, false);
    assert.equal(parsed.items.find((i) => i.packageName === 'vitest').isDevDependency, true);
    assert.ok(parsed.items.find((i) => i.packageName === 'react').line > 0);

    assert.match(guard.parsePackageJsonExternalDependencies('{ bad').errors[0], /package\.json/);
    assert.match(guard.parsePackageJsonExternalDependencies('[]').errors[0], /객체/);
    const proto = guard.parsePackageJsonExternalDependencies('{"dependencies":{"__proto__":"1.0.0","constructor":"1.0.0","ok":"1.0.0"}}');
    assert.deepEqual(proto.items.map((i) => i.packageName), ['ok']);
    const nonString = guard.parsePackageJsonExternalDependencies('{"dependencies":{"react":123,"ok":"1.0.0"}}');
    assert.deepEqual(nonString.items.map((i) => i.packageName), ['ok']);
    assert.deepEqual(guard.parsePackageJsonExternalDependencies('').items, []);
  });

  it('CDK-R97-03e: pubspec.yaml parser reads dependencies/dev_dependencies and skips flutter SDK/bodock_root', () => {
    const pubspec = [
      'name: demo_app',
      'description: dependencies: not a real section',
      'dependencies:',
      '  flutter:',
      '    sdk: flutter',
      '  http: ^1.2.0',
      '  provider: ^6.0.0',
      '  flutter_svg: ^2.0.0',
      '  bodock_root:',
      '    path: ../bodock_root',
      '  # commented_pkg: ^1.0.0',
      'dev_dependencies:',
      '  flutter_test:',
      '    sdk: flutter',
      '  flutter_lints: ^4.0.0',
      '  build_runner: ^2.4.0',
      'flutter:',
      '  uses-material-design: true',
    ].join('\n');
    const parsed = guard.parsePubspecExternalDependencies(pubspec);
    assert.deepEqual(parsed.errors, []);
    const byName = new Map(parsed.items.map((i) => [i.packageName, i]));
    assert.equal(byName.get('http').category, 'pub-package');
    assert.equal(byName.get('http').version, '^1.2.0');
    assert.equal(byName.get('provider').category, 'flutter-widget');
    assert.equal(byName.get('flutter_svg').category, 'flutter-widget');
    assert.equal(byName.get('flutter_lints').isDevDependency, true);
    assert.equal(byName.get('flutter_lints').category, 'pub-package');
    assert.equal(byName.get('build_runner').isDevDependency, true);
    assert.equal(byName.has('flutter'), false);
    assert.equal(byName.has('flutter_test'), false);
    assert.equal(byName.has('bodock_root'), false);
    assert.equal(byName.has('commented_pkg'), false);
    assert.deepEqual(guard.parsePubspecExternalDependencies('').items, []);
    assert.deepEqual(guard.parsePubspecExternalDependencies('name: only_name\nversion: 1.0.0+build\n').items, []);
  });

  it('CDK-R97-03f: npmDependencies record is parsed and duplicates across code/package.json/npmDependencies are deduped', () => {
    const record = guard.detectNpmDependencyRecord({ dayjs: '^1.11.0', react: '^18.0.0', __proto__: 'x' });
    // Note: object literal __proto__ is not an own enumerable entry; ensure only valid entries appear.
    const names = record.map((i) => i.packageName);
    assert.ok(names.includes('dayjs'));
    assert.ok(names.includes('react'));
    assert.equal(record.find((i) => i.packageName === 'react').category, 'react-ui');
    assert.deepEqual(guard.detectNpmDependencyRecord(undefined), []);

    const result = guard.assessExternalImports({
      code: "import React from 'react';\n// @codock-npm: dayjs@^1.11.0\n",
      packageJson: '{"dependencies":{"react":"^18.3.1","lodash":"^4.17.21"}}',
      npmDependencies: { dayjs: '^1.11.0', axios: '^1.6.0' },
    });
    assert.equal(result.errors.length, 0);
    const reactItems = result.detected.filter((i) => i.packageName === 'react');
    assert.equal(reactItems.length, 1, 'react from code and package.json should dedupe');
    const dayjsItems = result.detected.filter((i) => i.packageName === 'dayjs');
    assert.equal(dayjsItems.length, 1, 'dayjs marker and npmDependencies should dedupe');
    assert.ok(result.externalItems.some((i) => i.packageName === 'axios'));
  });

  it('CDK-R97-03g: React UI boundary — electron-app supported(가능), bodock-web conditional(조건부), bodock-flutter blocked(불가)', () => {
    const res = guard.assessExternalImports({ code: "import React from 'react';\nimport { motion } from 'framer-motion';\n" });
    assert.equal(res.platforms['electron-app'].level, 'supported');
    assert.equal(res.platforms['electron-app'].levelKo, '가능');
    assert.equal(res.platforms['electron-app'].compatible, true);
    assert.equal(res.platforms['bodock-web'].level, 'conditional');
    assert.equal(res.platforms['bodock-web'].levelKo, '조건부');
    assert.equal(res.platforms['bodock-web'].compatible, true);
    assert.match(res.platforms['bodock-web'].reasonsKo.join(' '), /esbuild|인라인 번들/);
    assert.equal(res.platforms['bodock-flutter'].level, 'blocked');
    assert.equal(res.platforms['bodock-flutter'].levelKo, '불가');
    assert.equal(res.platforms['bodock-flutter'].compatible, false);
    assert.match(res.platforms['bodock-flutter'].reasonsKo.join(' '), /flutter_eval 1\.0\.1/);
    assert.match(res.platforms['electron-app'].guidanceKo.join(' '), /useNodeJs|npmDependencies/);
    assert.match(res.platforms['electron-app'].boundaryKo, /^가능 —/);
    assert.match(res.platforms['bodock-web'].boundaryKo, /^조건부 —/);
    assert.match(res.platforms['bodock-flutter'].boundaryKo, /^불가 —/);
  });

  it('CDK-R97-03h: npm package boundary — electron supported, web conditional (forbidden API warning), flutter blocked', () => {
    const res = guard.assessExternalImports({ code: "import _ from 'lodash';\nimport axios from 'axios';\n" });
    assert.equal(res.platforms['electron-app'].level, 'supported');
    assert.equal(res.platforms['bodock-web'].level, 'conditional');
    assert.match(res.platforms['bodock-web'].reasonsKo.join(' '), /금지 API|fs\/net\/auth/);
    assert.equal(res.platforms['bodock-flutter'].level, 'blocked');
    assert.match(res.platforms['bodock-flutter'].reasonsKo.join(' '), /npm 패키지/);
    assert.equal(res.platforms['bodock-web'].conditionalItems.length, 2);
    assert.equal(res.platforms['bodock-flutter'].blockedItems.length, 2);
  });

  it('CDK-R97-03i: Node.js built-in boundary — electron supported, web/flutter blocked with sandbox guidance', () => {
    const res = guard.assessExternalImports({
      code: "import fs from 'node:fs';\nconst cp = require('child_process');\nimport path from 'path';\n",
    });
    assert.equal(res.platforms['electron-app'].level, 'supported');
    assert.equal(res.platforms['bodock-web'].level, 'blocked');
    assert.match(res.platforms['bodock-web'].reasonsKo.join(' '), /샌드박스|차단/);
    assert.equal(res.platforms['bodock-flutter'].level, 'blocked');
    assert.equal(res.platforms['bodock-flutter'].blockedItems.length, 3);
    assert.equal(res.recommendedPlatforms.includes('bodock-web'), false);
    assert.equal(res.recommendedPlatforms.includes('electron-app'), true);
  });

  it('CDK-R97-03j: Flutter widget/pub boundary — blocked on bodock-flutter with flutter_eval bridge guidance and blocked on web/electron', () => {
    const res = guard.assessExternalImports({
      code: "import 'package:http/http.dart' as http;\nimport 'package:provider/provider.dart';\n",
      pubspecYaml: 'dependencies:\n  flutter:\n    sdk: flutter\n  provider: ^6.0.0\n  http: ^1.2.0\n',
    });
    for (const p of ['electron-app', 'bodock-web', 'bodock-flutter']) {
      assert.equal(res.platforms[p].level, 'blocked', `${p} should be blocked for Flutter/pub deps`);
      assert.equal(res.platforms[p].levelKo, '불가');
      assert.equal(res.platforms[p].compatible, false);
    }
    assert.match(res.platforms['bodock-flutter'].reasonsKo.join(' '), /flutter_eval 1\.0\.1/);
    assert.match(res.platforms['bodock-flutter'].reasonsKo.join(' '), /pub\.dev|브리지/);
    assert.equal(res.recommendedPlatforms.length, 0);
    assert.ok(res.externalItems.some((i) => i.category === 'flutter-widget'));
    assert.ok(res.externalItems.some((i) => i.category === 'pub-package'));
  });

  it('CDK-R97-03k: built-in Flutter/Dart imports are detected but excluded from external dependencies (no block)', () => {
    const dart = [
      "import 'dart:async';",
      "import 'dart:convert';",
      "import 'dart:math' as math;",
      "import 'package:flutter/material.dart';",
      "import 'package:bodock_root/bridge.dart';",
    ].join('\n');
    assert.deepEqual([...guard.FLUTTER_BDM_ALLOWED_IMPORTS], [
      'dart:async',
      'dart:collection',
      'dart:convert',
      'dart:core',
      'dart:math',
      'dart:typed_data',
      'package:flutter/material.dart',
      'package:bodock_root/bridge.dart',
    ]);
    const detected = guard.detectExternalImports(dart);
    assert.equal(detected.length, 5);
    assert.ok(detected.every((i) => i.isBuiltinAllowed));
    const res = guard.assessExternalImports({ code: dart });
    assert.equal(res.externalItems.length, 0);
    for (const p of guard.EXTERNAL_IMPORT_PLATFORMS) {
      assert.equal(res.platforms[p].level, 'supported');
      assert.equal(res.platforms[p].compatible, true);
    }
    assert.match(res.summaryKo, /외부 import가 감지되지 않았습니다/);
    assert.match(res.platforms['bodock-flutter'].headlineKo, /내장 Flutter|외부 의존성 없음/);
  });

  it('CDK-R97-03l: mixed input rolls up worst level, recommended platforms, counts and parse errors', () => {
    const mixed = guard.assessExternalImports({
      code: "import React from 'react';\nimport _ from 'lodash';\nimport fs from 'node:fs';\nimport 'package:provider/provider.dart';\n",
      packageJson: '{"dependencies":{"react":"^18.3.1","lodash":"^4.17.21"}}',
    });
    assert.equal(mixed.platforms['electron-app'].level, 'blocked', 'flutter provider import blocks electron too');
    assert.match(mixed.summaryKo, /감지된 외부 의존성 \d+개/);
    assert.match(mixed.summaryKo, /electron-app=/);
    assert.match(mixed.summaryKo, /bodock-web=/);
    assert.match(mixed.summaryKo, /bodock-flutter=/);

    const jsOnly = guard.assessExternalImports({
      code: "import React from 'react';\nimport _ from 'lodash';\n",
      packageJson: '{"dependencies":{"react":"^18.3.1","lodash":"^4.17.21"}}',
    });
    assert.equal(jsOnly.platforms['electron-app'].level, 'supported');
    assert.equal(jsOnly.platforms['bodock-web'].level, 'conditional');
    assert.equal(jsOnly.platforms['bodock-flutter'].level, 'blocked');
    assert.deepEqual(jsOnly.recommendedPlatforms, ['electron-app', 'bodock-web']);

    const parsedErrors = guard.assessExternalImports({ packageJson: '{ broken' });
    assert.equal(parsedErrors.errors.length, 1);
    assert.match(parsedErrors.errors[0], /package\.json/);
  });

  it('CDK-R97-03m: devDependencies do not block, and unknown file: specifiers are conditional/blocked appropriately', () => {
    const devOnly = guard.assessExternalImports({
      packageJson: '{"devDependencies":{"@types/react":"^18.0.0","typescript":"^5.8.3"}}',
    });
    assert.equal(devOnly.externalItems.length, 2);
    assert.equal(devOnly.platforms['electron-app'].level, 'supported');
    assert.equal(devOnly.platforms['bodock-web'].level, 'supported');
    assert.equal(devOnly.platforms['bodock-flutter'].level, 'supported');
    assert.match(devOnly.platforms['bodock-web'].reasonsKo.join(' ') || 'dev', /dev|개발|^$/);

    const unknown = guard.assessExternalImports({ code: "import x from 'file:./local-pkg.tgz';\n" });
    assert.equal(unknown.externalItems.length, 1);
    assert.equal(unknown.externalItems[0].category, 'unknown');
    assert.equal(unknown.platforms['electron-app'].level, 'conditional');
    assert.equal(unknown.platforms['bodock-web'].level, 'blocked');
    assert.equal(unknown.platforms['bodock-flutter'].level, 'blocked');
  });

  it('CDK-R97-03n: guard is pure (only bdm-manifest import), LF-clean, secret-free and exports the documented constants', () => {
    const src = readTextLf('sdk/external-import-guard.ts');
    const imports = [...src.matchAll(/^import\s+[^;]+;$/gm)].map((m) => m[0]);
    assert.equal(imports.length, 1, `expected a single import, got: ${imports.join(' | ')}`);
    assert.match(imports[0], /from '\.\/bdm-manifest'/);
    assert.equal(/from ['"](?:node:|fs|path|child_process|electron)/.test(src), false);
    assert.equal(/\brequire\s*\(\s*['"]/.test(src), false, 'no real require() calls');
    assert.equal(/\bprocess\.(?:env|argv|exit|cwd)\b/.test(src), false, 'no process API usage');
    assert.equal(/\bBuffer\.(?:from|alloc|isBuffer)\b/.test(src), false, 'no Buffer API usage');
    assert.equal(/\b__dirname\b|\b__filename\b/.test(src), false, 'no Node path globals');
    assert.equal(/\b(?:window|document|localStorage|fetch)\s*\./.test(src), false);
    assert.equal(/\beval\s*\(|\bnew\s+Function\b|innerHTML|document\.write/.test(src), false);
    assert.equal(src.includes('\r'), false);
    const cliGuard = guard.assessExternalImports({ code: 'x' });
    assert.ok(Array.isArray(guard.EXTERNAL_IMPORT_PLATFORMS));
    assert.deepEqual([...guard.EXTERNAL_IMPORT_PLATFORMS], ['electron-app', 'bodock-web', 'bodock-flutter']);
    assert.match(guard.EXTERNAL_IMPORT_PLATFORM_BOUNDARY_KO['electron-app'], /가능/);
    assert.match(guard.EXTERNAL_IMPORT_PLATFORM_BOUNDARY_KO['bodock-web'], /조건부/);
    assert.match(guard.EXTERNAL_IMPORT_PLATFORM_BOUNDARY_KO['bodock-flutter'], /불가/);
    assert.equal(cliGuard.platforms['electron-app'].level, 'supported');
    assert.equal(typeof guard.assessExternalImportsForKind, 'function');
    assert.equal(typeof guard.judgeExternalImportItemForPlatform, 'function');
    assert.equal(guard.FLUTTER_BDM_ALLOWED_IMPORTS.includes('dart:io'), false);
  });

  it('CDK-R97-03o: empty/odd inputs never throw and results stay JSON-serializable', () => {
    for (const input of [undefined, null, '', {}, { code: '   ' }, { packageJson: '' }, { pubspecYaml: '' }]) {
      const res = guard.assessExternalImports(input);
      assert.equal(res.externalItems.length, 0);
      assert.equal(res.errors.length, 0);
      assert.deepEqual(res.recommendedPlatforms, ['electron-app', 'bodock-web', 'bodock-flutter']);
      assert.doesNotThrow(() => JSON.parse(JSON.stringify(res)));
    }
    const odd = guard.assessExternalImports({
      code: [
        'import "@scope/pkg/sub/path";',
        'import "node:test";',
        'import "node:fs/promises";',
        'import "  ";',
        'import "data:text/javascript,export default 1";',
        'const x = import(`template-${name}`);',
      ].join('\n'),
    });
    assert.equal(odd.errors.length, 0);
    assert.ok(odd.detected.some((i) => i.packageName === '@scope/pkg'));
    assert.ok(odd.detected.some((i) => i.packageName === 'test'));
    assert.ok(odd.detected.some((i) => i.packageName === 'fs'));
    assert.equal(odd.detected.some((i) => i.specifier.startsWith('data:')), false, 'data: URLs are ignored');
    const big = Array.from({ length: 1500 }, (_, i) => `import x${i} from 'pkg-${i}';`).join('\n');
    const bigRes = guard.assessExternalImports({ code: big });
    assert.equal(bigRes.externalItems.length, 1500);
    assert.equal(bigRes.platforms['bodock-web'].level, 'conditional');
    assert.equal(bigRes.platforms['bodock-flutter'].level, 'blocked');
    assert.equal(guard.assessExternalImportsForKind("import React from 'react';", 'bodock-web').level, 'conditional');
  });

  it('CDK-R97-03p: repository integration — sdk modules compile and no existing export/guard behavior is bypassed', () => {
    const pkg = JSON.parse(readTextLf('package.json'));
    assert.equal(pkg.scripts.test, 'npm run build:electron && node --test tests/*.test.mjs');
    assert.equal(pkg.scripts.typecheck, 'tsc --noEmit && tsc -p tsconfig.electron.json --noEmit');
    const electronTsconfig = JSON.parse(readTextLf('tsconfig.electron.json'));
    assert.ok(electronTsconfig.include.includes('sdk/*.ts'));
    assert.ok(electronTsconfig.include.includes('src/components/githubUploadModel.ts'));
    // Existing Store PR validation export remains intact and coherent with the new validator.
    const manifest = baseWebManifest();
    assert.deepEqual(bdm.validateBdmManifest(manifest), []);
    const store = bdm.validateForStorePr(manifest);
    assert.equal(store.valid, true);
    assert.equal(store.reviewPolicy, 'auto-merge');
    assert.equal(typeof bdm.validateForStorePr, 'function');
    assert.equal(typeof validator.validateBdmArchiveForStore, 'function');
    assert.equal(typeof guard.assessExternalImports, 'function');
  });
});

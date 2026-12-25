import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  CODOCK_SDK_SCHEMA_VERSION,
  MAX_SDK_PAYLOAD_BYTES,
  normalizeGitHubSdkUrl,
  validateCodockSdkManifest,
  fetchCodockSdkExtensionFromUrl,
  sanitizeInstalledSdkExtensions,
  buildSdkAiContextSummary,
  extractSdkExportMetadata,
} from '../dist-electron/sdk/codock-sdk-extension.js';
import {
  NODEJS_ELECTRON_ONLY_BLOCKED_REASON,
  isNodeJsElectronOnly,
  canExportTarget,
  assertExportTargetAllowed,
  canConvertProjectKind,
} from '../dist-electron/sdk/conversion-rules.js';
import {
  CODOCK_PROJECT_SCHEMA_VERSION,
  migrateAndSanitizeProject,
} from '../dist-electron/sdk/project-resilience.js';
import {
  buildBdmManifest,
  validateBdmManifest,
} from '../dist-electron/sdk/bdm-manifest.js';
import { buildBrowserWebBdmPackage } from '../dist-electron/sdk/web-bdm-browser.js';
import { exportWebBdm } from '../dist-electron/electron/exporters/webBdmExporter.js';
import {
  isPathWithinAllowedRoots,
  validateCliArgs,
  quoteWindowsCmdArg,
  WINDOWS_SHELL_META_RE,
  WINDOWS_CMD_UNSAFE_EXPANSION_RE,
} from '../dist-electron/electron/securityGuards.js';
import { resolveAllowedCorsOrigin } from '../dist-electron/electron/mcp/mcpServer.js';
import { writeBufferAtomic } from '../dist-electron/electron/exporters/exportSafety.js';
import {
  hashSerializedJson,
  writeLocalDraftThrottled,
} from '../dist-electron/src/utils/autosaveHelper.js';

const ROOT = process.cwd();

/**
 * Windows CRLF-safe file reader: always normalizes `\r\n` to `\n`.
 */
function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const VALID_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'Container' },
    isCanvas: true,
    props: { padding: 16 },
    displayName: 'Container',
    nodes: ['node-1'],
  },
  'node-1': {
    type: { resolvedName: 'Text' },
    props: { text: 'Hello R46', compId: 'txt_hello' },
    displayName: 'Text',
    nodes: [],
  },
});

function makeProject(metaOverrides = {}, topOverrides = {}) {
  return {
    schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
    meta: {
      id: 'round46-sample-app',
      name: 'Round 46 Sample App',
      version: '1.0.0',
      description: 'Sample project for Round 46 tests',
      author: 'Codock Test',
      projectKind: 'bodock-web',
      programmingLang: 'typescript',
      tier: 'third',
      category: 'utility',
      modes: ['classroom', 'teacher', 'student'],
      permissions: ['storage'],
      minKernelVersion: '0.8.0.0',
      icon: '🧩',
      themeColor: '#3b82f6',
      ...metaOverrides,
    },
    uiJson: VALID_UI_JSON,
    blocklyXml: '',
    tsCode: 'export function init() { return 1; }',
    dartCode: '',
    ...topOverrides,
  };
}

// ---------------------------------------------------------------------------
// 1. 3-Mode Independence (AI / Block / Code)
// ---------------------------------------------------------------------------

test('R46-1: HomeScreen, App, AntigravityPanel, OnboardingOverlay support 3 independent modes', () => {
  const home = readLf('src/panels/HomeScreen.tsx');
  assert.match(home, /'ai'/, 'HomeScreen supports ai coding preference');
  assert.match(home, /'blocks'/, 'HomeScreen supports blocks coding preference');
  assert.match(home, /'typescript'/, 'HomeScreen supports direct typescript coding preference');
  assert.match(home, /AI 없이도 독립 동작|바이브 코딩|블록 코딩|직접 코드/, 'HomeScreen describes 3 independent modes');

  const app = readLf('src/App.tsx');
  assert.match(app, /opts\.coding\s*===\s*'ai'/, 'App routes coding=ai to Antigravity panel');
  assert.match(app, /opts\.coding\s*===\s*'blocks'/, 'App routes coding=blocks to Blockly mode');
  assert.match(app, /opts\.coding\s*===\s*'typescript'/, 'App routes coding=typescript to direct code mode');
  assert.match(app, /UI \+ 직접 코드 \+ 도킹 프리뷰 분할 뷰/, 'App Command Palette includes direct code-split mode command');

  const anti = readLf('src/panels/AntigravityPanel.tsx');
  assert.match(anti, /블록 코딩|직접 코드/, 'AntigravityPanel clarifies independent Block/Code modes without AI');

  const onboarding = readLf('src/panels/OnboardingOverlay.tsx');
  assert.match(onboarding, /바이브 코딩/, 'OnboardingOverlay mentions all 3 independent modes');
});

// ---------------------------------------------------------------------------
// 2. Project Target Branching (JS/TS useNodeJs + Flutter Export Branching)
// ---------------------------------------------------------------------------

test('R46-2: conversion-rules enforces JS/TS useNodeJs -> Electron-only and leaves Flutter untouched', () => {
  assert.equal(isNodeJsElectronOnly({ projectKind: 'electron-app', useNodeJs: true }), true);
  assert.equal(isNodeJsElectronOnly({ projectKind: 'bodock-web', useNodeJs: true }), true);
  assert.equal(isNodeJsElectronOnly({ projectKind: 'bodock-web', useNodeJs: false }), false);
  assert.equal(isNodeJsElectronOnly({ projectKind: 'bodock-web' }), false);
  assert.equal(isNodeJsElectronOnly({ projectKind: 'bodock-flutter', useNodeJs: true }), false);

  // useNodeJs: true blocks web-bdm and web-deploy, allows electron
  const webBdmBlocked = canExportTarget('electron-app', 'web-bdm', { useNodeJs: true });
  assert.equal(webBdmBlocked.allowed, false);
  assert.equal(webBdmBlocked.reason, NODEJS_ELECTRON_ONLY_BLOCKED_REASON);

  const webDeployBlocked = canExportTarget('electron-app', 'web-deploy', { useNodeJs: true });
  assert.equal(webDeployBlocked.allowed, false);
  assert.equal(webDeployBlocked.reason, NODEJS_ELECTRON_ONLY_BLOCKED_REASON);

  const electronAllowed = canExportTarget('electron-app', 'electron', { useNodeJs: true });
  assert.equal(electronAllowed.allowed, true);

  assert.throws(
    () => assertExportTargetAllowed('bodock-web', 'web-bdm', { useNodeJs: true }),
    /Node\.js/,
  );

  // useNodeJs: false (or omitted) allows Web, Module (.web.BDM), and Electron
  assert.equal(canExportTarget('bodock-web', 'web-bdm', { useNodeJs: false }).allowed, true);
  assert.equal(canExportTarget('bodock-web', 'web-deploy').allowed, true);
  assert.equal(canExportTarget('bodock-web', 'electron').allowed, true);

  // Kind conversion blocked when useNodeJs: true -> bodock-web
  const convBlocked = canConvertProjectKind('electron-app', 'bodock-web', { useNodeJs: true });
  assert.equal(convBlocked.allowed, false);
  assert.equal(convBlocked.reason, NODEJS_ELECTRON_ONLY_BLOCKED_REASON);

  // Flutter ignores useNodeJs and branches only at export stage
  assert.equal(canExportTarget('bodock-flutter', 'flutter-bdm', { useNodeJs: true }).allowed, true);
  assert.equal(canExportTarget('bodock-flutter', 'flutter-app', { useNodeJs: true }).allowed, true);
  assert.equal(canExportTarget('bodock-flutter', 'web-bdm').allowed, false);
});

test('R46-2: project-resilience preserves useNodeJs and maintains backward compatibility for legacy projects', async () => {
  const fallback = makeProject();
  const legacy = makeProject();
  delete legacy.meta.useNodeJs;
  const legacyRes = migrateAndSanitizeProject(legacy, fallback);
  assert.equal(legacyRes.project.meta.useNodeJs, undefined);

  const nodeProj = makeProject({ projectKind: 'electron-app', useNodeJs: true });
  const nodeRes = migrateAndSanitizeProject(nodeProj, fallback);
  assert.equal(nodeRes.project.meta.useNodeJs, true);

  // Web BDM exporters reject useNodeJs: true on both browser and Electron paths
  const browserRes = await buildBrowserWebBdmPackage(makeProject({ projectKind: 'electron-app', useNodeJs: true }));
  assert.equal(browserRes.ok, false);
  assert.match(browserRes.message || '', /Node\.js/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r46-node-'));
  try {
    const deskRes = await exportWebBdm(makeProject({ projectKind: 'electron-app', useNodeJs: true }), tmpDir);
    assert.equal(deskRes.ok, false);
    assert.match(deskRes.message || '', /Node\.js/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. Declarative Codock SDK Extension System (GitHub URL import ONLY)
// ---------------------------------------------------------------------------

test('R46-3: normalizeGitHubSdkUrl supports GitHub repo/tree/blob/raw and blocks unsafe URLs', () => {
  const r1 = normalizeGitHubSdkUrl('https://github.com/hiJiwho/Codock');
  assert.equal(r1.valid, true);
  assert.equal(r1.rawUrl, 'https://raw.githubusercontent.com/hiJiwho/Codock/HEAD/codock-sdk.json');

  const r2 = normalizeGitHubSdkUrl('https://github.com/hiJiwho/Codock/tree/main/examples/bodock-sdk');
  assert.equal(r2.valid, true);
  assert.equal(r2.rawUrl, 'https://raw.githubusercontent.com/hiJiwho/Codock/main/examples/bodock-sdk/codock-sdk.json');

  const r3 = normalizeGitHubSdkUrl('https://github.com/hiJiwho/Codock/blob/main/examples/bodock-sdk/codock-sdk.json');
  assert.equal(r3.valid, true);
  assert.equal(r3.rawUrl, 'https://raw.githubusercontent.com/hiJiwho/Codock/main/examples/bodock-sdk/codock-sdk.json');

  const r4 = normalizeGitHubSdkUrl('https://raw.githubusercontent.com/hiJiwho/Codock/main/examples/bodock-sdk/codock-sdk.json');
  assert.equal(r4.valid, true);
  assert.equal(r4.rawUrl, 'https://raw.githubusercontent.com/hiJiwho/Codock/main/examples/bodock-sdk/codock-sdk.json');

  // Reject non-HTTPS, non-GitHub hosts, credentials, traversal, query strings, non-.json raw files
  for (const bad of [
    'http://github.com/hiJiwho/Codock',
    'https://evil.example.com/hiJiwho/Codock/codock-sdk.json',
    'https://user:pass@github.com/hiJiwho/Codock',
    'https://raw.githubusercontent.com/hiJiwho/Codock/main/../secret.json',
    'https://raw.githubusercontent.com/hiJiwho/Codock/main/codock-sdk.json?token=abc',
    'https://raw.githubusercontent.com/hiJiwho/Codock/main/script.js',
    'javascript:alert(1)',
  ]) {
    const res = normalizeGitHubSdkUrl(bad);
    assert.equal(res.valid, false, `Expected rejection for ${bad}`);
  }
});

test('R46-3: example examples/bodock-sdk/codock-sdk.json validates cleanly and propagates to AI & BDM manifest', () => {
  const rawJson = readLf('examples/bodock-sdk/codock-sdk.json');
  const parsed = JSON.parse(rawJson);
  const res = validateCodockSdkManifest(parsed);
  assert.equal(res.valid, true, `Validation errors: ${res.errors.join('; ')}`);
  assert.ok(res.manifest);
  assert.equal(res.manifest.schemaVersion, CODOCK_SDK_SCHEMA_VERSION);
  assert.equal(res.manifest.id, 'bodock-sdk');
  assert.ok(res.manifest.blocks.length >= 3);

  const installed = {
    manifest: res.manifest,
    sourceUrl: 'https://github.com/hiJiwho/Codock/blob/main/examples/bodock-sdk/codock-sdk.json',
    fetchUrl: 'https://raw.githubusercontent.com/hiJiwho/Codock/main/examples/bodock-sdk/codock-sdk.json',
    installedAt: '2026-12-26T00:00:00.000Z',
  };

  const sanitized = sanitizeInstalledSdkExtensions([installed]);
  assert.equal(sanitized.extensions.length, 1);

  const aiSummary = buildSdkAiContextSummary(sanitized.extensions);
  assert.match(aiSummary, /bodock-sdk/);
  assert.match(aiSummary, /ext_bodock_sdk_get_meal/);

  const exportMeta = extractSdkExportMetadata(sanitized.extensions);
  assert.equal(exportMeta.length, 1);
  assert.equal(exportMeta[0].id, 'bodock-sdk');

  const fallback = makeProject();
  const proj = makeProject({}, { sdkExtensions: sanitized.extensions });
  const projRes = migrateAndSanitizeProject(proj, fallback);
  assert.equal(projRes.project.sdkExtensions?.length, 1);

  const bdmManifest = buildBdmManifest(projRes.project, { sdkExtensions: exportMeta });
  assert.equal(bdmManifest.sdkExtensions?.length, 1);
  assert.equal(bdmManifest.sdkExtensions?.[0].id, 'bodock-sdk');
  assert.deepEqual(validateBdmManifest(bdmManifest), []);
});

test('R46-3: validateCodockSdkManifest rejects executable keys, prototype keys, dangerous codeTemplate, and forbidden permissions', () => {
  const base = JSON.parse(readLf('examples/bodock-sdk/codock-sdk.json'));

  // 1. Prototype pollution key
  const protoRaw = JSON.parse('{"schemaVersion":1,"id":"evil-sdk","name":"Evil","version":"1.0.0","__proto__":{"polluted":true}}');
  assert.equal(validateCodockSdkManifest(protoRaw).valid, false);

  // 2. Executable key (script / code / eval / handler)
  const execRaw = structuredClone(base);
  execRaw.script = 'alert(1)';
  assert.equal(validateCodockSdkManifest(execRaw).valid, false);

  // 3. Dangerous codeTemplate (eval / Function / require / import / window / process)
  for (const dangerous of [
    'eval(userInput)',
    'new Function("return 1")()',
    'require("child_process")',
    'import("fs")',
    'window.parent.postMessage("x", "*")',
    'process.env.SECRET',
  ]) {
    const mutated = structuredClone(base);
    mutated.blocks[0].codeTemplate = dangerous;
    const r = validateCodockSdkManifest(mutated);
    assert.equal(r.valid, false, `Expected dangerous codeTemplate to fail: ${dangerous}`);
  }

  // 4. Forbidden permission ('fs' / 'os.process' on web-bdm target)
  const badPerm = structuredClone(base);
  badPerm.exportTarget.requiredPermissions = ['fs'];
  assert.equal(validateCodockSdkManifest(badPerm).valid, false);

  // 5. Reserved block prefix collision
  const badPrefix = structuredClone(base);
  badPrefix.blocks[0].type = 'codock_hijack_block';
  assert.equal(validateCodockSdkManifest(badPrefix).valid, false);
});

test('R46-3: fetchCodockSdkExtensionFromUrl enforces 128 KiB byte cap and returns validated extension', async () => {
  const validText = readLf('examples/bodock-sdk/codock-sdk.json');
  const mockOkFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-length': String(Buffer.byteLength(validText, 'utf8')) }),
    text: async () => validText,
  });

  const okRes = await fetchCodockSdkExtensionFromUrl(
    'https://github.com/hiJiwho/Codock/blob/main/examples/bodock-sdk/codock-sdk.json',
    mockOkFetch,
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.extension?.manifest.id, 'bodock-sdk');

  const hugeText = 'x'.repeat(MAX_SDK_PAYLOAD_BYTES + 10);
  const mockHugeFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({}),
    text: async () => hugeText,
  });

  const hugeRes = await fetchCodockSdkExtensionFromUrl(
    'https://raw.githubusercontent.com/hiJiwho/Codock/main/codock-sdk.json',
    mockHugeFetch,
  );
  assert.equal(hugeRes.ok, false);
  assert.match(hugeRes.error || '', /128 KiB|크기/);
});

test('R46-3: BlocklyWorkspace has + 확장(SDK) 추가 button and NO marketplace/store UI', () => {
  const bw = readLf('src/logic/BlocklyWorkspace.tsx');
  assert.match(bw, /\+\s*확장\(SDK\)\s*추가/, 'BlocklyWorkspace renders + 확장(SDK) 추가 button');
  assert.match(bw, /useModalA11y\(/, 'Extension import modal uses useModalA11y');
  assert.doesNotMatch(bw, /마켓플레이스|스토어 탐색|커뮤니티 확장 검색|Extension Store/i, 'No store/marketplace UI in BlocklyWorkspace');
});

// ---------------------------------------------------------------------------
// 4. .BDM Widget Preview Frame Improvement
// ---------------------------------------------------------------------------

test('R46-5: PreviewPane includes scaled BDM widget frame toggle and preserves allow-scripts-only sandbox', () => {
  const pp = readLf('src/panels/PreviewPane.tsx');
  assert.match(pp, /'widget'/, 'PreviewPane supports widget viewport mode');
  assert.match(pp, /defaultSpanX/, 'PreviewPane reads widget defaultSpanX');
  assert.match(pp, /defaultSpanY/, 'PreviewPane reads widget defaultSpanY');
  assert.match(pp, /sandbox="allow-scripts"/, 'PreviewPane keeps iframe sandbox="allow-scripts"');
  assert.doesNotMatch(pp, /allow-same-origin/, 'PreviewPane never grants allow-same-origin');
});

// ---------------------------------------------------------------------------
// 5. Security & Regression Hardening (CDK-R46-01 .. CDK-R46-09)
// ---------------------------------------------------------------------------

test('CDK-R46-01: securityGuards blocks Win32 device prefixes (forward/mixed slashes), UNC paths, and ASCII control chars', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r46-sec-'));
  try {
    assert.equal(isPathWithinAllowedRoots('//./PhysicalDrive0', [tmpRoot]), false);
    assert.equal(isPathWithinAllowedRoots('//?/C:/Windows/System32', [tmpRoot]), false);
    assert.equal(isPathWithinAllowedRoots('\\??\\C:\\Windows\\System32', [tmpRoot]), false);
    assert.equal(isPathWithinAllowedRoots('\\\\attacker\\share\\payload.exe', [tmpRoot]), false);
    assert.equal(isPathWithinAllowedRoots('//attacker/share/payload.exe', [tmpRoot]), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  assert.equal(WINDOWS_SHELL_META_RE.test('hello\x07world'), true);
  assert.equal(WINDOWS_CMD_UNSAFE_EXPANSION_RE.test('hello\x1bworld'), true);
  assert.throws(() => validateCliArgs(['ok', 'bad\x08arg']), /허용되지 않은|control|Invalid/i);
  assert.throws(() => quoteWindowsCmdArg('bad\x00value'), /제어 문자|unsafe/i);
});

test('CDK-R46-02..04: antigravityBridge, main.ts, and tunnelManager hardening invariants', () => {
  const bridge = readLf('electron/cli/antigravityBridge.ts');
  assert.match(bridge, /resolveWindowsSystem32Exe\('where\.exe'\)/, 'antigravityBridge uses System32 where.exe');
  assert.match(bridge, /lstatSync\(c\)\.isSymbolicLink\(\)/, 'antigravityBridge rejects symlink binaries');

  const main = readLf('electron/main.ts');
  assert.match(main, /activeMainDownloadPaths/, 'main.ts tracks active download paths to prevent TOCTOU race');
  assert.match(main, /com\[0-9\]\|lpt\[0-9\]/i, 'main.ts sanitizes COM0/LPT0 reserved device names');
  assert.match(main, /!details\.isMainFrame/, 'main.ts restricts about:blank/about:srcdoc to subframes');

  const tunnel = readLf('electron/mcp/tunnelManager.ts');
  assert.match(tunnel, /safeTunnelEnv/, 'tunnelManager uses minimal allowlisted env for cloudflared');
  assert.match(tunnel, /async stopAsync\(/, 'tunnelManager exposes stopAsync for graceful drain');
});

test('CDK-R46-05: mcpServer canonical CORS parsing, async stop, and McpPanel showToken reset', () => {
  assert.equal(resolveAllowedCorsOrigin('http://localhost:5173', null), 'http://localhost:5173');
  assert.equal(resolveAllowedCorsOrigin('https://demo.trycloudflare.com', 'https://demo.trycloudflare.com'), 'https://demo.trycloudflare.com');
  assert.equal(resolveAllowedCorsOrigin('javascript://localhost:5173', null), null);
  assert.equal(resolveAllowedCorsOrigin('http://localhost:5173/extra', null), null);
  assert.equal(resolveAllowedCorsOrigin('http://evil.com', 'https://demo.trycloudflare.com'), null);

  const mcpSrc = readLf('electron/mcp/mcpServer.ts');
  assert.match(mcpSrc, /stopAsync\(/, 'mcpServer awaits tunnel.stopAsync on stop');

  const mcpPanel = readLf('src/panels/McpPanel.tsx');
  assert.match(mcpPanel, /setShowToken\(false\)/, 'McpPanel resets showToken when status/running changes');
});

test('CDK-R46-06 & CDK-R46-07: writeBufferAtomic cleanup, electronExporter ZIP hardening, and bdm-manifest path check', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r46-atomic-'));
  try {
    const dest = path.join(tmpDir, 'out.txt');
    writeBufferAtomic(dest, Buffer.from('round46-ok', 'utf8'));
    assert.equal(fs.readFileSync(dest, 'utf8'), 'round46-ok');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const safetySrc = readLf('electron/exporters/exportSafety.ts');
  assert.match(safetySrc, /flag:\s*'wx'/, 'writeBufferAtomic uses wx exclusive create');

  const elecExp = readLf('electron/exporters/electronExporter.ts');
  assert.match(elecExp, /lstatSync/, 'electronExporter checks symlinks via lstatSync');

  // Percent-decode overflow (>5 passes) or control char in entry path must fail validation
  const badManifest = buildBdmManifest(makeProject());
  badManifest.entry = 'index\x07.html';
  assert.ok(validateBdmManifest(badManifest).length > 0, 'Control char in manifest entry is rejected');

  badManifest.entry = '%2525252525252e%2525252525252e/evil.html';
  assert.ok(validateBdmManifest(badManifest).length > 0, 'Deeply double-encoded entry is rejected');
});

test('CDK-R46-08 & CDK-R46-09: autosaveHelper, googleDriveSync null guard, CraftCanvas & components hardened', () => {
  const h1 = hashSerializedJson('{"a":1}');
  const h2 = hashSerializedJson('{"a":2}');
  assert.notEqual(h1, h2);

  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const tracker = { lastBackupAt: 0 };
  const sampleProj = makeProject();
  const r1 = writeLocalDraftThrottled(fakeStorage, sampleProj, tracker, { now: 1000 });
  assert.equal(r1.ok, true);
  assert.equal(r1.backedUp, true);
  assert.equal(r1.hash, hashSerializedJson(JSON.stringify(sampleProj)));

  const gdrive = readLf('src/utils/googleDriveSync.ts');
  assert.match(gdrive, /!parsed\s*\|\|\s*typeof parsed\s*!==\s*'object'/, 'googleDriveSync guards null/non-object parsed state');

  const craftCanvas = readLf('src/builder/CraftCanvas.tsx');
  assert.match(craftCanvas, /Object\.prototype\.hasOwnProperty\.call\(collapsedIds/, 'CraftCanvas uses hasOwnProperty on collapsedIds');
  assert.match(craftCanvas, /TextEncoder\(\)\.encode\(uiJson\)\.byteLength/, 'CraftCanvas checks UTF-8 byte length');

  const craftComps = readLf('src/builder/components/index.tsx');
  assert.match(craftComps, /https\?:|data:/, 'Craft components validate image URL scheme');
});

// ---------------------------------------------------------------------------
// 6. Mandatory Invariants: CDK-R37-03 & Public Fixture SHA-256 + Docs
// ---------------------------------------------------------------------------

test('R46-Invariants: CDK-R37-03 preserved verbatim, fixture SHA-256 unchanged, and docs/audit exist', () => {
  const gdrive = readLf('src/utils/googleDriveSync.ts');
  assert.match(
    gdrive,
    /OAuth broker did not echo state; allowing login during transition/,
    'CDK-R37-03 transition fallback MUST remain intact',
  );

  assert.equal(
    sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
    '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    'bridge-e2e-app.flutter.BDM SHA-256 must be unchanged',
  );
  assert.equal(
    sha256File('tests/fixtures/smoke-app.flutter.BDM'),
    'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    'smoke-app.flutter.BDM SHA-256 must be unchanged',
  );

  for (const docPath of [
    'docs/codock_sdk_guide.md',
    'docs/mcp_connection_matrix.md',
    'audit/codock_deep_audit_round46_2026-12-26.md',
    'examples/bodock-sdk/codock-sdk.json',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, docPath)), `Required artifact exists: ${docPath}`);
  }
});

test('CDK-R46-10: App + ExportModal Escape closes .modal-backdrop cleanly without competing overlay/stack/defaultPrevented interference', async () => {
  const ts = await import('typescript');
  const appSrc = readLf('src/App.tsx');
  const exportSrc = readLf('src/panels/ExportModal.tsx');
  const a11ySrc = readLf('src/utils/useModalA11y.ts');

  // 1. App.tsx routes all ExportModal entry points through openExportModal() which clears competing overlays
  assert.match(appSrc, /const openExportModal = useCallback\(\(\) => \{/);
  assert.match(appSrc, /setShowPalette\(false\);[\s\S]*?setShowSettings\(false\);[\s\S]*?setShowShortcutHelp\(false\);[\s\S]*?setShowExport\(true\);/);
  assert.match(appSrc, /markOnboardingCompleted\(\);/);
  assert.match(appSrc, /if \(showExport && !driveConflict && !pendingDraftOverwrite && isEscapeKey\(e\)\) \{/);
  assert.doesNotMatch(appSrc, /onClick=\{\(\) => setShowExport\(true\)\}/, 'Header/Activity export buttons must use openExportModal');

  // 2. ExportModal.tsx uses isEscapeKey + isTopActiveModal (not blocked by non-modal e.defaultPrevented) and exposes backdrop testid
  assert.match(exportSrc, /data-testid="codock-export-modal-backdrop"/);
  assert.match(exportSrc, /if \(!isEscapeKey\(e\)\) return;/);
  assert.match(exportSrc, /if \(!isTopActiveModal\(dialogRef\)\) return;/);
  assert.doesNotMatch(exportSrc, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented\) return;/);

  // 3. Runtime execution of useModalA11y: stale disconnected modal pruning, IME guard, Escape variants & top-modal close
  const transpiled = ts.default.transpileModule(a11ySrc, {
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, target: ts.default.ScriptTarget.ES2022 },
  }).outputText;

  const listeners = [];
  const mockWin = {
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    removeEventListener: (type, fn, capture) => {
      const idx = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
      if (idx >= 0) listeners.splice(idx, 1);
    },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', position: 'static' }),
  };
  const mockDoc = { activeElement: null };
  const cleanups = [];
  const mockReact = {
    useRef: (init) => ({ current: init }),
    useEffect: (effect) => {
      const cleanup = effect();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
  };

  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', 'window', 'document', 'HTMLElement', transpiled);
  fn(
    mod.exports,
    (id) => {
      if (id === 'react') return mockReact;
      throw new Error(`unexpected require: ${id}`);
    },
    mod,
    mockWin,
    mockDoc,
    class FakeHTMLElement {},
  );

  const { isEscapeKey, isTopActiveModal, useModalA11y } = mod.exports;
  assert.equal(isEscapeKey({ key: 'Escape', code: 'Escape', keyCode: 27 }), true);
  assert.equal(isEscapeKey({ key: 'Esc', code: '', keyCode: 0 }), true);
  assert.equal(isEscapeKey({ key: '', code: 'Escape', keyCode: 0 }), true);
  assert.equal(isEscapeKey({ key: '', code: '', keyCode: 27 }), true);
  assert.equal(isEscapeKey({ key: 'Enter', code: 'Enter', keyCode: 13 }), false);

  const makeEl = (connected = true) => ({
    isConnected: connected,
    offsetParent: {},
    focus: () => {},
    contains: () => false,
    querySelectorAll: () => [],
    closest: () => null,
  });

  // Mount ExportModal, then push a stale disconnected overlay on top to simulate uncleaned/detached modal
  const exportRef = { current: makeEl(true) };
  const staleOverlayRef = { current: makeEl(true) };
  let exportClosed = 0;
  let staleClosed = 0;

  useModalA11y(exportRef, () => { exportClosed += 1; }, true);
  useModalA11y(staleOverlayRef, () => { staleClosed += 1; }, true);
  assert.equal(isTopActiveModal(exportRef), false);

  // Detach stale overlay node without running cleanup
  staleOverlayRef.current.isConnected = false;
  assert.equal(isTopActiveModal(exportRef), true, 'Disconnected stale modal must be pruned so ExportModal becomes top');

  // IME composing Escape must be ignored
  for (const l of [...listeners]) {
    l.fn({
      key: 'Escape',
      code: 'Escape',
      keyCode: 229,
      isComposing: true,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  assert.equal(exportClosed, 0, 'IME composing Escape must not close ExportModal');

  // Real Escape closes ExportModal cleanly (and does not trigger stale overlay)
  let prevented = false;
  let stopped = false;
  for (const l of [...listeners]) {
    l.fn({
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
      isComposing: false,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    });
  }
  assert.equal(exportClosed, 1, 'Escape must close ExportModal once');
  assert.equal(staleClosed, 0, 'Detached overlay must not receive Escape');
  assert.equal(prevented, true);
  assert.equal(stopped, true);

  while (cleanups.length) cleanups.pop()();
});

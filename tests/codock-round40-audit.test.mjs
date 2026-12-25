import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

describe('Codock Round 40 deep audit regressions (CDK-R40-01..10)', () => {
  it('CDK-R40-01: main.ts enforces preview CSP, removes mainWindow will-redirect shell.openExternal, checks senderFrame origin, validates project payloads, and blocks backslash-authority URLs', () => {
    const { isSafeExternalHttpUrl } = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');

    // Backslash authority / empty-userinfo bypasses must be rejected
    assert.equal(isSafeExternalHttpUrl('https:\\\\@evil.com/path'), false);
    assert.equal(isSafeExternalHttpUrl('https://@evil.com/path'), false);
    assert.equal(isSafeExternalHttpUrl('https://evil.com\\@good.com'), false);
    assert.equal(isSafeExternalHttpUrl('https://example.com/ok?a=1'), true);

    // Preview CSP & meta injection
    assert.match(mainSrc, /const PREVIEW_CSP\s*=/);
    assert.match(mainSrc, /function injectPreviewCspMeta\(/);
    assert.match(mainSrc, /previewSession\.webRequest\.onHeadersReceived/);

    // mainWindow will-redirect must NOT automatically invoke shell.openExternal
    const willRedirectIdx = mainSrc.indexOf("mainWindow.webContents.on('will-redirect'");
    assert.ok(willRedirectIdx > -1);
    const willRedirectSlice = mainSrc.slice(willRedirectIdx, willRedirectIdx + 300);
    assert.doesNotMatch(willRedirectSlice, /shell\.openExternal/);

    // Origin check in requireMainSender & window-controls, plus project payload guard
    assert.match(mainSrc, /isAppUrl\(frameUrl\)/);
    assert.match(mainSrc, /function assertValidProjectPayload\(/);
  });

  it('CDK-R40-02: electronExporter runs post-extraction symlink realpathSync verification and coalesces runtime downloads safely with ref-counted AbortController', () => {
    const exporterSrc = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');
    assert.match(exporterSrc, /const createdSymlinks: string\[\] = \[\];/);
    assert.match(exporterSrc, /for \(const linkPath of createdSymlinks\)/);
    assert.match(exporterSrc, /record\.fetchFn !== downloadOpts\?\.fetchFn/);
    assert.match(exporterSrc, /record\.waiters/);
    assert.match(exporterSrc, /const abortedUnderlying = detachWaiter\(true\)/);
  });

  it('CDK-R40-03: electronExporter hardens CSP meta insertion, abort-raced SHASUMS fetch, Zip64 bounds, standalone KV cap & safePath root check; flutterBdmExporter uses O_NOFOLLOW and preserves BUNDLE_TOO_LARGE', () => {
    const exporterSrc = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');
    const flutterSrc = fs.readFileSync(path.join(ROOT, 'electron/exporters/flutterBdmExporter.ts'), 'utf8');

    assert.match(exporterSrc, /const injectStandaloneCspMeta = /);
    assert.match(exporterSrc, /createAbortRacePromise/);
    assert.match(exporterSrc, /Number\.MAX_SAFE_INTEGER/);
    assert.match(exporterSrc, /MAX_KV_BYTES/);
    assert.match(exporterSrc, /path\.relative\(ROOT, r\) === ''/);

    assert.match(flutterSrc, /O_NOFOLLOW/);
    assert.match(flutterSrc, /fs\.fstatSync\(fd(?:,\s*\{\s*bigint:\s*true\s*\})?\)/);
    assert.match(flutterSrc, /errCode === 'BUNDLE_TOO_LARGE'/);
  });

  it('CDK-R40-04: mcpServer captures runSeq & exportAbortController at enqueue time, uses O_NOFOLLOW in readRegularFileUtf8, guards HTTP response state; antigravityBridge resumes streams on teardown', () => {
    const mcpSrc = fs.readFileSync(path.join(ROOT, 'electron/mcp/mcpServer.ts'), 'utf8');
    const cliSrc = fs.readFileSync(path.join(ROOT, 'electron/cli/antigravityBridge.ts'), 'utf8');

    assert.match(mcpSrc, /const runSeq = (?:authSeq \?\? )?this\.startSeq;/);
    assert.match(mcpSrc, /const controller = this\.exportAbortController;/);
    assert.match(mcpSrc, /runSeq !== this\.startSeq/);
    assert.match(mcpSrc, /O_NOFOLLOW/);
    assert.match(mcpSrc, /!res\.headersSent && !res\.writableEnded && !res\.destroyed/);

    assert.match(cliSrc, /child\.stdout\?\.resume\(\)/);
    assert.match(cliSrc, /child\.stderr\?\.resume\(\)/);
  });

  it('CDK-R40-05: flutter-logic-codegen bounds nested switch recursion depth without double-counting expressions', () => {
    const { compileTsToFlutterDart } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js')
    );

    // Normal nested expression (~25 levels) should succeed (would have hit limit if double-counted)
    let expr = '1';
    for (let i = 0; i < 25; i++) expr = `(${expr} + 1)`;
    const okRes = compileTsToFlutterDart(`const x = ${expr};`);
    assert.ok(okRes && typeof okRes === 'object');

    // Deeply nested switch statements (> 150 levels) must not crash with RangeError
    let deepSwitch = 'let x = 0;\n';
    for (let i = 0; i < 150; i++) deepSwitch += 'switch (x) { default:\n';
    deepSwitch += 'x = 1;\n';
    for (let i = 0; i < 150; i++) deepSwitch += '}\n';
    assert.throws(() => compileTsToFlutterDart(deepSwitch), /중첩 깊이|128/);
  });

  it('CDK-R40-06: isSafeAssetDataUri blocks active SVG elements & entity-obfuscated payloads, and resolveAssetSrc blocks case-insensitive unsafe schemes', () => {
    const { isSafeAssetDataUri, resolveAssetSrc } = require(
      path.join(ROOT, 'dist-electron/sdk/asset-utils.js')
    );

    // Active SVG tags must be blocked
    const animateSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" to="javascript:alert(1)"/></svg>').toString('base64');
    const useSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.com/x.svg#a"/></svg>').toString('base64');
    const entityScriptSvg = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg><&#x73;cript>alert(1)</&#x73;cript></svg>');
    assert.equal(isSafeAssetDataUri(animateSvg), false);
    assert.equal(isSafeAssetDataUri(useSvg), false);
    assert.equal(isSafeAssetDataUri(entityScriptSvg), false);

    // Safe static SVG remains allowed
    const safeSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#4f46e5"/></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(safeSvg), true);

    // resolveAssetSrc case-insensitive data: / javascript: blocking
    assert.equal(resolveAssetSrc('DATA:text/html,<script>alert(1)</script>', []), '');
    assert.equal(resolveAssetSrc('JavaScript:alert(1)', []), '');
    assert.equal(resolveAssetSrc('VbScript:msgbox(1)', []), '');
    assert.equal(resolveAssetSrc(safeSvg, []), safeSvg);
  });

  it('CDK-R40-07: bdm-manifest closes template-literal/ES-import/destructuring privileged API bypasses & validates developer.url; dual-runtime-guard catches optional-chaining/bracket/&&-weakened bypasses', () => {
    const {
      inferPermissionsFromCode,
      detectPrivilegedApis,
      validateBdmManifest,
    } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const { analyzeDualRuntimeCompliance } = require(
      path.join(ROOT, 'dist-electron/sdk/dual-runtime-guard.js')
    );

    // Privileged API syntactic bypasses
    assert.ok(inferPermissionsFromCode('codock[`node`].readFile("a")').includes('fs'));
    assert.ok(inferPermissionsFromCode('const { node } = codock; node.readFile("a")').includes('fs'));
    assert.ok(inferPermissionsFromCode('window["codock"]["node"].readFile("a")').includes('fs'));
    assert.ok(inferPermissionsFromCode('import fs from "node:fs";').includes('fs'));
    assert.ok(inferPermissionsFromCode('codock?.cloud?.get("k")').includes('cloud-core'));
    assert.ok(inferPermissionsFromCode('codock["tbp"]["send"]("x")').includes('ipc'));
    assert.ok(detectPrivilegedApis('codock [`node`].exec("ls")').length > 0);
    assert.ok(detectPrivilegedApis('const { node } = codock; node.exec("ls")').length > 0);

    // manifest.developer.url validation
    const devErrors = validateBdmManifest({
      id: 'demo-app',
      name: 'Demo',
      version: '1.0.0',
      kind: 'web',
      format: 'web',
      tier: 'third',
      entry: 'index.html',
      permissions: ['toast'],
      developer: { name: 'Dev', url: 'javascript:alert(1)' },
    });
    assert.ok(Array.isArray(devErrors) && devErrors.some((e) => /developer\.url/i.test(e)));

    // dual-runtime-guard optional chaining, bracket notation, and &&-weakened ternary
    const optChain = analyzeDualRuntimeCompliance('codock?.neis?.getMeal({});');
    assert.equal(optChain.compliant, false);
    const bracketHost = analyzeDualRuntimeCompliance('codock["school"]["getProfile"]();');
    assert.equal(bracketHost.compliant, false);
    const weakenedTernary = analyzeDualRuntimeCompliance(
      'const x = (codock.env.isBdm && ready) ? codock.neis.getMeal({}) : codock.neis.getMeal({});'
    );
    assert.equal(weakenedTernary.compliant, false);
  });

  it('CDK-R40-08: project-resilience strips nested prototype keys & flags invalid schemaVersion; conversion-rules fails closed on unknown kind; codock-cli rejects valueless --out/--platforms; web-bdm-browser strips %', () => {
    const { migrateAndSanitizeProject } = require(
      path.join(ROOT, 'dist-electron/sdk/project-resilience.js')
    );
    const { canExportTarget, canConvertProjectKind } = require(
      path.join(ROOT, 'dist-electron/sdk/conversion-rules.js')
    );
    const { buildStorePrCommand } = require(
      path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js')
    );

    const fallback = {
      schemaVersion: 2,
      meta: { id: 'demo', name: 'Demo', version: '1.0.0', projectKind: 'bodock-web' },
      uiJson: '{"ROOT":{"type":{"resolvedName":"PageContainer"},"nodes":[]}}',
      blocksXml: '<xml/>',
      tsCode: '',
      assets: [],
    };
    const malicious = JSON.parse(
      '{"schemaVersion":999,"meta":{"id":"demo","name":"Demo","version":"1.0.0"},"uiJson":"{}","blocksXml":"<xml/>","tsCode":"","__proto__":{"polluted":true},"nested":{"constructor":{"x":1}},"assets":[{"id":"a1","name":"x.png","kind":"image","mimeType":"image/png","dataUri":"data:image/png;base64,AAAA","sizeBytes":3,"__proto__":{"evil":1}}]}'
    );
    const res = migrateAndSanitizeProject(malicious, fallback);
    assert.ok(res.repairedFields.includes('schemaVersion'));
    assert.equal(({}).polluted, undefined);

    // Fail-closed on unknown projectKind (while undefined stays allowed for legacy)
    assert.equal(canExportTarget('unknown-kind', 'web-bdm').allowed, false);
    assert.equal(canExportTarget(undefined, 'web-bdm').allowed, true);
    assert.equal(canConvertProjectKind('unknown-kind', 'bodock-web').allowed, false);

    // buildStorePrCommand strips Windows % env-var expansion char
    const cmd = buildStorePrCommand({ id: 'demo-app', name: 'App %USERPROFILE%', version: '1.0.0', kind: 'web' });
    assert.doesNotMatch(cmd, /%USERPROFILE%/);

    // codock-cli rejects valueless --out / --platforms
    const cliPath = path.join(ROOT, 'sdk/codock-cli.mjs');
    const outRes = spawnSync(process.execPath, [cliPath, 'pack-web-bdm', '.', '--out'], { encoding: 'utf8' });
    assert.notEqual(outRes.status, 0);
    const platRes = spawnSync(process.execPath, [cliPath, 'pack-electron', '.', '--platforms'], { encoding: 'utf8' });
    assert.notEqual(platRes.status, 0);
  });

  it('CDK-R40-09: ir-core validates data:image/svg+xml through isSafeAssetDataUri in safeHtmlImageSrc and formatBgImageCss', () => {
    const { renderNodeToHtml, formatBgImageCss } = require(
      path.join(ROOT, 'dist-electron/sdk/ir-core.js')
    );

    const maliciousSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const safeSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>').toString('base64');

    assert.equal(formatBgImageCss(maliciousSvg), '');
    assert.ok(formatBgImageCss(safeSvg).includes('url('));

    const nodes = {
      ROOT: {
        type: { resolvedName: 'CodockImage' },
        props: { src: maliciousSvg, alt: 'bad' },
        nodes: [],
      },
    };
    const html = renderNodeToHtml(nodes, 'ROOT');
    assert.ok(!html.includes(maliciousSvg), 'malicious SVG data URI must be replaced with safe placeholder');
    assert.match(html, /Codock%20Image/);
  });

  it('CDK-R40-10: App.tsx resets Drive state on project switch, forwards projectId to CraftCanvas, keys PreviewPane on projectSessionId, and googleDriveSync guards OAuth shouldPersist & unparseable modifiedTime', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const canvasSrc = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
    const driveSrc = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');

    assert.match(appSrc, /const resetDriveStateOnProjectSwitch = useCallback\(/);
    assert.match(appSrc, /<PreviewPane\s+key=\{projectSessionId\}/);
    assert.match(appSrc, /projectId=\{project\.meta\.id\}/);
    assert.match(appSrc, /shouldPersist:\s*\(\)\s*=>/);
    assert.match(canvasSrc, /projectId\?:\s*string/);

    assert.match(driveSrc, /shouldPersist\?:\s*\(\)\s*=>\s*boolean/);
    assert.match(driveSrc, /!Number\.isFinite\(remoteMs\) \|\| !Number\.isFinite\(expectedMs\)/);
  });

  it('CDK-R37-03 preservation & public .flutter.BDM fixture SHA-256 integrity', () => {
    const driveSrc = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
    assert.match(
      driveSrc,
      /console\.warn\('\[googleDriveSync\] OAuth broker did not echo state; allowing login during transition'\)/
    );

    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createDirLink(targetPath, linkPath) {
  fs.symlinkSync(targetPath, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

function httpRequest({ port, method = 'POST', reqPath = '/mcp', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: reqPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe('Codock Round 36 deep audit regressions', () => {
  it('CDK-R36-01: electronExporter blocks git+https/git+ssh/git+file and all unsafe npm version schemes', () => {
    const { isSafeNpmDepEntry, parseNpmDependencies } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js')
    );

    const unsafeSpecs = [
      'git+https://evil.example/pkg.git',
      'git+ssh://git@github.com/org/repo.git',
      'git+file:///tmp/evil-pkg',
      'git+http://evil.example/pkg.git',
      'git+git://evil.example/pkg.git',
      'GIT+HTTPS://evil.example/pkg.git',
      'github:org/repo',
      'gitlab:org/repo',
      'bitbucket:org/repo',
      'gist:abcdef123456',
      'workspace:*',
      'portal:./local',
      'patch:lodash@npm:4.17.21#./p',
      'exec:./gen.js',
      'catalog:default',
      'npm:evil-pkg@1.0.0',
      'jsr:@std/fs',
      'file:../local',
      'link:../local',
      'http://evil.example/pkg.tgz',
      'https://evil.example/pkg.tgz',
      'ftp://evil.example/pkg.tgz',
      'ssh://git@evil.example/pkg.git',
      'owner/repo',
      'owner/repo#main',
      './local-pkg',
      '../local-pkg',
      '/abs/path',
      'C:\\local\\pkg',
      '1.0.0\nmalicious',
    ];

    for (const spec of unsafeSpecs) {
      assert.equal(isSafeNpmDepEntry('lodash', spec), false, `must reject unsafe npm spec: ${spec}`);
    }

    const safeSpecs = [
      '4.17.21',
      '^4.17.21',
      '~1.2.3',
      '>=1.0.0',
      '1.2.3-beta.1',
      '1.2.3+build.42',
      '1.x',
      '*',
      'latest',
      'next',
      'canary',
    ];
    for (const spec of safeSpecs) {
      assert.equal(isSafeNpmDepEntry('lodash', spec), true, `must accept valid npm spec: ${spec}`);
    }

    const parsed = parseNpmDependencies(
      [
        '// @codock-npm: good-pkg@^1.2.3',
        '// @codock-npm: evil-git@git+https://evil.example/x.git',
        '// @codock-npm: evil-gh@github:org/repo',
        '// @codock-npm: evil-ws@workspace:*',
      ].join('\n'),
      {
        'explicit-ok': '~2.0.0',
        'explicit-bad': 'git+ssh://git@github.com/a/b.git',
        __proto__: '1.0.0',
      }
    );
    assert.deepEqual(parsed, { 'explicit-ok': '~2.0.0', 'good-pkg': '^1.2.3' });
  });

  it('CDK-R36-02: ExportCancelRegistry.cancel isolates throwing abort listeners and cleans up map first', () => {
    const { ExportCancelRegistry } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportCancelRegistry.js')
    );

    const reg = new ExportCancelRegistry();
    const first = reg.register('throw-cancel');
    let reentrant = null;
    const origAbort = first.controller.abort.bind(first.controller);
    first.controller.abort = () => {
      reentrant = reg.register('throw-cancel');
      origAbort();
      throw new Error('abort boom');
    };

    assert.doesNotThrow(() => {
      assert.equal(reg.cancel('throw-cancel'), true);
    });
    assert.equal(first.signal.aborted, true);
    assert.ok(reentrant && reentrant.signal.aborted === false);
    assert.equal(reg.has('throw-cancel'), true);
    assert.equal(reg.cancel('throw-cancel'), true);
    assert.equal(reentrant.signal.aborted, true);
    assert.equal(reg.size, 0);
    assert.equal(reg.cancel('throw-cancel'), false);
  });

  it('CDK-R36-03: isSafeAssetDataUri enforces RFC 2397 standard base64 (rejecting base64url) and resolveAssetSrc gates direct data: URIs', () => {
    const { isSafeAssetDataUri, estimateDataUriBytes, resolveAssetSrc } = require(
      path.join(ROOT, 'dist-electron/sdk/asset-utils.js')
    );

    assert.equal(isSafeAssetDataUri('data:image/png;base64,ab+cd/ef=='), true);
    assert.equal(isSafeAssetDataUri('data:image/png;BASE64,iVBORw0KGgo='), true);
    assert.equal(isSafeAssetDataUri('data:image/png;base64,ab-cd_ef=='), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml;base64,PHN2Zy0_'), false);

    assert.equal(
      estimateDataUriBytes('data:image/png;BASE64,AAAA'),
      estimateDataUriBytes('data:image/png;base64,AAAA')
    );

    assert.equal(resolveAssetSrc('data:text/html,<script>alert(1)</script>', []), '');
    assert.equal(
      resolveAssetSrc('data:image/png;base64,iVBORw0KGgo=', []),
      'data:image/png;base64,iVBORw0KGgo='
    );
  });

  it('CDK-R36-04: bdm-manifest validates optional-when-omitted strict-HTTPS url across all tiers and rejects C0/empty-userinfo/format mismatch', () => {
    const { validateBdmManifest, validateForStorePr } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js')
    );

    const baseSecond = {
      id: 'sample-flutter',
      name: 'Sample Flutter',
      version: '1.0.0',
      tier: 'second',
      kind: 'flutter',
      entry: 'module.evc',
    };
    const baseThird = {
      id: 'sample-web',
      name: 'Sample Web',
      version: '1.0.0',
      tier: 'third',
      kind: 'web',
      entry: 'index.html',
    };

    assert.equal(validateForStorePr(baseSecond).valid, true);
    assert.equal(validateForStorePr(baseThird).valid, true);
    assert.equal(validateForStorePr({ ...baseSecond, url: 'https://example.com/app' }).valid, true);
    assert.equal(validateForStorePr({ ...baseSecond, url: 'javascript:alert(1)' }).valid, false);
    assert.equal(validateForStorePr({ ...baseThird, url: 'http://example.com/app' }).valid, false);
    assert.equal(validateForStorePr({ ...baseThird, url: '' }).valid, false);
    assert.equal(validateForStorePr({ ...baseThird, url: '   ' }).valid, false);
    assert.equal(validateForStorePr({ ...baseThird, url: 'https://@example.com/' }).valid, false);
    assert.equal(validateForStorePr({ ...baseThird, url: 'https://example.com/\x01bad' }).valid, false);

    assert.ok(validateBdmManifest({ ...baseThird, url: 'javascript:alert(1)' }).length > 0);
    assert.ok(validateBdmManifest({ ...baseThird, format: 'flutter.BDM' }).length > 0);
  });

  it('CDK-R36-05: electronExporter verifies archive SHA-256, caps streaming ZIP inflate, uses backup-rollback swap + verbatimSymlinks, and hardens safePath', async () => {
    const {
      computeFileSha256,
      parseElectronShasums256,
      verifyRuntimeArchiveSha256,
      extractZipFileToDir,
    } = require(path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js'));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r36-exp-'));
    try {
      const sampleFile = path.join(tmpDir, 'sample.zip');
      fs.writeFileSync(sampleFile, Buffer.from('codock-sha256-payload'));
      const actualHash = await computeFileSha256(sampleFile);
      assert.equal(
        parseElectronShasums256(`${actualHash} *electron-v35.2.0-linux-x64.zip\n`, 'electron-v35.2.0-linux-x64.zip'),
        actualHash
      );
      await verifyRuntimeArchiveSha256(sampleFile, actualHash);
      await assert.rejects(
        () => verifyRuntimeArchiveSha256(sampleFile, '0'.repeat(64)),
        (err) => err?.code === 'RUNTIME_DOWNLOAD_FAILED'
      );

      // Build a deflated ZIP that inflates beyond a small test limit (64KB payload vs 4KB cap)
      const zip = new JSZip();
      zip.file('big.bin', Buffer.alloc(64 * 1024, 0x41));
      const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const bombZip = path.join(tmpDir, 'bomb.zip');
      fs.writeFileSync(bombZip, zipBuf);
      const staging = path.join(tmpDir, 'staging');
      await assert.rejects(
        () =>
          extractZipFileToDir(bombZip, staging, {
            overallDeadline: Date.now() + 10_000,
            overallTimeoutMs: 10_000,
            maxEntryBytes: 4096,
            maxTotalBytes: 8192,
          }),
        (err) => err?.code === 'RUNTIME_DOWNLOAD_FAILED'
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const src = readTextLf('electron/exporters/electronExporter.ts');
    assert.ok(src.includes('verbatimSymlinks: true'));
    assert.ok(src.includes('movedExistingToBackup'));
    assert.ok(src.includes('fs.realpathSync(probe)'));
    assert.ok(src.includes('if (st.size > MAX_NODE_FILE_BYTES)') || src.includes('readRegularUtf8Bounded(f, MAX_NODE_FILE_BYTES'));
  });

  it('CDK-R36-06: process tree termination, Windows %VAR% defense, TRY_CF_REGEX boundary, and AntigravityPanel cleanup', async () => {
    const { quoteWindowsCmdArg, terminateProcessTree } = require(
      path.join(ROOT, 'dist-electron/electron/securityGuards.js')
    );
    const { extractValidTryCloudflareUrl } = require(
      path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js')
    );

    assert.throws(() => quoteWindowsCmdArg('C:\\tmp\\%COMSPEC%\\tool.cmd'));
    assert.throws(() => quoteWindowsCmdArg('%PATH%'));
    assert.equal(quoteWindowsCmdArg('C:\\Program Files (x86)\\App\\tool.cmd'), '"C:\\Program Files (x86)\\App\\tool.cmd"');

    assert.equal(
      extractValidTryCloudflareUrl('|  https://abc-123.trycloudflare.com  |\n'),
      'https://abc-123.trycloudflare.com'
    );
    assert.equal(extractValidTryCloudflareUrl('https://foo.trycloudflare.com.evil.com\n'), null);
    assert.equal(extractValidTryCloudflareUrl('https://foo.trycloudflare.com-evil.net\n'), null);
    assert.equal(extractValidTryCloudflareUrl('https://-.trycloudflare.com\n'), null);
    assert.equal(extractValidTryCloudflareUrl('https://foo.trycloudflare.com:8443\n'), null);
    assert.equal(extractValidTryCloudflareUrl('https://foo.trycloudflare.com'), null);

    // Live POSIX SIGKILL escalation check on a process ignoring SIGTERM
    if (process.platform !== 'win32') {
      const child = spawn(
        process.execPath,
        ['-e', 'process.on("SIGTERM", () => {}); console.log("READY"); setTimeout(() => {}, 30000);'],
        { stdio: ['ignore', 'pipe', 'ignore'], detached: true }
      );
      await new Promise((resolve) => {
        child.stdout.on('data', (chunk) => {
          if (String(chunk).includes('READY')) resolve();
        });
      });
      const exited = new Promise((resolve) => child.once('exit', (code, sig) => resolve({ code, sig })));
      terminateProcessTree(child, 100);
      const res = await exited;
      assert.equal(res.sig, 'SIGKILL');
    }

    const panelSrc = readTextLf('src/panels/AntigravityPanel.tsx');
    assert.ok(panelSrc.includes('MAX_TERMINAL_CHARS'));
    assert.ok(panelSrc.includes('window.codockElectron?.cli?.kill(activeId)'));
  });

  it('CDK-R36-07: mcpServer enforces Host, Origin, Content-Type, jsonrpc 2.0, and corrupt quarantine cap', async () => {
    const {
      CodockMcpServer,
      isAllowedHostHeader,
      loadProjectFromDir,
      MAX_CORRUPT_QUARANTINE_FILES,
    } = require(path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'));

    assert.equal(isAllowedHostHeader('127.0.0.1:47821'), true);
    assert.equal(isAllowedHostHeader('localhost:47821'), true);
    assert.equal(isAllowedHostHeader('[::1]:47821'), true);
    assert.equal(isAllowedHostHeader('evil.example:47821'), false);
    assert.equal(isAllowedHostHeader('abc-123.trycloudflare.com', 'https://abc-123.trycloudflare.com'), true);
    assert.equal(isAllowedHostHeader('other.trycloudflare.com', 'https://abc-123.trycloudflare.com'), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r36-mcp-'));
    const srv = new CodockMcpServer();
    try {
      // Quarantine cap test
      for (let i = 0; i < MAX_CORRUPT_QUARANTINE_FILES + 5; i++) {
        const f = path.join(tmpDir, `codock.project.json.corrupt.${1700000000000 + i}`);
        fs.writeFileSync(f, '{corrupt', 'utf8');
      }
      fs.writeFileSync(path.join(tmpDir, 'codock.project.json'), '{not-valid-json', 'utf8');
      loadProjectFromDir(tmpDir);
      const remaining = fs.readdirSync(tmpDir).filter((n) => n.startsWith('codock.project.json.corrupt.'));
      assert.equal(remaining.length, MAX_CORRUPT_QUARANTINE_FILES);

      // HTTP strict validation tests
      const st = await srv.start(tmpDir, false, 0);
      assert.equal(st.running, true);
      const port = new URL(st.localUrl).port;
      const auth = { Authorization: `Bearer ${st.token}` };

      const badHost = await httpRequest({
        port,
        headers: { ...auth, Host: 'evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      assert.equal(badHost.status, 403);

      const badOrigin = await httpRequest({
        port,
        headers: { ...auth, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      assert.equal(badOrigin.status, 403);

      const badCt = await httpRequest({
        port,
        headers: { ...auth, 'Content-Type': 'text/plain' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      assert.equal(badCt.status, 415);

      const badRpcVer = await httpRequest({
        port,
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '1.0', id: 7, method: 'initialize' }),
      });
      assert.equal(badRpcVer.status, 400);
      assert.equal(JSON.parse(badRpcVer.body).error.code, -32600);

      const validReq = await httpRequest({
        port,
        headers: { ...auth, 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'initialize' }),
      });
      assert.equal(validReq.status, 200);
    } finally {
      await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R36-08: signing config and updater validate owner/repo/SHA1/names and enforce HTTPS timestamp server', () => {
    const signing = require(path.join(ROOT, 'scripts/electron-signing-config.cjs'));
    const updater = require(path.join(ROOT, 'dist-electron/electron/updater.js'));

    assert.equal(signing.DEFAULT_WIN_TIMESTAMP_SERVER, 'https://timestamp.digicert.com');

    const badTs = signing.resolveSigningAndUpdateState({
      WIN_TIMESTAMP_SERVER: 'http://timestamp.sectigo.com',
    });
    assert.equal(badTs.win.timestampServer, 'https://timestamp.digicert.com');
    assert.ok(badTs.warnings.some((w) => w.includes('https://')));

    const badGh = signing.resolveSigningAndUpdateState({
      CODOCK_AUTO_UPDATE_PROVIDER: 'github',
      CODOCK_UPDATE_GITHUB_OWNER: '../evil',
      CODOCK_UPDATE_GITHUB_REPO: 'Codock',
    });
    assert.equal(badGh.updater.publishConfig, null);

    const goodSha = signing.resolveSigningAndUpdateState({
      WIN_CERTIFICATE_SHA1: 'aa:bb:cc:dd:ee:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee',
    });
    assert.equal(goodSha.win.signingEnabled, true);
    assert.equal(goodSha.win.certificateSha1, 'AABBCCDDEE00112233445566778899AABBCCDDEE');

    const badSha = signing.resolveSigningAndUpdateState({
      WIN_CERTIFICATE_SHA1: 'not-a-sha1',
      CSC_NAME: 'Bad\nName$(whoami)',
      WIN_PUBLISHER_NAME: 'Bad;Publisher',
    });
    assert.equal(badSha.win.signingEnabled, false);
    assert.equal(badSha.mac.signingEnabled, false);
    assert.equal(badSha.win.publisherName, undefined);

    const updCfg = updater.resolveUpdaterConfig(
      {
        CODOCK_ENABLE_AUTO_UPDATE: '1',
        CODOCK_AUTO_UPDATE_URL: 'https://@updates.example.com/feed',
        CODOCK_AUTO_UPDATE_CHANNEL: '-beta',
      },
      true
    );
    assert.equal(updCfg.feedUrl, null);
    assert.equal(updCfg.channel, 'latest');
  });

  it('CDK-R36-09 & CDK-R36-10: main.ts previewWindow isolation/isQuitting guards and App.tsx migrate order', () => {
    const mainSrc = readTextLf('electron/main.ts');
    assert.ok(mainSrc.includes("partition: 'codock-preview-isolated'"));
    assert.ok(!mainSrc.includes("partition: 'persist:codock-preview"));
    assert.ok(mainSrc.includes("previewWindow.webContents.on('will-redirect'"));
    assert.ok(mainSrc.includes("previewWindow.webContents.on('will-frame-navigate'"));
    assert.ok(mainSrc.includes("assertNotQuitting('export:webBdm')"));
    assert.ok(mainSrc.includes("assertNotQuitting('mcp:start')"));
    assert.ok(mainSrc.includes("assertNotQuitting('cli:start')"));

    const appSrc = readTextLf('src/App.tsx');
    const fnStart = appSrc.indexOf('const handleMigrateDraftToDrive = useCallback');
    const fnEnd = appSrc.indexOf('}, [handleSyncToDrive, project]);', fnStart);
    const body = appSrc.slice(fnStart, fnEnd);
    const sanitizeIdx = body.indexOf('migrateAndSanitizeProject');
    const syncIdx = body.indexOf('await handleSyncToDrive(draftToSync)');
    const flagIdx = body.indexOf('DRAFT_MIGRATED_KEY');
    assert.ok(sanitizeIdx > -1 && syncIdx > sanitizeIdx && flagIdx > syncIdx);
    assert.ok(body.includes('if (!synced) return;'));
  });

  it('CDK-R36-11: cross-platform directory junction/symlink escape defense works without platform skip', () => {
    const guards = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));
    const { resolveCollisionSafePath } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js')
    );

    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r36-junction-'));
    try {
      const allowed = path.join(tmpBase, 'allowed');
      const outside = path.join(tmpBase, 'outside');
      fs.mkdirSync(allowed, { recursive: true });
      fs.mkdirSync(outside, { recursive: true });

      const junc = path.join(allowed, 'escape-junction');
      createDirLink(outside, junc);
      assert.equal(guards.isPathWithinAllowedRoots(path.join(junc, 'nested.txt'), [allowed]), false);

      const danglingTarget = path.join(tmpBase, 'nonexistent-target');
      const collisionLink = path.join(allowed, 'demo.web.BDM');
      createDirLink(danglingTarget, collisionLink);
      const res = resolveCollisionSafePath(allowed, 'demo', '.web.BDM', { avoidCollision: true });
      assert.equal(res.renamed, true);
      assert.ok(res.filePath.endsWith('demo-2.web.BDM'));
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('CDK-R36-12: ir-core bounds DAG/deep trees, codock-sdk blocks tab scheme & prototype capabilities, dual-runtime-guard masks regex literals', () => {
    const { renderNodeToHtml, renderNodeToDart } = require(
      path.join(ROOT, 'dist-electron/sdk/ir-core.js')
    );
    const { canHostFeature } = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk.js'));
    const { analyzeDualRuntimeCompliance } = require(
      path.join(ROOT, 'dist-electron/sdk/dual-runtime-guard.js')
    );

    // Deep chain (6000 nodes) must not throw stack overflow
    const deep = {};
    for (let i = 0; i < 6000; i++) {
      deep[i === 0 ? 'ROOT' : `n${i}`] = {
        type: { resolvedName: 'ColumnBox' },
        props: {},
        nodes: [`n${i + 1}`],
      };
    }
    deep.n6000 = { type: { resolvedName: 'CodockText' }, props: { text: 'end' }, nodes: [] };
    assert.doesNotThrow(() => renderNodeToHtml(deep, 'ROOT'));
    assert.doesNotThrow(() => renderNodeToDart(deep, 'ROOT'));

    // Exponential diamond DAG must be capped by node budget
    const dag = { ROOT: { type: { resolvedName: 'ColumnBox' }, props: {}, nodes: ['n0', 'n0'] } };
    for (let i = 0; i < 24; i++) {
      const next = i === 23 ? 'leaf' : `n${i + 1}`;
      dag[`n${i}`] = { type: { resolvedName: 'ColumnBox' }, props: {}, nodes: [next, next] };
    }
    dag.leaf = { type: { resolvedName: 'CodockText' }, props: { text: 'x' }, nodes: [] };
    const html = renderNodeToHtml(dag, 'ROOT');
    assert.ok(html.length < 2_000_000);

    // Prototype capability lookup must return false
    assert.equal(canHostFeature({ hostMode: 'full', capabilities: {} }, 'toString'), false);
    assert.equal(canHostFeature({ hostMode: 'full', capabilities: {} }, 'constructor'), false);

    // Regex literal with quote must not hide unbranched host API call
    const compliance = analyzeDualRuntimeCompliance(
      'const re = /"/;\nawait codock.school.getProfile();\nconst end = /"/;'
    );
    assert.equal(compliance.compliant, false);
  });

  it('CDK-R36-13 & CDK-R36-14: flutter-logic-codegen switch/dedup, flutter-pubspec reserved packages, and CLI/ExportModal hardening', () => {
    const { compileTsToFlutterDart } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js')
    );
    const { sanitizeDartPackageName } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js')
    );

    const sw = compileTsToFlutterDart('switch (x) { case 1: let y = 2; break; default: break; }');
    assert.ok(sw.handlersDart.includes('dynamic y = 2;'));
    assert.ok(!sw.handlersDart.includes('let;'));

    const dup = compileTsToFlutterDart(
      'codock.ui.onClick("a_1", () => { codock.toast("1"); });\ncodock.ui.onClick("a", () => { codock.toast("2"); });'
    );
    const matches = dup.handlersDart.match(/void _onClick_[A-Za-z0-9_]+\(\)/g) || [];
    assert.equal(matches.length, 2);
    assert.equal(new Set(matches).size, 2);

    assert.equal(sanitizeDartPackageName('integration_test'), 'codock_integration_test');
    assert.equal(sanitizeDartPackageName('flutter_goldens'), 'codock_flutter_goldens');

    assert.match(readTextLf('electron/exporters/flutterBdmExporter.ts'), /fs\.lstatSync\(outEvc(?:,\s*\{\s*bigint:\s*true\s*\})?\)/);
    assert.ok(readTextLf('scripts/pack-self-bdm.mjs').includes('lstat.isSymbolicLink()'));
    assert.ok(readTextLf('sdk/codock-cli.mjs').includes('Refusing to overwrite symlink'));
    assert.ok(readTextLf('src/panels/ExportModal.tsx').includes('cmd = buildStorePrCommand(project.meta'));
  });

  it('preserves exact SHA-256 of published .flutter.BDM fixtures', () => {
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

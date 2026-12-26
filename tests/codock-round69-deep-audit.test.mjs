import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

const VALID_TOKEN = `cdk_${'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8'}`;
const VALID_TUNNEL = 'https://codock-demo-69.trycloudflare.com';

function httpRequest({ port, reqPath, method = 'GET', headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: reqPath, method, headers: { Host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

// ── CDK-R69-01: v0.9.8 version unification ──

describe('Codock Round 69 — v0.9.8, Flutter iOS target, CLI reverse tunnel, shell (CDK-R69-01..09)', () => {
  it('CDK-R69-01a: package.json, package-lock.json, and example SDK manifest are version-unified at 0.9.8', () => {
    const pkg = JSON.parse(readLf('package.json'));
    assert.equal(pkg.version, '0.9.8');
    const lock = JSON.parse(readLf('package-lock.json'));
    assert.equal(lock.version, '0.9.8');
    assert.equal(lock.packages[''].version, '0.9.8');
    const example = JSON.parse(readLf('examples/bodock-sdk/codock-sdk.json'));
    assert.equal(example.exportTarget.minCodockVersion, '0.9.8');
    assert.match(readLf('README.md'), /0\.9\.8/);
    assert.match(readLf('docs/codock_user_review_guide_2026-12-26.md'), /`0\.9\.8`/);
  });

  it('CDK-R69-01b: version-guard tests and review guide keep prior R68 baseline strings alongside the R69 baseline', () => {
    for (const rel of ['tests/p1a-ux-guards-onboarding.test.mjs', 'tests/p1b-assets-and-preview.test.mjs', 'tests/cdx11-signing-updater-scaffold.test.mjs']) {
      const src = readLf(rel);
      assert.match(src, /assert\.equal\(pkg\.version, '0\.9\.8'\)/, `${rel} must guard 0.9.8`);
      assert.doesNotMatch(src, /assert\.equal\(pkg\.version, '0\.9\.7'\)/);
    }
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /c81faa0/);
    assert.match(guide, /PR #210/);
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /feat\/codock-round69-v098-ios-tunnel/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
  });

  it('CDK-R69-01c: build workflow keeps version example and cross-platform jobs untouched (workflow file not modified by R69)', () => {
    const yml = readLf('.github/workflows/build.yml');
    assert.match(yml, /e\.g\. v0\.9\.7/);
    assert.match(yml, /^  build-macos:/m);
    assert.match(yml, /^  build-desktop:/m);
  });

  // ── CDK-R69-02: Flutter iOS export target (web target excluded) ──

  it('CDK-R69-02a: build-flutter-local.mjs supports ios (not web), uses --no-codesign, and explains macOS + Xcode requirement', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    assert.match(src, /new Set\(\['windows', 'macos', 'linux', 'apk', 'ios'\]\)/);
    assert.doesNotMatch(src, /new Set\(\['windows', 'macos', 'linux', 'apk', 'web'\]\)/);
    assert.match(src, /if \(opts\.target === 'ios'\) \{\s*\/\/ iOS는 macOS \+ Xcode가 필요하며[\s\S]{0,80}buildArgs\.push\('--no-codesign'\)/);
    assert.match(src, /target === 'ios' && platform !== 'darwin'\) \{\s*checks\.push\(\{ name: 'macOS \+ Xcode \(iOS 빌드는 macOS 전용\)', ok: false \}\)/);
    assert.match(src, /build-ios 잡/);
    assert.match(src, /CocoaPods/);
  });

  it('CDK-R69-02b: build-flutter-local CLI accepts --target ios --check-only on non-macOS and rejects the removed web target', () => {
    const scriptPath = path.join(ROOT, 'scripts/build-flutter-local.mjs');
    const iosRun = spawnSync(process.execPath, [scriptPath, '--target', 'ios', '--check-only'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(iosRun.status, 0, iosRun.stderr);
    if (process.platform !== 'darwin') {
      assert.match(iosRun.stdout, /iOS 빌드는 macOS \+ Xcode가 필요합니다/);
      assert.match(iosRun.stdout, /GitHub Actions/);
    }
    const webRun = spawnSync(process.execPath, [scriptPath, '--target', 'web', '--check-only'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(webRun.status, 1);
    assert.match(webRun.stderr, /지원하지 않는 타깃/);
  });

  it('CDK-R69-02c: exported zip workflow template adds a macos-latest build-ios job with --no-codesign and app-ios artifact', () => {
    const modal = readLf('src/panels/ExportModal.tsx');
    assert.match(modal, /\(Android · iOS · Windows · macOS\)/);
    assert.match(modal, /  build-ios:\n    runs-on: macos-latest/);
    assert.match(modal, /flutter create --platforms=ios \. && flutter pub get && flutter build ios --release --no-codesign/);
    assert.match(modal, /cd build\/ios\/iphoneos && zip -qry \.\.\/\.\.\/\.\.\/app-ios\.zip Runner\.app/);
    assert.match(modal, /with: \{ name: app-ios, path: app-ios\.zip \}/);
    assert.doesNotMatch(modal, /build-web:/);
    assert.doesNotMatch(modal, /--platforms=web/);
  });

  it('CDK-R69-02d: ExportModal shows a clear iOS requirement notice and build-local scripts/README document iOS', () => {
    const modal = readLf('src/panels/ExportModal.tsx');
    assert.match(modal, /data-testid="codock-export-flutter-ios-notice"/);
    assert.match(modal, /iOS 빌드는 macOS \+ Xcode가 필요합니다/);
    assert.match(modal, /Android\/iOS\/Windows\/macOS/);
    const shIdx = modal.indexOf('function buildLocalPosixSh(');
    const readmeIdx = modal.indexOf('function buildLocalReadmeMd(');
    const shSrc = modal.slice(shIdx, readmeIdx);
    assert.match(shSrc, /\[ "\$TARGET" = "ios" \] && \[ "\$OS_NAME" != "Darwin" \]/);
    assert.match(shSrc, /flutter build ios --release --no-codesign/);
    assert.match(shSrc, /command -v pod/);
    const readmeSrc = modal.slice(readmeIdx, modal.indexOf('export const ExportModal'));
    assert.match(readmeSrc, /\.\/build-local\.sh ios/);
    assert.match(readmeSrc, /app-ios/);
    assert.match(readmeSrc, /build-ios/);
    const ps1Idx = modal.indexOf('function buildLocalWindowsPs1(');
    const ps1Src = modal.slice(ps1Idx, shIdx);
    assert.match(ps1Src, /iOS 빌드는 macOS \+ Xcode가 필요합니다/);
  });

  it('CDK-R69-02e: docs/FLUTTER_LOCAL_BUILD.md documents the iOS local/CI flow and app-ios artifact', () => {
    const doc = readLf('docs/FLUTTER_LOCAL_BUILD.md');
    assert.match(doc, /iOS 빌드 \(`ios`\)/);
    assert.match(doc, /Xcode 앱/);
    assert.match(doc, /brew install cocoapods/);
    assert.match(doc, /--no-codesign/);
    assert.match(doc, /app-ios/);
    assert.match(doc, /build-ios/);
    assert.match(doc, /Flutter \*\*web 타깃은 내보내기 템플릿에서 제외\*\*/);
  });

  // ── CDK-R69-03: CLI reverse tunnel + codock.753210.xyz shell ──

  it('CDK-R69-03a: validateTunnelQueryParam accepts only a canonical single-label https://*.trycloudflare.com origin', () => {
    const { validateTunnelQueryParam } = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    assert.deepEqual(validateTunnelQueryParam(VALID_TUNNEL), { ok: true, url: VALID_TUNNEL });
    assert.equal(validateTunnelQueryParam('https://a-b-c.trycloudflare.com').ok, true);
    const bads = [
      '',
      null,
      undefined,
      'http://demo.trycloudflare.com',
      'https://evil.example.com',
      'https://a.b.trycloudflare.com',
      'https://demo.trycloudflare.com.evil.com',
      'https://user:pass@demo.trycloudflare.com',
      'https://demo.trycloudflare.com:8443',
      'https://demo.trycloudflare.com/path',
      'https://demo.trycloudflare.com?x=1',
      'https://demo.trycloudflare.com#frag',
      'https://DEMO.trycloudflare.com',
      'https://demo.trycloudflare.com/',
      'https://demo.trycloudflare.com\r\nX: 1',
      `https://${'a'.repeat(64)}.trycloudflare.com`,
      'https://demo-.trycloudflare.com',
      'https://-demo.trycloudflare.com',
      'javascript:alert(1)',
      `https://demo.trycloudflare.com/${'x'.repeat(600)}`,
    ];
    for (const bad of bads) {
      const res = validateTunnelQueryParam(bad);
      assert.equal(res.ok, false, `must reject ${JSON.stringify(bad)}`);
      assert.equal(typeof res.error, 'string');
      assert.ok(res.error.length > 4);
    }
    // Surrounding whitespace is trimmed to the canonical origin.
    assert.deepEqual(validateTunnelQueryParam(' https://demo.trycloudflare.com '), { ok: true, url: 'https://demo.trycloudflare.com' });
  });

  it('CDK-R69-03b: CLI shell URL keeps the token in the fragment only and encodes the tunnel parameter', () => {
    const { buildTunnelShellUrl, buildTunnelIframeSrc, CODOCK_SHELL_ORIGIN } = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    assert.equal(CODOCK_SHELL_ORIGIN, 'https://codock.753210.xyz');
    const shellUrl = buildTunnelShellUrl(VALID_TUNNEL, VALID_TOKEN);
    assert.equal(shellUrl, `https://codock.753210.xyz/?tunnel=${encodeURIComponent(VALID_TUNNEL)}#token=${VALID_TOKEN}`);
    const parsed = new URL(shellUrl);
    assert.equal(parsed.searchParams.get('tunnel'), VALID_TUNNEL);
    assert.equal(parsed.searchParams.has('token'), false);
    assert.equal(parsed.search.includes(VALID_TOKEN), false);
    assert.equal(parsed.hash, `#token=${VALID_TOKEN}`);
    // exactly one occurrence of the token, and it is after '#'
    const firstTokenIdx = shellUrl.indexOf(VALID_TOKEN);
    assert.ok(firstTokenIdx > shellUrl.indexOf('#'));
    assert.equal(shellUrl.indexOf(VALID_TOKEN, firstTokenIdx + 1), -1);

    assert.equal(buildTunnelIframeSrc(VALID_TUNNEL, VALID_TOKEN), `${VALID_TUNNEL}/#token=${VALID_TOKEN}`);
    assert.throws(() => buildTunnelShellUrl('https://evil.example.com', VALID_TOKEN), /trycloudflare/);
    assert.throws(() => buildTunnelShellUrl(VALID_TUNNEL, 'cdk_short'), /세션 토큰/);
    assert.throws(() => buildTunnelIframeSrc(VALID_TUNNEL, 'not-a-token'), /세션 토큰/);
  });

  it('CDK-R69-03c: parseTunnelShellLocation handles valid links, missing token, query tokens, and invalid tunnels with clear errors', () => {
    const { parseTunnelShellLocation, isTunnelShellRequest, readTunnelSessionTokenFromHash } = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    const search = `?tunnel=${encodeURIComponent(VALID_TUNNEL)}`;
    const hash = `#token=${VALID_TOKEN}`;
    assert.equal(isTunnelShellRequest(''), false);
    assert.equal(isTunnelShellRequest('?foo=1'), false);
    assert.equal(isTunnelShellRequest(search), true);
    assert.deepEqual(parseTunnelShellLocation('?foo=1', ''), { active: false });

    const ok = parseTunnelShellLocation(search, hash);
    assert.equal(ok.active, true);
    assert.equal(ok.ok, true);
    assert.equal(ok.tunnelUrl, VALID_TUNNEL);
    assert.equal(ok.token, VALID_TOKEN);
    assert.equal(ok.iframeSrc, `${VALID_TUNNEL}/#token=${VALID_TOKEN}`);

    const queryToken = parseTunnelShellLocation(`${search}&token=${VALID_TOKEN}`, hash);
    assert.equal(queryToken.active, true);
    assert.equal(queryToken.ok, false);
    assert.match(queryToken.error, /쿼리\(\?token=\)/);

    const noToken = parseTunnelShellLocation(search, '');
    assert.equal(noToken.ok, false);
    assert.match(noToken.error, /세션 토큰\(#token=\.\.\.\)이 없습니다/);

    const badToken = parseTunnelShellLocation(search, '#token=cdk_xyz');
    assert.equal(badToken.ok, false);
    assert.match(badToken.error, /세션 토큰 형식이 올바르지 않습니다/);

    const badTunnel = parseTunnelShellLocation(`?tunnel=${encodeURIComponent('https://evil.example.com')}`, hash);
    assert.equal(badTunnel.ok, false);
    assert.match(badTunnel.error, /Cloudflare Quick Tunnel 주소/);

    const dupTunnel = parseTunnelShellLocation(`${search}&tunnel=${encodeURIComponent(VALID_TUNNEL)}`, hash);
    assert.equal(dupTunnel.ok, false);
    assert.match(dupTunnel.error, /하나만 허용/);

    assert.equal(readTunnelSessionTokenFromHash(hash), VALID_TOKEN);
    assert.equal(readTunnelSessionTokenFromHash('#token=bad'), null);
    assert.equal(readTunnelSessionTokenFromHash(''), null);
  });

  it('CDK-R69-03d: editor CSP allows both Codock shell origins in frame-ancestors and Host/Origin checks are strict', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    const csp = ts.buildTunnelEditorCsp();
    assert.match(csp, /frame-ancestors https:\/\/codock\.753210\.xyz https:\/\/edit\.codock\.753210\.xyz/);
    assert.equal(ts.buildEditorFrameAncestors(), 'frame-ancestors https://codock.753210.xyz https://edit.codock.753210.xyz');

    assert.equal(ts.isAllowedTunnelEditorHost('127.0.0.1:47821', null), true);
    assert.equal(ts.isAllowedTunnelEditorHost('localhost:47821', null), true);
    assert.equal(ts.isAllowedTunnelEditorHost('[::1]:47821', null), true);
    assert.equal(ts.isAllowedTunnelEditorHost('127.0.0.1:0', null), false);
    assert.equal(ts.isAllowedTunnelEditorHost('127.0.0.1:99999', null), false);
    assert.equal(ts.isAllowedTunnelEditorHost('evil.example.com', null), false);
    assert.equal(ts.isAllowedTunnelEditorHost('codock-demo-69.trycloudflare.com', null), false);
    assert.equal(ts.isAllowedTunnelEditorHost('codock-demo-69.trycloudflare.com', VALID_TUNNEL), true);
    assert.equal(ts.isAllowedTunnelEditorHost('other.trycloudflare.com', VALID_TUNNEL), false);
    assert.equal(ts.isAllowedTunnelEditorHost('', VALID_TUNNEL), false);

    assert.equal(ts.isAllowedTunnelEditorOrigin(undefined, null), true);
    assert.equal(ts.isAllowedTunnelEditorOrigin('http://127.0.0.1:47821', null), true);
    assert.equal(ts.isAllowedTunnelEditorOrigin('null', null), false);
    assert.equal(ts.isAllowedTunnelEditorOrigin('https://evil.example.com', VALID_TUNNEL), false);
    assert.equal(ts.isAllowedTunnelEditorOrigin(VALID_TUNNEL, VALID_TUNNEL), true);
    assert.equal(ts.isAllowedTunnelEditorOrigin(VALID_TUNNEL, null), false);
  });

  it('CDK-R69-03e: session token generator produces unique cdk_ tokens and Bearer comparison is timing-safe/exact', () => {
    const { createTunnelSessionToken, isAuthorizedTunnelBearer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const a = createTunnelSessionToken();
    const b = createTunnelSessionToken();
    assert.match(a, /^cdk_[0-9a-f]{36}$/);
    assert.notEqual(a, b);
    assert.equal(isAuthorizedTunnelBearer(`Bearer ${a}`, a), true);
    assert.equal(isAuthorizedTunnelBearer(`bearer ${a}`, a), false);
    assert.equal(isAuthorizedTunnelBearer(`Bearer ${b}`, a), false);
    assert.equal(isAuthorizedTunnelBearer('', a), false);
    assert.equal(isAuthorizedTunnelBearer(`Bearer ${a}`, 'cdk_bad'), false);
  });

  it('CDK-R69-03f: TunnelEditorServer serves the web editor, sets CSP frame-ancestors without X-Frame-Options, and guards API/Host/paths', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r69-editor-'));
    const workspaceDir = path.join(tmpDir, 'work');
    const serveDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(path.join(serveDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(serveDir, 'index.html'), '<!doctype html><title>Codock</title><div id="root"></div>');
    fs.writeFileSync(path.join(serveDir, 'assets', 'app.js'), 'console.log("ok");');
    fs.writeFileSync(path.join(workspaceDir, 'codock.project.json'), JSON.stringify({ meta: { id: 'demo', name: 'Demo' } }));
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'TOP-SECRET');

    const server = new TunnelEditorServer({ workspaceDir, serveDir, port: 0, codockVersion: '0.9.8' });
    const token = server.getToken();
    try {
      const status = await server.start();
      assert.equal(status.running, true);
      assert.equal(status.host, '127.0.0.1');
      assert.equal(status.mcp, false);
      assert.equal(status.serveReady, true);
      assert.equal(status.hasProject, true);
      assert.ok(status.port > 0);
      const port = status.port;

      const home = await httpRequest({ port, reqPath: '/' });
      assert.equal(home.status, 200);
      assert.match(home.headers['content-type'], /text\/html/);
      assert.equal(home.body.includes('Codock'), true);
      assert.match(String(home.headers['content-security-policy']), /frame-ancestors https:\/\/codock\.753210\.xyz https:\/\/edit\.codock\.753210\.xyz/);
      assert.equal(home.headers['x-frame-options'], undefined);
      assert.equal(home.headers['x-content-type-options'], 'nosniff');

      const asset = await httpRequest({ port, reqPath: '/assets/app.js' });
      assert.equal(asset.status, 200);
      assert.match(asset.headers['content-type'], /javascript/);

      const health = await httpRequest({ port, reqPath: '/api/health' });
      assert.equal(health.status, 200);
      const healthJson = JSON.parse(health.body);
      assert.equal(healthJson.service, 'codock-tunnel-editor');
      assert.equal(healthJson.mcp, false);

      const noAuth = await httpRequest({ port, reqPath: '/api/session' });
      assert.equal(noAuth.status, 401);
      const wrongAuth = await httpRequest({ port, reqPath: '/api/session', headers: { Authorization: 'Bearer cdk_wrong' } });
      assert.equal(wrongAuth.status, 401);
      const session = await httpRequest({ port, reqPath: '/api/session', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(session.status, 200);
      const sessionJson = JSON.parse(session.body);
      assert.equal(sessionJson.mcp, false);
      assert.equal(sessionJson.version, '0.9.8');
      assert.equal(sessionJson.workspace, 'work');
      assert.equal(sessionJson.hasProject, true);

      const project = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(project.status, 200);
      assert.equal(JSON.parse(project.body).project.meta.id, 'demo');

      // No MCP endpoint is exposed by the web/CLI editor server.
      const mcpProbe = await httpRequest({ port, reqPath: '/api/mcp', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(mcpProbe.status, 404);

      const badHost = await httpRequest({ port, reqPath: '/api/health', headers: { Host: 'evil.example.com' } });
      assert.equal(badHost.status, 403);
      const tunnelHost = await httpRequest({ port, reqPath: '/api/health', headers: { Host: 'codock-demo-69.trycloudflare.com' } });
      assert.equal(tunnelHost.status, 403);

      server.setTunnelUrl(VALID_TUNNEL);
      const tunnelAllowed = await httpRequest({ port, reqPath: '/api/health', headers: { Host: 'codock-demo-69.trycloudflare.com' } });
      assert.equal(tunnelAllowed.status, 200);
      const otherTunnel = await httpRequest({ port, reqPath: '/api/health', headers: { Host: 'other.trycloudflare.com' } });
      assert.equal(otherTunnel.status, 403);
      server.setTunnelUrl(null);
      assert.throws(() => server.setTunnelUrl('https://evil.example.com'), /trycloudflare/);

      const traversal = await httpRequest({ port, reqPath: '/%2e%2e/secret.txt' });
      assert.ok(traversal.status === 403 || traversal.status === 404);
      assert.equal(traversal.body.includes('TOP-SECRET'), false);
      const encodedSlash = await httpRequest({ port, reqPath: '/..%2fsecret.txt' });
      assert.ok(encodedSlash.status === 403 || encodedSlash.status === 404);
      assert.equal(encodedSlash.body.includes('TOP-SECRET'), false);
      const dotfile = await httpRequest({ port, reqPath: '/.env' });
      assert.equal(dotfile.status, 403);
      const post = await httpRequest({ port, reqPath: '/index.html', method: 'POST' });
      assert.equal(post.status, 405);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R69-03g: TunnelEditorServer without a built dist returns a clear 503 hint instead of crashing', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r69-nodist-'));
    const server = new TunnelEditorServer({
      workspaceDir: path.join(tmpDir, 'work'),
      serveDir: path.join(tmpDir, 'missing-dist'),
      port: 0,
    });
    try {
      const status = await server.start();
      assert.equal(status.serveReady, false);
      const res = await httpRequest({ port: status.port, reqPath: '/' });
      assert.equal(res.status, 503);
      assert.match(res.body, /npm run build:web/);
      // API still works even before `npm run build:web`.
      const health = await httpRequest({ port: status.port, reqPath: '/api/health' });
      assert.equal(health.status, 200);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R69-03k: TunnelEditorServer returns 404 JSON for a missing project file and 401 JSON body for missing Bearer', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r69-noproj-'));
    const server = new TunnelEditorServer({ workspaceDir: path.join(tmpDir, 'work'), port: 0 });
    try {
      const status = await server.start();
      const token = server.getToken();
      const unauth = await httpRequest({ port: status.port, reqPath: '/api/project' });
      assert.equal(unauth.status, 401);
      assert.match(unauth.headers['content-type'], /application\/json/);
      assert.equal(JSON.parse(unauth.body).error.includes('Bearer'), true);
      const missing = await httpRequest({ port: status.port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(missing.status, 404);
      assert.equal(JSON.parse(missing.body).error, 'Project not found');
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R69-03h: codock CLI exposes `edit`, rejects bad options/ports, and wires tunnel only behind --tunnel', () => {
    const cliSrc = readLf('sdk/codock-cli.mjs');
    assert.match(cliSrc, /codock edit \[dir\] \[--tunnel\] \[--port N\]/);
    assert.match(cliSrc, /'edit',/);
    assert.match(cliSrc, /const withTunnel = rest\.includes\('--tunnel'\);/);
    assert.match(cliSrc, /const tunnel = withTunnel \? new CloudflareTunnelManager\(\) : null;/);
    assert.match(cliSrc, /buildTunnelShellUrl\(tState\.url, token\)/);
    assert.match(cliSrc, /127\.0\.0\.1:\$\{status\.port\}\/#token=\$\{token\}/);
    assert.match(cliSrc, /세션 토큰은 주소의 # 조각\(fragment\)으로만 전달됩니다/);

    const cliPath = path.join(ROOT, 'sdk/codock-cli.mjs');
    const valuelessPort = spawnSync(process.execPath, [cliPath, 'edit', '--port'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(valuelessPort.status, 1);
    assert.match(valuelessPort.stderr, /--port/);
    const unknownFlag = spawnSync(process.execPath, [cliPath, 'edit', '--bogus'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(unknownFlag.status, 1);
    assert.match(unknownFlag.stderr, /알 수 없는 옵션/);
    const badPort = spawnSync(process.execPath, [cliPath, 'edit', '--port=99999'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(badPort.status, 1);
    assert.match(badPort.stderr, /잘못된 포트/);
    const help = spawnSync(process.execPath, [cliPath, 'help'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /codock edit \[dir\] \[--tunnel\] \[--port N\]/);
  });

  it('CDK-R69-03i: site shell component mounts on ?tunnel= and embeds the validated iframe with mobile layout and no MCP', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /parseTunnelShellLocation\(/);
    assert.match(shell, /data-testid="codock-tunnel-shell-error"/);
    assert.match(shell, /data-testid="codock-tunnel-shell-iframe"/);
    assert.match(shell, /data-testid="codock-tunnel-shell-status"/);
    assert.match(shell, /src=\{location\.iframeSrc\}/);
    assert.match(shell, /referrerPolicy="no-referrer"/);
    assert.match(shell, /allow="clipboard-read; clipboard-write; fullscreen"/);
    assert.match(shell, /웹 셸에는 MCP가 없습니다/);
    assert.match(shell, /env\(safe-area-inset-top\)/);
    assert.doesNotMatch(shell, /\?token=\$\{/);
    assert.doesNotMatch(shell, /searchParams\.set\(['"]token['"]/);

    const mainSrc = readLf('src/main.tsx');
    assert.match(mainSrc, /import \{ TunnelShell \} from '\.\/panels\/TunnelShell';/);
    assert.match(mainSrc, /import \{ isTunnelShellRequest \} from '\.\.\/sdk\/tunnel-shell';/);
    assert.match(mainSrc, /\{isTunnelShellPage \? <TunnelShell \/> : <App \/>\}/);
  });

  it('CDK-R69-03j: TunnelEditorServer validates constructor options and exposes a 127.0.0.1-only localUrl in its status', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    assert.throws(() => new TunnelEditorServer({ workspaceDir: '' }), /workspaceDir/);
    assert.throws(() => new TunnelEditorServer({ workspaceDir: os.tmpdir(), token: 'bad-token' }), /세션 토큰/);
    assert.throws(() => new TunnelEditorServer({ workspaceDir: os.tmpdir(), port: 70000 }), /포트/);
    assert.throws(() => new TunnelEditorServer({ workspaceDir: os.tmpdir(), port: 1.5 }), /포트/);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r69-opts-'));
    // CDK-R70-01: always pass an explicit EMPTY serveDir so serveReady is deterministic even after `npm run build`.
    const emptyServeDir = path.join(tmpDir, 'empty-dist');
    fs.mkdirSync(emptyServeDir);
    const server = new TunnelEditorServer({ workspaceDir: tmpDir, serveDir: emptyServeDir, port: 0 });
    try {
      assert.match(server.getToken(), /^cdk_[0-9a-f]{36}$/);
      const status = await server.start();
      assert.match(status.localUrl, /^http:\/\/127\.0\.0\.1:\d+\/$/);
      assert.equal(status.tunnelUrl, null);
      assert.equal(status.serveReady, false);
      assert.equal(status.hasProject, false);
      assert.equal(server.getStatus().running, true);
    } finally {
      await server.stop();
      assert.equal(server.getStatus().running, false);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // ── CDK-R69-04: R69 pre-audit hardening ──

  it('CDK-R69-04a: extractZipFileToDir opens destinations with O_NOFOLLOW + fstatSync regular/single-link validation', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /CDK-R69-01: open the destination ONCE with O_NOFOLLOW/);
    assert.match(src, /fs\.constants\.O_WRONLY \| fs\.constants\.O_CREAT \| fs\.constants\.O_TRUNC \| \(fs\.constants\.O_NOFOLLOW \?\? 0\)/);
    assert.match(src, /fs\.fstatSync\(destFd\)/);
    assert.match(src, /!destFstat\.isFile\(\) \|\| destFstat\.nlink !== 1/);
    assert.ok(!src.includes('fs.promises.writeFile(dest, Buffer.alloc(0))'));
    assert.ok(!src.includes('fs.createWriteStream(dest)'));
  });

  it('CDK-R69-04b: extractZipFileToDir rejects a pre-planted symlink destination without touching its target (non-Windows)', async () => {
    if (process.platform === 'win32') return; // symlink creation needs privileges on Windows runners
    const JSZip = require('jszip');
    const { extractZipFileToDir } = require(path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r69-zip-'));
    try {
      const zip = new JSZip();
      zip.file('a.txt', 'payload-from-zip');
      zip.file('dir/b.txt', 'nested-ok');
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
      const zipPath = path.join(tmpDir, 'test.zip');
      fs.writeFileSync(zipPath, buf);

      const normalStaging = path.join(tmpDir, 'staging-ok');
      await extractZipFileToDir(zipPath, normalStaging, { overallDeadline: Date.now() + 15000, overallTimeoutMs: 15000 });
      assert.equal(fs.readFileSync(path.join(normalStaging, 'a.txt'), 'utf8'), 'payload-from-zip');
      assert.equal(fs.readFileSync(path.join(normalStaging, 'dir', 'b.txt'), 'utf8'), 'nested-ok');

      const victim = path.join(tmpDir, 'victim.txt');
      fs.writeFileSync(victim, 'victim-original');
      const symlinkStaging = path.join(tmpDir, 'staging-link');
      fs.mkdirSync(symlinkStaging, { recursive: true });
      fs.symlinkSync(victim, path.join(symlinkStaging, 'a.txt'));
      await assert.rejects(
        () => extractZipFileToDir(zipPath, symlinkStaging, { overallDeadline: Date.now() + 15000, overallTimeoutMs: 15000 }),
        /심볼릭 링크|안전한 일반 파일/,
      );
      assert.equal(fs.readFileSync(victim, 'utf8'), 'victim-original');
      assert.equal(fs.lstatSync(path.join(symlinkStaging, 'a.txt')).isSymbolicLink(), true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R69-04c: StringDecoder flush parity — tunnelManager and antigravityBridge both call .end() and escapeInlineScript covers Bidi/zero-width/C1', () => {
    const tunnelSrc = readLf('electron/mcp/tunnelManager.ts');
    assert.match(tunnelSrc, /stderrDecoder\.end\(\)/);
    assert.match(tunnelSrc, /stdoutDecoder\.end\(\)/);
    const bridgeSrc = readLf('electron/cli/antigravityBridge.ts');
    assert.match(bridgeSrc, /const tailOut = stdoutDecoder\.end\(\);/);
    assert.match(bridgeSrc, /const tailErr = stderrDecoder\.end\(\);/);

    const { escapeInlineScript } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const escaped = escapeInlineScript('a\u202eb\u2066c\u200bd\x7f\u2028</script><script><!--x-->');
    assert.equal(/[\u202e\u2066\u200b\x7f\u2028]/.test(escaped), false);
    assert.ok(escaped.includes('\\u202e'));
    assert.ok(escaped.includes('\\u2066'));
    assert.ok(escaped.includes('\\u200b'));
    assert.ok(escaped.includes('\\u007f'));
    assert.ok(escaped.includes('<\\/script'));
    assert.ok(escaped.includes('<\\script'));
  });

  // ── CDK-R69-05: docs, two user flows, Bo-dock SDK URL reference ──

  it('CDK-R69-05a: TWO_USER_FLOWS_AND_DEPLOY.md documents both flows, deploy guide, security boundaries, and bodock-sdk URL', () => {
    const doc = readLf('docs/TWO_USER_FLOWS_AND_DEPLOY.md');
    assert.match(doc, /흐름 ① — 데스크톱/);
    assert.match(doc, /흐름 ② — 웹\/폰/);
    assert.match(doc, /codock edit \[프로젝트폴더\] --tunnel/);
    assert.match(doc, /https:\/\/codock\.753210\.xyz\/\?tunnel=<encoded-trycloudflare-url>#token=<세션토큰>/);
    assert.match(doc, /build-ios/);
    assert.match(doc, /app-ios/);
    assert.match(doc, /macos-latest/);
    assert.match(doc, /Flutter \*\*web 타깃은 내보내기 템플릿에서 제외\*\*/);
    assert.match(doc, /웹 버전\(`codock\.753210\.xyz`\)에는 MCP가 없습니다/);
    assert.match(doc, /https:\/\/github\.com\/hiJiwho\/bodock-sdk/);
    assert.match(doc, /frame-ancestors https:\/\/codock\.753210\.xyz https:\/\/edit\.codock\.753210\.xyz/);
    assert.match(doc, /firebase deploy --only hosting:codock-edit-753210/);
    assert.match(readLf('README.md'), /docs\/TWO_USER_FLOWS_AND_DEPLOY\.md/);
  });

  it('CDK-R69-05b: Bo-dock SDK URL reference schema resolves to the same raw manifest URL as normalizeGitHubSdkUrl', () => {
    const sdk = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk-extension.js'));
    assert.equal(sdk.BODOCK_SDK_REPO_URL, 'https://github.com/hiJiwho/bodock-sdk');
    assert.equal(sdk.BODOCK_SDK_MANIFEST_PATH, 'codock-sdk.json');
    const ref = sdk.buildBodockSdkUrlReference();
    assert.deepEqual(ref, {
      id: 'bodock-sdk',
      repoUrl: 'https://github.com/hiJiwho/bodock-sdk',
      ref: 'HEAD',
      manifestPath: 'codock-sdk.json',
      manifestUrl: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/HEAD/codock-sdk.json',
    });
    const normalized = sdk.normalizeGitHubSdkUrl(sdk.BODOCK_SDK_REPO_URL);
    assert.equal(normalized.valid, true);
    assert.equal(normalized.rawUrl, ref.manifestUrl);
    assert.equal(normalized.repoUrl, ref.repoUrl);
    assert.equal(sdk.buildBodockSdkUrlReference('v1.2.3').manifestUrl, 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/v1.2.3/codock-sdk.json');
    assert.equal(sdk.buildBodockSdkUrlReference('..').ref, 'HEAD');
    assert.equal(sdk.buildBodockSdkUrlReference('bad ref').ref, 'HEAD');

    const guide = readLf('docs/codock_sdk_guide.md');
    assert.match(guide, /BODOCK_SDK_REPO_URL/);
    assert.match(guide, /buildBodockSdkUrlReference/);
    assert.match(guide, /https:\/\/github\.com\/hiJiwho\/bodock-sdk/);
  });

  it('CDK-R69-07b: Bo-dock SDK live vs planned URL mapping — hiJiwho/Bodock path works today, bodock-sdk repo is the planned switch', () => {
    const sdk = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk-extension.js'));
    assert.equal(sdk.BODOCK_SDK_LIVE_RAW_BASE, 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk');
    assert.equal(sdk.BODOCK_SDK_PLANNED_RAW_BASE, 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main');
    assert.deepEqual(sdk.BODOCK_SDK_ASSET_FILES, {
      bundle: 'bodock-sdk.js',
      module: 'bodock-sdk.mjs',
      types: 'bodock-sdk.d.ts',
      cli: 'bodock-cli.mjs',
    });
    const urls = sdk.resolveBodockSdkAssetUrls();
    assert.deepEqual(urls.live, {
      bundle: 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js',
      module: 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.mjs',
      types: 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.d.ts',
      cli: 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-cli.mjs',
    });
    assert.deepEqual(urls.planned, {
      bundle: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js',
      module: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.mjs',
      types: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.d.ts',
      cli: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-cli.mjs',
    });
  });

  it('CDK-R69-07c: both SDK docs map the live URL and the planned bodock-sdk URL clearly', () => {
    const live = 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js';
    const planned = 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js';
    for (const rel of ['docs/TWO_USER_FLOWS_AND_DEPLOY.md', 'docs/codock_sdk_guide.md']) {
      const doc = readLf(rel);
      assert.ok(doc.includes(live), `${rel} must include the live SDK URL`);
      assert.ok(doc.includes(planned), `${rel} must include the planned SDK URL`);
      assert.match(doc, /resolveBodockSdkAssetUrls|BODOCK_SDK_LIVE_RAW_BASE/);
      assert.match(doc, /BODOCK_SDK_PLANNED_RAW_BASE/);
    }
    const modal = readLf('docs/TWO_USER_FLOWS_AND_DEPLOY.md');
    assert.match(modal, /"sdk": "https:\/\/raw\.githubusercontent\.com\/hiJiwho\/Bodock\/main\/sdk\/bodock-sdk\/bodock-sdk\.js"/);
    assert.match(modal, /"sdkVersion": "2\.0\.0"/);
  });

  // ── CDK-R69-06..09: audit report, invariants, cross-platform ──

  it('CDK-R69-06: Round 69 audit report exists and records CDK-R69-01..09 with the v0.9.8 baseline', () => {
    const report = readLf('audit/codock_deep_audit_round69_2026-12-27.md');
    assert.match(report, /c81faa0/);
    assert.match(report, /PR #210/);
    assert.match(report, /CDK-R69-01/);
    assert.match(report, /CDK-R69-09/);
    assert.match(report, /0\.9\.8/);
    assert.match(report, /1,360/);
    assert.match(report, /1,366/);
    assert.match(report, /R69-CAND-01/);
    assert.match(report, /R69-CAND-03/);
    assert.match(report, /hiJiwho\/Bodock\/main\/sdk\/bodock-sdk\/bodock-sdk\.js/);
  });

  it('CDK-R69-07: immutable contracts preserved — googleDriveSync warn lines 134/402 and fixture SHA-256', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
  });

  it('CDK-R69-08: cross-platform support (macOS/Linux/Windows) remains enabled and new modules avoid lookbehind regex', () => {
    assert.match(readLf('.github/workflows/build.yml'), /build-macos:/);
    assert.match(readLf('scripts/electron-signing-config.cjs'), /macConfig/);
    assert.match(readLf('src/panels/ExportModal.tsx'), /ALL_PLATFORMS/);
    assert.match(readLf('src/panels/ExportModal.tsx'), /darwin-arm64/);
    assert.match(readLf('electron/exporters/electronExporter.ts'), /'darwin-arm64'/);
    for (const rel of ['sdk/tunnel-shell.ts', 'electron/cli/tunnelEditorServer.ts', 'src/panels/TunnelShell.tsx']) {
      assert.doesNotMatch(readLf(rel), /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
    }
  });

  it('CDK-R69-09: no new empty catch blocks in R69 source files (Windows-style-braced catch has an explanatory comment/body)', () => {
    for (const rel of ['sdk/tunnel-shell.ts', 'electron/cli/tunnelEditorServer.ts', 'src/panels/TunnelShell.tsx']) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain empty catch`);
    }
    const cli = readLf('sdk/codock-cli.mjs');
    assert.doesNotMatch(cli.slice(cli.indexOf("if (cmd === 'edit')")), /catch\s*(?:\([^)]*\))?\s*\{\s*\}/);
  });
});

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

function loadTsModule(relPath, extraGlobals = {}) {
  const ts = require('typescript');
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', ...Object.keys(extraGlobals), outputText);
  fn(
    (spec) => {
      if (extraGlobals.__resolver && spec in extraGlobals.__resolver) return extraGlobals.__resolver[spec];
      return require(spec);
    },
    mod.exports,
    mod,
    ...Object.values(extraGlobals),
  );
  return mod.exports;
}

// ── CDK-R70-02: local project library (사본 만들기) ──

describe('Codock Round 70 — UX polish & deep cross-audit (CDK-R70-02..10)', () => {
  it('CDK-R70-02a: buildCopyName produces (사본), (사본 2)… and never stacks a previous (사본) suffix', () => {
    const lib = require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
    assert.equal(lib.buildCopyName('모둠 편성기', []), '모둠 편성기 (사본)');
    assert.equal(lib.buildCopyName('모둠 편성기', ['모둠 편성기 (사본)']), '모둠 편성기 (사본 2)');
    assert.equal(
      lib.buildCopyName('모둠 편성기', ['모둠 편성기 (사본)', '모둠 편성기 (사본 2)', '모둠 편성기 (사본 3)']),
      '모둠 편성기 (사본 4)',
    );
    assert.equal(lib.buildCopyName('모둠 편성기 (사본 2)', ['모둠 편성기 (사본)']), '모둠 편성기 (사본 2)');
    assert.equal(lib.buildCopyName('모둠 편성기 (사본)', ['모둠 편성기 (사본)']), '모둠 편성기 (사본 2)');
    assert.equal(lib.buildCopyName('   ', []), '새 프로젝트 (사본)');
    assert.equal(lib.buildCopyName(null, []), '새 프로젝트 (사본)');
    assert.ok(lib.buildCopyName('가'.repeat(120), []).length <= lib.LOCAL_PROJECT_MAX_NAME_LENGTH);
  });

  it('CDK-R70-02b: buildLocalCopyProjectId normalizes ids, de-duplicates with -copy / -copy-N and respects the 64-char cap', () => {
    const lib = require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
    assert.equal(lib.buildLocalCopyProjectId('group-maker', []), 'group-maker-copy');
    assert.equal(lib.buildLocalCopyProjectId('group-maker', ['group-maker-copy']), 'group-maker-copy-2');
    assert.equal(lib.buildLocalCopyProjectId('group-maker-copy', ['group-maker-copy']), 'group-maker-copy-2');
    assert.equal(lib.buildLocalCopyProjectId('My App!!', []), 'my-app-copy');
    assert.equal(lib.buildLocalCopyProjectId('', []), 'class-app-copy');
    const longId = lib.buildLocalCopyProjectId('a'.repeat(120), []);
    assert.ok(longId.length <= 64, `expected <= 64 chars, got ${longId.length}`);
    assert.ok(longId.endsWith('-copy'));
    // reserved codock self id is normalized away by the shared normalizeProjectId
    assert.notEqual(lib.buildLocalCopyProjectId('codock', []), 'codock-copy');
  });

  it('CDK-R70-02c: createLocalProjectCopy deep-clones the project, assigns new id/name and drops workspaceDir', () => {
    const lib = require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
    const original = {
      meta: { id: 'group-maker', name: '모둠 편성기', version: '0.3.0.0' },
      uiJson: '{"ROOT":{}}',
      tsCode: 'console.log(1)',
      workspaceDir: '/Users/me/projects/group-maker',
    };
    const entry = lib.createLocalProjectCopy(original, {
      existingNames: [],
      existingIds: [],
      now: 1767000000000,
      slotSeed: 'abc123',
    });
    assert.equal(entry.name, '모둠 편성기 (사본)');
    assert.equal(entry.savedAt, new Date(1767000000000).toISOString());
    assert.equal(entry.slotId, `lp_${(1767000000000).toString(36)}_abc123`);
    assert.equal(entry.project.meta.id, 'group-maker-copy');
    assert.equal(entry.project.meta.name, '모둠 편성기 (사본)');
    assert.equal(entry.project.meta.version, '0.3.0.0');
    assert.equal('workspaceDir' in entry.project, false);
    assert.equal(entry.project.uiJson, '{"ROOT":{}}');
    // deep clone: mutating the copy never touches the original project
    entry.project.uiJson = '{"CHANGED":true}';
    assert.equal(original.uiJson, '{"ROOT":{}}');
    assert.equal(original.meta.id, 'group-maker');
    assert.throws(() => lib.createLocalProjectCopy(null), /사본으로 만들/);
    assert.throws(() => lib.createLocalProjectCopy('not-an-object'), /사본으로 만들/);
    assert.throws(() => lib.createLocalProjectCopy([1, 2]), /사본으로 만들/);
  });

  it('CDK-R70-02d: parseLocalProjectLibrary survives corrupt/garbage payloads, de-dupes slotIds and caps the item count', () => {
    const lib = require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
    assert.deepEqual(lib.parseLocalProjectLibrary(null), []);
    assert.deepEqual(lib.parseLocalProjectLibrary(''), []);
    assert.deepEqual(lib.parseLocalProjectLibrary('{not json'), []);
    assert.deepEqual(lib.parseLocalProjectLibrary('{"not":"an array"}'), []);
    assert.deepEqual(lib.parseLocalProjectLibrary('[null, 1, "x", {}, {"slotId":"a"}]'), []);

    const good = {
      slotId: 'lp_1',
      name: '이름',
      savedAt: '2026-12-27T00:00:00.000Z',
      project: { meta: { id: 'x', name: '실제 이름' }, uiJson: '{}' },
    };
    const parsed = lib.parseLocalProjectLibrary(JSON.stringify([good, { ...good }, { ...good, slotId: 'lp_2', project: [] }]));
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].slotId, 'lp_1');
    assert.equal(parsed[0].name, '실제 이름');
    assert.equal(parsed[0].savedAt, '2026-12-27T00:00:00.000Z');

    const many = Array.from({ length: 30 }, (_, i) => ({
      slotId: `lp_${i}`,
      name: `사본 ${i}`,
      savedAt: '',
      project: { meta: { name: `사본 ${i}` } },
    }));
    const capped = lib.parseLocalProjectLibrary(JSON.stringify(many));
    assert.equal(capped.length, lib.LOCAL_PROJECT_LIBRARY_MAX_ITEMS);
    // invalid savedAt is normalized to '' instead of breaking formatting
    assert.equal(capped[0].savedAt, '');
    assert.equal(capped[0].name, '사본 0');
  });

  it('CDK-R70-02e: upsert puts the newest copy first, remove deletes by slotId, pruneBySize drops the oldest until it fits', () => {
    const lib = require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
    const mk = (i) => ({ slotId: `lp_${i}`, name: `n${i}`, savedAt: '', project: { meta: { name: `n${i}` }, blob: 'x'.repeat(50) } });
    let list = [mk(1), mk(2)];
    list = lib.upsertLocalProjectEntry(list, mk(3));
    assert.deepEqual(list.map((e) => e.slotId), ['lp_3', 'lp_1', 'lp_2']);
    list = lib.upsertLocalProjectEntry(list, { ...mk(1), name: 'updated' });
    assert.equal(list[0].slotId, 'lp_1');
    assert.equal(list[0].name, 'updated');
    assert.equal(list.filter((e) => e.slotId === 'lp_1').length, 1);

    const removed = lib.removeLocalProjectEntry(list, 'lp_2');
    assert.deepEqual(removed.map((e) => e.slotId), ['lp_1', 'lp_3']);

    let many = Array.from({ length: 25 }, (_, i) => mk(i));
    many = lib.upsertLocalProjectEntry(many, mk(99));
    assert.equal(many.length, lib.LOCAL_PROJECT_LIBRARY_MAX_ITEMS);

    const big = [mk(1), mk(2), mk(3)];
    const pruned = lib.pruneLocalProjectLibraryBySize(big, 300);
    assert.ok(pruned.length < big.length);
    assert.ok(lib.serializeLocalProjectLibrary(pruned).length <= 300);
    assert.ok(pruned[0].slotId === 'lp_1');
    assert.deepEqual(lib.pruneLocalProjectLibraryBySize([], 10), []);
    // A single copy larger than the byte cap is dropped (nothing is persisted, caller notifies).
    assert.deepEqual(lib.pruneLocalProjectLibraryBySize([{ slotId: 'lp_big', name: 'big', savedAt: '', project: { blob: 'x'.repeat(500) } }], 100), []);
  });

  it('CDK-R70-02f: App.tsx and HomeScreen expose the duplicate/copy UI (사본 button, local library section, handlers)', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /data-testid="codock-duplicate-project-btn"/);
    assert.match(app, /aria-label="프로젝트 사본 만들기"/);
    assert.match(app, /LOCAL_PROJECT_LIBRARY_KEY/);
    assert.match(app, /createLocalProjectCopy\(/);
    assert.match(app, /handleDuplicateCurrentProject/);
    assert.match(app, /handleDuplicateLibraryEntry/);
    assert.match(app, /handleOpenLocalProject/);
    assert.match(app, /handleConfirmDeleteLocalProject/);
    assert.match(app, /data-testid="codock-library-delete-modal"/);
    assert.match(app, /setLocalProjects\(parseLocalProjectLibrary\(e\.newValue\)\)/);
    assert.match(app, /localProjects=\{localProjects\}/);
    assert.match(app, /onDuplicateCurrentProject=\{hasLocalDraft \? handleDuplicateCurrentProject : undefined\}/);

    const home = readLf('src/panels/HomeScreen.tsx');
    assert.match(home, /data-testid="codock-local-projects-section"/);
    assert.match(home, /내 프로젝트 \(로컬 사본\)/);
    assert.match(home, /data-testid=\{`codock-local-project-open-\$\{entry\.slotId\}`\}/);
    assert.match(home, /data-testid=\{`codock-local-project-duplicate-\$\{entry\.slotId\}`\}/);
    assert.match(home, /data-testid=\{`codock-local-project-delete-\$\{entry\.slotId\}`\}/);
    assert.match(home, /onDuplicateCurrentProject/);
  });

  it('CDK-R70-02g: serialize → parse round-trip keeps every copy intact (name, savedAt, project payload)', () => {
    const lib = require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
    const a = lib.createLocalProjectCopy(
      { meta: { id: 'app-one', name: '앱 하나' }, uiJson: '{"a":1}' },
      { now: 1767000001000, slotSeed: 'seed01' },
    );
    const b = lib.createLocalProjectCopy(
      { meta: { id: 'app-one', name: '앱 하나' }, uiJson: '{"b":2}' },
      { existingNames: [a.name], existingIds: [a.project.meta.id], now: 1767000002000, slotSeed: 'seed02' },
    );
    assert.notEqual(a.slotId, b.slotId);
    assert.equal(b.name, '앱 하나 (사본 2)');
    assert.equal(b.project.meta.id, 'app-one-copy-2');
    const list = lib.upsertLocalProjectEntry([a], b);
    const round = lib.parseLocalProjectLibrary(lib.serializeLocalProjectLibrary(list));
    assert.deepEqual(round, list);
    assert.equal(round[0].project.uiJson, '{"b":2}');
    assert.equal(round[1].project.uiJson, '{"a":1}');
  });

  // ── CDK-R70-03: TunnelShell 7-state UX ──

  it('CDK-R70-03a: iframe sandbox grants downloads/popups/same-origin but NEVER top navigation; shell uses it', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    const flags = new Set(ts.TUNNEL_IFRAME_SANDBOX.split(/\s+/));
    for (const required of [
      'allow-scripts',
      'allow-same-origin',
      'allow-forms',
      'allow-downloads',
      'allow-popups',
      'allow-popups-to-escape-sandbox',
      'allow-modals',
    ]) {
      assert.equal(flags.has(required), true, `sandbox must grant ${required}`);
    }
    assert.equal(flags.has('allow-top-navigation'), false);
    assert.equal(flags.has('allow-top-navigation-by-user-activation'), false);
    assert.equal(flags.has('allow-pointer-lock'), false);

    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /sandbox=\{TUNNEL_IFRAME_SANDBOX\}/);
    assert.match(shell, /TUNNEL_IFRAME_SANDBOX,/);
  });

  it('CDK-R70-03b: TunnelShell renders all 7 states with clear Korean copy and the required test ids', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    // ① 주소 오류 / ② 토큰 없음 (parse failure cards)
    assert.match(shell, /터널 주소가 올바르지 않습니다/);
    assert.match(shell, /터널 토큰이 없습니다/);
    assert.match(shell, /codock edit \. --tunnel/);
    assert.match(shell, /링크의 #token= 부분까지 포함해 그대로 여세요\./);
    // ③ 세션 만료 / ④ 오프라인 / ⑤ 연결 중 / ⑥ 연결됨 / ⑦ iframe 연결 끊김
    assert.match(shell, /터널 세션이 만료되었습니다/);
    assert.match(shell, /CLI를 다시 실행하면 새 링크가 출력됩니다/);
    assert.match(shell, /그래도 다시 시도/);
    assert.match(shell, /PC의 Codock 에 연결할 수 없습니다/);
    assert.match(shell, /codock edit --tunnel/);
    assert.match(shell, /다시 연결/);
    assert.match(shell, /PC의 Codock 에 연결하는 중…/);
    assert.match(shell, /'연결됨'/);
    assert.match(shell, /연결이 끊겼습니다 — 터널이 재시작되었을 수 있습니다\. 새 링크로 다시 여세요\./);
    // required test ids & a11y
    for (const id of [
      'codock-tunnel-shell',
      'codock-tunnel-shell-error',
      'codock-tunnel-shell-error-message',
      'codock-tunnel-shell-status',
      'codock-tunnel-shell-iframe',
      'codock-tunnel-shell-info-btn',
      'codock-tunnel-shell-info',
      'codock-tunnel-shell-refresh',
    ]) {
      assert.ok(shell.includes(`data-testid="${id}"`), `missing data-testid=${id}`);
    }
    assert.match(shell, /aria-live="polite"/);
    assert.match(shell, /role="alert"/);
    assert.match(shell, /env\(safe-area-inset-top\)/);
    assert.match(shell, /overscrollBehavior: 'none'/);
    assert.match(shell, /height: '100dvh'/);
    assert.match(shell, /minHeight: 44/);
    assert.match(shell, /웹 셸에는 MCP가 없습니다/);
  });

  it('CDK-R70-03c: redactTunnelSecret masks session tokens and #token= fragments (token never echoed)', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    const msg = `failed https://abc.trycloudflare.com/#token=${VALID_TOKEN} auth Bearer cdk_deadbeefcafe0123456789abcdef01234567`;
    const redacted = ts.redactTunnelSecret(msg);
    assert.equal(redacted.includes(VALID_TOKEN), false);
    assert.equal(redacted.includes('cdk_deadbeef'), false);
    assert.match(redacted, /cdk_••••/);
    assert.match(redacted, /#token=cdk_••••/);
    assert.equal(ts.redactTunnelSecret(null), '');
    assert.equal(ts.redactTunnelSecret(undefined), '');
    assert.equal(ts.redactTunnelSecret('plain text'), 'plain text');

    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /redactTunnelSecret\(location\.error\)/);
    // The token must never be interpolated into JSX text/markup.
    assert.doesNotMatch(shell, /\{location\.token\}/);
    assert.doesNotMatch(shell, /\{okLocation\.token\}/);
    assert.doesNotMatch(shell, /console\.(log|warn|error)\([^)]*token/i);
  });

  it('CDK-R70-03d: classifyTunnelSessionResponse maps 200→ok, 401/403→expired, everything else→offline', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    assert.equal(ts.classifyTunnelSessionResponse(200), 'ok');
    assert.equal(ts.classifyTunnelSessionResponse(401), 'expired');
    assert.equal(ts.classifyTunnelSessionResponse(403), 'expired');
    assert.equal(ts.classifyTunnelSessionResponse(404), 'offline');
    assert.equal(ts.classifyTunnelSessionResponse(502), 'offline');
    assert.equal(ts.classifyTunnelSessionResponse(0), 'offline');
    assert.equal(ts.classifyTunnelSessionResponse(null), 'offline');
    assert.equal(ts.classifyTunnelSessionResponse(undefined), 'offline');
  });

  it('CDK-R70-03e: deriveTunnelShellPhase follows ⑤→⑥ connected, ③ expired, ④ offline (incl. iframe timeout) and ⑦ disconnected', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    const base = { sessionState: 'checking', frameLoaded: false, frameError: false, frameTimedOut: false };
    assert.equal(ts.deriveTunnelShellPhase(base), 'connecting');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'ok' }), 'connecting');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'ok', frameLoaded: true }), 'connected');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'ok', frameLoaded: true, frameTimedOut: true }), 'connected');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'ok', frameTimedOut: true }), 'offline');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'expired' }), 'expired');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'expired', frameLoaded: true }), 'expired');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'offline' }), 'offline');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'ok', frameLoaded: true, frameError: true }), 'disconnected');
    assert.equal(ts.deriveTunnelShellPhase({ ...base, sessionState: 'ok', frameError: true }), 'disconnected');
  });

  it('CDK-R70-03f: parse failures carry a code and map to card ① (address) or ② (token)', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    const search = `?tunnel=${encodeURIComponent(VALID_TUNNEL)}`;
    assert.equal(ts.classifyTunnelShellParseFailure('missing-token'), 'missing-token');
    assert.equal(ts.classifyTunnelShellParseFailure('invalid-token'), 'missing-token');
    assert.equal(ts.classifyTunnelShellParseFailure('invalid-tunnel'), 'invalid-address');
    assert.equal(ts.classifyTunnelShellParseFailure('missing-tunnel'), 'invalid-address');
    assert.equal(ts.classifyTunnelShellParseFailure('query-token'), 'invalid-address');
    assert.equal(ts.classifyTunnelShellParseFailure('duplicate-tunnel'), 'invalid-address');

    const missingTunnel = ts.parseTunnelShellLocation('?tunnel=', `#token=${VALID_TOKEN}`);
    assert.equal(missingTunnel.ok, false);
    assert.equal(missingTunnel.code, 'missing-tunnel');
    const badTunnel = ts.parseTunnelShellLocation('?tunnel=https%3A%2F%2Fevil.example.com', `#token=${VALID_TOKEN}`);
    assert.equal(badTunnel.code, 'invalid-tunnel');
    const queryToken = ts.parseTunnelShellLocation(`${search}&token=${VALID_TOKEN}`, `#token=${VALID_TOKEN}`);
    assert.equal(queryToken.code, 'query-token');
    const noToken = ts.parseTunnelShellLocation(search, '');
    assert.equal(noToken.code, 'missing-token');
    const badToken = ts.parseTunnelShellLocation(search, '#token=cdk_xyz');
    assert.equal(badToken.code, 'invalid-token');
    const dup = ts.parseTunnelShellLocation(`${search}&tunnel=${encodeURIComponent(VALID_TUNNEL)}`, `#token=${VALID_TOKEN}`);
    assert.equal(dup.code, 'duplicate-tunnel');
    const ok = ts.parseTunnelShellLocation(search, `#token=${VALID_TOKEN}`);
    assert.equal(ok.ok, true);
  });

  it('CDK-R70-03g: shell probes /api/session with a Bearer header + timeout, never polls while connected, and rechecks only on focus/visibility', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    assert.equal(ts.buildTunnelSessionAuthHeader(VALID_TOKEN), `Bearer ${VALID_TOKEN}`);
    assert.throws(() => ts.buildTunnelSessionAuthHeader('cdk_bad'), /세션 토큰/);
    assert.ok(ts.TUNNEL_SESSION_CHECK_TIMEOUT_MS > 0 && ts.TUNNEL_SESSION_CHECK_TIMEOUT_MS <= 5000);
    assert.ok(ts.TUNNEL_IFRAME_LOAD_TIMEOUT_MS > ts.TUNNEL_SESSION_CHECK_TIMEOUT_MS);
    assert.ok(ts.TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS > 0);

    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /fetch\(`\$\{url\}\/api\/session`/);
    assert.match(shell, /Authorization: authHeader/);
    assert.match(shell, /credentials: 'omit'/);
    assert.match(shell, /cache: 'no-store'/);
    assert.match(shell, /referrerPolicy: 'no-referrer'/);
    assert.match(shell, /createTimeoutSignal\(TUNNEL_SESSION_CHECK_TIMEOUT_MS\)/);
    assert.match(shell, /AbortController/);
    assert.match(shell, /window\.addEventListener\('focus', recheckOnReturn\)/);
    assert.match(shell, /document\.addEventListener\('visibilitychange', recheckOnReturn\)/);
    assert.match(shell, /TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS/);
    // No periodic polling / intervals anywhere in the shell.
    assert.doesNotMatch(shell, /setInterval\(/);
    // hashchange/popstate re-validate a pasted link and resize the iframe reload key
    assert.match(shell, /window\.addEventListener\('hashchange', onUrlChange\)/);
    assert.match(shell, /window\.addEventListener\('popstate', onUrlChange\)/);
    // Session token never travels in the query template.
    assert.doesNotMatch(shell, /\?token=\$\{/);
    assert.doesNotMatch(shell, /searchParams\.set\(['"]token['"]/);
  });

  it('CDK-R70-03h: isAllowedTunnelShellOrigin accepts exactly the two Codock sites (and rejects null/other/empty)', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    assert.equal(ts.isAllowedTunnelShellOrigin('https://codock.753210.xyz'), true);
    assert.equal(ts.isAllowedTunnelShellOrigin('https://edit.codock.753210.xyz'), true);
    assert.equal(ts.isAllowedTunnelShellOrigin('https://codock.753210.xyz.evil.com'), false);
    assert.equal(ts.isAllowedTunnelShellOrigin('http://codock.753210.xyz'), false);
    assert.equal(ts.isAllowedTunnelShellOrigin('null'), false);
    assert.equal(ts.isAllowedTunnelShellOrigin(''), false);
    assert.equal(ts.isAllowedTunnelShellOrigin(undefined), false);
    assert.equal(ts.isAllowedTunnelShellOrigin('http://127.0.0.1:47821'), false);
  });

  // ── CDK-R70-04: tunnel embed mode hides the Drive login gate / onboarding ──

  it('CDK-R70-04a: isTunnelEditorEmbedLocation is true only for *.trycloudflare.com + a valid #token= fragment', () => {
    const ts = require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));
    assert.equal(ts.isTunnelEditorEmbedLocation('codock-demo-69.trycloudflare.com', `#token=${VALID_TOKEN}`), true);
    assert.equal(ts.isTunnelEditorEmbedLocation('CODOCK-DEMO-69.TRYCLOUDFLARE.COM', `#token=${VALID_TOKEN}`), true);
    assert.equal(ts.isTunnelEditorEmbedLocation('codock-demo-69.trycloudflare.com', ''), false);
    assert.equal(ts.isTunnelEditorEmbedLocation('codock-demo-69.trycloudflare.com', '#token=cdk_bad'), false);
    assert.equal(ts.isTunnelEditorEmbedLocation('a.b.trycloudflare.com', `#token=${VALID_TOKEN}`), false);
    assert.equal(ts.isTunnelEditorEmbedLocation('edit.codock.753210.xyz', `#token=${VALID_TOKEN}`), false);
    assert.equal(ts.isTunnelEditorEmbedLocation('localhost', `#token=${VALID_TOKEN}`), false);
    assert.equal(ts.isTunnelEditorEmbedLocation('', `#token=${VALID_TOKEN}`), false);
  });

  it('CDK-R70-04b: App.tsx treats tunnel embed as local storage mode + skips onboarding while keeping the login-gate condition intact', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /import \{ isTunnelEditorEmbedLocation \} from '\.\.\/sdk\/tunnel-shell';/);
    assert.match(app, /isTunnelEditorEmbedLocation\(window\.location\.hostname, window\.location\.hash\)/);
    assert.match(app, /if \(tunnelEmbed\) return 'local';/);
    assert.match(app, /useState<boolean>\(\(\) => \(tunnelEmbed \? false : !hasCompletedOnboarding\(\)\)\)/);
    // The original gate condition (asserted by p0-onboarding-cdx) must stay byte-identical.
    assert.match(app, /if\s*\(\s*!isElectron\s*&&\s*!googleAuth\s*&&\s*storageMode\s*!==\s*'local'\s*\)/);
    assert.match(app, /tunnelMode=\{tunnelEmbed\}/);
    // Studio topbar hides the Drive login button in tunnel mode and shows the tunnel badge.
    assert.match(app, /내 PC 터널/);
    assert.match(app, /\{!tunnelEmbed && \(\s*<button/);
    assert.match(app, /aria-label="Google Drive 로그인"/);
  });

  it('CDK-R70-04c: HomeScreen tunnelMode replaces the Drive login button with a "내 PC 터널 · 로그인 불필요" badge and hides the Drive list', () => {
    const home = readLf('src/panels/HomeScreen.tsx');
    assert.match(home, /tunnelMode\?: boolean;/);
    assert.match(home, /data-testid="codock-tunnel-mode-badge"/);
    assert.match(home, /내 PC 터널 · 로그인 불필요/);
    assert.match(home, /\) : tunnelMode \? \(/);
    assert.match(home, /\{googleAuth && !tunnelMode && \(/);
    // The Drive login button still keeps its CDK-R57 assertion shape.
    assert.match(home, /disabled=\{driveBusy\}\s+aria-busy=\{driveBusy\}\s+onClick=\{onGoogleLogin\}/);
  });

  // ── CDK-R70-05: debounce undo grouping in the inspector ──

  it('CDK-R70-05a: classifyInspectorHistoryEdit merges consecutive edits within the window and refreshes the timestamp', () => {
    const g = require(path.join(ROOT, 'dist-electron/sdk/inspector-history-grouping.js'));
    const first = g.classifyInspectorHistoryEdit(null, { nodeId: 'txt_1', key: 'text', now: 1000 });
    assert.equal(first.action, 'new');
    const second = g.classifyInspectorHistoryEdit(first.state, { nodeId: 'txt_1', key: 'text', now: 1400 });
    assert.equal(second.action, 'merge');
    assert.equal(second.state.lastAt, 1400);
    // Debounce: the window restarts from the LAST keystroke, so 2100 (700ms after 1400) still merges
    // even though it is 1100ms after the first keystroke (Craft.js throttle would have split here).
    const third = g.classifyInspectorHistoryEdit(second.state, { nodeId: 'txt_1', key: 'text', now: 2100 });
    assert.equal(third.action, 'merge');
    // Idle longer than the window → new entry.
    const idle = g.classifyInspectorHistoryEdit(third.state, { nodeId: 'txt_1', key: 'text', now: 3100 });
    assert.equal(idle.action, 'new');
  });

  it('CDK-R70-05b: different node/key, backwards clock or exact boundary ends/starts groups correctly', () => {
    const g = require(path.join(ROOT, 'dist-electron/sdk/inspector-history-grouping.js'));
    const w = g.INSPECTOR_HISTORY_GROUP_MS;
    assert.equal(typeof w, 'number');
    const s0 = g.classifyInspectorHistoryEdit(null, { nodeId: 'a', key: 'text', now: 1000 }).state;
    assert.equal(g.classifyInspectorHistoryEdit(s0, { nodeId: 'a', key: 'label', now: 1100 }).action, 'new');
    assert.equal(g.classifyInspectorHistoryEdit(s0, { nodeId: 'b', key: 'text', now: 1100 }).action, 'new');
    assert.equal(g.classifyInspectorHistoryEdit(s0, { nodeId: 'a', key: 'text', now: 1000 + w }).action, 'merge');
    assert.equal(g.classifyInspectorHistoryEdit(s0, { nodeId: 'a', key: 'text', now: 1000 + w + 1 }).action, 'new');
    assert.equal(g.classifyInspectorHistoryEdit(s0, { nodeId: 'a', key: 'text', now: 999 }).action, 'new');
    // invalid window falls back to the default
    assert.equal(
      g.classifyInspectorHistoryEdit(s0, { nodeId: 'a', key: 'text', now: 1000 + w }, Number.NaN).action,
      'merge',
    );
  });

  it('CDK-R70-05c: createInspectorHistoryGrouper keeps per-instance state, resets on demand and reports updates via peek()', () => {
    const g = require(path.join(ROOT, 'dist-electron/sdk/inspector-history-grouping.js'));
    let clock = 5000;
    const grouper = g.createInspectorHistoryGrouper(() => clock);
    assert.equal(grouper.decide('txt_1', 'text'), 'new');
    clock += 100;
    assert.equal(grouper.decide('txt_1', 'text'), 'merge');
    assert.equal(grouper.peek().lastAt, 5100);
    grouper.reset();
    assert.equal(grouper.peek(), null);
    assert.equal(grouper.decide('txt_1', 'text'), 'new');
    // explicit now overrides the injected clock
    assert.equal(grouper.decide('txt_1', 'text', 5101), 'merge');

    const other = g.createInspectorHistoryGrouper(() => clock);
    assert.equal(other.decide('txt_1', 'text'), 'new');
    assert.equal(other.peek().nodeId, 'txt_1');
    assert.equal(g.isInspectorTextEntryValue('abc'), true);
    assert.equal(g.isInspectorTextEntryValue(5), false);
    assert.equal(g.isInspectorTextEntryValue(null), false);
  });

  it('CDK-R70-05d: CraftCanvas routes text edits through the grouper (history.merge) and resets it on undo/redo and selection change', () => {
    const src = readLf('src/builder/CraftCanvas.tsx');
    assert.match(src, /import \{ createInspectorHistoryGrouper, isInspectorTextEntryValue \} from '\.\.\/\.\.\/sdk\/inspector-history-grouping';/);
    assert.match(src, /const inspectorHistoryGrouper = createInspectorHistoryGrouper\(\);/);
    assert.match(src, /if \(isInspectorTextEntryValue\(value\)\) \{/);
    assert.match(src, /inspectorHistoryGrouper\.decide\(selected\.id, key\) === 'merge'/);
    assert.match(src, /actions\.history\.merge\(\)/);
    assert.match(src, /inspectorHistoryGrouper\.reset\(\);/);
    // Selection change resets the typing group.
    assert.match(src, /useEffect\(\(\) => \{\s*inspectorHistoryGrouper\.reset\(\);\s*\}, \[selectedNodeId\]\);/);
    // Existing throttle guard (craft-canvas-inspector-a11y-perf) stays intact for non-text props.
    assert.match(src, /const INSPECTOR_HISTORY_THROTTLE_MS\s*=\s*\d+;/);
    assert.match(src, /actions\.history\.throttle\(INSPECTOR_HISTORY_THROTTLE_MS\)\.setProp\(selected\.id,/);
    // All undo/redo call sites reset the group before moving history (toolbar button, keyboard,
    // redo key).
    assert.match(src, /inspectorHistoryGrouper\.reset\(\);\s*actions\.history\.undo\(\);/);
    const undoResets = src.match(/inspectorHistoryGrouper\.reset\(\);\s*actions\.history\.undo\(\);/g) || [];
    assert.ok(undoResets.length >= 2, 'toolbar + keyboard undo must reset grouper');
    const redoResets = src.match(/inspectorHistoryGrouper\.reset\(\);\s*actions\.history\.redo\(\);/g) || [];
    assert.ok(redoResets.length >= 2, 'toolbar + keyboard redo must reset grouper');
  });

  it('CDK-R70-05e: the undo grouping micro-simulation gives ONE entry for a 10-character burst and two entries for two bursts', () => {
    const g = require(path.join(ROOT, 'dist-electron/sdk/inspector-history-grouping.js'));
    const grouper = g.createInspectorHistoryGrouper(() => 0);
    // simulate typing "안녕하세요 반갑습니다" at 120ms per character → one undo entry
    let now = 1000;
    const actions = [];
    for (let i = 0; i < 10; i += 1) {
      actions.push(grouper.decide('txt_1', 'text', now));
      now += 120;
    }
    assert.equal(actions.filter((a) => a === 'new').length, 1);
    assert.equal(actions.filter((a) => a === 'merge').length, 9);
    // pause 2s then type 3 more characters → exactly one new entry
    now += 2000;
    const second = [grouper.decide('txt_1', 'text', now), grouper.decide('txt_1', 'text', now + 120), grouper.decide('txt_1', 'text', now + 240)];
    assert.deepEqual(second, ['new', 'merge', 'merge']);
  });

  // ── CDK-R70-06: Blockly flyout compIds come from the real project UI ──

  it('CDK-R70-06a: pickPreferredCompId matches component types per block type and falls back to the first entry', () => {
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    const entries = [
      { compId: 'txt_title', type: 'CodockText', label: '제목' },
      { compId: 'btn_make_groups', type: 'CodockButton', label: '모둠 편성하기' },
      { compId: 'input_students', type: 'CodockTextarea', label: '학생 명단' },
      { compId: 'card_result', type: 'CardBox', label: '결과 카드' },
      { compId: 'prog_1', type: 'CodockProgress', label: '진행률' },
      { compId: 'img_1', type: 'CodockImage', label: '이미지' },
    ];
    assert.equal(blocks.pickPreferredCompId('codock_on_click', entries), 'btn_make_groups');
    assert.equal(blocks.pickPreferredCompId('codock_on_change', entries), 'input_students');
    assert.equal(blocks.pickPreferredCompId('codock_get_value', entries), 'input_students');
    assert.equal(blocks.pickPreferredCompId('codock_set_text', entries), 'txt_title');
    assert.equal(blocks.pickPreferredCompId('codock_set_visible', entries), 'card_result');
    assert.equal(blocks.pickPreferredCompId('codock_set_progress', entries), 'prog_1');
    assert.equal(blocks.pickPreferredCompId('codock_set_image', entries), 'img_1');
    // no type match → first valid entry
    const onlyText = [{ compId: 'txt_only', type: 'CodockText' }];
    assert.equal(blocks.pickPreferredCompId('codock_on_click', onlyText), 'txt_only');
    assert.equal(blocks.pickPreferredCompId('codock_on_click', []), '');
    assert.equal(blocks.pickPreferredCompId('codock_on_click', null), '');
    assert.equal(blocks.pickPreferredCompId('codock_on_click', [{ compId: '   ' }, null]), '');
  });

  it('CDK-R70-06b: setCodockCompIdOptions feeds the flyout blockxml with real compIds (and falls back to examples when empty)', () => {
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    blocks.setCodockCompIdOptions([
      { compId: 'btn_make_groups', type: 'CodockButton', label: '모둠 편성하기' },
      { compId: 'input_students', type: 'CodockTextarea', label: '학생 명단' },
    ]);
    assert.equal([...blocks.getProjectCompIdEntries().map((e) => e.compId)].join(','), 'btn_make_groups,input_students');
    assert.equal(
      blocks.buildToolboxBlockXml('codock_on_click'),
      '<block type="codock_on_click"><field name="COMP_ID">btn_make_groups</field></block>',
    );
    assert.equal(
      blocks.buildToolboxBlockXml('codock_on_change'),
      '<block type="codock_on_change"><field name="COMP_ID">input_students</field></block>',
    );
    const tb = blocks.getCodockToolbox('bodock-web');
    const eventCat = tb.contents.find((c) => c.name === 'UI 이벤트');
    const onClick = eventCat.contents.find((b) => b.type === 'codock_on_click');
    assert.equal(onClick.kind, 'block');
    assert.equal(onClick.blockxml, '<block type="codock_on_click"><field name="COMP_ID">btn_make_groups</field></block>');
    const onStart = eventCat.contents.find((b) => b.type === 'codock_on_start');
    assert.equal(onStart.blockxml, undefined);
    // toast block (no COMP_ID) never carries blockxml
    const actionsCat = tb.contents.find((c) => c.name === '앱 기본 · 저장소 · OS');
    assert.equal(actionsCat.contents.find((b) => b.type === 'codock_toast').blockxml, undefined);

    // No project UI compIds → plain block entries (starter examples still selectable).
    blocks.setCodockCompIdOptions([]);
    assert.deepEqual(blocks.getProjectCompIdEntries(), []);
    const tbEmpty = blocks.getCodockToolbox('bodock-web');
    const emptyClick = tbEmpty.contents.find((c) => c.name === 'UI 이벤트').contents.find((b) => b.type === 'codock_on_click');
    assert.equal(emptyClick.blockxml, undefined);
    assert.equal(blocks.buildToolboxBlockXml('codock_on_click'), '<block type="codock_on_click"></block>');
    // non-array resets to defaults safely
    assert.doesNotThrow(() => blocks.setCodockCompIdOptions(null));
  });

  it('CDK-R70-06c: a flyout blockxml rendered in Blockly keeps the project compId and generates matching codock.ui calls', () => {
    const Blockly = require('blockly');
    const { javascriptGenerator } = require('blockly/javascript');
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    blocks.registerCodockBlocks();
    blocks.setCodockCompIdOptions([
      { compId: 'btn_make_groups', type: 'CodockButton', label: '모둠 편성하기' },
      { compId: 'input_students', type: 'CodockTextarea', label: '학생 명단' },
    ]);
    const ws = new Blockly.Workspace();
    try {
      const xml = `<xml xmlns="https://developers.google.com/blockly/xml">${blocks.buildToolboxBlockXml('codock_on_click')}</xml>`;
      Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), ws);
      const block = ws.getTopBlocks(false)[0];
      assert.equal(block.type, 'codock_on_click');
      assert.equal(block.getFieldValue('COMP_ID'), 'btn_make_groups');
      let code = javascriptGenerator.workspaceToCode(ws);
      assert.match(code, /codock\.ui\.onClick\("btn_make_groups"/);
      assert.equal(code.includes('btn_save'), false);

      // An existing block with a stale id keeps that id selectable (flagged as missing in the menu).
      block.setFieldValue('btn_save', 'COMP_ID');
      assert.equal(block.getFieldValue('COMP_ID'), 'btn_save');
      code = javascriptGenerator.workspaceToCode(ws);
      assert.match(code, /codock\.ui\.onClick\("btn_save"/);
    } finally {
      ws.dispose();
      blocks.setCodockCompIdOptions([]);
    }
    const src = readLf('src/logic/codockBlocks.ts');
    assert.match(src, /없는 UI ID/);
    const wsSrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(wsSrc, /const compIdSignature = compIds\.map\(/);
    assert.match(wsSrc, /\}, \[projectKind, sdkExtensions, compIdSignature\]\);/);
  });

  it('CDK-R70-06d: toolbox compIds XML-escape special characters and never emit a script-breaking payload', () => {
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    blocks.setCodockCompIdOptions([{ compId: 'btn_"><script>alert(1)</script>', type: 'CodockButton' }]);
    const xml = blocks.buildToolboxBlockXml('codock_on_click');
    assert.equal(xml.includes('<script>'), false);
    assert.match(xml, /&lt;script&gt;/);
    assert.match(xml, /&quot;/);
    // The generated block XML still parses in Blockly.
    const Blockly = require('blockly');
    const ws = new Blockly.Workspace();
    try {
      const dom = Blockly.utils.xml.textToDom(`<xml xmlns="https://developers.google.com/blockly/xml">${xml}</xml>`);
      Blockly.Xml.domToWorkspace(dom, ws);
      const block = ws.getTopBlocks(false)[0];
      assert.equal(block.getFieldValue('COMP_ID'), 'btn_"><script>alert(1)</script>');
    } finally {
      ws.dispose();
      blocks.setCodockCompIdOptions([]);
    }
  });

  // ── CDK-R70-07/08: tunnel editor server CORS + fd hardening ──

  it('CDK-R70-07a: /api/session allows the two Codock shell origins (GET + CORS preflight) and rejects every other origin/path', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r70-cors-'));
    const server = new TunnelEditorServer({ workspaceDir: path.join(tmpDir, 'work'), serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const port = status.port;

      // Preflight (no Authorization header on OPTIONS) → 204 with CORS headers.
      const pre = await httpRequest({
        port,
        reqPath: '/api/session',
        method: 'OPTIONS',
        headers: {
          Origin: 'https://codock.753210.xyz',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization',
        },
      });
      assert.equal(pre.status, 204);
      assert.equal(pre.headers['access-control-allow-origin'], 'https://codock.753210.xyz');
      assert.match(String(pre.headers['access-control-allow-headers']), /Authorization/i);
      assert.match(String(pre.headers['access-control-allow-methods']), /GET/);
      assert.equal(pre.headers['access-control-allow-credentials'], undefined);
      assert.match(String(pre.headers.vary), /Origin/);

      // GET from the shell origin with Bearer → 200 + ACAO.
      const ok = await httpRequest({
        port,
        reqPath: '/api/session',
        headers: { Origin: 'https://edit.codock.753210.xyz', Authorization: `Bearer ${token}` },
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.headers['access-control-allow-origin'], 'https://edit.codock.753210.xyz');
      assert.equal(JSON.parse(ok.body).mcp, false);

      // Missing/wrong Bearer from the shell origin → 401 (still CORS-readable so the shell can show ③).
      const unauth = await httpRequest({ port, reqPath: '/api/session', headers: { Origin: 'https://codock.753210.xyz' } });
      assert.equal(unauth.status, 401);
      assert.equal(unauth.headers['access-control-allow-origin'], 'https://codock.753210.xyz');

      // Shell origin is NOT allowed on any other /api/* route or preflight.
      const project = await httpRequest({
        port,
        reqPath: '/api/project',
        headers: { Origin: 'https://codock.753210.xyz', Authorization: `Bearer ${token}` },
      });
      assert.equal(project.status, 403);
      assert.equal(project.headers['access-control-allow-origin'], undefined);
      const health = await httpRequest({ port, reqPath: '/api/health', headers: { Origin: 'https://codock.753210.xyz' } });
      assert.equal(health.status, 403);
      const preOther = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'OPTIONS',
        headers: { Origin: 'https://codock.753210.xyz', 'Access-Control-Request-Method': 'GET' },
      });
      assert.equal(preOther.status, 403);

      // Any other origin (including a look-alike) is rejected with no CORS header.
      for (const evil of ['https://evil.example.com', 'https://codock.753210.xyz.evil.com', 'null']) {
        const res = await httpRequest({ port, reqPath: '/api/session', headers: { Origin: evil, Authorization: `Bearer ${token}` } });
        assert.equal(res.status, 403, `origin ${evil} must be rejected`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
        const opt = await httpRequest({
          port,
          reqPath: '/api/session',
          method: 'OPTIONS',
          headers: { Origin: evil, 'Access-Control-Request-Method': 'GET' },
        });
        assert.equal(opt.status, 403);
      }
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R70-07b: OPTIONS never reaches a protected handler and only /api/session advertises CORS', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /import \{\s*[\s\S]*?isAllowedTunnelShellOrigin,[\s\S]*?\} from '\.\.\/\.\.\/sdk\/tunnel-shell';/);
    assert.match(src, /const isShellSessionProbe = shellOrigin !== null && pathname === '\/api\/session' && \(method === 'GET' \|\| method === 'OPTIONS'\);/);
    assert.match(src, /if \(method === 'OPTIONS'\) \{[\s\S]{0,500}res\.writeHead\(204\);/);
    assert.match(src, /res\.setHeader\('Access-Control-Allow-Headers', 'Authorization, Accept'\);/);
    assert.match(src, /if \(!isShellSessionProbe && !isAllowedTunnelEditorOrigin\(req\.headers\.origin, this\.tunnelUrl\)\)/);
    assert.doesNotMatch(src, /Access-Control-Allow-Origin', '\*'/);
    assert.doesNotMatch(src, /Access-Control-Allow-Credentials/);
  });

  it('CDK-R70-08a: /api/project opens the project with O_NOFOLLOW + fstatSync (no lstat→read TOCTOU) and still serves valid JSON', async () => {
    if (process.platform === 'win32') return; // symlink creation needs privileges on Windows runners
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r70-project-'));
    const workspaceDir = path.join(tmpDir, 'work');
    fs.mkdirSync(workspaceDir, { recursive: true });
    const secretPath = path.join(tmpDir, 'secret.json');
    fs.writeFileSync(secretPath, JSON.stringify({ secret: 'TOP-SECRET' }));
    const projectPath = path.join(workspaceDir, 'codock.project.json');
    fs.symlinkSync(secretPath, projectPath);
    const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const symlinkRead = await httpRequest({ port: status.port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(symlinkRead.status, 404);
      assert.equal(symlinkRead.body.includes('TOP-SECRET'), false);

      // Replace the symlink with a real project file → served normally.
      fs.unlinkSync(projectPath);
      fs.writeFileSync(projectPath, JSON.stringify({ meta: { id: 'ok', name: '정상' } }));
      const okRead = await httpRequest({ port: status.port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(okRead.status, 200);
      assert.equal(JSON.parse(okRead.body).project.meta.id, 'ok');
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    // CDK-R73-03: the O_NOFOLLOW + fstat open moved from fs.*Sync to fs.promises (same TOCTOU guard).
    assert.match(src, /fs\.promises\.open\(projectPath, fs\.constants\.O_RDONLY \| noFollow\)/);
    assert.match(src, /await fh\.stat\(\)/);
    assert.doesNotMatch(src, /fs\.readFileSync\(projectPath, 'utf8'\)/);
  });

  it('CDK-R70-08b: static files are opened once with O_NOFOLLOW on the validated fd; symlinks escaping dist are never served', async () => {
    if (process.platform === 'win32') return;
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r70-static-'));
    const serveDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(serveDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(serveDir, 'index.html'), '<!doctype html><div id="root"></div>');
    fs.writeFileSync(path.join(serveDir, 'assets', 'app.js'), 'console.log(1);');
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'TOP-SECRET');
    fs.symlinkSync(path.join(tmpDir, 'secret.txt'), path.join(serveDir, 'leak.txt'));
    const server = new TunnelEditorServer({ workspaceDir: path.join(tmpDir, 'work'), serveDir, port: 0 });
    try {
      const status = await server.start();
      const ok = await httpRequest({ port: status.port, reqPath: '/assets/app.js' });
      assert.equal(ok.status, 200);
      assert.match(ok.headers['content-type'], /javascript/);
      const head = await httpRequest({ port: status.port, reqPath: '/index.html', method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.body, '');
      const leak = await httpRequest({ port: status.port, reqPath: '/leak.txt' });
      assert.ok(leak.status === 403 || leak.status === 404);
      assert.equal(leak.body.includes('TOP-SECRET'), false);
      const spa = await httpRequest({ port: status.port, reqPath: '/some/route' });
      assert.equal(spa.status, 200);
      assert.match(spa.body, /id="root"/);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /fs\.openSync\(realFile, fs\.constants\.O_RDONLY \| noFollow\)/);
    assert.match(src, /fs\.createReadStream\('', \{ fd, autoClose: true \}\)/);
    assert.doesNotMatch(src, /fs\.createReadStream\(realFile\)/);
  });

  // ── CDK-R70-09/10: URL ref hardening, iOS Xcode check, invariants, audit report ──

  it('CDK-R70-09: isSafeBodockSdkRef rejects traversal/dot refs and buildBodockSdkUrlReference falls back to HEAD', () => {
    const sdk = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk-extension.js'));
    assert.equal(sdk.isSafeBodockSdkRef('main'), true);
    assert.equal(sdk.isSafeBodockSdkRef('v1.2.3'), true);
    assert.equal(sdk.isSafeBodockSdkRef('release-2026.12'), true);
    for (const bad of ['..', '...', 'a..b', '../main', 'main/..', '-main', '.hidden', 'ref.', 'ref.lock', 'a@{b', 'bad ref', '', null, undefined, 'a'.repeat(200)]) {
      assert.equal(sdk.isSafeBodockSdkRef(bad), false, `ref ${String(bad)} must be rejected`);
    }
    assert.equal(sdk.buildBodockSdkUrlReference('...').ref, 'HEAD');
    assert.equal(sdk.buildBodockSdkUrlReference('a..b').ref, 'HEAD');
    assert.equal(sdk.buildBodockSdkUrlReference('v1.2.3').manifestUrl, 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/v1.2.3/codock-sdk.json');
    const urls = sdk.resolveBodockSdkAssetUrls();
    assert.equal(urls.live.bundle, 'https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js');
    assert.equal(urls.planned.bundle, 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js');
  });

  it('CDK-R70-10a: build-flutter-local.mjs requires the full Xcode app for iOS and its header lists ios (not web)', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    assert.match(src, /--target windows\|macos\|linux\|apk\|ios/);
    assert.doesNotMatch(src, /apk\|web\]/);
    assert.match(src, /const xcodeRes = spawnSync\('xcodebuild', \['-version'\]/);
    assert.match(src, /\/\^Xcode\\b\/m\.test\(xcodeRes\.stdout \|\| ''\)/);
    assert.match(src, /Xcode 앱 \(xcodebuild -version\)/);
    assert.match(src, /Command Line Tools만으로는 iOS 빌드 불가/);
    // --target ios --check-only still exits 0 on non-macOS and explains the macOS requirement.
    const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-flutter-local.mjs'), '--target', 'ios', '--check-only'], {
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(run.status, 0, run.stderr);
    if (process.platform !== 'darwin') {
      assert.match(run.stdout, /iOS 빌드는 macOS \+ Xcode가 필요합니다/);
    }
  });

  it('CDK-R70-10b: Round 70 audit report documents CDK-R70-01..10 against the main@04d26ce baseline and the new test count', () => {
    const report = readLf('audit/codock_deep_audit_round70_2026-12-27.md');
    for (const id of ['CDK-R70-01', 'CDK-R70-02', 'CDK-R70-03', 'CDK-R70-04', 'CDK-R70-05', 'CDK-R70-06', 'CDK-R70-07', 'CDK-R70-08', 'CDK-R70-09', 'CDK-R70-10']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /04d26ce/);
    assert.match(report, /1,366/);
    assert.match(report, /1,40\d/);
    assert.match(report, /local-project-library/);
    assert.match(report, /inspector-history-grouping/);
    assert.match(report, /TunnelShell/);
  });

  it('CDK-R70-10c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch in new files', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-shell.ts',
      'electron/cli/tunnelEditorServer.ts',
      'src/panels/TunnelShell.tsx',
      'sdk/local-project-library.ts',
      'sdk/inspector-history-grouping.ts',
      'src/panels/HomeScreen.tsx',
      'src/builder/CraftCanvas.tsx',
      'src/logic/codockBlocks.ts',
      'scripts/build-flutter-local.mjs',
      'sdk/codock-sdk-extension.ts',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
  });
});

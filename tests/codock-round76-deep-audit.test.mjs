import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

function nodeSha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

const syncModule = () => require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
const libraryModule = () => require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));

const VALID_TOKEN = `cdk_${'a1b2c3d4e5f6'.repeat(3)}`;

function makeProject(overrides = {}) {
  return {
    schemaVersion: 2,
    meta: {
      id: 'r76-app',
      name: 'R76 편집기',
      version: '0.9.8',
      author: 'hiJiwho',
      description: 'R76 테스트용 앱',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { padding: 24 }, nodes: [] },
    }),
    blocksXml: '<xml xmlns="https://developers.google.com/blockly/xml"></xml>',
    tsCode: 'codock.toast("안녕하세요", "info");\n',
    dartCode: '',
    ...overrides,
  };
}

/** Temporarily replaces globalThis.crypto (configurable in Node 22) and always restores it. */
async function withCrypto(value, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', { value, configurable: true, writable: true });
    return await fn();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
  }
}

describe('Codock Round 76 — large-project SHA-256 via WebCrypto + reference hash memo, static audit guards (CDK-R76-01..07)', () => {
  // ── CDK-R76-01: async sha256Hex via crypto.subtle (sync fallback kept) ──

  it('CDK-R76-01a: sha256HexAsync matches node:crypto SHA-256 for ASCII, UTF-8, empty and block-boundary lengths', async () => {
    const sync = syncModule();
    const samples = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(65),
      '한글 텍스트 🎉 mixed 123',
      'codock.toast("안녕하세요", "info");\n'.repeat(50),
    ];
    for (const text of samples) {
      const expected = nodeSha256(text);
      // default threshold → pure-JS sync path inside the async wrapper
      assert.equal(await sync.sha256HexAsync(text), expected);
      assert.equal(sync.sha256Hex(text), expected);
      // minChars: 0 → forces the WebCrypto crypto.subtle.digest path
      assert.equal(await sync.sha256HexAsync(text, 0), expected);
    }
    assert.equal(await sync.sha256HexAsync(undefined), nodeSha256(''));
    assert.equal(await sync.sha256HexAsync(null), nodeSha256(''));
  });

  it('CDK-R76-01b: large payloads use crypto.subtle.digest above TUNNEL_SUBTLE_HASH_MIN_CHARS and pure JS below it', async () => {
    const sync = syncModule();
    assert.equal(sync.TUNNEL_SUBTLE_HASH_MIN_CHARS, 1_048_576);
    assert.equal(sync.isSubtleSha256Available(), true, 'Node 22 exposes WebCrypto');
    let calls = 0;
    const webcrypto = crypto.webcrypto;
    await withCrypto(
      {
        subtle: {
          digest: async (algorithm, data) => {
            calls += 1;
            return webcrypto.subtle.digest(algorithm, data);
          },
        },
      },
      async () => {
        assert.equal(sync.isSubtleSha256Available(), true);
        const small = '가'.repeat(1000);
        assert.equal(await sync.sha256HexAsync(small), nodeSha256(small));
        assert.equal(calls, 0, 'below the threshold the sync pure-JS SHA-256 is used');
        const big = '가'.repeat(1_100_000); // 1.1M UTF-16 code units ≥ 1,048,576 (≈3.3 MB UTF-8)
        assert.equal(await sync.sha256HexAsync(big), nodeSha256(big));
        assert.equal(calls, 1, 'above the threshold crypto.subtle.digest is used exactly once');
      },
    );
  });

  it('CDK-R76-01c: falls back to the pure-JS sha256Hex when crypto.subtle is missing or throws', async () => {
    const sync = syncModule();
    const text = '가나다 abc '.repeat(2000);
    const expected = nodeSha256(text);

    await withCrypto(undefined, async () => {
      assert.equal(sync.isSubtleSha256Available(), false);
      assert.equal(await sync.sha256HexAsync(text, 0), expected);
    });
    await withCrypto({}, async () => {
      assert.equal(sync.isSubtleSha256Available(), false);
      assert.equal(await sync.sha256HexAsync(text, 0), expected);
    });
    await withCrypto(
      { subtle: { digest: async () => { throw new Error('subtle unavailable'); } } },
      async () => {
        assert.equal(sync.isSubtleSha256Available(), true);
        assert.equal(await sync.sha256HexAsync(text, 0), expected);
      },
    );
    await withCrypto(
      { subtle: { digest: async () => new ArrayBuffer(16) } },
      async () => {
        // a non-32-byte digest is rejected → pure-JS fallback still returns the real SHA-256
        assert.equal(await sync.sha256HexAsync(text, 0), expected);
      },
    );
  });

  it('CDK-R76-01d: computeTunnelProjectContentHashAsync equals the sync canonical hash (order independent, change sensitive)', async () => {
    const sync = syncModule();
    const a = makeProject({ meta: { ...makeProject().meta, id: 'r76-a' }, tsCode: 'x();\n' });
    const b = { tsCode: 'x();\n', meta: { defaultSpanY: 2, defaultSpanX: 2, widgetEnabled: true, category: 'education', description: 'R76 테스트용 앱', author: 'hiJiwho', version: '0.9.8', name: 'R76 편집기', id: 'r76-a' }, blocksXml: a.blocksXml, uiJson: a.uiJson, schemaVersion: 2, dartCode: '' };
    const hashA = sync.computeTunnelProjectContentHash(a);
    assert.equal(await sync.computeTunnelProjectContentHashAsync(a), hashA);
    assert.equal(await sync.computeTunnelProjectContentHashAsync(a, { minChars: 0 }), hashA);
    assert.equal(await sync.computeTunnelProjectContentHashAsync(b, { minChars: 0 }), hashA);
    const edited = makeProject({ meta: a.meta, tsCode: 'y();\n' });
    assert.notEqual(await sync.computeTunnelProjectContentHashAsync(edited, { minChars: 0 }), hashA);
    assert.equal(await sync.computeTunnelProjectContentHashAsync(undefined), sync.computeTunnelProjectContentHash(undefined));
  });

  it('CDK-R76-01e: source guard — async subtle helper with pure-JS fallback, WebCrypto via globalThis only (no imports)', () => {
    const src = readLf('sdk/tunnel-project-sync.ts');
    assert.match(src, /export const TUNNEL_SUBTLE_HASH_MIN_CHARS = 1_048_576;/);
    assert.match(src, /export function isSubtleSha256Available\(\): boolean \{/);
    assert.match(src, /export async function sha256HexAsync\(/);
    assert.match(src, /export async function computeTunnelProjectContentHashAsync\(/);
    assert.match(src, /subtle\.digest\('SHA-256', utf8EncodeForSubtle\(text\)\)/);
    assert.match(src, /new TextEncoder\(\)\.encode\(text\)/);
    assert.match(src, /return sha256Hex\(text\);/);
    assert.doesNotMatch(src, /from 'node:crypto'|from 'crypto'|require\(/);
  });

  it('CDK-R76-01f: App.tsx timer awaits the memoized async hash, re-checks cancellation/snapshot, and saves the captured snapshot', () => {
    const app = readLf('src/App.tsx');
    const idx = app.indexOf('// CDK-R73-01: tunnel embed mode — debounced auto-save of the PC workspace file');
    const slice = app.slice(idx, idx + 5600);
    assert.match(slice, /let cancelled = false;\s*const timer = window\.setTimeout\(\(\) => \{/);
    assert.match(slice, /const snapshot = latestProjectRef\.current;\s*void \(async \(\) => \{/);
    assert.match(slice, /const currentHash = await resolveTunnelProjectHashAsync\(tunnelProjectHashMemoRef\.current, snapshot\);/);
    assert.match(slice, /if \(cancelled \|\| !isMountedRef\.current \|\| latestProjectRef\.current !== snapshot\) return;/);
    assert.match(slice, /void saveTunnelProjectToPc\(snapshot, projectLoadGenRef\.current, \{ auto: true \}\);/);
    assert.match(slice, /cancelled = true;\s*window\.clearTimeout\(timer\);/);
    // No synchronous hash or JSON.stringify of the project inside the effect itself.
    assert.doesNotMatch(slice, /computeTunnelProjectContentHash\(|buildTunnelProjectSaveBody\(/);
    // Still one memoized timer-driven hash — the old direct sync call is gone.
    assert.doesNotMatch(app, /const currentHash = computeTunnelProjectContentHash\(latestProjectRef\.current\);/);
  });

  // ── CDK-R76-02: reference-identity hash memo + memoized seed hash ──

  it('CDK-R76-02a: resolveTunnelProjectHashSync returns the memoized hash for the same object reference', () => {
    const sync = syncModule();
    const memo = sync.createTunnelProjectHashMemo();
    const project = makeProject();
    const expected = sync.computeTunnelProjectContentHash(project);
    assert.equal(sync.resolveTunnelProjectHashSync(memo, project), expected);
    assert.equal(memo.project, project);
    assert.equal(memo.hash, expected);
    // In-place mutation proves the second call is an O(1) reference hit (no re-hash happened).
    project.tsCode = 'mutated after memoization();\n';
    assert.equal(sync.resolveTunnelProjectHashSync(memo, project), expected);
    // A new object reference misses the memo and hashes its own content.
    const fresh = makeProject();
    const freshHash = sync.resolveTunnelProjectHashSync(memo, fresh);
    assert.equal(freshHash, expected, 'same content → same canonical hash');
    assert.equal(memo.project, fresh);
  });

  it('CDK-R76-02b: resolveTunnelProjectHashAsync reuses the memo by identity and computes on a miss', async () => {
    const sync = syncModule();
    const memo = sync.createTunnelProjectHashMemo();
    const project = makeProject();
    const expected = sync.computeTunnelProjectContentHash(project);
    assert.equal(await sync.resolveTunnelProjectHashAsync(memo, project), expected);
    project.tsCode = 'mutated after async memoization();\n';
    assert.equal(await sync.resolveTunnelProjectHashAsync(memo, project), expected);
    const edited = makeProject({ tsCode: 'edited();\n' });
    const editedHash = await sync.resolveTunnelProjectHashAsync(memo, edited);
    assert.notEqual(editedHash, expected);
    assert.equal(editedHash, sync.computeTunnelProjectContentHash(edited));
    // A null/undefined memo still works (no caching) and matches the sync helper.
    assert.equal(await sync.resolveTunnelProjectHashAsync(null, edited), editedHash);
    assert.equal(await sync.resolveTunnelProjectHashAsync(undefined, edited), editedHash);
  });

  it('CDK-R76-02c: remember/peek helpers validate the 64-hex hash and null inputs', () => {
    const sync = syncModule();
    const memo = sync.createTunnelProjectHashMemo();
    assert.deepEqual(memo, { project: null, hash: null });
    const project = makeProject();
    const hash = sync.computeTunnelProjectContentHash(project);
    assert.equal(sync.peekTunnelProjectHashMemo(memo, project), null);
    // Uppercase hex / short strings are not accepted as a canonical content hash.
    assert.equal(sync.rememberTunnelProjectHashMemo(memo, project, hash.toUpperCase()), null);
    assert.equal(sync.rememberTunnelProjectHashMemo(memo, project, 'abc'), null);
    assert.equal(memo.project, null);
    assert.equal(sync.rememberTunnelProjectHashMemo(memo, project, hash), hash);
    assert.equal(sync.peekTunnelProjectHashMemo(memo, project), hash);
    assert.equal(sync.peekTunnelProjectHashMemo(memo, makeProject()), null);
    assert.equal(sync.peekTunnelProjectHashMemo(null, project), null);
    assert.equal(sync.peekTunnelProjectHashMemo(memo, null), null);
    assert.equal(sync.rememberTunnelProjectHashMemo(null, project, hash), hash);
    // Two memos are independent.
    const other = sync.createTunnelProjectHashMemo();
    assert.equal(sync.peekTunnelProjectHashMemo(other, project), null);
  });

  it('CDK-R76-02d: resolveTunnelAutoSaveContentChanged accepts a memoized seed hash and falls back to the seed object', () => {
    const sync = syncModule();
    const seed = makeProject();
    const seedHash = sync.computeTunnelProjectContentHash(seed);
    const edited = makeProject({ tsCode: 'codock.toast("편집", "info");\n' });
    const editedHash = sync.computeTunnelProjectContentHash(edited);
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, newProjectSeedHash: seedHash, currentHash: seedHash }),
      false,
    );
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, newProjectSeedHash: seedHash, currentHash: editedHash }),
      true,
    );
    // Invalid memo value → computes the seed hash from the seed object (R75 behaviour kept).
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, newProjectSeedHash: 'not-a-hash', currentHash: seedHash }),
      false,
    );
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, newProjectSeedHash: null, currentHash: editedHash }),
      true,
    );
    // The PC baseline always wins over the seed hash.
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: editedHash, newProjectSeed: seed, newProjectSeedHash: seedHash, currentHash: editedHash }),
      false,
    );
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: editedHash, newProjectSeed: seed, newProjectSeedHash: seedHash, currentHash: seedHash }),
      true,
    );
  });

  it('CDK-R76-02e: App.tsx wires both hash memos — load baselines remembered, post-PUT/seed hashes memoized', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelProjectHashMemoRef = useRef<TunnelProjectHashMemo<CodockProject>>\(createTunnelProjectHashMemo\(\)\);/);
    assert.match(app, /const tunnelNewProjectSeedHashMemoRef = useRef<TunnelProjectHashMemo<CodockProject>>\(createTunnelProjectHashMemo\(\)\);/);
    assert.match(app, /import \{[\s\S]*?createTunnelProjectHashMemo,[\s\S]*?rememberTunnelProjectHashMemo,[\s\S]*?resolveTunnelProjectHashAsync,[\s\S]*?resolveTunnelProjectHashSync,[\s\S]*?type TunnelProjectHashMemo,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
    // All four load/reload paths remember the loaded object's baseline hash.
    const rememberLoads = app.match(/rememberTunnelProjectHashMemo\(tunnelProjectHashMemoRef\.current, loaded, tunnelLastSyncedHashRef\.current\);/g) ?? [];
    assert.equal(rememberLoads.length, 4, 'GET 200 / open-PC / PC re-check / reload-PC must remember the loaded hash');
    // PUT 200 baseline reuses the memoized hash of the exact saved snapshot.
    assert.match(app, /tunnelLastSyncedHashRef\.current = resolveTunnelProjectHashSync\(tunnelProjectHashMemoRef\.current, currentProject\);/);
    // The new-project seed hash goes through its own memo.
    assert.match(app, /const seed = tunnelNewProjectSeedRef\.current;\s*const newProjectSeedHash = seed !== null\s*\?\s*resolveTunnelProjectHashSync\(tunnelNewProjectSeedHashMemoRef\.current, seed\)\s*:\s*null;/);
  });

  it('CDK-R76-02f: simulation — load → edit → save → offline retry reuses the memo; new-project seed hashes once', async () => {
    const sync = syncModule();
    const memo = sync.createTunnelProjectHashMemo();
    const seedMemo = sync.createTunnelProjectHashMemo();
    const pc = makeProject();
    const pcHash = sync.computeTunnelProjectContentHash(pc);
    // GET 200 remembers the loaded project hash by identity.
    sync.rememberTunnelProjectHashMemo(memo, pc, pcHash);
    // The first debounce timer after load is a memo hit → unchanged, nothing to save.
    const loadHash = await sync.resolveTunnelProjectHashAsync(memo, pc);
    assert.equal(loadHash, pcHash);
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: pcHash, newProjectSeed: null, currentHash: loadHash }), false);
    // Edit → a new project object → a new hash → schedule the save.
    const edited = makeProject({ tsCode: 'codock.toast("편집", "info");\n' });
    const editedHash = await sync.resolveTunnelProjectHashAsync(memo, edited);
    assert.notEqual(editedHash, pcHash);
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: pcHash, newProjectSeed: null, currentHash: editedHash }), true);
    // PUT 200 baseline uses the memoized hash of the same snapshot (sync resolver hit).
    assert.equal(sync.resolveTunnelProjectHashSync(memo, edited), editedHash);
    // Offline retry backoff re-hashes the same snapshot on each attempt → memo hit, same answer.
    for (let i = 0; i < 3; i += 1) {
      assert.equal(await sync.resolveTunnelProjectHashAsync(memo, edited), editedHash);
    }
    // 404 new-project: the studio-entry seed is hashed once; edits compare against the memoized seed hash.
    const seed = makeProject();
    const seedHash = sync.resolveTunnelProjectHashSync(seedMemo, seed);
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, newProjectSeedHash: seedHash, currentHash: seedHash }),
      false,
    );
    const firstEdit = makeProject({ tsCode: 'codock.toast("첫 편집");\n' });
    const firstEditHash = await sync.resolveTunnelProjectHashAsync(memo, firstEdit);
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, newProjectSeedHash: seedHash, currentHash: firstEditHash }),
      true,
    );
  });

  // ── CDK-R76-03 (R76-CAND-03): Audit — tunnelEditorServer.writeJson ended-response guard ──

  it('CDK-R76-03a: writeJson ignores an already-ended or destroyed ServerResponse (no late writeHead/end)', () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const server = new TunnelEditorServer({
      workspaceDir: path.join(ROOT, 'tests', '__r76_ws__'),
      serveDir: path.join(ROOT, 'tests', '__r76_dist__'),
      token: VALID_TOKEN,
      codockVersion: '0.9.8',
    });
    let headCalls = 0;
    let endCalls = 0;
    const ended = { writableEnded: true, destroyed: false, headersSent: false, writeHead() { headCalls += 1; }, end() { endCalls += 1; } };
    assert.doesNotThrow(() => server.writeJson(ended, 200, { ok: true }));
    assert.equal(headCalls, 0);
    assert.equal(endCalls, 0);
    const destroyed = { writableEnded: false, destroyed: true, headersSent: false, writeHead() { headCalls += 1; }, end() { endCalls += 1; } };
    assert.doesNotThrow(() => server.writeJson(destroyed, 500, { error: 'client gone' }));
    assert.equal(headCalls, 0);
    assert.equal(endCalls, 0);
  });

  it('CDK-R76-03b: writeJson still writes headers+JSON for a live response and only ends when headers were sent', () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const server = new TunnelEditorServer({
      workspaceDir: path.join(ROOT, 'tests', '__r76_ws__'),
      serveDir: path.join(ROOT, 'tests', '__r76_dist__'),
      token: VALID_TOKEN,
      codockVersion: '0.9.8',
    });
    const headers = {};
    let endBody = null;
    const live = {
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      status: 0,
      writeHead(status, h) {
        this.status = status;
        this.headersSent = true;
        Object.assign(headers, h);
      },
      end(body) {
        this.writableEnded = true;
        endBody = body;
      },
    };
    server.writeJson(live, 413, { error: 'Project file too large', code: 'TOO_LARGE' });
    assert.equal(live.status, 413);
    assert.match(headers['Content-Type'], /application\/json/);
    assert.deepEqual(JSON.parse(endBody), { error: 'Project file too large', code: 'TOO_LARGE' });

    let secondHeadCalls = 0;
    let secondBody = null;
    const headersSent = {
      writableEnded: false,
      destroyed: false,
      headersSent: true,
      writeHead() { secondHeadCalls += 1; },
      end(body) { secondBody = body; },
    };
    server.writeJson(headersSent, 200, { ok: true });
    assert.equal(secondHeadCalls, 0);
    assert.equal(secondBody, '{"ok":true}');
  });

  it('CDK-R76-03c: source guard — tunnelEditorServer.writeJson begins with the ended/destroyed guard', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /private writeJson\(res: ServerResponse, status: number, body: unknown\): void \{\s*\/\/ CDK-R76-03:[\s\S]*?if \(res\.writableEnded \|\| res\.destroyed\) return;\s*if \(!res\.headersSent\) \{/);
  });

  // ── CDK-R76-04: Audit — AntigravityPanel terminal cap narrowing ──

  it('CDK-R76-04a: appendCappedTerminalLine narrows non-string data before measuring total chars', () => {
    const src = readLf('src/panels/AntigravityPanel.tsx');
    const fnIdx = src.indexOf('export function appendCappedTerminalLine');
    assert.ok(fnIdx > -1);
    const fn = src.slice(fnIdx, fnIdx + 900);
    assert.match(fn, /const lineData = typeof next\[i\]\?\.data === 'string' \? next\[i\]\.data : String\(next\[i\]\?\.data \?\? ''\);/);
    assert.match(fn, /totalChars \+= lineData\.length;/);
    assert.doesNotMatch(fn, /totalChars \+= next\[i\]\.data\.length;/);
    // The pre-existing caps stay in place.
    assert.match(fn, /while \(next\.length > MAX_TERMINAL_LINES\)/);
    assert.match(fn, /rawData\.length > MAX_TERMINAL_CHUNK_CHARS/);
  });

  // ── CDK-R76-05: Audit — TunnelShell runSessionCheck sync-fetch guard ──

  it('CDK-R76-05a: TunnelShell runSessionCheck wraps fetch in try/catch, clears the timeout and marks offline', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /const timeout = createTimeoutSignal\(TUNNEL_SESSION_CHECK_TIMEOUT_MS\);\s*let request: Promise<Response>;\s*try \{\s*request = fetch\(`\$\{url\}\/api\/session`, \{/);
    assert.match(shell, /catch \{\s*\/\/ CDK-R76-05:[\s\S]*?timeout\.clear\(\);\s*setSessionState\('offline'\);\s*return;\s*\}/);
    assert.match(shell, /request\s*\.then\(\(res\) => \{/);
    assert.match(shell, /\.finally\(\(\) => timeout\.clear\(\)\);/);
    // The timer is cleared on both the sync-failure path and the settled-promise path.
    const clears = shell.match(/timeout\.clear\(\)/g) ?? [];
    assert.equal(clears.length, 2);
    // The original probe contract (Bearer header, no-store, no-referrer) is untouched.
    assert.match(shell, /Authorization: authHeader/);
    assert.match(shell, /cache: 'no-store'/);
    assert.match(shell, /referrerPolicy: 'no-referrer'/);
  });

  // ── CDK-R76-06: Audit — local-project-library non-array tolerance ──

  it('CDK-R76-06a: buildCopyName tolerates a non-array existingNames instead of throwing', () => {
    const lib = libraryModule();
    assert.equal(lib.buildCopyName('급식 알리미', null), '급식 알리미 (사본)');
    assert.equal(lib.buildCopyName('급식 알리미', undefined), '급식 알리미 (사본)');
    assert.equal(lib.buildCopyName('급식 알리미', 42), '급식 알리미 (사본)');
    assert.equal(lib.buildCopyName('급식 알리미', 'not-an-array'), '급식 알리미 (사본)');
    // Normal arrays behave as before.
    assert.equal(lib.buildCopyName('급식 알리미', ['급식 알리미 (사본)']), '급식 알리미 (사본 2)');
  });

  it('CDK-R76-06b: buildLocalCopyProjectId tolerates a non-array existingIds', () => {
    const lib = libraryModule();
    assert.equal(lib.buildLocalCopyProjectId('meal-app', null), 'meal-app-copy');
    assert.equal(lib.buildLocalCopyProjectId('meal-app', 7), 'meal-app-copy');
    assert.equal(lib.buildLocalCopyProjectId('meal-app', { length: 2 }), 'meal-app-copy');
    assert.equal(lib.buildLocalCopyProjectId('meal-app', ['meal-app-copy']), 'meal-app-copy-2');
  });

  it('CDK-R76-06c: collectKnownProjectIds skips non-array sources and keeps string ids only', () => {
    const lib = libraryModule();
    assert.deepEqual(
      lib.collectKnownProjectIds(['a', 'b'], null, undefined, 'not-an-array', { length: 2 }, ['c', 1, '  d  ', '']),
      ['a', 'b', 'c', 'd'],
    );
    assert.deepEqual(lib.collectKnownProjectIds(), []);
  });

  // ── CDK-R76-07: docs + immutable contracts ──

  it('CDK-R76-07a: Round 76 audit report documents CDK-R76-01..07 against the main@143b2c3 baseline and the 1,570 target', () => {
    const report = readLf('audit/codock_deep_audit_round76_2026-12-27.md');
    for (const id of ['CDK-R76-01', 'CDK-R76-02', 'CDK-R76-03', 'CDK-R76-04', 'CDK-R76-05', 'CDK-R76-06', 'CDK-R76-07']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /143b2c3/);
    assert.match(report, /1,549/);
    assert.match(report, /1,570/);
    assert.match(report, /sha256HexAsync/);
    assert.match(report, /crypto\.subtle/);
    assert.match(report, /TunnelProjectHashMemo/);
    assert.match(report, /resolveTunnelProjectHashAsync/);
    assert.match(report, /writeJson/);
    assert.match(report, /appendCappedTerminalLine/);
    assert.match(report, /runSessionCheck/);
    assert.match(report, /buildCopyName/);
  });

  it('CDK-R76-07b: user review guide gains a Round 76 section covering the async hash, memo and audit guards', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑭ Round 76/);
    for (const id of ['CDK-R76-01', 'CDK-R76-02', 'CDK-R76-03', 'CDK-R76-04', 'CDK-R76-05', 'CDK-R76-06', 'CDK-R76-07']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /crypto\.subtle/);
    assert.match(guide, /참조 동일성/);
    assert.match(guide, /1,570/);
  });

  it('CDK-R76-07c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch, workflows untouched', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-project-sync.ts',
      'sdk/local-project-library.ts',
      'electron/cli/tunnelEditorServer.ts',
      'src/panels/TunnelShell.tsx',
      'src/panels/AntigravityPanel.tsx',
      'tests/codock-round76-deep-audit.test.mjs',
      'audit/codock_deep_audit_round76_2026-12-27.md',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    // Pure sdk module: no Node/DOM imports (CDK-R76-01 uses globalThis WebCrypto only).
    const sync = readLf('sdk/tunnel-project-sync.ts');
    assert.doesNotMatch(sync, /from 'node:crypto'|from 'crypto'|require\(/);
    // Token stays memory-only in App.tsx.
    const app = readLf('src/App.tsx');
    assert.doesNotMatch(app, /\(\?<[=!]/);
    assert.match(app, /const tunnelTokenRef = useRef<string \| null>\(null\);/);
    for (const line of app.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//')) continue;
      if (/localStorage|sessionStorage/.test(line)) {
        assert.doesNotMatch(line, /tunnelTokenRef|readTunnelSessionTokenFromHash|\btoken\b/i, `storage line must not touch the tunnel token: ${trimmed}`);
      }
    }
    assert.doesNotMatch(app, /sessionStorage\.setItem/);
    // Cross-platform guard: .github workflows untouched by this round (macOS/Linux/Windows kept).
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
    assert.deepEqual(fs.readdirSync(path.join(ROOT, '.github/workflows')).sort(), ['build.yml']);
    assert.doesNotMatch(readLf('.github/workflows/build.yml'), /CDK-R76/);
  });
});

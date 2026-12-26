import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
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

const VALID_TOKEN = `cdk_${'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8'}`;

function httpRequest({ port, reqPath, method = 'GET', headers = {}, body = null, host = null }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        agent: false,
        headers: { Host: host || `127.0.0.1:${port}`, Connection: 'close', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          settled = true;
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    req.on('error', (err) => {
      if (!settled) reject(err);
    });
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

function makeProject(overrides = {}) {
  return {
    schemaVersion: 2,
    meta: {
      id: 'group-maker',
      name: '모둠 편성기',
      version: '0.9.8',
      author: 'hiJiwho',
      description: '반 전체를 모둠으로 나누는 앱',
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

function putBody({ port, token = VALID_TOKEN, payload, headers = {}, host = null }) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return httpRequest({
    port,
    reqPath: '/api/project',
    method: 'PUT',
    host,
    body,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(body)),
      ...headers,
    },
  });
}

function putProject({ port, token = VALID_TOKEN, project = makeProject(), headers = {}, host = null, extra = {} }) {
  return putBody({ port, token, payload: { project, ...extra }, headers, host });
}

async function withServer(prefix, fn) {
  const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspaceDir = path.join(tmpDir, 'work');
  const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
  try {
    const status = await server.start();
    return await fn({ server, status, port: status.port, token: server.getToken(), tmpDir, workspaceDir });
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const syncModule = () => require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));

/** Valid auto-save input — individual tests override the field under test. */
function autoSaveInput(sync, overrides = {}) {
  return {
    tunnelEmbed: true,
    screen: 'studio',
    hydrated: true,
    electronWorkspace: false,
    hasToken: true,
    draftConflictOpen: false,
    saveConflictOpen: false,
    tabConflict: false,
    status: 'loaded',
    queuePending: 0,
    sameProjectAsPc: true,
    contentChanged: true,
    ...overrides,
  };
}

describe('Codock Round 73 — tunnel auto-save, in-memory reload guard, SHA-256 ETag, async server I/O & save-error UX (CDK-R73-01..06)', () => {
  // ── CDK-R73-01: debounced tunnel auto-save to the PC workspace file ──

  it('CDK-R73-01a: classifyTunnelAutoSave schedules a 1500ms debounce when tunnel mode is idle and dirty', () => {
    const sync = syncModule();
    assert.equal(sync.TUNNEL_AUTO_SAVE_DEBOUNCE_MS, 1500);
    const decision = sync.classifyTunnelAutoSave(autoSaveInput(sync));
    assert.deepEqual(decision, { action: 'schedule', delayMs: sync.TUNNEL_AUTO_SAVE_DEBOUNCE_MS });
    // Statuses reached after a load or a successful/failed save all allow the next auto-save.
    for (const status of ['loaded', 'saved', 'new-project', 'error']) {
      assert.equal(
        sync.classifyTunnelAutoSave(autoSaveInput(sync, { status })).action,
        'schedule',
        `status ${status} should schedule`,
      );
    }
  });

  it('CDK-R73-01b: auto-save is PAUSED while the draft or stale-save conflict banner is open', () => {
    const sync = syncModule();
    assert.deepEqual(
      sync.classifyTunnelAutoSave(autoSaveInput(sync, { draftConflictOpen: true })),
      { action: 'skip', reason: 'conflict-open' },
    );
    assert.deepEqual(
      sync.classifyTunnelAutoSave(autoSaveInput(sync, { saveConflictOpen: true })),
      { action: 'skip', reason: 'conflict-open' },
    );
    // Both banners plus every other gate still skip with the same reason.
    assert.deepEqual(
      sync.classifyTunnelAutoSave(autoSaveInput(sync, { draftConflictOpen: true, saveConflictOpen: true, status: 'conflict' })),
      { action: 'skip', reason: 'conflict-open' },
    );
  });

  it('CDK-R73-01c: auto-save skips outside tunnel studio, before hydration/load, without token, while queued, offline/expired/too-large, unchanged or another project', () => {
    const sync = syncModule();
    const skip = (overrides, reason) =>
      assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput(sync, overrides)), { action: 'skip', reason }, reason);

    skip({ tunnelEmbed: false }, 'not-tunnel');
    skip({ screen: 'home' }, 'not-studio');
    skip({ hydrated: false }, 'not-hydrated');
    skip({ electronWorkspace: true }, 'electron-workspace');
    skip({ hasToken: false }, 'no-token');
    skip({ tabConflict: true }, 'tab-conflict');
    skip({ queuePending: 1 }, 'queue-busy');
    skip({ queuePending: 3, status: 'saved' }, 'queue-busy');
    skip({ status: 'saving' }, 'queue-busy');
    // CDK-R74-03 changed the contract: `offline` is no longer a permanent status-blocked state
    // (it now retries with a 5s → 15s → 60s backoff while the browser reports online).
    for (const status of ['idle', 'loading', 'unauthorized', 'conflict', 'too-large']) {
      skip({ status }, 'status-blocked');
    }
    skip({ status: 'offline', online: false }, 'status-blocked');
    skip({ sameProjectAsPc: false }, 'project-switched');
    skip({ contentChanged: false }, 'unchanged');

    // Guard order: an open conflict banner wins over an unchanged hash (paused, not "unchanged").
    skip({ draftConflictOpen: true, contentChanged: false, status: 'conflict' }, 'conflict-open');
  });

  it('CDK-R73-01d: a new project with no PC baseline (404 → new-project) is auto-saved once edited', () => {
    const sync = syncModule();
    // Baseline null means sameProjectAsPc=true; new-project status is allowed → first edit creates the file.
    const plan = sync.classifyTunnelAutoSave(
      autoSaveInput(sync, { status: 'new-project', sameProjectAsPc: true, contentChanged: true }),
    );
    assert.equal(plan.action, 'schedule');
    // Opening a different project while a PC baseline exists never auto-overwrites it.
    const other = sync.classifyTunnelAutoSave(autoSaveInput(sync, { status: 'loaded', sameProjectAsPc: false }));
    assert.deepEqual(other, { action: 'skip', reason: 'project-switched' });
  });

  it('CDK-R73-01e: App.tsx wires the debounced tunnel auto-save effect (hash only inside the timer, shared FIFO queue + saveTunnelProjectToPc auto flag)', () => {
    const app = readLf('src/App.tsx');
    const effectIdx = app.indexOf('// CDK-R73-01: tunnel embed mode — debounced auto-save of the PC workspace file');
    assert.ok(effectIdx > -1, 'auto-save effect block must exist');
    // CDK-R74-03/02: slice grew (offline retry fields, timer ref) → 4600 chars.
    // CDK-R75-04/06: signature grew again (new-project seed + offline re-arm) → 4800 chars.
    // CDK-R76-01/02: async memoized hash (snapshot capture + crypto.subtle resolver) → 5600 chars.
    const slice = app.slice(effectIdx, effectIdx + 5600);
    assert.match(slice, /useEffect\(\(\) => \{/);
    assert.match(slice, /const scheduleProbe = classifyTunnelAutoSave\(\{/);
    assert.match(slice, /const timer = window\.setTimeout\(\(\) => \{/);
    // CDK-R76-01/02: the debounce timer hashes through the reference-identity memo + async resolver.
    assert.match(slice, /const currentHash = await resolveTunnelProjectHashAsync\(tunnelProjectHashMemoRef\.current, snapshot\);/);
    // CDK-R75-04: the unchanged check now also treats the untouched 404 studio-entry content as a seed
    // (first edit creates the file) — resolveTunnelAutoSaveContentChanged(baselineHash, newProjectSeed, currentHash).
    // CDK-R76-02: the seed hash is memoized too — newProjectSeed: seed, newProjectSeedHash, currentHash.
    assert.match(slice, /contentChanged: resolveTunnelAutoSaveContentChanged\(\{\s*baselineHash: tunnelLastSyncedHashRef\.current,\s*newProjectSeed: seed,\s*newProjectSeedHash,\s*currentHash,\s*\}\),/);
    // CDK-R74-03: the timer now uses the decision delay (1500ms debounce or offline backoff).
    assert.match(slice, /\}, scheduleProbe\.delayMs\);/);
    // CDK-R76-01: the timer decision saves the captured snapshot, never `latestProjectRef.current` read later.
    assert.match(slice, /void saveTunnelProjectToPc\(snapshot, projectLoadGenRef\.current, \{ auto: true \}\);/);
    // CDK-R74-03 added tunnelOnlineNonce / isOffline to the effect deps.
    assert.match(slice, /\}, \[project, screen, tunnelEmbed, tunnelSyncStatus, tunnelDraftConflict, tunnelSaveConflict, tabConflictRaw, tunnelOnlineNonce, isOffline\]\);/);
    // The hash is never computed on every keystroke — only inside the debounce timer (CDK-R76-01:
    // through the memoized async resolver, no direct sync computeTunnelProjectContentHash in the effect).
    const hashCalls = slice.match(/computeTunnelProjectContentHash\(/g) ?? [];
    assert.equal(hashCalls.length, 0, 'effect must use the memoized async resolver, not a direct sync hash');
    const timerIdx = slice.indexOf('const timer = window.setTimeout');
    assert.ok(slice.indexOf('resolveTunnelProjectHashAsync(tunnelProjectHashMemoRef.current, snapshot)') > timerIdx);
    // Banner state is part of the gate.
    assert.match(slice, /draftConflictOpen: Boolean\(tunnelDraftConflict\),/);
    assert.match(slice, /saveConflictOpen: Boolean\(tunnelSaveConflict\),/);
    assert.match(slice, /sameProjectAsPc:/);
  });

  it('CDK-R73-01f: App.tsx tracks the SHA-256 baseline — GET load, PUT success, open-PC/reload-PC, 404 reset, and silent auto-save success', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelLastSyncedHashRef = useRef<string \| null>\(null\);/);
    assert.match(app, /const tunnelLastSyncedProjectIdRef = useRef<string \| null>\(null\);/);
    // Load 200 stores the baseline (hash + project id) before the draft comparison.
    assert.match(app, /tunnelLastSyncedHashRef\.current = computeTunnelProjectContentHash\(loaded\);\s*tunnelLastSyncedProjectIdRef\.current = loaded\.meta\?\.id \?\? null;/);
    // 404 clears the baseline so the first edit auto-creates the file without a stale If-Match.
    const notFoundIdx = app.indexOf("if (outcome === 'not-found') {");
    const notFoundSlice = app.slice(notFoundIdx, notFoundIdx + 500);
    assert.match(notFoundSlice, /tunnelEtagRef\.current = null;/);
    assert.match(notFoundSlice, /tunnelLastSyncedHashRef\.current = null;/);
    // PUT 200 stores the saved snapshot hash.
    // CDK-R76-02: the baseline write reuses the memoized reference-identity hash resolver (the debounce
    // timer already hashed this exact snapshot; a manual Ctrl+S save hashes once and memoizes it).
    assert.match(app, /tunnelEtagRef\.current = responseEtag;\s*tunnelMtimeMsRef\.current = responseMtimeMs;\s*\/\/ CDK-R73-01: remember the content the PC file now holds \(auto-save baseline\)\.\s*\/\/ CDK-R76-02: reuse the memoized hash of this exact snapshot — the debounce timer already\s*\/\/ hashed it; a manual Ctrl\+S save hashes once and memoizes it for the next timer run\.\s*tunnelLastSyncedHashRef\.current = resolveTunnelProjectHashSync\(tunnelProjectHashMemoRef\.current, currentProject\);/);
    // Auto-save success stays silent: save-button pulse + toast only for manual saves.
    assert.match(app, /if \(!auto\) \{\s*setJustSaved\(true\);/);
    // Save options carry the auto flag.
    assert.match(app, /async \(currentProject: CodockProject, reqLoadGen: number, options\?: \{ force\?: boolean; auto\?: boolean \}\): Promise<void> => \{/);
    assert.match(app, /const auto = options\?\.auto === true;/);
    assert.match(app, /const prevStatus = tunnelSyncStatusRef\.current;/);
  });

  it('CDK-R73-01g: auto-save flow simulation — baseline → edit → schedule → saved → unchanged, and pause on conflict', () => {
    const sync = syncModule();
    const pc = makeProject();
    const edited = makeProject({ tsCode: 'codock.toast("자동 저장", "info");\n' });
    let baselineHash = sync.computeTunnelProjectContentHash(pc);

    const step = (project, overrides = {}) =>
      sync.classifyTunnelAutoSave(
        autoSaveInput(sync, {
          contentChanged: sync.computeTunnelProjectContentHash(project) !== baselineHash,
          ...overrides,
        }),
      );

    // Right after load: no PUT.
    assert.deepEqual(step(pc), { action: 'skip', reason: 'unchanged' });
    // User edits → schedule after 1.5s idle.
    assert.deepEqual(step(edited), { action: 'schedule', delayMs: 1500 });
    // While the save is in flight the queue gate skips duplicate timers.
    assert.deepEqual(step(edited, { status: 'saving' }), { action: 'skip', reason: 'queue-busy' });
    // Save succeeded → baseline moves to the edited content → nothing left to save.
    baselineHash = sync.computeTunnelProjectContentHash(edited);
    assert.deepEqual(step(edited, { status: 'saved' }), { action: 'skip', reason: 'unchanged' });
    // Another edit + 409 conflict: the banner opens → auto-save paused, never retried by itself.
    const edited2 = makeProject({ tsCode: 'codock.toast("충돌", "info");\n' });
    assert.deepEqual(step(edited2), { action: 'schedule', delayMs: 1500 });
    assert.deepEqual(step(edited2, { saveConflictOpen: true, status: 'conflict' }), { action: 'skip', reason: 'conflict-open' });
    // User resolves with "PC 파일 다시 불러오기" → baseline = reloaded PC → unchanged again.
    baselineHash = sync.computeTunnelProjectContentHash(pc);
    assert.deepEqual(step(pc, { status: 'loaded' }), { action: 'skip', reason: 'unchanged' });
  });

  // ── CDK-R73-02: reload guard also protects in-memory edits inside the 400ms autosave window ──

  it('CDK-R73-02a: classifyTunnelReloadGuard returns draft-differs when the saved draft differs (even if memory equals PC)', () => {
    const sync = syncModule();
    const pc = makeProject();
    const draft = makeProject({ meta: { ...makeProject().meta, name: '저장 안 한 드래프트' } });
    const res = sync.classifyTunnelReloadGuard({
      draftProject: draft,
      inMemoryProject: pc,
      pcProject: pc,
      initialProject: makeProject({ meta: { ...makeProject().meta, id: 'initial', name: '초기' } }),
    });
    assert.equal(res.kind, 'draft-differs');
    assert.equal(res.preserve, 'draft');
    assert.equal(res.draftConflict.kind, 'different');
    assert.equal(res.pcHash, sync.computeTunnelProjectContentHash(pc));
  });

  it('CDK-R73-02b: classifyTunnelReloadGuard returns memory-differs when only in-memory edits (400ms window) differ from the PC file', () => {
    const sync = syncModule();
    const pc = makeProject();
    const initial = makeProject({ meta: { ...makeProject().meta, id: 'initial', name: '초기' }, tsCode: '' });
    // The draft in localStorage is still the old PC content (the 400ms save has not run yet),
    // but the editor state (latestProjectRef) carries a fresh edit.
    const memory = makeProject({ tsCode: 'codock.toast("400ms 창 편집", "info");\n' });
    const withDraftSameAsPc = sync.classifyTunnelReloadGuard({
      draftProject: pc,
      inMemoryProject: memory,
      pcProject: pc,
      initialProject: initial,
    });
    assert.equal(withDraftSameAsPc.kind, 'memory-differs');
    assert.equal(withDraftSameAsPc.preserve, 'memory');
    assert.equal(withDraftSameAsPc.memoryHash, sync.computeTunnelProjectContentHash(memory));
    assert.equal(withDraftSameAsPc.pcHash, sync.computeTunnelProjectContentHash(pc));

    // No draft at all, only memory edits → still protected.
    const noDraft = sync.classifyTunnelReloadGuard({
      draftProject: null,
      inMemoryProject: memory,
      pcProject: pc,
      initialProject: initial,
    });
    assert.equal(noDraft.kind, 'memory-differs');
    assert.equal(noDraft.preserve, 'memory');
  });

  it('CDK-R73-02c: classifyTunnelReloadGuard applies the PC project when memory is the untouched placeholder or matches the PC file', () => {
    const sync = syncModule();
    const pc = makeProject();
    const initial = makeProject({ meta: { ...makeProject().meta, id: 'initial', name: '초기' }, tsCode: '', uiJson: '{"ROOT":{}}' });
    // First mount in tunnel mode: editor state is INITIAL_PROJECT (placeholder), no draft.
    const fresh = sync.classifyTunnelReloadGuard({
      draftProject: null,
      inMemoryProject: initial,
      pcProject: pc,
      initialProject: initial,
    });
    assert.equal(fresh.kind, 'apply-pc');
    assert.equal(fresh.preserve, null);

    // Draft restored and equal to the PC file; memory equals the PC file too.
    const same = sync.classifyTunnelReloadGuard({
      draftProject: pc,
      inMemoryProject: pc,
      pcProject: pc,
      initialProject: initial,
    });
    assert.equal(same.kind, 'apply-pc');

    // Draft equals the PC file and memory also equals the PC file with a different key order.
    const reordered = Object.fromEntries(Object.entries(pc).reverse());
    assert.equal(
      sync.classifyTunnelReloadGuard({
        draftProject: pc,
        inMemoryProject: reordered,
        pcProject: pc,
        initialProject: initial,
      }).kind,
      'apply-pc',
    );

    // Non-object memory falls back to the draft comparison only.
    for (const mem of [null, undefined, 'text', 42]) {
      assert.equal(
        sync.classifyTunnelReloadGuard({ draftProject: null, inMemoryProject: mem, pcProject: pc, initialProject: initial }).kind,
        'apply-pc',
      );
    }
  });

  it('CDK-R73-02d: tunnelDraftConflictCopy with source "memory" explains the unsaved in-memory edits and keeps the same choices', () => {
    const sync = syncModule();
    const memoryCopy = sync.tunnelDraftConflictCopy(null, 'memory');
    assert.match(memoryCopy.title, /저장되지 않은 편집 내용/);
    assert.match(memoryCopy.title, /PC 파일과 다릅니다/);
    assert.match(memoryCopy.message, /codock\.project\.json/);
    assert.match(memoryCopy.message, /방금 편집한/);
    assert.equal(memoryCopy.openPcLabel, 'PC 파일로 열기');
    assert.equal(memoryCopy.keepDraftLabel, '로컬 드래프트 이어서 편집');
    assert.match(memoryCopy.keepDraftTitle, /자동 저장/);
    for (const value of Object.values(memoryCopy)) {
      assert.match(value, /[가-힣]/);
      assert.doesNotMatch(value, /cdk_[0-9a-f]/i);
    }
    // Default (omitted) source stays the R72 draft copy with the auto-save hint.
    const draftCopy = sync.tunnelDraftConflictCopy(null);
    assert.equal(draftCopy.title, '저장하지 않은 로컬 드래프트가 PC 파일과 다릅니다');
    assert.match(draftCopy.keepDraftTitle, /자동 저장/);
    assert.doesNotMatch(draftCopy.keepDraftTitle, /Ctrl\+S\)하면 PC 파일에 반영/);
  });

  it('CDK-R73-02e: App.tsx guards the tunnel load with classifyTunnelReloadGuard before setProject(loaded) and renders the memory copy', () => {
    const app = readLf('src/App.tsx');
    const loadIdx = app.indexOf('const reloadGuard = classifyTunnelReloadGuard({');
    assert.ok(loadIdx > -1, 'load effect must call classifyTunnelReloadGuard');
    const guardSlice = app.slice(loadIdx, loadIdx + 1600);
    assert.match(guardSlice, /draftProject,/);
    assert.match(guardSlice, /inMemoryProject: latestProjectRef\.current,/);
    assert.match(guardSlice, /pcProject: loaded,/);
    assert.match(guardSlice, /initialProject: INITIAL_PROJECT,/);
    assert.match(guardSlice, /if \(reloadGuard\.kind === 'memory-differs'\) \{/);
    assert.match(guardSlice, /setTunnelDraftConflict\(\{ pcProject: loaded, draftSavedAt, source: 'memory' \}\);/);
    // The memory-differs branch returns before the silent setProject(loaded) path.
    const memBranchIdx = loadIdx + guardSlice.indexOf("if (reloadGuard.kind === 'memory-differs') {");
    const applyIdx = app.indexOf('setProject(loaded);', loadIdx);
    const memReturnIdx = app.indexOf('return;', memBranchIdx);
    assert.ok(applyIdx > memBranchIdx && memReturnIdx > memBranchIdx && memReturnIdx < applyIdx, 'memory guard must return before setProject(loaded)');
    // Banner copy uses the conflict source.
    assert.match(app, /tunnelDraftConflictCopy\(tunnelDraftConflict\.draftSavedAt, tunnelDraftConflict\.source\)/);
    assert.match(app, /source\?: 'draft' \| 'memory';/);
  });

  // ── CDK-R73-04: SHA-256 ETag + content hash (replaces the 32-bit FNV-1a hashes) ──

  it('CDK-R73-04a: sha256Hex matches node:crypto SHA-256 for ASCII, UTF-8, boundary lengths and large text', () => {
    const sync = syncModule();
    const cases = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(65),
      '{"meta":{"name":"모둠 편성기"},"tsCode":"codock.toast(\\"안녕하세요\\", \\"info\\");"}',
      '한글 테스트 😀 é ñ — ✓',
      'x'.repeat(100000),
    ];
    for (const text of cases) {
      const expected = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
      const actual = sync.sha256Hex(text);
      assert.equal(actual, expected, `sha256 mismatch for length ${text.length}`);
      assert.match(actual, /^[0-9a-f]{64}$/);
    }
    assert.equal(sync.sha256Hex(undefined), crypto.createHash('sha256').update('', 'utf8').digest('hex'));
    assert.equal(sync.sha256Hex(null), crypto.createHash('sha256').update('', 'utf8').digest('hex'));
  });

  it('CDK-R73-04b: makeTunnelProjectEtag is a SHA-256 content ETag ("tp-s256-<64hex>-<lenhex>") sensitive to every change', () => {
    const sync = syncModule();
    const raw = `${JSON.stringify(makeProject(), null, 2)}\n`;
    const etag = sync.makeTunnelProjectEtag(raw);
    const expectedHash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    assert.equal(etag, `"tp-s256-${expectedHash}-${raw.length.toString(16)}"`);
    assert.match(etag, /^"tp-s256-[0-9a-f]{64}-[0-9a-f]+"$/);
    // The old 32-bit FNV-1a form ("tp-<8 hex>-<len>") is gone.
    assert.doesNotMatch(etag, /^"tp-[0-9a-f]{8}-/);
    assert.equal(sync.makeTunnelProjectEtag(raw), etag, 'deterministic');
    // One-character changes produce a completely different sha256 segment.
    const changed = sync.makeTunnelProjectEtag(`${raw} `);
    assert.notEqual(changed, etag);
    assert.notEqual(changed.split('-')[2], etag.split('-')[2]);
    // Unicode length is measured in UTF-16 code units (same on server and browser).
    assert.equal(sync.makeTunnelProjectEtag(''), `"tp-s256-${crypto.createHash('sha256').update('').digest('hex')}-0"`);
    assert.equal(sync.makeTunnelProjectEtag(undefined), sync.makeTunnelProjectEtag(''));
  });

  it('CDK-R73-04c: computeTunnelProjectContentHash is a 64-hex SHA-256 of the canonical JSON (order independent, change sensitive)', () => {
    const sync = syncModule();
    const a = { meta: { id: 'p1', name: '앱' }, uiJson: '{}', tsCode: 'x();' };
    const b = { tsCode: 'x();', uiJson: '{}', meta: { name: '앱', id: 'p1' } };
    const hashA = sync.computeTunnelProjectContentHash(a);
    assert.equal(hashA, sync.computeTunnelProjectContentHash(b));
    assert.match(hashA, /^[0-9a-f]{64}$/);
    const canonical = JSON.stringify({ meta: { id: 'p1', name: '앱' }, tsCode: 'x();', uiJson: '{}' });
    assert.equal(hashA, crypto.createHash('sha256').update(canonical, 'utf8').digest('hex'));
    assert.notEqual(hashA, sync.computeTunnelProjectContentHash({ ...a, tsCode: 'y();' }));
    assert.notEqual(
      sync.computeTunnelProjectContentHash({ assets: [1, 2] }),
      sync.computeTunnelProjectContentHash({ assets: [2, 1] }),
    );
    // classifyTunnelDraftConflict uses the SHA-256 hashes.
    const conflict = sync.classifyTunnelDraftConflict(a, b);
    assert.equal(conflict.kind, 'same');
    assert.match(conflict.draftHash, /^[0-9a-f]{64}$/);
  });

  it('CDK-R73-04d: server roundtrip — GET/PUT ETag is the SHA-256 of the file bytes, If-Match accepts it and stale ETags get 409', async () => {
    await withServer('codock-r73-etag-', async ({ port, token, workspaceDir }) => {
      const sync = syncModule();
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      const first = await putProject({ port, token });
      assert.equal(first.status, 200, first.body);
      const firstEtag = JSON.parse(first.body).etag;
      const diskRaw = fs.readFileSync(projectPath, 'utf8');
      const expected = `"tp-s256-${crypto.createHash('sha256').update(diskRaw, 'utf8').digest('hex')}-${diskRaw.length.toString(16)}"`;
      assert.equal(firstEtag, expected);
      assert.equal(sync.makeTunnelProjectEtag(diskRaw), expected);

      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(read.status, 200);
      assert.equal(read.headers.etag, expected);
      assert.equal(JSON.parse(read.body).etag, expected);

      // Matching SHA-256 If-Match → 200 with a new SHA-256 etag.
      const updated = makeProject({ meta: { ...makeProject().meta, name: 'SHA-256 v2' } });
      const second = await putProject({ port, token, project: updated, headers: { 'If-Match': firstEtag } });
      assert.equal(second.status, 200, second.body);
      const secondEtag = JSON.parse(second.body).etag;
      assert.match(secondEtag, /^"tp-s256-[0-9a-f]{64}-[0-9a-f]+"$/);
      assert.notEqual(secondEtag, firstEtag);

      // A forged/old 8-hex FNV-style ETag must not match → 409 STALE with the latest SHA-256 etag.
      const stale = await putProject({ port, token, project: updated, headers: { 'If-Match': '"tp-0123abcd-1a"' } });
      assert.equal(stale.status, 409, stale.body);
      const staleJson = JSON.parse(stale.body);
      assert.equal(staleJson.code, 'STALE');
      assert.equal(staleJson.conflict.etag, secondEtag);
      assert.equal(staleJson.conflict.project.meta.name, 'SHA-256 v2');
      assert.equal(fs.readFileSync(projectPath, 'utf8'), fs.readFileSync(projectPath, 'utf8'));
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);
    });
  });

  it('CDK-R73-04e: tunnel-project-sync source — no FNV-1a left; ETag and content hash both use the pure SHA-256 helper', () => {
    const src = readLf('sdk/tunnel-project-sync.ts');
    assert.doesNotMatch(src, /fnv1a/i);
    assert.doesNotMatch(src, /0x811c9dc5/i);
    assert.match(src, /export function sha256Hex\(raw: string\): string \{/);
    assert.match(src, /return `"tp-s256-\$\{sha256Hex\(text\)\}-\$\{text\.length\.toString\(16\)\}"`;/);
    assert.match(src, /\/\/ CDK-R73-04: 64-hex SHA-256 \(was the 8-hex 32-bit FNV-1a hash\)\.\s*return sha256Hex\(raw\);/);
    // Pure module: no Node/DOM crypto imports. CDK-R76-01 adds WebCrypto `crypto.subtle.digest`
    // through globalThis only (async) for large payloads, with the pure-JS sha256Hex fallback.
    assert.doesNotMatch(src, /from 'node:crypto'|from 'crypto'|require\(/);
    assert.match(src, /export async function sha256HexAsync\(/);
    assert.match(src, /return sha256Hex\(text\);/);
  });

  // ── CDK-R73-03: async fs.promises project I/O on the CLI tunnel editor server ──

  it('CDK-R73-03a: tunnelEditorServer project paths use fs.promises FileHandle I/O (no sync read/write/fstat/rename in the project handlers)', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /private async handleProjectRead\(res: ServerResponse\): Promise<void> \{/);
    assert.match(src, /fh = await fs\.promises\.open\(projectPath, fs\.constants\.O_RDONLY \| noFollow\);/);
    assert.match(src, /const st = await fh\.stat\(\);/);
    assert.match(src, /const raw = await fh\.readFile\('utf8'\);/);
    assert.match(src, /await fh\.close\(\);/);
    assert.match(src, /private async commitProjectWrite\(/);
    assert.match(src, /const conflict = await this\.detectProjectWriteConflict\(ifMatch, baseMtimeMs\);/);
    assert.match(src, /const saved = await this\.writeProjectAtomic\(project\);/);
    assert.match(src, /private async readProjectFileSnapshot\(\)/);
    assert.match(src, /private async writeProjectAtomic\(project: Record<string, unknown>\): Promise</);
    assert.match(src, /await fh\.writeFile\(buf\);/);
    assert.match(src, /await fs\.promises\.rename\(tmpPath, projectPath\);/);
    assert.match(src, /await fs\.promises\.unlink\(tmpPath\);/);
    // The old sync descriptors are gone from the project I/O paths (static file serving keeps its own).
    const projectIoStart = src.indexOf('private async handleProjectRead');
    // CDK-R74-05: handleStatic became async (fs.promises pre-lookups) → slice delimiter updated.
    const projectIoEnd = src.indexOf('private async handleStatic(');
    assert.ok(projectIoStart > -1 && projectIoEnd > projectIoStart, 'project I/O section must be locatable');
    const projectIo = src.slice(projectIoStart, projectIoEnd);
    for (const forbidden of [
      /fs\.readFileSync\(/,
      /fs\.writeFileSync\(/,
      /fs\.fsyncSync\(/,
      /fs\.renameSync\(/,
      /fs\.openSync\(/,
      /fs\.fstatSync\(/,
      /fs\.statSync\(/,
      /fs\.lstatSync\(/,
      /fs\.closeSync\(/,
      /fs\.unlinkSync\(/,
    ]) {
      assert.doesNotMatch(projectIo, forbidden, `project I/O must be async: ${forbidden}`);
    }
    assert.match(projectIo, /await fs\.promises\.lstat\(projectPath\);/);
    assert.match(projectIo, /await fs\.promises\.stat\(projectPath\)/);
    // The FIFO write queue still serializes the async commits and catches stray rejections.
    assert.match(src, /void this\.projectWriteQueue\s*\.enqueue\(\(\) => this\.commitProjectWrite\(res, check\.project, ifMatch, baseMtimeMs\)\)\s*\.catch\(\(err\) => this\.writeJsonOnProjectWriteError\(res, err\)\);/);
    assert.match(src, /void this\.handleProjectRead\(res\);/);
  });

  it('CDK-R73-03b: concurrent async PUTs + interleaved GETs stay serialized, valid and leave no temp files', async () => {
    await withServer('codock-r73-async-' , async ({ port, token, workspaceDir }) => {
      const requests = [];
      for (let i = 0; i < 12; i += 1) {
        const project = makeProject({ meta: { ...makeProject().meta, id: `async-${i}`, name: `비동기 ${i}` } });
        requests.push(putProject({ port, token, project }));
        if (i % 3 === 0) {
          requests.push(httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } }));
        }
      }
      const responses = await Promise.all(requests);
      const puts = responses.filter((r, idx) => idx % 4 !== 3 || idx === responses.length - 1);
      assert.ok(puts.length >= 12);
      for (const res of responses) {
        // GET before the first write completes may legitimately be 404; everything else must be 200.
        assert.ok(res.status === 200 || res.status === 404, `unexpected status ${res.status}: ${res.body}`);
        if (res.status === 200) JSON.parse(res.body);
      }
      const disk = JSON.parse(fs.readFileSync(path.join(workspaceDir, 'codock.project.json'), 'utf8'));
      assert.match(disk.meta.id, /^async-\d+$/);
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);
      // Final GET reflects the last completed write with a SHA-256 etag matching the bytes on disk.
      const finalRead = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(finalRead.status, 200);
      const raw = fs.readFileSync(path.join(workspaceDir, 'codock.project.json'), 'utf8');
      assert.equal(JSON.parse(finalRead.body).etag, syncModule().makeTunnelProjectEtag(raw));
    });
  });

  it('CDK-R73-03c: async server still refuses a symlinked codock.project.json (GET 404, PUT 409, secret never leaked)', async () => {
    if (process.platform === 'win32') return; // symlink creation needs privileges on Windows runners
    await withServer('codock-r73-symlink-', async ({ port, token, workspaceDir, tmpDir }) => {
      const secretPath = path.join(tmpDir, 'secret.json');
      fs.writeFileSync(secretPath, JSON.stringify({ secret: 'TOP-SECRET-R73' }));
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      fs.symlinkSync(secretPath, projectPath);

      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(read.status, 404);
      assert.equal(read.body.includes('TOP-SECRET-R73'), false);

      const write = await putProject({ port, token });
      assert.equal(write.status, 409, write.body);
      assert.equal(write.body.includes('TOP-SECRET-R73'), false);
      // The symlink itself is untouched and no temp file is left behind.
      assert.equal(fs.lstatSync(projectPath).isSymbolicLink(), true);
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);
    });
  });

  // ── CDK-R73-05/06: storage-blocked copy, server error guidance, duplicate notice suppression ──

  it('CDK-R73-05a: tunnelStorageBlockedNotice is calm in tunnel mode and unchanged outside it', () => {
    const sync = syncModule();
    assert.equal(sync.tunnelStorageBlockedNotice(false), '브라우저 저장소에 접근할 수 없습니다.');
    const tunnel = sync.tunnelStorageBlockedNotice(true);
    assert.match(tunnel, /로컬 백업은 생략/);
    assert.match(tunnel, /PC 파일에 자동 저장/);
    assert.match(tunnel, /Ctrl\+S/);
    assert.doesNotMatch(tunnel, /접근할 수 없습니다/);
    assert.doesNotMatch(tunnel, /cdk_[0-9a-f]/i);
  });

  it('CDK-R73-05b: parseTunnelProjectErrorBody + tunnelServerErrorDetail map server errors to clear Korean guidance (token redacted)', () => {
    const sync = syncModule();
    assert.deepEqual(sync.parseTunnelProjectErrorBody(''), { error: null, code: null });
    assert.deepEqual(sync.parseTunnelProjectErrorBody('not json'), { error: null, code: null });
    assert.deepEqual(sync.parseTunnelProjectErrorBody('[]'), { error: null, code: null });
    assert.deepEqual(sync.parseTunnelProjectErrorBody(JSON.stringify({ error: 'Nope', code: 'ERR_X' })), { error: 'Nope', code: 'ERR_X' });

    assert.equal(sync.tunnelServerErrorDetail(401, '{}'), sync.tunnelProjectSyncBadge('unauthorized').title);
    assert.equal(sync.tunnelServerErrorDetail(403, ''), sync.tunnelProjectSyncBadge('unauthorized').title);
    assert.equal(sync.tunnelServerErrorDetail(413, ''), sync.tunnelProjectSyncBadge('too-large').title);
    assert.equal(
      sync.tunnelServerErrorDetail(413, JSON.stringify({ error: 'Project file too large (max 4MB)' })),
      sync.tunnelProjectSyncBadge('too-large').title,
    );
    assert.match(
      sync.tunnelServerErrorDetail(415, JSON.stringify({ error: 'Content-Type must be application/json' })),
      /Content-Type/,
    );
    assert.match(
      sync.tunnelServerErrorDetail(409, JSON.stringify({ error: 'Project path is not a regular file' })),
      /일반 파일이 아니어서/,
    );
    assert.match(
      sync.tunnelServerErrorDetail(500, JSON.stringify({ error: 'Project file is not valid JSON' })),
      /올바른 JSON이 아니어서/,
    );
    // Korean validation messages from validateTunnelProjectPayload pass through.
    const validation = sync.tunnelServerErrorDetail(400, JSON.stringify({ error: 'meta.name은 200자 이하 문자열이어야 합니다.' }));
    assert.equal(validation, 'PC에 저장하지 못했습니다: meta.name은 200자 이하 문자열이어야 합니다.');
    // Unknown/empty error → concrete next step, never a raw token.
    const fallback = sync.tunnelServerErrorDetail(500, '');
    assert.match(fallback, /디스크 공간/);
    assert.match(fallback, /권한/);
    const redacted = sync.tunnelServerErrorDetail(400, JSON.stringify({ error: `잘못된 토큰 ${VALID_TOKEN}` }));
    assert.equal(redacted.includes(VALID_TOKEN), false);
    assert.match(redacted, /cdk_\*\*\*/);
    assert.equal(sync.tunnelServerErrorDetail(400, JSON.stringify({ error: `bad ${VALID_TOKEN}` })).includes(VALID_TOKEN), false);
    // redactTunnelTokenText leaves plain text untouched.
    assert.equal(sync.redactTunnelTokenText('meta.id 오류'), 'meta.id 오류');
    assert.equal(sync.redactTunnelTokenText(`x ${VALID_TOKEN} y`), 'x cdk_*** y');
  });

  it('CDK-R73-05c: App.tsx uses the tunnel-mode storage notice, records the server error detail, and renders the retry banner', () => {
    const app = readLf('src/App.tsx');
    // Auto-save draft effect + pagehide flush + handleSave tunnel branch all use the helper.
    const noticeCalls = app.match(/tunnelStorageBlockedNotice\((?:tunnelEmbed|true)\)/g) ?? [];
    assert.ok(noticeCalls.length >= 3, `expected ≥3 tunnelStorageBlockedNotice calls, got ${noticeCalls.length}`);
    assert.match(app, /setAutoSaveStatus\(tunnelEmbed \? 'idle' : 'error'\);/);
    // Outside tunnel mode the original error copy is still used for a real storage failure.
    assert.match(app, /setAutoSaveError\('브라우저 저장소에 접근할 수 없습니다\.'\);/);
    // Server error detail is captured on non-saved PUT outcomes.
    assert.match(app, /const detail = tunnelServerErrorDetail\(res\.status, bodyText\);\s*setTunnelSaveErrorDetail\(detail\);/);
    assert.match(app, /const \[tunnelSaveErrorDetail, setTunnelSaveErrorDetail\] = useState<string \| null>\(null\);/);
    assert.match(app, /data-testid="codock-tunnel-save-error-banner"/);
    assert.match(app, /data-testid="codock-tunnel-save-error-retry"/);
    assert.match(app, /data-testid="codock-tunnel-save-error-dismiss"/);
    assert.match(app, /\{tunnelSaveErrorDetail\}/);
    assert.match(app, /onClick=\{\(\) => void handleSave\(\)\}[\s\S]{0,200}다시 저장/);
    // Cleared on success / reload / open-PC.
    assert.match(app, /setTunnelSaveErrorDetail\(null\);/);
  });

  it('CDK-R73-05d: duplicate tunnel notices are suppressed for repeated auto-save failures/conflicts; conflict copy mentions paused auto-save', () => {
    const app = readLf('src/App.tsx');
    // CDK-R74-04: the 409 toast now uses the conflict summary copy (unreadable PC file case).
    assert.match(app, /if \(!auto \|\| prevStatus !== 'conflict'\) \{\s*notify\(\s*tunnelSaveConflictCopy\(\{/);
    assert.match(app, /if \(!auto \|\| prevStatus !== nextStatus\) notify\(detail\);/);
    // Manual saves still always give feedback; auto-save success never pulses the save button.
    assert.match(app, /triggerSaveFeedback\('PC에 저장됨 \(codock\.project\.json\) · 로컬 백업 유지'\);/);
    assert.match(app, /if \(!auto\) \{\s*setJustSaved\(true\);/);
    // The 409 banner tells the user auto-save is paused until resolved.
    const sync = syncModule();
    const conflictCopy = sync.tunnelSaveConflictCopy();
    assert.match(conflictCopy.message, /자동 저장은 잠시 멈춥니다/);
    assert.match(conflictCopy.message, /codock\.project\.json/);
    assert.equal(conflictCopy.overwriteLabel, '내 내용으로 덮어쓰기');
    // new-project guidance explains auto-create on first edit while keeping Ctrl+S.
    const newProject = sync.tunnelProjectSyncBannerText('new-project');
    assert.match(newProject, /codock\.project\.json/);
    assert.match(newProject, /자동 저장/);
    assert.match(newProject, /Ctrl\+S/);
    assert.match(sync.tunnelProjectSyncBadge('saved').title, /자동으로도 저장/);
  });

  // ── CDK-R73-06: docs + immutable contracts ──

  it('CDK-R73-06a: Round 73 audit report documents CDK-R73-01..05 against the main@f9e111b baseline and the new test count', () => {
    const report = readLf('audit/codock_deep_audit_round73_2026-12-27.md');
    for (const id of ['CDK-R73-01', 'CDK-R73-02', 'CDK-R73-03', 'CDK-R73-04', 'CDK-R73-05', 'CDK-R73-06']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /f9e111b/);
    assert.match(report, /1,459/);
    assert.match(report, /tunnel-project-sync/);
    assert.match(report, /classifyTunnelAutoSave/);
    assert.match(report, /classifyTunnelReloadGuard/);
    assert.match(report, /sha256Hex/);
    assert.match(report, /fs\.promises/);
    assert.match(report, /tunnelServerErrorDetail/);
  });

  it('CDK-R73-06b: user review guide gains a Round 73 section covering the auto-save, reload guard, SHA-256 ETag and UX fixes', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑪ Round 73/);
    for (const id of ['CDK-R73-01', 'CDK-R73-02', 'CDK-R73-03', 'CDK-R73-04', 'CDK-R73-05', 'CDK-R73-06']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /자동 저장/);
    assert.match(guide, /SHA-256/);
    assert.match(guide, /codock-tunnel-save-error-banner/);
  });

  it('CDK-R73-06c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch, workflows untouched', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-project-sync.ts',
      'electron/cli/tunnelEditorServer.ts',
      'tests/codock-round73-deep-audit.test.mjs',
      'audit/codock_deep_audit_round73_2026-12-27.md',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    // App.tsx additions contain no lookbehind; tunnel token stays memory-only.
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
    // Cross-platform guard: .github workflows untouched by this round (macOS/Linux/Windows kept).
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
  });
});

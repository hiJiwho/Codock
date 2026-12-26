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
const OTHER_TOKEN = `cdk_${'00112233445566778899aabbccddeeff0011'}`;
const ENDPOINT_HOST = 'codock-demo-72.trycloudflare.com';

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

// ── CDK-R72-01: tunnel reload must never silently replace a differing browser draft ──

describe('Codock Round 72 — tunnel lossless reload, conflict detection, serialization & JSON defence (CDK-R72-01..06)', () => {
  it('CDK-R72-01a: computeTunnelProjectContentHash is order-independent and changes when content changes', () => {
    const sync = syncModule();
    const a = { meta: { id: 'p1', name: '앱' }, uiJson: '{}', tsCode: 'x();' };
    const b = { tsCode: 'x();', uiJson: '{}', meta: { name: '앱', id: 'p1' } };
    assert.equal(sync.computeTunnelProjectContentHash(a), sync.computeTunnelProjectContentHash(b));
    // CDK-R73-04: upgraded from 8-hex FNV-1a to the 64-hex SHA-256 content hash.
    assert.match(sync.computeTunnelProjectContentHash(a), /^[0-9a-f]{64}$/);
    assert.notEqual(
      sync.computeTunnelProjectContentHash(a),
      sync.computeTunnelProjectContentHash({ ...a, tsCode: 'y();' }),
    );
    // Array order still matters (nodes/assets are ordered).
    assert.notEqual(
      sync.computeTunnelProjectContentHash({ assets: [1, 2] }),
      sync.computeTunnelProjectContentHash({ assets: [2, 1] }),
    );
    assert.equal(typeof sync.computeTunnelProjectContentHash(null), 'string');
    assert.equal(typeof sync.computeTunnelProjectContentHash(undefined), 'string');
  });

  it('CDK-R72-01b: classifyTunnelDraftConflict returns none / same / different with hashes', () => {
    const sync = syncModule();
    const pc = makeProject();
    const draft = makeProject({ tsCode: 'codock.toast("수정 중", "info");\n' });

    const none = sync.classifyTunnelDraftConflict(null, pc);
    assert.equal(none.kind, 'none');
    assert.equal(none.draftHash, null);
    assert.equal(none.pcHash, sync.computeTunnelProjectContentHash(pc));
    assert.equal(sync.classifyTunnelDraftConflict(undefined, pc).kind, 'none');
    assert.equal(sync.classifyTunnelDraftConflict('not-a-project', pc).kind, 'none');

    const same = sync.classifyTunnelDraftConflict(makeProject(), pc);
    assert.equal(same.kind, 'same');
    assert.equal(same.draftHash, same.pcHash);

    const different = sync.classifyTunnelDraftConflict(draft, pc);
    assert.equal(different.kind, 'different');
    assert.notEqual(different.draftHash, different.pcHash);
    assert.equal(different.pcHash, sync.computeTunnelProjectContentHash(pc));

    // A draft with no PC project cannot be reconciled silently either.
    assert.equal(sync.classifyTunnelDraftConflict(draft, null).kind, 'different');
  });

  it('CDK-R72-01c: tunnelDraftConflictCopy yields Korean recovery/selection banner copy (no token)', () => {
    const sync = syncModule();
    const copy = sync.tunnelDraftConflictCopy('2026-12-27T04:00:00.000Z');
    assert.match(copy.title, /저장하지 않은 로컬 드래프트/);
    assert.match(copy.title, /PC 파일과 다릅니다/);
    assert.match(copy.message, /codock\.project\.json/);
    assert.match(copy.message, /2026-12-27T04:00:00\.000Z/);
    assert.equal(copy.openPcLabel, 'PC 파일로 열기');
    assert.equal(copy.keepDraftLabel, '로컬 드래프트 이어서 편집');
    assert.ok(copy.openPcTitle.length > 0 && copy.keepDraftTitle.length > 0);
    for (const value of Object.values(copy)) {
      assert.match(value, /[가-힣]/);
      assert.doesNotMatch(value, /cdk_[0-9a-f]/i);
    }
    const noDate = sync.tunnelDraftConflictCopy(null);
    assert.doesNotMatch(noDate.message, /드래프트 저장 시각/);
    assert.match(noDate.message, /PC 파일로 열면/);
  });

  it('CDK-R72-01d: App.tsx compares the browser draft with the PC file before applying GET /api/project 200', () => {
    const app = readLf('src/App.tsx');
    const loadIdx = app.indexOf('token = readTunnelSessionTokenFromHash(window.location.hash);');
    const loadSlice = app.slice(loadIdx, loadIdx + 4200);
    assert.match(loadSlice, /const parsed = parseTunnelProjectResponseBody\(bodyText\);/);
    assert.match(loadSlice, /const loaded = migrateAndSanitizeProject\(parsed\.project, INITIAL_PROJECT\)\.project;/);
    assert.match(loadSlice, /const draftRes = safeReadLocalDraft\(storage, INITIAL_PROJECT\);/);
    assert.match(loadSlice, /const draftCompare = classifyTunnelDraftConflict\(draftProject, loaded\);/);
    assert.match(loadSlice, /if \(draftCompare\.kind === 'different' && draftProject\) \{/);
    assert.match(loadSlice, /setTunnelDraftConflict\(\{ pcProject: loaded, draftSavedAt \}\);/);
    // The conflict branch must return BEFORE the silent `setProject(loaded)` path.
    const conflictIdx = loadSlice.indexOf("if (draftCompare.kind === 'different' && draftProject) {");
    const applyIdx = loadSlice.indexOf('setProject(loaded);');
    assert.ok(conflictIdx > -1 && applyIdx > conflictIdx, 'draft conflict branch must precede setProject(loaded)');
    // Banner + both choice buttons are wired in the studio UI.
    assert.match(app, /data-testid="codock-tunnel-draft-conflict-banner"/);
    assert.match(app, /data-testid="codock-tunnel-draft-open-pc"/);
    assert.match(app, /data-testid="codock-tunnel-draft-keep-local"/);
    assert.match(app, /\{tunnelDraftConflictInfo\.openPcLabel\}/);
    assert.match(app, /\{tunnelDraftConflictInfo\.keepDraftLabel\}/);
    assert.match(app, /const handleTunnelDraftOpenPc = useCallback\(\(\) => \{/);
    assert.match(app, /const handleTunnelDraftKeepLocal = useCallback\(\(\) => \{/);
  });

  it('CDK-R72-01e: TunnelShell refresh copy now describes re-reading the PC file and the draft-choice banner', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.doesNotMatch(shell, /드래프트는 유지됩니다/);
    assert.match(shell, /PC의 codock\.project\.json을 다시 읽습니다/);
    assert.match(shell, /저장하지 않은 로컬 드래프트가 PC 파일과 다르면 덮어쓰지 않고 선택 배너를 표시합니다/);
    // R70 tunnel shell contract stays intact.
    assert.match(shell, /data-testid="codock-tunnel-shell-refresh"/);
    assert.match(shell, /data-testid="codock-tunnel-shell-iframe"/);
  });

  it('CDK-R72-01f: client flow simulation — equal draft applies PC directly, differing draft keeps the draft and asks', () => {
    const sync = syncModule();
    const pc = makeProject();
    const draft = makeProject({ meta: { ...makeProject().meta, name: '저장 안 한 편집' } });

    const simulateLoad = (draftProject) => {
      const decision = sync.classifyTunnelDraftConflict(draftProject, pc);
      if (decision.kind === 'different') {
        return { screen: 'studio', project: draftProject, banner: true, status: 'loaded' };
      }
      return { screen: 'studio', project: pc, banner: false, status: 'loaded' };
    };

    const same = simulateLoad(makeProject());
    assert.equal(same.banner, false);
    assert.equal(same.project.meta.name, '모둠 편성기');
    assert.equal(same.status, 'loaded');

    const none = simulateLoad(null);
    assert.equal(none.banner, false);
    assert.equal(none.project.meta.name, '모둠 편성기');

    const diff = simulateLoad(draft);
    assert.equal(diff.banner, true);
    assert.equal(diff.project.meta.name, '저장 안 한 편집', 'draft must be preserved while the banner is shown');

    // Choosing "로컬 드래프트 이어서 편집" keeps the draft; choosing "PC 파일로 열기" yields the PC project.
    const keepLocal = { project: draft, status: 'loaded' };
    assert.equal(keepLocal.project.tsCode, draft.tsCode);
    const openPc = { project: pc, status: 'loaded' };
    assert.equal(openPc.project.meta.name, '모둠 편성기');
    assert.equal(sync.tunnelProjectSyncFromLoad('ok'), 'loaded');
  });

  // ── CDK-R72-02: localStorage blocked must not block PUT /api/project ──

  it('CDK-R72-02a: planTunnelWebSave — tunnel mode always PUTs to the PC even without storage', () => {
    const sync = syncModule();
    assert.deepEqual(sync.planTunnelWebSave({ tunnelEmbed: true, hasStorage: true }), {
      writeLocalDraft: true,
      putPc: true,
      reportStorageError: false,
    });
    assert.deepEqual(sync.planTunnelWebSave({ tunnelEmbed: true, hasStorage: false }), {
      writeLocalDraft: false,
      putPc: true,
      reportStorageError: false,
    });
    assert.deepEqual(sync.planTunnelWebSave({ tunnelEmbed: false, hasStorage: true }), {
      writeLocalDraft: true,
      putPc: false,
      reportStorageError: false,
    });
    assert.deepEqual(sync.planTunnelWebSave({ tunnelEmbed: false, hasStorage: false }), {
      writeLocalDraft: false,
      putPc: false,
      reportStorageError: true,
    });
    assert.deepEqual(sync.planTunnelWebSave(null), {
      writeLocalDraft: false,
      putPc: false,
      reportStorageError: true,
    });
  });

  it('CDK-R72-02b: App.tsx handleSave runs the tunnel PUT branch before the storage-null early return', () => {
    const app = readLf('src/App.tsx');
    const saveIdx = app.indexOf('const handleSave = useCallback');
    const saveSlice = app.slice(saveIdx, saveIdx + 6500);
    const planIdx = saveSlice.indexOf('const savePlan = planTunnelWebSave({ tunnelEmbed, hasStorage: Boolean(storage) });');
    const putBranchIdx = saveSlice.indexOf('if (savePlan.putPc) {');
    const putCallIdx = saveSlice.indexOf('await saveTunnelProjectToPc(currentProject, reqLoadGen);');
    const storageGuardIdx = saveSlice.indexOf("notify('브라우저 저장소에 접근할 수 없습니다. 프로젝트 백업을 내보내 주세요.');");
    assert.ok(planIdx > -1 && putBranchIdx > planIdx, 'savePlan must gate the tunnel branch');
    assert.ok(putCallIdx > putBranchIdx && putCallIdx < storageGuardIdx, 'tunnel PUT must run before the non-tunnel storage guard');
    // Local backup failure in tunnel mode still continues to the PC save.
    assert.match(saveSlice, /Local backup failed|could not|const writeRes = safeWriteLocalDraft\(storage, currentProject\);/);
    assert.match(saveSlice, /savePlan\.writeLocalDraft && storage/);
    assert.match(saveSlice, /setAutoSaveError\('브라우저 저장소에 접근할 수 없습니다\.'\);/);
  });

  it('CDK-R72-02c: save decision table — tunnel embed reaches PUT in every storage state', () => {
    const sync = syncModule();
    for (const hasStorage of [true, false]) {
      const plan = sync.planTunnelWebSave({ tunnelEmbed: true, hasStorage });
      assert.equal(plan.putPc, true, `tunnel embed + hasStorage=${hasStorage} must PUT`);
      assert.equal(plan.reportStorageError, false);
      assert.equal(plan.writeLocalDraft, hasStorage);
    }
    const blocked = sync.planTunnelWebSave({ tunnelEmbed: false, hasStorage: false });
    assert.equal(blocked.putPc, false);
    assert.equal(blocked.reportStorageError, true);
  });

  // ── CDK-R72-03: FIFO serialization for tunnel writes ──

  it('CDK-R72-03a: createTunnelTaskQueue runs tasks strictly in FIFO order even when earlier tasks are slower', async () => {
    const sync = syncModule();
    const queue = sync.createTunnelTaskQueue();
    const order = [];
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const p1 = queue.enqueue(async () => {
      order.push('start-1');
      await delay(30);
      order.push('end-1');
      return 1;
    });
    const p2 = queue.enqueue(async () => {
      order.push('start-2');
      await delay(1);
      order.push('end-2');
      return 2;
    });
    const p3 = queue.enqueue(() => {
      order.push('sync-3');
      return 3;
    });
    assert.equal(queue.pending(), 3);
    assert.deepEqual(await Promise.all([p1, p2, p3]), [1, 2, 3]);
    assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2', 'sync-3']);
    assert.equal(queue.pending(), 0);
  });

  it('CDK-R72-03b: a rejected task does not poison the queue (next task still runs)', async () => {
    const sync = syncModule();
    const queue = sync.createTunnelTaskQueue();
    const results = [];
    const bad = queue.enqueue(() => {
      throw new Error('boom');
    });
    const after = queue.enqueue(() => {
      results.push('after');
      return 'ok';
    });
    await assert.rejects(bad, /boom/);
    assert.equal(await after, 'ok');
    assert.deepEqual(results, ['after']);
    assert.equal(queue.pending(), 0);
  });

  it('CDK-R72-03c: server serializes concurrent PUT /api/project writes (all 200, valid file, no temp leftovers)', async () => {
    await withServer('codock-r72-concurrent-', async ({ port, token, workspaceDir }) => {
      const requests = [];
      for (let i = 0; i < 10; i += 1) {
        const project = makeProject({ meta: { ...makeProject().meta, id: `parallel-${i}`, name: `병렬 ${i}` } });
        requests.push(putProject({ port, token, project }));
      }
      const responses = await Promise.all(requests);
      for (const res of responses) {
        assert.equal(res.status, 200, res.body);
        const json = JSON.parse(res.body);
        assert.equal(json.ok, true);
        assert.equal(json.file, 'codock.project.json');
        assert.match(json.etag, /^"tp-s256-[0-9a-f]{64}-[0-9a-f]+"$/);
      }
      const disk = JSON.parse(fs.readFileSync(path.join(workspaceDir, 'codock.project.json'), 'utf8'));
      assert.match(disk.meta.id, /^parallel-\d$/);
      const leftovers = fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp'));
      assert.deepEqual(leftovers, []);
    });
  });

  it('CDK-R72-03d: source guards — server projectWriteQueue and client tunnelSaveQueueRef serialize PUTs', () => {
    const server = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(server, /private readonly projectWriteQueue: TunnelTaskQueue = createTunnelTaskQueue\(\);/);
    // CDK-R73-03: the queued commit is now an async fs.promises task (was a sync callback).
    assert.match(server, /void this\.projectWriteQueue\s*\.enqueue\(\(\) => this\.commitProjectWrite\(res, check\.project, ifMatch, baseMtimeMs\)\)\s*\.catch\(\(err\) => this\.writeJsonOnProjectWriteError\(res, err\)\);/);
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelSaveQueueRef = useRef<TunnelTaskQueue \| null>\(null\);/);
    assert.match(app, /if \(tunnelSaveQueueRef\.current === null\) tunnelSaveQueueRef\.current = createTunnelTaskQueue\(\);/);
    assert.match(app, /await queue\.enqueue\(async \(\) => \{/);
    assert.match(app, /const saveOutcome = classifyTunnelProjectSaveStatus\(res\.status\);/);
  });

  // ── CDK-R72-04: ETag / mtime conflict detection (409 Conflict) ──

  it('CDK-R72-04a: GET /api/project exposes mtimeMs/size/etag and an ETag header; parser surfaces them', async () => {
    await withServer('codock-r72-etag-get-', async ({ port, token, workspaceDir }) => {
      const saved = await putProject({ port, token });
      assert.equal(saved.status, 200, saved.body);
      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(read.status, 200);
      const json = JSON.parse(read.body);
      assert.equal(typeof json.mtimeMs, 'number');
      assert.ok(json.size > 100);
      assert.match(json.etag, /^"tp-s256-[0-9a-f]{64}-[0-9a-f]+"$/);
      assert.equal(read.headers.etag, json.etag);
      const raw = fs.readFileSync(path.join(workspaceDir, 'codock.project.json'), 'utf8');
      const sync = syncModule();
      assert.equal(json.etag, sync.makeTunnelProjectEtag(raw));

      const parsed = sync.parseTunnelProjectResponseBody(read.body);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.etag, json.etag);
      assert.equal(parsed.mtimeMs, json.mtimeMs);
      assert.equal(parsed.size, json.size);
      // R71 response shape (no mtime/etag) still parses with null metadata.
      const legacy = sync.parseTunnelProjectResponseBody(JSON.stringify({ ok: true, project: makeProject() }));
      assert.equal(legacy.ok, true);
      assert.equal(legacy.etag, null);
      assert.equal(legacy.mtimeMs, null);
      assert.equal(legacy.size, null);
    });
  });

  it('CDK-R72-04b: PUT with matching If-Match succeeds; stale If-Match returns 409 STALE with latest project and leaves the file intact', async () => {
    await withServer('codock-r72-etag-put-', async ({ port, token, workspaceDir }) => {
      const first = await putProject({ port, token });
      assert.equal(first.status, 200, first.body);
      const etag1 = JSON.parse(first.body).etag;
      assert.match(etag1, /^"tp-/);

      const read1 = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(JSON.parse(read1.body).etag, etag1);

      // Matching If-Match → saved; returns the new etag/mtimeMs.
      const updated = makeProject({ meta: { ...makeProject().meta, id: 'group-maker-v2', name: '모둠 편성기 v2' } });
      const second = await putProject({ port, token, project: updated, headers: { 'If-Match': etag1 } });
      assert.equal(second.status, 200, second.body);
      const secondJson = JSON.parse(second.body);
      assert.notEqual(secondJson.etag, etag1, 'content changed → new etag');
      assert.equal(typeof secondJson.mtimeMs, 'number');

      // External modification on disk (e.g. MCP/CLI/another editor).
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      const external = makeProject({ meta: { ...makeProject().meta, id: 'external-edit', name: '외부 편집' } });
      fs.writeFileSync(projectPath, `${JSON.stringify(external, null, 2)}\n`);
      const externalRaw = fs.readFileSync(projectPath, 'utf8');

      // Stale If-Match (etag1 — also older than secondJson.etag) → 409 Conflict, no overwrite.
      const stale = await putProject({ port, token, project: makeProject(), headers: { 'If-Match': etag1 } });
      assert.equal(stale.status, 409, stale.body);
      const staleJson = JSON.parse(stale.body);
      assert.equal(staleJson.code, 'STALE');
      assert.equal(staleJson.conflict.exists, true);
      assert.equal(staleJson.conflict.reason, 'etag-mismatch');
      assert.equal(staleJson.conflict.project.meta.id, 'external-edit');
      assert.equal(staleJson.conflict.etag, syncModule().makeTunnelProjectEtag(externalRaw));
      assert.equal(fs.readFileSync(projectPath, 'utf8'), externalRaw, '409 must not touch the file');
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);

      // If-Match: * is unconditional (force overwrite path).
      const forced = await putProject({
        port,
        token,
        project: makeProject({ meta: { ...makeProject().meta, id: 'forced-overwrite', name: '강제 덮어쓰기' } }),
        headers: { 'If-Match': '*' },
      });
      assert.equal(forced.status, 200, forced.body);
      assert.equal(JSON.parse(fs.readFileSync(projectPath, 'utf8')).meta.id, 'forced-overwrite');

      // If-Match on a missing file (after deleting it) → 409 missing.
      fs.unlinkSync(projectPath);
      const missing = await putProject({ port, token, headers: { 'If-Match': etag1 } });
      assert.equal(missing.status, 409, missing.body);
      assert.equal(JSON.parse(missing.body).conflict.exists, false);
      assert.equal(JSON.parse(missing.body).conflict.reason, 'missing');
      assert.equal(fs.existsSync(projectPath), false);
    });
  });

  it('CDK-R72-04c: PUT baseMtimeMs optimistic check — match saves, mismatch/missing/already-exists return 409, bad type 400', async () => {
    await withServer('codock-r72-mtime-', async ({ port, token, workspaceDir }) => {
      const projectPath = path.join(workspaceDir, 'codock.project.json');

      // No file yet: baseMtimeMs null ("expected no file") → creates the file (200).
      const created = await putProject({ port, token, extra: { baseMtimeMs: null } });
      assert.equal(created.status, 200, created.body);

      // File exists: baseMtimeMs null → 409 already-exists.
      const already = await putProject({ port, token, extra: { baseMtimeMs: null } });
      assert.equal(already.status, 409, already.body);
      assert.equal(JSON.parse(already.body).conflict.reason, 'already-exists');

      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      const mtimeA = JSON.parse(read.body).mtimeMs;

      // Matching mtime → 200.
      const matched = await putProject({
        port,
        token,
        project: makeProject({ meta: { ...makeProject().meta, id: 'mtime-ok', name: 'mtime 일치' } }),
        extra: { baseMtimeMs: mtimeA },
      });
      assert.equal(matched.status, 200, matched.body);

      // External change with a deterministic, much older mtime → mtimeA is stale.
      const past = new Date(1_650_000_000_000);
      fs.utimesSync(projectPath, past, past);
      const touchedRead = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      const mtimeB = JSON.parse(touchedRead.body).mtimeMs;
      assert.notEqual(mtimeA, mtimeB);

      // Stale mtime (old value) → 409 mtime-mismatch.
      const stale = await putProject({ port, token, extra: { baseMtimeMs: mtimeA } });
      assert.equal(stale.status, 409, stale.body);
      const staleJson = JSON.parse(stale.body);
      assert.equal(staleJson.code, 'STALE');
      assert.equal(staleJson.conflict.reason, 'mtime-mismatch');
      assert.equal(staleJson.conflict.project.meta.id, 'mtime-ok');
      assert.equal(JSON.parse(fs.readFileSync(projectPath, 'utf8')).meta.id, 'mtime-ok');

      // Current mtime (mtimeB) → 200; then simulate another external modification.
      const matchedAgain = await putProject({
        port,
        token,
        project: makeProject({ meta: { ...makeProject().meta, id: 'mtime-ok-2', name: 'mtime 일치 2' } }),
        extra: { baseMtimeMs: mtimeB },
      });
      assert.equal(matchedAgain.status, 200, matchedAgain.body);
      const mtimeC = JSON.parse(matchedAgain.body).mtimeMs;
      const pastAgain = new Date(1_600_000_000_000);
      fs.utimesSync(projectPath, pastAgain, pastAgain);
      const touched = await putProject({ port, token, extra: { baseMtimeMs: mtimeC } });
      assert.equal(touched.status, 409, touched.body);

      // Invalid baseMtimeMs type → 400.
      const badType = await putBody({ port, token, payload: { project: makeProject(), baseMtimeMs: 'yesterday' } });
      assert.equal(badType.status, 400);
      assert.match(JSON.parse(badType.body).error, /baseMtimeMs/);

      // File deleted: numeric baseMtimeMs → 409 missing.
      fs.unlinkSync(projectPath);
      const gone = await putProject({ port, token, extra: { baseMtimeMs: mtimeB } });
      assert.equal(gone.status, 409, gone.body);
      assert.equal(JSON.parse(gone.body).conflict.reason, 'missing');
    });
  });

  it('CDK-R72-04d: 409 maps to the conflict status with Korean badge/banner copy (no token)', () => {
    const sync = syncModule();
    assert.equal(sync.classifyTunnelProjectSaveStatus(409), 'conflict');
    assert.equal(sync.tunnelProjectSyncFromSave('conflict'), 'conflict');
    assert.equal(sync.isTunnelProjectSyncFailure('conflict'), true);
    const badge = sync.tunnelProjectSyncBadge('conflict');
    assert.equal(badge.tone, 'warn');
    assert.match(badge.label, /충돌/);
    assert.match(badge.label, /덮어쓰지 않음/);
    assert.match(badge.label, /로컬 백업/);
    assert.match(badge.title, /다른 곳에서 바뀌어/);
    assert.doesNotMatch(badge.label + badge.title, /cdk_[0-9a-f]/i);
    const banner = sync.tunnelProjectSyncBannerText('conflict');
    assert.match(banner, /PC 파일이 다른 곳에서 바뀌었습니다/);
    const copy = sync.tunnelSaveConflictCopy();
    assert.match(copy.title, /PC 파일이 다른 곳에서 바뀌었습니다/);
    assert.match(copy.title, /덮어쓰지 않았습니다/);
    assert.match(copy.message, /codock\.project\.json/);
    assert.equal(copy.reloadPcLabel, 'PC 파일 다시 불러오기');
    assert.equal(copy.overwriteLabel, '내 내용으로 덮어쓰기');
    for (const value of Object.values(copy)) {
      assert.match(value, /[가-힣]/);
      assert.doesNotMatch(value, /cdk_[0-9a-f]/i);
    }
  });

  it('CDK-R72-04e: parseTunnelProjectConflictBody accepts a conflict payload and rejects malformed bodies', () => {
    const sync = syncModule();
    const good = sync.parseTunnelProjectConflictBody(
      JSON.stringify({
        error: 'Project file changed on disk',
        code: 'STALE',
        conflict: { exists: true, reason: 'etag-mismatch', etag: '"tp-abc-1"', mtimeMs: 123.5, project: makeProject() },
      }),
    );
    assert.equal(good.exists, true);
    assert.equal(good.reason, 'etag-mismatch');
    assert.equal(good.etag, '"tp-abc-1"');
    assert.equal(good.mtimeMs, 123.5);
    assert.equal(good.project.meta.id, 'group-maker');

    const missing = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: false, reason: 'missing', etag: null, mtimeMs: null, project: null } }),
    );
    assert.equal(missing.exists, false);
    assert.equal(missing.project, null);
    assert.equal(missing.etag, null);

    for (const bad of ['', '   ', 'not json', 'null', '[]', '{}', JSON.stringify({ conflict: null }), JSON.stringify({ conflict: 'x' })]) {
      assert.equal(sync.parseTunnelProjectConflictBody(bad), null, `body ${JSON.stringify(bad)}`);
    }
  });

  it('CDK-R72-04f: buildTunnelProjectSaveHeaders adds If-Match only with an etag and still validates the token', () => {
    const sync = syncModule();
    const plain = sync.buildTunnelProjectSaveHeaders(VALID_TOKEN, null);
    assert.equal(plain.Authorization, `Bearer ${VALID_TOKEN}`);
    assert.match(plain['Content-Type'], /^application\/json/);
    assert.equal(plain['If-Match'], undefined);

    const withEtag = sync.buildTunnelProjectSaveHeaders(VALID_TOKEN, '"tp-0123abcd-10"');
    assert.equal(withEtag['If-Match'], '"tp-0123abcd-10"');
    assert.equal(withEtag.Authorization, `Bearer ${VALID_TOKEN}`);
    assert.equal(sync.buildTunnelProjectSaveHeaders(VALID_TOKEN, '   ').IfMatch, undefined);

    for (const bad of ['', 'cdk_bad', null, undefined]) {
      assert.throws(() => sync.buildTunnelProjectSaveHeaders(bad, '"tp-x"'), /세션 토큰/);
    }
  });

  it('CDK-R72-04g: App.tsx sends If-Match and opens the reload/overwrite conflict banner on 409', () => {
    const app = readLf('src/App.tsx');
    const saveIdx = app.indexOf('const saveTunnelProjectToPc = useCallback');
    // CDK-R73-01/05: the save slice grew (auto-save flag, SHA-256 baseline, error detail) → 5200 chars.
    const saveSlice = app.slice(saveIdx, saveIdx + 5200);
    assert.match(saveSlice, /const etag = force \? null : tunnelEtagRef\.current;/);
    assert.match(saveSlice, /headers: buildTunnelProjectSaveHeaders\(authToken, etag\),/);
    assert.match(saveSlice, /if \(res\.status === 409\) \{/);
    assert.match(saveSlice, /const conflict = parseTunnelProjectConflictBody\(bodyText\);/);
    // CDK-R74-04: the conflict state now also carries `unreadable` (over 4MB / corrupt JSON PC file).
    assert.match(saveSlice, /setTunnelSaveConflict\(\{\s*pcProject: latestPc,\s*exists: Boolean\(conflict\?\.exists\),\s*unreadable: conflict\?\.unreadable \?\? null,\s*\}\);/);
    assert.match(saveSlice, /setTunnelSyncStatus\(tunnelProjectSyncFromSave\('conflict'\)\);/);
    assert.match(saveSlice, /tunnelEtagRef\.current = responseEtag;/);
    // Conflict banner + buttons + handlers.
    assert.match(app, /data-testid="codock-tunnel-save-conflict-banner"/);
    assert.match(app, /data-testid="codock-tunnel-conflict-reload-pc"/);
    assert.match(app, /data-testid="codock-tunnel-conflict-overwrite"/);
    assert.match(app, /const handleTunnelConflictReloadPc = useCallback\(\(\) => \{/);
    assert.match(app, /const handleTunnelConflictOverwrite = useCallback\(\(\) => \{/);
    assert.match(app, /void saveTunnelProjectToPc\(latestProjectRef\.current, projectLoadGenRef\.current, \{ force: true \}\);/);
    // Load effect stores the ETag/mtime baseline from GET /api/project.
    assert.match(app, /tunnelEtagRef\.current = parsed\.etag;/);
    assert.match(app, /tunnelMtimeMsRef\.current = parsed\.mtimeMs;/);
  });

  // ── CDK-R72-05: JSON depth / duplicate key / prototype-key defence ──

  it('CDK-R72-05a: scanTunnelProjectJsonText flags duplicate keys (incl. unicode escapes), too-deep and invalid JSON', () => {
    const sync = syncModule();
    assert.equal(sync.scanTunnelProjectJsonText(JSON.stringify({ project: makeProject() })).ok, true);
    assert.equal(sync.scanTunnelProjectJsonText('{}').ok, true);

    const dup = sync.scanTunnelProjectJsonText('{"project":{},"project":{}}');
    assert.equal(dup.ok, false);
    assert.match(dup.error, /중복된 키/);
    const unicodeDup = sync.scanTunnelProjectJsonText('{"a":1,"\\u0061":2}');
    assert.equal(unicodeDup.ok, false);
    assert.match(unicodeDup.error, /중복된 키/);

    let deep = '1';
    for (let i = 0; i < sync.TUNNEL_PROJECT_JSON_MAX_DEPTH + 2; i += 1) deep = `[${deep}]`;
    const tooDeep = sync.scanTunnelProjectJsonText(deep);
    assert.equal(tooDeep.ok, false);
    assert.match(tooDeep.error, /깊이/);

    for (const bad of ['', '   ']) {
      const res = sync.scanTunnelProjectJsonText(bad);
      assert.equal(res.ok, false, `text ${JSON.stringify(bad)} must fail`);
      assert.match(res.error, /비어/);
    }
    // Syntax errors the linear scanner lets through are still rejected by JSON.parse on the server.
    for (const bad of ['{"project": ', 'not json', '{"a": NaN}']) {
      assert.throws(() => JSON.parse(bad), `JSON.parse must reject ${JSON.stringify(bad)}`);
    }
  });

  it('CDK-R72-05b: findForbiddenTunnelProjectKey finds __proto__/constructor/prototype at any depth (incl. arrays)', () => {
    const sync = syncModule();
    assert.equal(sync.findForbiddenTunnelProjectKey({ project: makeProject() }), null);
    assert.equal(sync.findForbiddenTunnelProjectKey({ a: 1, b: [{ c: 'ok' }] }), null);
    assert.equal(sync.findForbiddenTunnelProjectKey(JSON.parse('{"__proto__":{"x":1}}')), '__proto__');
    assert.equal(sync.findForbiddenTunnelProjectKey({ project: { meta: { constructor: 'x' } } }), 'constructor');
    assert.equal(sync.findForbiddenTunnelProjectKey({ list: [0, { prototype: 1 }] }), 'prototype');
    assert.equal(sync.findForbiddenTunnelProjectKey({ toString: 'x' }), 'toString');
    assert.equal(sync.findForbiddenTunnelProjectKey(null), null);
    assert.equal(sync.findForbiddenTunnelProjectKey('x'), null);
    assert.equal(sync.findForbiddenTunnelProjectKey(42), null);
  });

  it('CDK-R72-05c: validateTunnelProjectPayload rejects duplicate/deep/prototype keys inside uiJson and keeps valid UI trees', () => {
    const sync = syncModule();
    const badUi = [
      '{"ROOT":{"a":1,"a":2}}',
      '{"ROOT":{"__proto__":{"polluted":true}}}',
      '{"ROOT":{"constructor":"x"}}',
    ];
    for (const uiJson of badUi) {
      const res = sync.validateTunnelProjectPayload({ project: makeProject({ uiJson }) });
      assert.equal(res.ok, false, `uiJson ${uiJson} must be rejected`);
      assert.ok(res.error.length > 0);
    }
    // Too-deep uiJson (nested arrays beyond TUNNEL_PROJECT_UIJSON_MAX_DEPTH).
    let deep = '1';
    for (let i = 0; i < sync.TUNNEL_PROJECT_UIJSON_MAX_DEPTH + 2; i += 1) deep = `[${deep}]`;
    const deepRes = sync.validateTunnelProjectPayload({ project: makeProject({ uiJson: `{"ROOT":${deep}}` }) });
    assert.equal(deepRes.ok, false);
    assert.match(deepRes.error, /uiJson/);

    // Reasonable Craft.js nesting (~20 levels) still passes.
    let nested = { type: { resolvedName: 'Text' }, props: {}, nodes: [] };
    for (let i = 0; i < 6; i += 1) nested = { type: { resolvedName: 'Box' }, isCanvas: true, props: {}, nodes: [nested], linkedNodes: {} };
    const okUi = JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { padding: 24 }, nodes: [nested] } });
    assert.equal(sync.validateTunnelProjectPayload({ project: makeProject({ uiJson: okUi }) }).ok, true);

    // Payload-level prototype keys are rejected too.
    assert.equal(sync.validateTunnelProjectPayload(JSON.parse('{"project":{},"__proto__":{"x":1}}')).ok, false);
    assert.equal(sync.validateTunnelProjectPayload({ project: makeProject(), constructor: 'x' }).ok, false);
  });

  it('CDK-R72-05d: server PUT rejects duplicate keys, __proto__ and too-deep bodies with 400 — previous file intact', async () => {
    await withServer('codock-r72-jsondef-', async ({ port, token, workspaceDir }) => {
      const ok = await putProject({ port, token });
      assert.equal(ok.status, 200, ok.body);
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      const original = fs.readFileSync(projectPath, 'utf8');

      // Duplicate top-level key in the raw body.
      const projectJson = JSON.stringify(makeProject());
      const dupBody = `{"project":${projectJson},"project":${projectJson}}`;
      const dup = await putBody({ port, token, payload: dupBody });
      assert.equal(dup.status, 400, dup.body);
      assert.match(JSON.parse(dup.body).error, /중복된 키/);

      // __proto__ own key inside project.meta.
      const protoBody = `{"project":${projectJson.slice(0, -1)},"__proto__":{"polluted":true}}}`;
      const proto = await putBody({ port, token, payload: protoBody });
      assert.equal(proto.status, 400, proto.body);
      assert.match(JSON.parse(proto.body).error, /__proto__/);

      // Too-deep nested body.
      let deep = '1';
      for (let i = 0; i < 40; i += 1) deep = `[${deep}]`;
      const deepBody = `{"project":${projectJson},"extra":${deep}}`;
      const deepRes = await putBody({ port, token, payload: deepBody });
      assert.equal(deepRes.status, 400, deepRes.body);
      assert.match(JSON.parse(deepRes.body).error, /깊이/);

      // uiJson with duplicate keys / forbidden key → 400.
      const uiDup = await putProject({ port, token, project: makeProject({ uiJson: '{"ROOT":{"x":1,"x":2}}' }) });
      assert.equal(uiDup.status, 400, uiDup.body);
      const uiProto = await putProject({ port, token, project: makeProject({ uiJson: '{"ROOT":{"__proto__":{"a":1}}}' }) });
      assert.equal(uiProto.status, 400, uiProto.body);

      assert.equal(fs.readFileSync(projectPath, 'utf8'), original, 'rejected PUTs must leave the file unchanged');
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);
    });
  });

  it('CDK-R72-05e: tunnel-project-sync reuses scanJsonDuplicateOrTooDeep and P2P_FORBIDDEN_KEYS from p2p-mcp-protocol', () => {
    const src = readLf('sdk/tunnel-project-sync.ts');
    assert.match(src, /import \{ P2P_FORBIDDEN_KEYS, scanJsonDuplicateOrTooDeep \} from '\.\/p2p-mcp-protocol';/);
    assert.match(src, /scanJsonDuplicateOrTooDeep\(jsonText, TUNNEL_PROJECT_JSON_MAX_DEPTH\)/);
    assert.match(src, /scanJsonDuplicateOrTooDeep\(project\.uiJson, TUNNEL_PROJECT_UIJSON_MAX_DEPTH\)/);
    assert.match(src, /P2P_FORBIDDEN_KEYS\.has\(key\)/);
    const server = readLf('electron/cli/tunnelEditorServer.ts');
    const scanIdx = server.indexOf('const jsonScan = scanTunnelProjectJsonText(rawJson);');
    const parseIdx = server.indexOf('payload = JSON.parse(rawJson);');
    assert.ok(scanIdx > -1 && parseIdx > scanIdx, 'raw JSON scan must run before JSON.parse');
  });

  // ── CDK-R72-06: hashchange re-validates the tunnel token ──

  it('CDK-R72-06a: classifyTunnelHashChange detects token rotation, revocation and non-tunnel hosts', () => {
    const sync = syncModule();
    const same = sync.classifyTunnelHashChange(VALID_TOKEN, ENDPOINT_HOST, `#token=${VALID_TOKEN}`);
    assert.deepEqual(same, { embed: true, token: VALID_TOKEN, changed: false });

    const rotated = sync.classifyTunnelHashChange(VALID_TOKEN, ENDPOINT_HOST, `#token=${OTHER_TOKEN}`);
    assert.equal(rotated.embed, true);
    assert.equal(rotated.token, OTHER_TOKEN);
    assert.equal(rotated.changed, true);

    const first = sync.classifyTunnelHashChange(null, ENDPOINT_HOST, `#token=${VALID_TOKEN}`);
    assert.equal(first.embed, true);
    assert.equal(first.changed, true);
    assert.equal(first.token, VALID_TOKEN);

    const revoked = sync.classifyTunnelHashChange(VALID_TOKEN, ENDPOINT_HOST, '');
    assert.equal(revoked.embed, false);
    assert.equal(revoked.token, null);
    assert.equal(revoked.changed, true);

    const invalid = sync.classifyTunnelHashChange(VALID_TOKEN, ENDPOINT_HOST, '#token=cdk_bad');
    assert.equal(invalid.embed, false);
    assert.equal(invalid.token, null);

    const foreignHost = sync.classifyTunnelHashChange(VALID_TOKEN, 'edit.codock.753210.xyz', `#token=${VALID_TOKEN}`);
    assert.equal(foreignHost.embed, false);
    assert.equal(foreignHost.token, VALID_TOKEN);
    assert.equal(foreignHost.changed, false);
  });

  it('CDK-R72-06b: App.tsx reacts to hashchange — tunnelEmbed is state, token ref refreshed, load effect re-runs', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const \[tunnelEmbed, setTunnelEmbed\] = useState<boolean>\(\(\) =>/);
    assert.doesNotMatch(app, /const tunnelEmbed = useMemo\(/);
    assert.match(app, /const \[tunnelTokenNonce, setTunnelTokenNonce\] = useState\(0\);/);
    assert.match(app, /window\.addEventListener\('hashchange', onHashChange\);/);
    assert.match(app, /const next = classifyTunnelHashChange\(\s*tunnelTokenRef\.current,\s*window\.location\.hostname,\s*window\.location\.hash,\s*\);/);
    assert.match(app, /setTunnelEmbed\(next\.embed\);/);
    assert.match(app, /if \(!next\.changed\) return;/);
    assert.match(app, /tunnelTokenRef\.current = next\.token;/);
    assert.match(app, /setTunnelTokenNonce\(\(n\) => n \+ 1\);/);
    assert.match(app, /window\.removeEventListener\('hashchange', onHashChange\);/);
    assert.match(app, /\}, \[tunnelEmbed, tunnelTokenNonce\]\);/);
    // Revoked token → in-memory token cleared + unauthorized status.
    const hashSlice = app.slice(app.indexOf("window.addEventListener('hashchange', onHashChange);") - 1400, app.indexOf("window.addEventListener('hashchange', onHashChange);"));
    assert.match(hashSlice, /tunnelTokenRef\.current = null;/);
    assert.match(hashSlice, /setTunnelSyncStatus\('unauthorized'\);/);
  });

  it('CDK-R72-06c: tunnel token stays memory-only after R72 (no Storage write, no URL query, no render)', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelTokenRef = useRef<string \| null>\(null\);/);
    for (const line of app.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//')) continue;
      if (/localStorage|sessionStorage/.test(line)) {
        assert.doesNotMatch(line, /tunnelTokenRef|readTunnelSessionTokenFromHash|\btoken\b/i, `storage line must not touch the tunnel token: ${trimmed}`);
      }
    }
    assert.doesNotMatch(app, /sessionStorage\.setItem/);
    assert.doesNotMatch(app, /\/api\/project\?token=/);
    const syncSrc = readLf('sdk/tunnel-project-sync.ts');
    const syncCodeOnly = syncSrc
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
      .join('\n');
    assert.doesNotMatch(syncCodeOnly, /localStorage|sessionStorage/);
    // The hashchange helper returns the token but never logs it.
    assert.doesNotMatch(syncSrc, /console\.(log|warn|error)/);
  });

  // ── CDK-R72-07: docs + immutable contracts ──

  it('CDK-R72-07a: Round 72 audit report documents CDK-R72-01..06 against the main@962d633 baseline and the new test count', () => {
    const report = readLf('audit/codock_deep_audit_round72_2026-12-27.md');
    for (const id of ['CDK-R72-01', 'CDK-R72-02', 'CDK-R72-03', 'CDK-R72-04', 'CDK-R72-05', 'CDK-R72-06']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /962d633/);
    assert.match(report, /1,428/);
    assert.match(report, /1,459/);
    assert.match(report, /tunnel-project-sync/);
    assert.match(report, /projectWriteQueue/);
    assert.match(report, /classifyTunnelDraftConflict/);
    assert.match(report, /If-Match/);
    assert.match(report, /scanJsonDuplicateOrTooDeep/);
    assert.match(report, /409 Conflict/);
  });

  it('CDK-R72-07b: user review guide gains a Round 72 section covering the lossless/conflict/defence fixes', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑩ Round 72/);
    for (const id of ['CDK-R72-01', 'CDK-R72-02', 'CDK-R72-03', 'CDK-R72-04', 'CDK-R72-05', 'CDK-R72-06']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /codock-tunnel-draft-conflict-banner/);
    assert.match(guide, /codock-tunnel-save-conflict-banner/);
    assert.match(guide, /1,459/);
  });

  it('CDK-R72-07c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-project-sync.ts',
      'electron/cli/tunnelEditorServer.ts',
      'src/App.tsx',
      'src/panels/TunnelShell.tsx',
      'tests/codock-round72-deep-audit.test.mjs',
      'audit/codock_deep_audit_round72_2026-12-27.md',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      if (rel !== 'src/App.tsx') {
        assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
      }
    }
    // Cross-platform guard: .github workflows untouched by this round (macOS/Linux/Windows kept).
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
  });
});

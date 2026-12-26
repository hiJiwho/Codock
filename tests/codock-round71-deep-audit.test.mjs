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
const VALID_TUNNEL = 'https://codock-demo-71.trycloudflare.com';
const FOUR_MB = 4 * 1024 * 1024;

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

function putProject({ port, token = VALID_TOKEN, project = makeProject(), headers = {}, host = null, declaredLength = null }) {
  const body = JSON.stringify({ project });
  const byteLength = Buffer.byteLength(body, 'utf8');
  return httpRequest({
    port,
    reqPath: '/api/project',
    method: 'PUT',
    host,
    body,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(declaredLength === null ? byteLength : declaredLength),
      ...headers,
    },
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

// ── CDK-R71-01: shared tunnel project-sync helpers (status, schema, headers, Korean copy) ──

describe('Codock Round 71 — reverse tunnel PUT/GET workspace sync & deep audit (CDK-R71-01..04)', () => {
  it('CDK-R71-01a: classifyTunnelProjectLoadStatus maps 200/404/401/403/413 and everything else to error', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    assert.equal(sync.classifyTunnelProjectLoadStatus(200), 'ok');
    assert.equal(sync.classifyTunnelProjectLoadStatus(404), 'not-found');
    assert.equal(sync.classifyTunnelProjectLoadStatus(401), 'unauthorized');
    assert.equal(sync.classifyTunnelProjectLoadStatus(403), 'unauthorized');
    assert.equal(sync.classifyTunnelProjectLoadStatus(413), 'too-large');
    for (const other of [0, 301, 400, 405, 415, 500, 502, null, undefined, Number.NaN]) {
      assert.equal(sync.classifyTunnelProjectLoadStatus(other), 'error', `status ${String(other)} → error`);
    }
  });

  it('CDK-R71-01b: classifyTunnelProjectSaveStatus and the sync-state mappings cover every outcome', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    assert.equal(sync.classifyTunnelProjectSaveStatus(200), 'saved');
    assert.equal(sync.classifyTunnelProjectSaveStatus(201), 'saved');
    assert.equal(sync.classifyTunnelProjectSaveStatus(204), 'saved');
    assert.equal(sync.classifyTunnelProjectSaveStatus(401), 'unauthorized');
    assert.equal(sync.classifyTunnelProjectSaveStatus(403), 'unauthorized');
    assert.equal(sync.classifyTunnelProjectSaveStatus(413), 'too-large');
    // CDK-R72-04: 409 is now its own stale-conflict outcome (If-Match / mtime mismatch).
    assert.equal(sync.classifyTunnelProjectSaveStatus(409), 'conflict');
    for (const other of [0, 400, 404, 415, 500, null, undefined]) {
      assert.equal(sync.classifyTunnelProjectSaveStatus(other), 'error', `status ${String(other)} → error`);
    }
    assert.equal(sync.tunnelProjectSyncFromLoad('ok'), 'loaded');
    assert.equal(sync.tunnelProjectSyncFromLoad('not-found'), 'new-project');
    assert.equal(sync.tunnelProjectSyncFromLoad('unauthorized'), 'unauthorized');
    assert.equal(sync.tunnelProjectSyncFromLoad('too-large'), 'too-large');
    assert.equal(sync.tunnelProjectSyncFromLoad('invalid'), 'error');
    assert.equal(sync.tunnelProjectSyncFromLoad('offline'), 'offline');
    assert.equal(sync.tunnelProjectSyncFromSave('saved'), 'saved');
    assert.equal(sync.tunnelProjectSyncFromSave('unauthorized'), 'unauthorized');
    assert.equal(sync.tunnelProjectSyncFromSave('too-large'), 'too-large');
    assert.equal(sync.tunnelProjectSyncFromSave('error'), 'error');
    assert.equal(sync.tunnelProjectSyncFromSave('offline'), 'offline');
    for (const failing of ['offline', 'unauthorized', 'too-large', 'error']) {
      assert.equal(sync.isTunnelProjectSyncFailure(failing), true, `${failing} is a failure`);
    }
    for (const ok of ['idle', 'loading', 'loaded', 'new-project', 'saving', 'saved']) {
      assert.equal(sync.isTunnelProjectSyncFailure(ok), false, `${ok} is not a failure`);
    }
  });

  it('CDK-R71-01c: parseTunnelProjectResponseBody accepts {ok, project} and rejects malformed bodies', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    const ok = sync.parseTunnelProjectResponseBody(JSON.stringify({ ok: true, project: makeProject() }));
    assert.equal(ok.ok, true);
    assert.equal(ok.project.meta.id, 'group-maker');
    // minimal project object is enough for the transport layer (schema happens next)
    assert.equal(sync.parseTunnelProjectResponseBody(JSON.stringify({ project: { a: 1 } })).ok, true);

    for (const bad of ['', '   ', 'not json', 'null', '[]', '{}', JSON.stringify({ project: null }), JSON.stringify({ project: [] }), JSON.stringify({ project: 'x' })]) {
      const res = sync.parseTunnelProjectResponseBody(bad);
      assert.equal(res.ok, false, `body ${JSON.stringify(bad)} must be rejected`);
      assert.equal(typeof res.error, 'string');
      assert.ok(res.error.length > 0);
    }
  });

  it('CDK-R71-01d: validateTunnelProjectPayload accepts a full Korean project with assets/extensions and rejects bad shapes', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    const full = makeProject({
      assets: [{ id: 'a1', name: '로고', kind: 'image', dataUri: 'data:image/png;base64,AAAA' }],
      sdkExtensions: [],
      npmDependencies: { react: '^18.3.1' },
      widgetUiJson: '{"ROOT":{}}',
      customHtml: '<div></div>',
      customCss: 'body{}',
    });
    assert.equal(sync.validateTunnelProjectPayload({ project: full }).ok, true);
    assert.equal(sync.validateTunnelProjectPayload({ project: makeProject({ uiJson: '{}' }) }).ok, true);
    assert.equal(sync.validateTunnelProjectPayload({ project: makeProject({ uiJson: '' }) }).ok, true);

    const badPayloads = [
      null,
      undefined,
      [],
      'x',
      {},
      { project: [] },
      { project: null },
      { project: { meta: {}, uiJson: '{}' } },
      { project: { meta: { id: '   ', name: 'x' }, uiJson: '{}' } },
      { project: { meta: { id: 'a'.repeat(200), name: 'x' }, uiJson: '{}' } },
      { project: { meta: { id: 'ok', name: 5 }, uiJson: '{}' } },
      { project: { meta: { id: 'ok', name: 'n'.repeat(500) }, uiJson: '{}' } },
      { project: { meta: { id: 'ok', name: 'x', widgetEnabled: 'yes' }, uiJson: '{}' } },
      { project: { meta: { id: 'ok', name: 'x', defaultSpanX: '2' }, uiJson: '{}' } },
      { project: { meta: { id: 'ok', name: 'x', version: 3 }, uiJson: '{}' } },
      { project: { meta: { id: 'ok', name: 'x' } } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: 42 } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: 'not json' } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '[]' } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', schemaVersion: 0 } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', schemaVersion: 101 } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', schemaVersion: 1.5 } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', schemaVersion: '2' } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', assets: {} } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', sdkExtensions: 'x' } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', npmDependencies: [] } },
      { project: { meta: { id: 'ok', name: 'x' }, uiJson: '{}', tsCode: 1 } },
    ];
    for (const payload of badPayloads) {
      const res = sync.validateTunnelProjectPayload(payload);
      assert.equal(res.ok, false, `payload ${JSON.stringify(payload)} must be rejected`);
      assert.equal(typeof res.error, 'string');
    }
  });

  it('CDK-R71-01e: buildTunnelProjectSaveBody round-trips and auth headers carry Bearer (token never in a URL)', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    const body = sync.buildTunnelProjectSaveBody(makeProject());
    const parsed = JSON.parse(body);
    assert.equal(parsed.project.meta.id, 'group-maker');
    assert.equal(sync.validateTunnelProjectPayload(parsed).ok, true);

    const getHeaders = sync.buildTunnelProjectAuthHeaders(VALID_TOKEN);
    assert.deepEqual(getHeaders, { Authorization: `Bearer ${VALID_TOKEN}`, Accept: 'application/json' });
    const putHeaders = sync.buildTunnelProjectAuthHeaders(VALID_TOKEN, { json: true });
    assert.equal(putHeaders.Authorization, `Bearer ${VALID_TOKEN}`);
    assert.match(putHeaders['Content-Type'], /^application\/json/);
    assert.equal(getHeaders['Content-Type'], undefined);
    for (const bad of ['', 'cdk_bad', 'Bearer cdk_123', null, undefined, `cdk_${'A'.repeat(36)}`]) {
      assert.throws(() => sync.buildTunnelProjectAuthHeaders(bad), /세션 토큰/);
    }
    assert.equal(sync.TUNNEL_PROJECT_FILE_NAME, 'codock.project.json');
    assert.equal(sync.TUNNEL_PROJECT_SYNC_MAX_BYTES, FOUR_MB);
    assert.ok(sync.TUNNEL_PROJECT_SYNC_TIMEOUT_MS > 0 && sync.TUNNEL_PROJECT_SYNC_TIMEOUT_MS <= 15000);
  });

  it('CDK-R71-01f: Korean sync badge labels and home banner text exist for every status (never echoing a token)', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    const statuses = ['idle', 'loading', 'loaded', 'new-project', 'saving', 'saved', 'offline', 'unauthorized', 'too-large', 'error'];
    for (const status of statuses) {
      const badge = sync.tunnelProjectSyncBadge(status);
      assert.equal(typeof badge.label, 'string');
      assert.ok(badge.label.trim().length > 0, `${status} badge label`);
      assert.equal(typeof badge.title, 'string');
      assert.ok(badge.title.trim().length > 0, `${status} badge title`);
      assert.ok(['info', 'success', 'warn', 'error'].includes(badge.tone), `${status} tone`);
      assert.doesNotMatch(badge.label, /cdk_[0-9a-f]/i);
      assert.doesNotMatch(badge.title, /cdk_[0-9a-f]/i);
      assert.match(badge.label + badge.title, /[가-힣]/);
    }
    assert.equal(sync.tunnelProjectSyncBadge('saved').tone, 'success');
    assert.equal(sync.tunnelProjectSyncBadge('offline').tone, 'error');
    assert.equal(sync.tunnelProjectSyncBadge('unauthorized').tone, 'error');
    assert.equal(sync.tunnelProjectSyncBadge('too-large').tone, 'warn');
    // Failure copy explicitly tells the user the local backup is kept.
    assert.match(sync.tunnelProjectSyncBadge('offline').label, /로컬 백업/);
    assert.match(sync.tunnelProjectSyncBadge('too-large').label, /로컬 백업/);
    assert.match(sync.tunnelProjectSyncBadge('error').label, /로컬 백업/);

    // Home banner: guidance for 404/loading/failures, null when there is nothing to add.
    for (const status of ['loading', 'new-project', 'unauthorized', 'offline', 'too-large', 'error']) {
      const text = sync.tunnelProjectSyncBannerText(status);
      assert.equal(typeof text, 'string', `${status} banner`);
      assert.ok(text.length > 0);
    }
    assert.match(sync.tunnelProjectSyncBannerText('new-project'), /codock\.project\.json/);
    assert.match(sync.tunnelProjectSyncBannerText('new-project'), /Ctrl\+S/);
    for (const status of ['idle', 'loaded', 'saving', 'saved']) {
      assert.equal(sync.tunnelProjectSyncBannerText(status), null, `${status} banner is null`);
    }
  });

  // ── CDK-R71-01: TunnelEditorServer PUT /api/project (atomic, schema-checked, size cap) ──

  it('CDK-R71-01g: PUT /api/project requires Bearer, creates codock.project.json atomically and GET returns it', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r71-put-'));
    const workspaceDir = path.join(tmpDir, 'work');
    const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const port = status.port;
      assert.equal(status.hasProject, false);
      const before = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(before.status, 404);

      // No Bearer → 401 JSON, nothing written.
      const noAuth = await putProject({ port, token: 'cdk_wrong', headers: { Authorization: '' } });
      assert.equal(noAuth.status, 401);
      assert.equal(fs.existsSync(path.join(workspaceDir, 'codock.project.json')), false);
      const wrongToken = await putProject({ port, token: 'cdk_000000000000000000000000000000000000' });
      assert.equal(wrongToken.status, 401);

      const saved = await putProject({ port, token });
      assert.equal(saved.status, 200, saved.body);
      const savedJson = JSON.parse(saved.body);
      assert.equal(savedJson.ok, true);
      assert.equal(savedJson.file, 'codock.project.json');
      assert.equal(typeof savedJson.savedAt, 'string');
      assert.ok(savedJson.bytes > 100);

      const projectPath = path.join(workspaceDir, 'codock.project.json');
      assert.equal(fs.existsSync(projectPath), true);
      const disk = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
      assert.equal(disk.meta.id, 'group-maker');
      assert.equal(disk.meta.name, '모둠 편성기');
      // No temp files left behind after the rename.
      const leftovers = fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp'));
      assert.deepEqual(leftovers, []);

      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(read.status, 200);
      assert.equal(JSON.parse(read.body).project.meta.id, 'group-maker');
      assert.equal(JSON.parse(read.body).project.tsCode, 'codock.toast("안녕하세요", "info");\n');

      // Server status flips to hasProject after the write; a second PUT replaces the file atomically.
      const after = server.getStatus();
      assert.equal(after.hasProject, true);
      const replaced = await putProject({
        port,
        token,
        project: makeProject({ meta: { ...makeProject().meta, id: 'group-maker-v2', name: '모둠 편성기 v2' } }),
      });
      assert.equal(replaced.status, 200, replaced.body);
      const disk2 = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
      assert.equal(disk2.meta.id, 'group-maker-v2');
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);

      if (process.platform !== 'win32') {
        const mode = fs.statSync(projectPath).mode & 0o777;
        assert.equal(mode, 0o600, `project file mode should be 0600, got ${mode.toString(8)}`);
      }
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R71-01h: PUT rejects wrong Content-Type (415), empty (400), malformed JSON (400) and schema-invalid bodies — old file intact', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r71-validate-'));
    const workspaceDir = path.join(tmpDir, 'work');
    const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const port = status.port;
      const ok = await putProject({ port, token });
      assert.equal(ok.status, 200, ok.body);
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      const originalContent = fs.readFileSync(projectPath, 'utf8');

      const badType = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'PUT',
        body: JSON.stringify({ project: makeProject() }),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'text/plain',
          'Content-Length': String(Buffer.byteLength(JSON.stringify({ project: makeProject() }))),
        },
      });
      assert.equal(badType.status, 415);

      const emptyBody = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'PUT',
        body: '',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': '0',
        },
      });
      assert.equal(emptyBody.status, 400);

      const malformed = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'PUT',
        body: '{"project": ',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength('{"project": ')),
        },
      });
      assert.equal(malformed.status, 400);

      for (const payload of [{}, { project: null }, { project: { meta: {}, uiJson: '{}' } }, { project: { meta: { id: 'x', name: 'y' }, uiJson: 'bad' } }]) {
        const body = JSON.stringify(payload);
        const raw = await httpRequest({
          port,
          reqPath: '/api/project',
          method: 'PUT',
          body,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Content-Length': String(Buffer.byteLength(body)),
          },
        });
        assert.equal(raw.status, 400, `payload ${JSON.stringify(payload)} → 400`);
      }

      // Every rejected PUT left the previously saved project byte-identical.
      assert.equal(fs.readFileSync(projectPath, 'utf8'), originalContent);
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R71-01i: PUT enforces the 4MB size cap for declared Content-Length and chunked bodies (413, no file written)', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r71-size-'));
    const workspaceDir = path.join(tmpDir, 'work');
    const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const port = status.port;

      // Declared Content-Length above 4MB → rejected before reading the body.
      const declared = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': String(FOUR_MB + 1024),
        },
      });
      assert.equal(declared.status, 413);

      // Chunked body (no Content-Length) above 4MB → the streaming cap trips → 413.
      const big = JSON.stringify({ project: makeProject({ tsCode: 'x'.repeat(FOUR_MB + 2048) }) });
      const chunked = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'PUT',
        body: big,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Transfer-Encoding': 'chunked',
        },
      });
      assert.equal(chunked.status, 413);

      assert.equal(fs.existsSync(path.join(workspaceDir, 'codock.project.json')), false);
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);

      // A ~1MB project (under the cap) still round-trips intact.
      const payload = makeProject({ assets: [{ id: 'big1', name: '큰 이미지', kind: 'image', dataUri: `data:image/png;base64,${'A'.repeat(1024 * 1024)}` }] });
      const ok = await putProject({ port, token, project: payload });
      assert.equal(ok.status, 200, ok.body);
      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(read.status, 200);
      assert.equal(JSON.parse(read.body).project.assets[0].dataUri.length, 1024 * 1024 + 'data:image/png;base64,'.length);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R71-01j: PUT refuses a symlink or directory target (409) and never writes through the link', async () => {
    if (process.platform === 'win32') return; // symlink creation needs privileges on Windows runners
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r71-symlink-'));
    const workspaceDir = path.join(tmpDir, 'work');
    fs.mkdirSync(workspaceDir, { recursive: true });
    const secretPath = path.join(tmpDir, 'secret.json');
    fs.writeFileSync(secretPath, 'TOP-SECRET-ORIGINAL');
    const projectPath = path.join(workspaceDir, 'codock.project.json');
    fs.symlinkSync(secretPath, projectPath);
    const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const port = status.port;
      const res = await putProject({ port, token });
      assert.equal(res.status, 409, res.body);
      assert.equal(fs.readFileSync(secretPath, 'utf8'), 'TOP-SECRET-ORIGINAL');
      assert.equal(fs.lstatSync(projectPath).isSymbolicLink(), true);
      assert.deepEqual(fs.readdirSync(workspaceDir).filter((name) => name.includes('.tmp')), []);

      // Directory target → 409 as well.
      fs.unlinkSync(projectPath);
      fs.mkdirSync(projectPath);
      const dirRes = await putProject({ port, token });
      assert.equal(dirRes.status, 409, dirRes.body);
      assert.equal(fs.lstatSync(projectPath).isDirectory(), true);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R71-01k: method/origin routing — POST/DELETE project 405, PUT session 405, /api/mcp stays 404, shell origin 403, tunnel origin 200', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r71-route-'));
    const server = new TunnelEditorServer({ workspaceDir: path.join(tmpDir, 'work'), serveDir: path.join(tmpDir, 'dist'), port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      const port = status.port;
      const auth = { Authorization: `Bearer ${token}` };

      for (const method of ['POST', 'DELETE', 'PATCH']) {
        const res = await httpRequest({ port, reqPath: '/api/project', method, headers: auth });
        assert.equal(res.status, 405, `${method} /api/project → 405`);
      }
      const putSession = await httpRequest({ port, reqPath: '/api/session', method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(putSession.status, 405);
      for (const method of ['GET', 'PUT', 'POST']) {
        const mcp = await httpRequest({ port, reqPath: '/api/mcp', method, headers: auth });
        assert.equal(mcp.status, 404, `${method} /api/mcp must stay 404`);
      }
      const healthPut = await httpRequest({ port, reqPath: '/api/health', method: 'PUT', headers: auth });
      assert.equal(healthPut.status, 405);

      // Shell origins never get cross-origin PUT access to /api/project.
      for (const shellOrigin of ['https://codock.753210.xyz', 'https://edit.codock.753210.xyz']) {
        const body = JSON.stringify({ project: makeProject() });
        const res = await httpRequest({
          port,
          reqPath: '/api/project',
          method: 'PUT',
          body,
          headers: { ...auth, Origin: shellOrigin, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) },
        });
        assert.equal(res.status, 403, `shell origin ${shellOrigin} PUT must be 403`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
        const opt = await httpRequest({
          port,
          reqPath: '/api/project',
          method: 'OPTIONS',
          headers: { Origin: shellOrigin, 'Access-Control-Request-Method': 'PUT' },
        });
        assert.equal(opt.status, 403);
      }
      // Evil origins are rejected too.
      const evilBody = JSON.stringify({ project: makeProject() });
      const evil = await httpRequest({
        port,
        reqPath: '/api/project',
        method: 'PUT',
        body: evilBody,
        headers: { ...auth, Origin: 'https://evil.example.com', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(evilBody)) },
      });
      assert.equal(evil.status, 403);

      // Once the Quick Tunnel URL is registered, a same-origin PUT from the tunnel origin works.
      server.setTunnelUrl(VALID_TUNNEL);
      const tunnelHost = new URL(VALID_TUNNEL).host;
      const trusted = await putProject({
        port,
        token,
        host: tunnelHost,
        headers: { Origin: VALID_TUNNEL },
      });
      assert.equal(trusted.status, 200, trusted.body);
      // ...but the shell origin is still refused even with the tunnel active.
      const shellAfter = await putProject({ port, token, host: tunnelHost, headers: { Origin: 'https://codock.753210.xyz' } });
      assert.equal(shellAfter.status, 403);
      server.setTunnelUrl(null);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R71-01l: TunnelEditorServer source enforces PUT guards (schema validation, O_EXCL temp, fsync, rename, 404 for /api/mcp)', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /import \{[\s\S]*?TUNNEL_PROJECT_FILE_NAME,[\s\S]*?validateTunnelProjectPayload,[\s\S]*?\} from '\.\.\/\.\.\/sdk\/tunnel-project-sync';/);
    assert.match(src, /if \(method === 'PUT'\) \{\s*this\.handleProjectWrite\(req, res\);/);
    assert.match(src, /private handleProjectWrite\(req: IncomingMessage, res: ServerResponse\): void \{/);
    assert.match(src, /const check = validateTunnelProjectPayload\(payload\);/);
    assert.match(src, /!\/\^application\\\/json\\b\/i\.test\(contentType\)/);
    assert.match(src, /declared > MAX_TUNNEL_EDITOR_PROJECT_BYTES/);
    assert.match(src, /total > MAX_TUNNEL_EDITOR_PROJECT_BYTES/);
    // CDK-R73-03: project file I/O moved to async fs.promises (FileHandle) inside the same queue.
    assert.match(src, /private async writeProjectAtomic\(project: Record<string, unknown>\)/);
    assert.match(src, /fs\.constants\.O_WRONLY \| fs\.constants\.O_CREAT \| fs\.constants\.O_EXCL \| noFollow/);
    assert.match(src, /await fh\.sync\(\)/);
    assert.match(src, /await fs\.promises\.rename\(tmpPath, projectPath\)/);
    assert.match(src, /existing\.isSymbolicLink\(\) \|\| !existing\.isFile\(\)/);
    assert.match(src, /this\.writeJson\(res, 409, \{ error: 'Project path is not a regular file' \}\);/);
    assert.match(src, /this\.writeJson\(res, 413, \{ error: 'Project file too large \(max 4MB\)' \}\);/);
    // No direct write to the project path (bypasses the symlink check / atomic rename).
    assert.doesNotMatch(src, /writeFileSync\(projectPath/);
    assert.doesNotMatch(src, /writeFileSync\(path\.join\(this\.workspaceDir, 'codock\.project\.json'\)/);
    // Unknown /api/* (incl. /api/mcp) is 404 for every method.
    assert.doesNotMatch(src, /pathname === '\/api\/mcp'/);
    assert.match(src, /Every unknown \/api\/\* route \(including \/api\/mcp\) is 404/);
  });

  // ── CDK-R71-01: web editor wiring (App.tsx / HomeScreen.tsx) + token boundary ──

  it('CDK-R71-01m: App.tsx loads the PC project on mount (GET /api/project) and saves it back (PUT /api/project)', () => {
    const app = readLf('src/App.tsx');
    // R70 import line stays byte-identical (p0/codock-round70 guards).
    assert.match(app, /import \{ isTunnelEditorEmbedLocation \} from '\.\.\/sdk\/tunnel-shell';/);
    assert.match(app, /import \{ readTunnelSessionTokenFromHash \} from '\.\.\/sdk\/tunnel-shell';/);
    assert.match(app, /import \{[\s\S]*?TUNNEL_PROJECT_SYNC_TIMEOUT_MS,[\s\S]*?buildTunnelProjectAuthHeaders,[\s\S]*?buildTunnelProjectSaveBody,[\s\S]*?classifyTunnelProjectLoadStatus,[\s\S]*?classifyTunnelProjectSaveStatus,[\s\S]*?parseTunnelProjectResponseBody,[\s\S]*?tunnelProjectSyncBadge,[\s\S]*?tunnelProjectSyncBannerText,[\s\S]*?tunnelProjectSyncFromLoad,[\s\S]*?tunnelProjectSyncFromSave,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
    // Load effect: GET /api/project with Bearer, token from the #token= fragment.
    assert.match(app, /token = readTunnelSessionTokenFromHash\(window\.location\.hash\);/);
    assert.match(app, /const res = await fetch\('\/api\/project', \{\s*method: 'GET',\s*headers: buildTunnelProjectAuthHeaders\(token\),/);
    assert.match(app, /const outcome = classifyTunnelProjectLoadStatus\(res\.status\);/);
    assert.match(app, /const parsed = parseTunnelProjectResponseBody\(bodyText\);/);
    assert.match(app, /const loaded = migrateAndSanitizeProject\(parsed\.project, INITIAL_PROJECT\)\.project;/);
    assert.match(app, /setTunnelSyncStatus\(tunnelProjectSyncFromLoad\('ok'\)\);/);
    assert.match(app, /setScreen\('studio'\);/);
    // Save path: localStorage draft is still written first (local backup), then PUT /api/project.
    // CDK-R72-04: the PUT now carries `If-Match` through buildTunnelProjectSaveHeaders(token, etag).
    assert.match(app, /method: 'PUT',\s*headers: buildTunnelProjectSaveHeaders\(\w+, \w+\),\s*body: buildTunnelProjectSaveBody\(currentProject\),/);
    assert.match(app, /const saveOutcome = classifyTunnelProjectSaveStatus\(res\.status\);/);
    // CDK-R74-03: offline auto-save retries back off, so the toast is deduped for auto retries.
    assert.match(app, /setTunnelSyncStatus\('offline'\);\s*\/\/ CDK-R74-03:[^\n]*\n\s*if \(!auto \|\| prevStatus !== 'offline'\) notify\('PC에 연결할 수 없어 로컬 백업에만 저장했습니다\.'\);/);
    // Studio topbar badge + home banner are wired; the old autosave testid stays.
    assert.match(app, /data-testid="codock-tunnel-project-status"/);
    assert.match(app, /data-testid="codock-autosave-status"/);
    assert.match(app, /tunnelSyncNotice=\{tunnelEmbed \? tunnelSyncBanner : null\}/);
    // Offline/401 copy makes the local backup guarantee explicit.
    assert.match(app, /로컬 백업에만 저장했습니다/);
    assert.match(app, /로컬 백업은 저장됨/);
  });

  it('CDK-R71-01n: tunnel token stays in memory only — never written to localStorage/sessionStorage and never rendered', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelTokenRef = useRef<string \| null>\(null\);/);
    assert.match(app, /tunnelTokenRef\.current = token;/);
    // The token is never persisted (tunnelTokenRef must not appear next to any Storage write).
    for (const line of app.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//')) continue;
      if (/localStorage|sessionStorage/.test(line)) {
        assert.doesNotMatch(line, /tunnelTokenRef|readTunnelSessionTokenFromHash|\btoken\b/i, `storage line must not touch the tunnel token: ${trimmed}`);
      }
    }
    assert.doesNotMatch(app, /sessionStorage\.setItem/);
    // The badge/title only uses the token-free helper output.
    const badgeBlock = app.slice(app.indexOf('data-testid="codock-tunnel-project-status"') - 400, app.indexOf('data-testid="codock-tunnel-project-status"') + 600);
    assert.doesNotMatch(badgeBlock, /tunnelTokenRef|#token=|cdk_[0-9a-f]/i);
    assert.match(badgeBlock, /\{tunnelSyncBadge\.label\}/);
    // Fetch options keep the token out of URLs and logs.
    assert.match(app, /credentials: 'omit',\s*referrerPolicy: 'no-referrer',/);
    assert.doesNotMatch(app, /\/api\/project\?token=/);
  });

  it('CDK-R71-01o: HomeScreen shows the tunnel sync banner only in tunnelMode and keeps the R70 badge', () => {
    const home = readLf('src/panels/HomeScreen.tsx');
    assert.match(home, /tunnelSyncNotice\?: string \| null;/);
    assert.match(home, /tunnelSyncNotice = null,/);
    assert.match(home, /\{tunnelMode && tunnelSyncNotice && \(/);
    assert.match(home, /data-testid="codock-tunnel-sync-banner"/);
    assert.match(home, /\{tunnelSyncNotice\}/);
    // R70 tunnel badge & Drive-login replacement remain intact.
    assert.match(home, /data-testid="codock-tunnel-mode-badge"/);
    assert.match(home, /\) : tunnelMode \? \(/);
    assert.match(home, /\{googleAuth && !tunnelMode && \(/);
  });

  it('CDK-R71-01p: client flow simulation — 200/404/401/413/offline transitions keep the local backup on failure', () => {
    const sync = require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
    const flow = (status, transportOk = true) => {
      if (!transportOk) return sync.tunnelProjectSyncFromLoad('offline');
      return sync.tunnelProjectSyncFromLoad(sync.classifyTunnelProjectLoadStatus(status));
    };
    assert.equal(flow(200), 'loaded');
    assert.equal(flow(404), 'new-project');
    assert.equal(flow(401), 'unauthorized');
    assert.equal(flow(403), 'unauthorized');
    assert.equal(flow(413), 'too-large');
    assert.equal(flow(500), 'error');
    assert.equal(flow(null, false), 'offline');

    const saveFlow = (status, transportOk = true) => {
      if (!transportOk) return sync.tunnelProjectSyncFromSave('offline');
      return sync.tunnelProjectSyncFromSave(sync.classifyTunnelProjectSaveStatus(status));
    };
    assert.equal(saveFlow(200), 'saved');
    assert.equal(saveFlow(401), 'unauthorized');
    assert.equal(saveFlow(413), 'too-large');
    assert.equal(saveFlow(500), 'error');
    assert.equal(saveFlow(null, false), 'offline');
    for (const status of ['unauthorized', 'too-large', 'error', 'offline']) {
      assert.equal(sync.isTunnelProjectSyncFailure(status), true);
      assert.match(sync.tunnelProjectSyncBadge(status).label, /로컬 백업/);
    }
  });

  // ── CDK-R71-02: narrow toolbox fingerprint (open flyout no longer closes) ──

  it('CDK-R71-02a: buildToolboxCompIdSignature ignores unrelated components and changes when a flyout default changes', () => {
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    const base = [
      { compId: 'btn_make_groups', type: 'CodockButton', label: '모둠 편성하기' },
      { compId: 'input_students', type: 'CodockTextarea', label: '학생 명단' },
    ];
    const sigBase = blocks.buildToolboxCompIdSignature(base);
    assert.ok(sigBase.includes('codock_on_click=btn_make_groups'));
    assert.ok(sigBase.includes('codock_on_change=input_students'));
    assert.ok(sigBase.includes('codock_set_progress=')); // no progress component yet

    // Unrelated component (no hint match, appended) → identical signature → no toolbox rebuild.
    const withNav = [...base, { compId: 'nav_top', type: 'NavBar' }];
    assert.equal(blocks.buildToolboxCompIdSignature(withNav), sigBase);
    // A second button does not steal the default (first match wins).
    const withSecondButton = [...base, { compId: 'btn_reset', type: 'CodockButton' }];
    assert.equal(blocks.buildToolboxCompIdSignature(withSecondButton), sigBase);
    // Adding a CodockImage gives codock_set_image its first real default → signature MUST change.
    const withImage = [...base, { compId: 'img_logo', type: 'CodockImage' }];
    const sigImage = blocks.buildToolboxCompIdSignature(withImage);
    assert.notEqual(sigImage, sigBase);
    assert.ok(sigImage.includes('codock_set_image=img_logo'));
    // Removing a component that was the default changes it back.
    assert.equal(blocks.buildToolboxCompIdSignature([base[0]]), blocks.buildToolboxCompIdSignature([base[0], { compId: 'x', type: 'NavBar' }]));
    // Robust to bad input.
    assert.equal(typeof blocks.buildToolboxCompIdSignature(null), 'string');
    assert.equal(blocks.buildToolboxCompIdSignature([]), blocks.buildToolboxCompIdSignature([null, { compId: '  ' }]));
  });

  it('CDK-R71-02b: BlocklyWorkspace gates ws.updateToolbox on the narrow signature (keeps the R70 assertions intact)', () => {
    const wsSrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(wsSrc, /buildToolboxCompIdSignature,/);
    assert.match(wsSrc, /const compIdSignature = compIds\.map\(\(c\) => `\$\{c\.compId\}:\$\{c\.type \|\| ''\}`\)\.join\('\|'\);/);
    assert.match(wsSrc, /const toolboxCompIdSignature = buildToolboxCompIdSignature\(compIds\);/);
    assert.match(wsSrc, /toolboxCompIdKeyRef\.current === toolboxCompIdSignature/);
    assert.match(wsSrc, /\/\/ CDK-R71-02: nothing the flyout renders changed → keep the current toolbox \(and flyout\)\./);
    assert.match(wsSrc, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions\)\);/);
    assert.match(wsSrc, /\}, \[projectKind, sdkExtensions, compIdSignature\]\);/);
    const blocksSrc = readLf('src/logic/codockBlocks.ts');
    assert.match(blocksSrc, /export function buildToolboxCompIdSignature\(/);
  });

  it('CDK-R71-02c: the flyout toolbox JSON is byte-identical after adding an unrelated component (and differs when a default changes)', () => {
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    const base = [
      { compId: 'btn_make_groups', type: 'CodockButton' },
      { compId: 'input_students', type: 'CodockTextarea' },
    ];
    try {
      blocks.setCodockCompIdOptions(base);
      const toolboxBase = JSON.stringify(blocks.getCodockToolbox('electron-app', []));
      blocks.setCodockCompIdOptions([...base, { compId: 'nav_top', type: 'NavBar' }]);
      const toolboxWithNav = JSON.stringify(blocks.getCodockToolbox('electron-app', []));
      assert.equal(toolboxWithNav, toolboxBase, 'adding an unrelated component must not change the flyout toolbox');
      blocks.setCodockCompIdOptions([...base, { compId: 'img_logo', type: 'CodockImage' }]);
      const toolboxWithImage = JSON.stringify(blocks.getCodockToolbox('electron-app', []));
      assert.notEqual(toolboxWithImage, toolboxBase);
      assert.ok(toolboxWithImage.includes('img_logo'), 'codock_set_image flyout default becomes img_logo');
    } finally {
      blocks.setCodockCompIdOptions([]);
    }
  });

  // ── CDK-R71-03: undo typing group closes on blur ──

  it('CDK-R71-03a: isInspectorEditableTarget recognizes text-like inputs and textareas only', () => {
    const g = require(path.join(ROOT, 'dist-electron/sdk/inspector-history-grouping.js'));
    for (const type of ['text', 'search', 'number', 'email', 'url', 'tel', 'password', 'TEXT']) {
      assert.equal(g.isInspectorEditableTarget({ tagName: 'INPUT', type }), true, `input[type=${type}]`);
    }
    assert.equal(g.isInspectorEditableTarget({ tagName: 'INPUT' }), true); // default type = text
    assert.equal(g.isInspectorEditableTarget({ tagName: 'INPUT', type: 'text' }), true);
    assert.equal(g.isInspectorEditableTarget({ tagName: 'textarea' }), true);
    assert.equal(g.isInspectorEditableTarget({ tagName: 'TEXTAREA', type: null }), true);
    for (const target of [
      { tagName: 'INPUT', type: 'checkbox' },
      { tagName: 'INPUT', type: 'radio' },
      { tagName: 'INPUT', type: 'button' },
      { tagName: 'INPUT', type: 'submit' },
      { tagName: 'INPUT', type: 'color' },
      { tagName: 'INPUT', type: 'range' },
      { tagName: 'SELECT' },
      { tagName: 'BUTTON' },
      { tagName: 'DIV' },
      null,
      undefined,
      {},
    ]) {
      assert.equal(g.isInspectorEditableTarget(target), false, `target ${JSON.stringify(target)}`);
    }
  });

  it('CDK-R71-03b: blur boundary — typing again in the same field right after a blur starts a NEW undo entry', () => {
    const g = require(path.join(ROOT, 'dist-electron/sdk/inspector-history-grouping.js'));
    let now = 10_000;
    const grouper = g.createInspectorHistoryGrouper(() => now);
    assert.equal(grouper.decide('txt_1', 'text'), 'new');
    now += 200;
    assert.equal(grouper.decide('txt_1', 'text'), 'merge');
    // Blur (focus left the text input) → grouper reset.
    grouper.reset();
    assert.equal(grouper.peek(), null);
    now += 100; // 100ms after blur — well inside the 800ms window, but the group was closed
    assert.equal(grouper.decide('txt_1', 'text'), 'new');
    now += 150;
    assert.equal(grouper.decide('txt_1', 'text'), 'merge');
    // Without a blur, the same timing would have merged (control case).
    const control = g.createInspectorHistoryGrouper(() => 5000);
    assert.equal(control.decide('txt_1', 'text'), 'new');
    assert.equal(control.decide('txt_1', 'text', 5200), 'merge');
    assert.equal(control.decide('txt_1', 'text', 5400), 'merge');
  });

  it('CDK-R71-03c: CraftCanvas closes the undo group on blur (capture) and keeps the R70 grouper wiring', () => {
    const src = readLf('src/builder/CraftCanvas.tsx');
    // R70 import line stays byte-identical.
    assert.match(src, /import \{ createInspectorHistoryGrouper, isInspectorTextEntryValue \} from '\.\.\/\.\.\/sdk\/inspector-history-grouping';/);
    assert.match(src, /import \{ isInspectorEditableTarget \} from '\.\.\/\.\.\/sdk\/inspector-history-grouping';/);
    assert.match(src, /const handleInspectorBlurCapture = \(e: React\.FocusEvent<HTMLDivElement>\) => \{/);
    assert.match(src, /if \(isInspectorEditableTarget\(e\.target as unknown as \{ tagName\?: string; type\?: string \}\)\) \{\s*inspectorHistoryGrouper\.reset\(\);\s*\}/);
    assert.match(src, /<aside className="fb-inspector" onBlurCapture=\{handleInspectorBlurCapture\}>/);
    // R70 wiring still intact.
    assert.match(src, /if \(isInspectorTextEntryValue\(value\)\) \{/);
    assert.match(src, /inspectorHistoryGrouper\.decide\(selected\.id, key\) === 'merge'/);
    assert.match(src, /actions\.history\.merge\(\)/);
  });

  // ── CDK-R71-04: serveFile fd ownership cleanup ──

  it('CDK-R71-04a: serveFile tracks fd ownership explicitly (closeFd, res close → destroy, headers-safe error path)', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /let fdOwnedByThisFrame = true;/);
    assert.match(src, /const closeFd = \(\): void => \{/);
    assert.match(src, /fdOwnedByThisFrame = false;/);
    assert.match(src, /fdOwnedByThisFrame = false;\s*const activeStream = stream;/);
    assert.match(src, /stream = fs\.createReadStream\('', \{ fd, autoClose: true \}\);/);
    assert.match(src, /res\.on\('close', \(\) => \{\s*if \(!activeStream\.destroyed\) activeStream\.destroy\(\);\s*\}\);/);
    assert.match(src, /if \(!res\.headersSent\) \{\s*this\.writeJson\(res, 500, \{ error: 'Failed to read file' \}\);\s*\} else if \(!res\.writableEnded\) \{\s*res\.end\(\);\s*\}/);
    // createReadStream happens BEFORE writeHead so a sync stream failure cannot throw after headers.
    const createIdx = src.indexOf("stream = fs.createReadStream('', { fd, autoClose: true });");
    const writeIdx = src.indexOf('res.writeHead(200, headers);', createIdx);
    assert.ok(createIdx > -1 && writeIdx > createIdx, 'createReadStream must precede writeHead(200) in serveFile');
  });

  it('CDK-R71-04b: static serving still works and aborted downloads do not leak file descriptors (Linux)', async () => {
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r71-fd-'));
    const serveDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(serveDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(serveDir, 'index.html'), '<!doctype html><title>Codock</title><div id="root"></div>');
    fs.writeFileSync(path.join(serveDir, 'assets', 'big.bin'), Buffer.alloc(512 * 1024, 65));
    const server = new TunnelEditorServer({ workspaceDir: path.join(tmpDir, 'work'), serveDir, port: 0 });
    try {
      const status = await server.start();
      const port = status.port;
      const index = await httpRequest({ port, reqPath: '/' });
      assert.equal(index.status, 200);
      assert.match(index.body, /id="root"/);
      const head = await httpRequest({ port, reqPath: '/assets/big.bin', method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers['content-length'], String(512 * 1024));
      assert.equal(head.body, '');
      const missing = await httpRequest({ port, reqPath: '/assets/nope.js' });
      assert.equal(missing.status, 404);

      if (process.platform !== 'linux') return; // /proc/self/fd is Linux-only
      const countFds = () => fs.readdirSync('/proc/self/fd').length;
      // Warm up once so lazily-created agent sockets/streams are counted in the baseline.
      await httpRequest({ port, reqPath: '/assets/big.bin' });
      await new Promise((r) => setTimeout(r, 100));
      const before = countFds();
      const aborted = (reqPath) =>
        new Promise((resolve) => {
          const req = http.request(
            { host: '127.0.0.1', port, path: reqPath, method: 'GET', headers: { Host: `127.0.0.1:${port}`, Connection: 'close' } },
            (res) => {
              res.once('data', () => {
                res.destroy();
                req.destroy();
                resolve();
              });
            },
          );
          req.on('error', () => resolve());
          req.end();
        });
      for (let i = 0; i < 20; i += 1) {
        await aborted('/assets/big.bin');
      }
      await new Promise((r) => setTimeout(r, 400));
      const after = countFds();
      assert.ok(after <= before + 4, `fd leak suspected: before=${before} after=${after}`);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // ── CDK-R71-05/06: audit report, review guide and immutable contracts ──

  it('CDK-R71-05a: Round 71 audit report documents CDK-R71-01..05 against the main@d99ab60 baseline and the new test count', () => {
    const report = readLf('audit/codock_deep_audit_round71_2026-12-27.md');
    for (const id of ['CDK-R71-01', 'CDK-R71-02', 'CDK-R71-03', 'CDK-R71-04', 'CDK-R71-05']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /d99ab60/);
    assert.match(report, /1,401/);
    assert.match(report, /1,4[23]\d/);
    assert.match(report, /tunnel-project-sync/);
    assert.match(report, /handleProjectWrite/);
    assert.match(report, /buildToolboxCompIdSignature/);
    assert.match(report, /isInspectorEditableTarget/);
    assert.match(report, /PUT \/api\/project/);
  });

  it('CDK-R71-05b: user review guide gains a Round 71 section covering the tunnel save/load and flyout/blur/fd fixes', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑨ Round 71/);
    assert.match(guide, /CDK-R71-01/);
    assert.match(guide, /CDK-R71-02/);
    assert.match(guide, /CDK-R71-03/);
    assert.match(guide, /CDK-R71-04/);
    assert.match(guide, /PUT \/api\/project/);
    assert.match(guide, /codock-tunnel-project-status/);
    assert.match(guide, /1,4[23]\d/);
  });

  it('CDK-R71-06: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-project-sync.ts',
      'sdk/inspector-history-grouping.ts',
      'electron/cli/tunnelEditorServer.ts',
      'src/panels/HomeScreen.tsx',
      'src/builder/CraftCanvas.tsx',
      'src/logic/codockBlocks.ts',
      'src/logic/BlocklyWorkspace.tsx',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    // Cross-platform guard: .github workflows untouched by this round (no deploy-web/build edits in R71 tests).
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
  });
});

// Round 96 (Track 70) — Codock one-click GitHub upload
// (CDK-R96-01 main service / Device Flow / safeStorage vault / upload file list / IPC
//  · CDK-R96-02 renderer model / GitHubUploadModal / ExportModal wiring)
//
// Flow under test:
//   github:startDeviceFlow (POST /login/device/code, scope=public_repo)
//     → user_code shown in GitHubUploadModal (one-click copy) + browser opened at
//       https://github.com/login/device (whitelist-exact)
//       → polling /login/oauth/access_token (authorization_pending · slow_down +5s ·
//         expired_token · access_denied · cancel) → token kept ONLY in main:
//         safeStorage-encrypted vault or memory-only (never plaintext on disk, never IPC)
//           → github:upload: .web.BDM (ZIP) / static dir + README.md + optional
//             .github/workflows/pages.yml → path-escape block · repo-name validation ·
//             force push rejected · existing repos get a codock-upload/… branch + PR
//             (never a direct main write) · new empty repos get the initial commit.
//
// Node 22 only: compiled modules are exercised directly with a mock fetch + fake clock;
// NO real GitHub API call is ever made (globalThis.fetch is replaced with a thrower below).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Hard guard: any accidental real fetch in this file fails loudly.
globalThis.fetch = async () => {
  throw new Error('Real network access is forbidden in round96 tests');
};

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));

const JSZip = require(path.join(ROOT, 'node_modules/jszip'));
const devicePermissions = require(path.join(ROOT, 'dist-electron/electron/devicePermissions.js'));
const github = require(path.join(ROOT, 'dist-electron/electron/githubUpload.js'));
const model = require(path.join(ROOT, 'dist-electron/src/components/githubUploadModel.js'));

const { isTrustedHardwareUrl } = devicePermissions;
const {
  createGitHubUploadService,
  registerGitHubUploadIpc,
  createTokenVault,
  buildUploadFileList,
  buildReadmeMarkdown,
  readZipEntriesFromBuffer,
  redactGitHubSecrets,
  sanitizeUploadPath,
  isAllowedStaticUploadPath,
  GITHUB_UPLOAD_IPC_CHANNELS,
  GITHUB_DEVICE_CODE_URL,
  GITHUB_ACCESS_TOKEN_URL,
  GITHUB_API_BASE,
  GITHUB_PAGES_WORKFLOW_YAML,
  GITHUB_TOKEN_FILE_NAME,
  GitHubUploadError,
  DEFAULT_GITHUB_CLIENT_ID,
} = github;
const {
  GITHUB_UPLOAD_PHASES,
  GITHUB_OAUTH_SCOPE,
  GITHUB_VERIFICATION_URI,
  GITHUB_UPLOAD_ERROR_MESSAGES,
  githubUploadErrorMessage,
  sanitizeGitHubSnapshot,
  sanitizeGitHubLogin,
  sanitizeUserCode,
  sanitizeRepoNameInput,
  validateRepoName,
  deriveRepoNameFromApp,
  sanitizeRepoUrl,
  sanitizePrUrl,
  sanitizePagesUrl,
  sanitizeBranchName,
  isAllowedGitHubVerificationUri,
  createGitHubUploadModalState,
  openGitHubUploadModal,
  closeGitHubUploadModal,
  applyGitHubSnapshot,
  setGitHubRepoName,
  toggleGitHubPagesWorkflow,
  markGitHubCodeCopied,
  setGitHubLocalError,
  canStartGitHubLogin,
  canSubmitGitHubUpload,
  canCloseGitHubUpload,
  buildGitHubUploadRequest,
  githubRepoPreviewUrl,
  formatGitHubDuration,
  githubFlowRemainingMs,
  githubPhaseLabelKo,
  isGitHubFlowPhase,
} = model;

/* ───────────────────────────── shared fixtures ───────────────────────────── */

const PROD_DIST = path.join(ROOT, 'tests', 'fixtures');
const DIST_INDEX_URL = pathToFileURL(path.join(PROD_DIST, 'index.html')).href;
const FILE_POLICY = { devServerUrl: null, prodDistDir: PROD_DIST, appOrigins: [] };

const flushAsync = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
};

/** Deterministic clock + timer queue for the Device Flow poll scheduler. */
function makeClock(start = 1_700_000_000_000) {
  let t = start;
  let nextId = 1;
  const timers = new Map();
  const scheduledDelays = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => {
      const id = nextId;
      nextId += 1;
      timers.set(id, { fn, at: t + ms, ms });
      scheduledDelays.push(ms);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    pendingCount: () => timers.size,
    pendingDelays: () => [...timers.values()].map((timer) => timer.ms),
    scheduledDelays,
    advance: async (ms) => {
      const target = t + ms;
      for (let guard = 0; guard < 200; guard += 1) {
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.at > target) continue;
          if (!next || timer.at < next.timer.at || (timer.at === next.timer.at && id < next.id)) {
            next = { id, timer };
          }
        }
        if (!next) break;
        t = next.timer.at;
        timers.delete(next.id);
        next.timer.fn();
        await flushAsync();
      }
      t = target;
      await flushAsync();
    },
  };
}

/** Mock fetch router that records every call. */
function makeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const headers = init.headers || {};
    let body = null;
    if (typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call = { url, method, headers, body, bodyRaw: init.body ?? null };
    calls.push(call);
    const result = await handler(call, calls.length - 1);
    if (result instanceof Error) throw result;
    const response = result ?? { status: 500, body: { message: 'no mock' } };
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      headers: response.headers || {},
      json: async () => {
        if (response.jsonThrows) throw new Error('bad json');
        return response.body;
      },
    };
  };
  return { fetchImpl, calls };
}

const DEVICE_CODE = 'DEV-SECRET-CODE-1234567890';
const TEST_TOKEN = 'gho_TESTTOKEN0123456789abcdef';
const TEST_LOGIN = 'student-dev';
const TEST_USER_CODE = 'WDJB-MJHT';

function deviceFlowHandler(options = {}) {
  const {
    userCode = TEST_USER_CODE,
    deviceCode = DEVICE_CODE,
    expiresIn = 900,
    interval = 5,
    login = TEST_LOGIN,
    token = TEST_TOKEN,
    pollResults = [],
    verificationUri = 'https://github.com/login/device',
    deviceCodeStatus = 200,
    deviceCodeBody,
  } = options;
  let pollIndex = 0;
  return (call) => {
    if (call.url === GITHUB_DEVICE_CODE_URL) {
      if (deviceCodeBody !== undefined) return { status: deviceCodeStatus, body: deviceCodeBody };
      if (deviceCodeStatus !== 200) return { status: deviceCodeStatus, body: { message: 'error' } };
      return {
        status: 200,
        body: {
          device_code: deviceCode,
          user_code: userCode,
          verification_uri: verificationUri,
          expires_in: expiresIn,
          interval,
        },
      };
    }
    if (call.url === GITHUB_ACCESS_TOKEN_URL) {
      const result = pollResults[pollIndex] ?? {
        access_token: token,
        token_type: 'bearer',
        scope: 'public_repo',
      };
      pollIndex += 1;
      return typeof result === 'function' ? result(call, pollIndex) : { status: 200, body: result };
    }
    if (call.url === `${GITHUB_API_BASE}/user` && call.method === 'GET') {
      return { status: 200, body: { login } };
    }
    return { status: 404, body: { message: 'Not Found' } };
  };
}

function makeService(overrides = {}) {
  const clock = overrides.clock ?? makeClock();
  const states = [];
  const logs = [];
  const opened = [];
  const service = createGitHubUploadService({
    clientId: 'test-client-id-123',
    safeStorage: overrides.safeStorage ?? null,
    tokenFilePath: overrides.tokenFilePath ?? null,
    fetchImpl: overrides.fetchImpl,
    openExternal: overrides.openExternal ?? ((url) => {
      opened.push(url);
      return Promise.resolve();
    }),
    isAllowedSourcePath: overrides.isAllowedSourcePath,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    sendState: (snapshot) => states.push(snapshot),
    logger: (line) => logs.push(line),
    createBranchSuffix: overrides.createBranchSuffix,
  });
  return { service, clock, states, logs, opened };
}

async function authenticate(service, clock, advanceMs = 5000) {
  const started = await service.startDeviceFlow();
  assert.equal(started.phase, 'awaiting_code');
  await clock.advance(advanceMs);
  assert.equal(service.getState().authenticated, true, 'device flow must finish authenticated');
}

function makeMockIpcMain() {
  const handlers = new Map();
  return {
    handle(channel, listener) {
      if (handlers.has(channel)) throw new Error(`duplicate handler ${channel}`);
      handlers.set(channel, listener);
    },
    handlers,
    invoke(channel, event, ...args) {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`no handler for ${channel}`);
      return handler(event, ...args);
    },
  };
}

/** Mirrors electron/main.ts requireMainSender (same helper as round95). */
function makeMainGuard(url = DIST_INDEX_URL) {
  const mainFrame = { url };
  const mainWC = { id: 'main-wc', mainFrame, getURL: () => url };
  const mainWindow = { isDestroyed: () => false, webContents: mainWC };
  const isAppUrl = (candidate) => isTrustedHardwareUrl(candidate, FILE_POLICY);
  const authorize = (event, channel) => {
    const frameUrl = event?.senderFrame?.url;
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents ||
      !event.senderFrame ||
      !event.sender.mainFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      typeof frameUrl !== 'string' ||
      !isAppUrl(frameUrl)
    ) {
      throw new Error(`허용되지 않은 IPC 호출 출처입니다 (${channel}).`);
    }
  };
  return { mainWindow, mainWC, mainFrame, authorize };
}

function makeEvent(over = {}) {
  const guard = makeMainGuard();
  const event = {
    sender: over.sender ?? guard.mainWC,
    senderFrame: over.senderFrame === undefined ? guard.mainFrame : over.senderFrame,
  };
  return { event, guard };
}

function loadPreloadWithMockElectron() {
  const exposed = [];
  const invokes = [];
  const listeners = new Map();
  const fakeElectron = {
    contextBridge: {
      exposeInMainWorld: (key, api) => {
        exposed.push({ key, api });
      },
    },
    ipcRenderer: {
      invoke: (...args) => {
        invokes.push(args);
        return Promise.resolve({ ok: true });
      },
      on: (channel, fn) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(fn);
      },
      removeListener: (channel, fn) => {
        if (listeners.has(channel)) listeners.get(channel).delete(fn);
      },
    },
  };
  const preloadPath = path.join(ROOT, 'dist-electron/electron/preload.js');
  const resolved = require.resolve(preloadPath);
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    require(preloadPath);
  } finally {
    Module._load = originalLoad;
  }
  const emitToRenderer = (channel, ...args) => {
    const set = listeners.get(channel);
    if (!set) return 0;
    let count = 0;
    for (const fn of [...set]) {
      fn({}, ...args);
      count += 1;
    }
    return count;
  };
  return { exposed, api: exposed[0]?.api, invokes, listeners, emitToRenderer };
}

/** Raw ZIP builder with arbitrary (including malicious) entry names — stored method. */
function buildRawZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, dataBuf);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

async function makeBdmZip(filePath, overrides = {}) {
  const entries = {
    'index.html': '<!doctype html><html><body><div id="app">hi</div></body></html>',
    'app.js': 'console.log("codock");',
    'styles.css': 'body{margin:0}',
    'manifest.json': JSON.stringify({ id: 'my-app', schemaVersion: 3, name: '내 앱' }),
    ...overrides,
  };
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) {
    if (content === null) continue;
    zip.file(name, content);
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(filePath, buf);
  return filePath;
}

function expectErrorCode(fn, code) {
  let err = null;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, `expected GitHubUploadError(${code}) but nothing was thrown`);
  assert.equal(err.code, code, `expected code ${code}, got ${err.code} (${err.message})`);
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r96-'));
}

/* ═══════════════════════════════════════════════════════════════════════════
 * CDK-R96-01 — Electron main service / vault / upload files / IPC
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('CDK-R96-01 — GitHub Device Flow service, safeStorage vault, upload contract, IPC', () => {
  it('CDK-R96-01a: main.ts wires the GitHub service behind requireMainSender, keeps preview isolated, and preload exposes only the 7 github channels', () => {
    const mainSrc = readTextLf('electron/main.ts');

    assert.match(mainSrc, /import \{[^}]*\bsafeStorage\b[^}]*\} from 'electron';/);
    assert.match(mainSrc, /import \{\s*createGitHubUploadService,\s*DEFAULT_GITHUB_CLIENT_ID,\s*GITHUB_TOKEN_FILE_NAME,\s*registerGitHubUploadIpc,\s*type GitHubUploadService,\s*\} from '\.\/githubUpload';/);
    assert.match(mainSrc, /let githubUpload: GitHubUploadService \| null = null;/);

    // Service is created with Electron safeStorage, userData token file, mainWindow-bound sender.
    assert.match(mainSrc, /githubUpload = createGitHubUploadService\(\{/);
    assert.match(mainSrc, /clientId: \(process\.env\.CODOCK_GITHUB_CLIENT_ID \|\| DEFAULT_GITHUB_CLIENT_ID\)\.trim\(\)/);
    assert.match(mainSrc, /safeStorage: \{[\s\S]*?isEncryptionAvailable: \(\) => safeStorage\.isEncryptionAvailable\(\)[\s\S]*?encryptString: \(plainText\) => safeStorage\.encryptString\(plainText\)[\s\S]*?decryptString: \(encrypted\) => safeStorage\.decryptString\(encrypted\)[\s\S]*?getSelectedStorageBackend: \(\) =>[\s\S]*?safeStorage\.getSelectedStorageBackend\(\)/);
    assert.match(mainSrc, /tokenFilePath: path\.join\(app\.getPath\('userData'\), GITHUB_TOKEN_FILE_NAME\)/);
    assert.match(mainSrc, /sendState: \(snapshot\) => \{[\s\S]*?mainWindow\.webContents\.send\('github:state', snapshot\)/);
    assert.match(mainSrc, /openExternal: \(url\) => shell\.openExternal\(url\)/);
    assert.match(mainSrc, /isAllowedSourcePath: \(candidate\) =>\s*isPathWithinAllowedRoots\(path\.resolve\(candidate\), \[[\s\S]*?allowedWorkspaceRoots[\s\S]*?app\.getPath\('downloads'\)[\s\S]*?os\.tmpdir\(\)/);
    assert.match(mainSrc, /logger: \(line\) => console\.warn\(line\)/);

    // Registration: authorize FIRST via requireMainSender for every handler.
    assert.match(mainSrc, /registerGitHubUploadIpc\(\{\s*ipcMain: \{[\s\S]*?service: githubUpload,\s*authorize: \(event, channel\) => requireMainSender\(event as Electron\.IpcMainInvokeEvent, channel\)/);
    assert.doesNotMatch(mainSrc, /ipcMain\.handle\(\s*'github:state'/);
    assert.doesNotMatch(mainSrc, /client_secret/);
    assert.doesNotMatch(mainSrc, /api\.github\.com/);
    // CSP connect-src stays closed to GitHub — API calls happen in main only.
    const cspLine = mainSrc.match(/const CSP =\n[\s\S]*?;/);
    assert.ok(cspLine, 'CSP constant must exist');
    assert.doesNotMatch(cspLine[0], /api\.github\.com|github\.com/);

    // requireMainSender keeps its 4-way gate.
    assert.match(
      mainSrc,
      /function requireMainSender\(event: Electron\.IpcMainInvokeEvent, channel: string\): void \{[\s\S]*?event\.sender !== mainWindow\.webContents[\s\S]*?!event\.senderFrame \|\|[\s\S]*?event\.senderFrame !== event\.sender\.mainFrame[\s\S]*?!isAppUrl\(frameUrl\)/,
    );

    // Window close / quit cleanup hooks.
    assert.match(mainSrc, /mainWindow\.on\('closed', \(\) => \{\s*devicePicker\.cancelAll\(\);\s*githubUpload\?\.cancelDeviceFlow\(\);/);
    assert.match(mainSrc, /exportCancelRegistry\.cancelAll\(\);\s*devicePicker\.cancelAll\(\);\s*githubUpload\?\.dispose\(\);/);

    // Preview window partition stays deny-all and never touches GitHub upload.
    const previewStart = mainSrc.indexOf('function openPreviewPopup(');
    const previewEnd = mainSrc.indexOf('function registerIpcHandlers(');
    assert.ok(previewStart > 0 && previewEnd > previewStart);
    const previewBlock = mainSrc.slice(previewStart, previewEnd);
    assert.match(previewBlock, /previewSession\.setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/);
    assert.match(previewBlock, /previewSession\.setPermissionCheckHandler\(\(\) => false\)/);
    assert.doesNotMatch(previewBlock, /githubUpload|github:|safeStorage/);
    const previewPreload = readTextLf('electron/preload-preview.ts');
    assert.doesNotMatch(previewPreload, /github/);

    // preload.ts: exactly the 7 github channels (6 invokes + 1 state listener).
    const preloadSrc = readTextLf('electron/preload.ts');
    const channelNames = [...preloadSrc.matchAll(/'(github:[A-Za-z]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(channelNames)].sort(), [
      'github:cancelDeviceFlow',
      'github:getState',
      'github:logout',
      'github:openVerification',
      'github:startDeviceFlow',
      'github:state',
      'github:upload',
    ]);
    assert.equal((preloadSrc.match(/ipcRenderer\.invoke\('github:/g) || []).length, 6);
    assert.equal((preloadSrc.match(/ipcRenderer\.on\('github:state'/g) || []).length, 1);
    assert.deepEqual(Object.values(GITHUB_UPLOAD_IPC_CHANNELS).sort(), [
      'github:cancelDeviceFlow',
      'github:getState',
      'github:logout',
      'github:openVerification',
      'github:startDeviceFlow',
      'github:state',
      'github:upload',
    ]);
  });

  it('CDK-R96-01b: Device Flow state machine success — idle → awaiting_code → polling → authenticated (token never leaves main)', async () => {
    const { fetchImpl, calls } = makeFetch(
      deviceFlowHandler({
        pollResults: [
          { error: 'authorization_pending' },
          { access_token: TEST_TOKEN, token_type: 'bearer', scope: 'public_repo' },
        ],
      }),
    );
    const { service, clock, states, logs, opened } = makeService({ fetchImpl });

    assert.equal(service.getState().phase, 'idle');
    assert.equal(service.getState().authenticated, false);

    const started = await service.startDeviceFlow();
    assert.equal(started.phase, 'awaiting_code');
    assert.ok(started.flow, 'flow must be present while awaiting the code');
    assert.equal(started.flow.userCode, TEST_USER_CODE);
    assert.equal(started.flow.verificationUri, 'https://github.com/login/device');
    assert.equal(started.flow.expiresIn, 900);
    assert.equal(started.flow.interval, 5);
    assert.equal(started.flow.expiresAt, clock.now() + 900 * 1000);
    // Snapshot keys are exact — no device_code / token / client_secret field ever crosses IPC.
    assert.deepEqual(Object.keys(started).sort(), [
      'authenticated',
      'error',
      'flow',
      'login',
      'phase',
      'result',
      'storageMode',
      'updatedAt',
      'upload',
    ]);
    const startedJson = JSON.stringify(started);
    assert.equal(startedJson.includes(DEVICE_CODE), false);
    assert.equal(startedJson.includes(TEST_TOKEN), false);
    assert.equal(startedJson.includes('device_code'), false);

    // device/code request: fixed scope public_repo, JSON headers, no force flag.
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://github.com/login/device/code');
    assert.equal(calls[0].method, 'POST');
    assert.deepEqual(calls[0].body, { client_id: 'test-client-id-123', scope: 'public_repo' });
    assert.equal(calls[0].headers.Accept, 'application/json');
    assert.equal(calls[0].headers['User-Agent'], 'Codock-Studio');
    assert.equal(calls[0].bodyRaw.includes('force'), false);

    // Verified verification page is opened in the OS browser (exact URL only).
    assert.deepEqual(opened, ['https://github.com/login/device']);

    // First poll is scheduled for interval (5s) — nothing fires before that.
    assert.equal(clock.pendingCount(), 1);
    assert.deepEqual(clock.pendingDelays(), [5000]);
    await clock.advance(4999);
    assert.equal(calls.length, 1, 'no poll before the interval elapses');
    assert.equal(service.getState().phase, 'awaiting_code');

    // Advance to the first poll → authorization_pending → phase becomes polling.
    await clock.advance(1);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, GITHUB_ACCESS_TOKEN_URL);
    assert.deepEqual(calls[1].body, {
      client_id: 'test-client-id-123',
      device_code: DEVICE_CODE,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    assert.equal(service.getState().phase, 'polling');
    assert.equal(clock.pendingCount(), 1);
    assert.deepEqual(clock.pendingDelays(), [5000]);

    // Next poll returns the token → GET /user resolves the login → authenticated.
    await clock.advance(5000);
    const finalState = service.getState();
    assert.equal(finalState.phase, 'authenticated');
    assert.equal(finalState.authenticated, true);
    assert.equal(finalState.login, TEST_LOGIN);
    assert.equal(finalState.flow, null);
    assert.equal(finalState.error, null);
    assert.equal(finalState.storageMode, 'memory-only');
    assert.equal(clock.pendingCount(), 0, 'no polling timer left after success');
    assert.equal(calls.length, 4);
    assert.equal(calls[2].url, GITHUB_ACCESS_TOKEN_URL);
    assert.equal(calls[3].url, `${GITHUB_API_BASE}/user`);
    assert.equal(calls[3].headers.Authorization, `Bearer ${TEST_TOKEN}`);

    // Phase sequence (deduped) follows the documented order.
    const uniquePhases = states.map((s) => s.phase).filter((p, i, arr) => i === 0 || arr[i - 1] !== p);
    assert.deepEqual(uniquePhases, ['awaiting_code', 'polling', 'authenticated']);

    // No state snapshot or log line ever contains the token / device code.
    for (const snapshot of states) {
      const text = JSON.stringify(snapshot);
      assert.equal(text.includes(TEST_TOKEN), false);
      assert.equal(text.includes(DEVICE_CODE), false);
    }
    for (const line of logs) {
      assert.equal(line.includes(TEST_TOKEN), false, `log leaked token: ${line}`);
      assert.equal(line.includes(DEVICE_CODE), false, `log leaked device code: ${line}`);
    }
  });

  it('CDK-R96-01c: slow_down backs off the poll interval (+5s, capped at 120s) and re-emits the snapshot', async () => {
    const { fetchImpl, calls } = makeFetch(
      deviceFlowHandler({
        interval: 5,
        pollResults: [
          { error: 'authorization_pending' },
          { error: 'slow_down' },
          { error: 'slow_down' },
          { access_token: TEST_TOKEN, token_type: 'bearer', scope: 'public_repo' },
        ],
      }),
    );
    const { service, clock, states } = makeService({ fetchImpl });
    await service.startDeviceFlow();
    assert.deepEqual(clock.scheduledDelays, [5000]);

    await clock.advance(5000); // poll 1 pending → +5s
    assert.deepEqual(clock.pendingDelays(), [5000]);

    await clock.advance(5000); // poll 2 slow_down → interval 10s
    assert.equal(service.getState().phase, 'polling');
    assert.equal(service.getState().flow.interval, 10);
    assert.deepEqual(clock.pendingDelays(), [10000]);
    const afterSlow1 = states[states.length - 1];
    assert.equal(afterSlow1.flow.interval, 10);

    await clock.advance(10000); // poll 3 slow_down → interval 15s
    assert.equal(service.getState().flow.interval, 15);
    assert.deepEqual(clock.pendingDelays(), [15000]);

    await clock.advance(15000); // poll 4 success
    assert.equal(service.getState().phase, 'authenticated');
    assert.deepEqual(clock.scheduledDelays, [5000, 5000, 10000, 15000]);
    assert.equal(calls.filter((c) => c.url === GITHUB_ACCESS_TOKEN_URL).length, 4);

    // Cap: interval near the max is clamped to 120s.
    const capped = makeFetch(
      deviceFlowHandler({ interval: 118, pollResults: [{ error: 'slow_down' }, { access_token: TEST_TOKEN }] }),
    );
    const svc2 = makeService({ fetchImpl: capped.fetchImpl });
    await svc2.service.startDeviceFlow();
    await svc2.clock.advance(118000);
    assert.equal(svc2.service.getState().phase, 'polling');
    assert.equal(svc2.service.getState().flow.interval, 120);
    assert.deepEqual(svc2.clock.pendingDelays(), [120000]);
  });

  it('CDK-R96-01d: expired_token / access_denied / local expiry / cancel stop polling with clear Korean states', async () => {
    // 1. GitHub reports expired_token.
    {
      const { fetchImpl, calls } = makeFetch(deviceFlowHandler({ pollResults: [{ error: 'expired_token' }] }));
      const { service, clock, states } = makeService({ fetchImpl });
      await service.startDeviceFlow();
      await clock.advance(5000);
      const state = service.getState();
      assert.equal(state.phase, 'error');
      assert.equal(state.error.code, 'expired_token');
      assert.ok(state.error.message.includes('만료'));
      assert.ok(state.error.message.includes('인증 코드'));
      assert.equal(state.flow, null);
      assert.equal(state.authenticated, false);
      assert.equal(clock.pendingCount(), 0);
      await clock.advance(60000);
      assert.equal(calls.length, 2, 'no poll after expired_token');
      assert.equal(states[states.length - 1].phase, 'error');
    }

    // 2. User denies access in GitHub.
    {
      const { fetchImpl, calls } = makeFetch(deviceFlowHandler({ pollResults: [{ error: 'access_denied' }] }));
      const { service, clock } = makeService({ fetchImpl });
      await service.startDeviceFlow();
      await clock.advance(5000);
      const state = service.getState();
      assert.equal(state.phase, 'error');
      assert.equal(state.error.code, 'access_denied');
      assert.ok(state.error.message.includes('승인을 취소'));
      assert.equal(state.flow, null);
      await clock.advance(60000);
      assert.equal(calls.length, 2);
    }

    // 3. Local expiry wins even if GitHub keeps answering authorization_pending.
    {
      const pending = { error: 'authorization_pending' };
      const { fetchImpl, calls } = makeFetch(
        deviceFlowHandler({ expiresIn: 60, interval: 5, pollResults: Array(30).fill(pending) }),
      );
      const { service, clock } = makeService({ fetchImpl });
      await service.startDeviceFlow();
      await clock.advance(59000); // polls at 5..55s (11 polls + device/code = 12)
      assert.equal(service.getState().phase, 'polling');
      await clock.advance(1000); // at 60s the local deadline check fires before any fetch
      assert.equal(service.getState().phase, 'error');
      assert.equal(service.getState().error.code, 'expired_token');
      assert.equal(clock.pendingCount(), 0);
      const fetchesAtExpiry = calls.length;
      await clock.advance(60000);
      assert.equal(calls.length, fetchesAtExpiry, 'no fetch after local expiry');
    }

    // 4. Cancel stops polling; restarting afterwards works.
    {
      const pending = { error: 'authorization_pending' };
      const { fetchImpl, calls } = makeFetch(
        deviceFlowHandler({ pollResults: [pending, pending, { access_token: TEST_TOKEN }] }),
      );
      const { service, clock } = makeService({ fetchImpl });
      await service.startDeviceFlow();
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'polling');
      const cancelled = service.cancelDeviceFlow();
      assert.equal(cancelled.phase, 'cancelled');
      assert.equal(cancelled.flow, null);
      assert.equal(clock.pendingCount(), 0);
      const fetchesAfterCancel = calls.length;
      await clock.advance(60000);
      assert.equal(calls.length, fetchesAfterCancel, 'cancelled flow must not keep polling');
      // Idempotent cancel: second call without an active flow changes nothing.
      assert.equal(service.cancelDeviceFlow().phase, 'cancelled');

      // Restart: new device/code request → fresh flow → success after 2 polls.
      const restarted = await service.startDeviceFlow();
      assert.equal(restarted.phase, 'awaiting_code');
      assert.ok(restarted.flow && restarted.flow.userCode === TEST_USER_CODE);
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'polling');
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'authenticated');
    }
  });

  it('CDK-R96-01e: network failures retry 3× then fail; config / invalid-response fail closed and never open a bad URI', async () => {
    // Transient network errors on polling: 2 failures then success.
    {
      let pollCalls = 0;
      const handler = deviceFlowHandler({
        pollResults: [
          () => {
            pollCalls += 1;
            return new Error('network down');
          },
          () => {
            pollCalls += 1;
            return { status: 503, body: { message: 'unavailable' } };
          },
          () => {
            pollCalls += 1;
            return { status: 200, body: { access_token: TEST_TOKEN, scope: 'public_repo' } };
          },
        ],
      });
      const { fetchImpl } = makeFetch(handler);
      const { service, clock } = makeService({ fetchImpl });
      await service.startDeviceFlow();
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'polling');
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'polling');
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'authenticated');
      assert.equal(pollCalls, 3);
    }

    // 3 consecutive network failures → error network.
    {
      const handler = deviceFlowHandler({
        pollResults: [
          () => new Error('offline'),
          () => new Error('offline'),
          () => new Error('offline'),
        ],
      });
      const { fetchImpl, calls } = makeFetch(handler);
      const { service, clock } = makeService({ fetchImpl });
      await service.startDeviceFlow();
      await clock.advance(5000);
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'polling');
      await clock.advance(5000);
      assert.equal(service.getState().phase, 'error');
      assert.equal(service.getState().error.code, 'network');
      assert.equal(clock.pendingCount(), 0);
      const total = calls.length;
      await clock.advance(60000);
      assert.equal(calls.length, total);
    }

    // Empty client id → config error, zero fetch calls, openExternal never called.
    {
      const { fetchImpl, calls } = makeFetch(deviceFlowHandler());
      const clock = makeClock();
      const opened = [];
      const service = createGitHubUploadService({
        clientId: '',
        fetchImpl,
        openExternal: (url) => opened.push(url),
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
      });
      const snap = await service.startDeviceFlow();
      assert.equal(snap.phase, 'error');
      assert.equal(snap.error.code, 'config');
      assert.equal(calls.length, 0);
      assert.deepEqual(opened, []);
      assert.equal(DEFAULT_GITHUB_CLIENT_ID, '');
    }

    // Non-whitelisted verification_uri → invalid-response, browser never opened, no poll scheduled.
    {
      const { fetchImpl } = makeFetch(
        deviceFlowHandler({ verificationUri: 'https://evil.example.com/login/device' }),
      );
      const { service, clock, opened } = makeService({ fetchImpl });
      const snap = await service.startDeviceFlow();
      assert.equal(snap.phase, 'error');
      assert.equal(snap.error.code, 'invalid-response');
      assert.equal(snap.flow, null);
      assert.deepEqual(opened, []);
      assert.equal(clock.pendingCount(), 0);
    }

    // Device Flow disabled on the OAuth app → config error.
    {
      const { fetchImpl } = makeFetch(deviceFlowHandler({ deviceCodeBody: { error: 'device_flow_disabled' } }));
      const { service } = makeService({ fetchImpl });
      const snap = await service.startDeviceFlow();
      assert.equal(snap.phase, 'error');
      assert.equal(snap.error.code, 'config');
    }

    // device/code network failure → network error.
    {
      const { fetchImpl } = makeFetch(() => new Error('dns'));
      const { service } = makeService({ fetchImpl });
      const snap = await service.startDeviceFlow();
      assert.equal(snap.phase, 'error');
      assert.equal(snap.error.code, 'network');
    }

    // openVerification validates the exact whitelist URL.
    {
      const opened = [];
      const clock = makeClock();
      const service = createGitHubUploadService({
        clientId: 'test-client-id-123',
        fetchImpl: makeFetch(deviceFlowHandler()).fetchImpl,
        openExternal: (url) => {
          if (url.includes('fail')) throw new Error('boom');
          opened.push(url);
          return Promise.resolve();
        },
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
      });
      const res = await service.openVerification();
      assert.deepEqual(res, { ok: true });
      assert.deepEqual(opened, ['https://github.com/login/device']);
      assert.equal(isAllowedGitHubVerificationUri('https://github.com/login/device'), true);
      assert.equal(isAllowedGitHubVerificationUri('http://github.com/login/device'), false);
      assert.equal(isAllowedGitHubVerificationUri('https://github.com/login/device?x=1'), false);
      assert.equal(isAllowedGitHubVerificationUri('https://github.com.evil.com/login/device'), false);
    }
  });

  it('CDK-R96-01f: safeStorage vault — memory-only fallback never writes, basic_text refused, encrypted file round-trip + corrupt cleanup', async () => {
    const tmp = makeTempDir();
    try {
      const tokenFile = path.join(tmp, 'github-upload-auth.bin');
      const account = { token: TEST_TOKEN, login: TEST_LOGIN, scopes: ['public_repo'] };

      // 1. No safeStorage → memory-only, file never created.
      {
        const vault = createTokenVault({ safeStorage: null, filePath: tokenFile });
        assert.equal(vault.mode(), 'memory-only');
        assert.equal(vault.save(account), false);
        assert.equal(fs.existsSync(tokenFile), false, 'memory-only must never write a file');
        assert.deepEqual(vault.load(), account);
        vault.clear();
        assert.equal(vault.load(), null);
        assert.equal(fs.existsSync(tokenFile), false);
      }

      // 2. safeStorage reports encryption unavailable → memory-only.
      {
        const unavailable = {
          isEncryptionAvailable: () => false,
          encryptString: () => {
            throw new Error('must not be called');
          },
          decryptString: () => {
            throw new Error('must not be called');
          },
        };
        const vault = createTokenVault({ safeStorage: unavailable, filePath: tokenFile });
        assert.equal(vault.mode(), 'memory-only');
        assert.equal(vault.save(account), false);
        assert.equal(fs.existsSync(tokenFile), false);
        assert.equal(vault.load().token, TEST_TOKEN);
      }

      // 3. Linux basic_text backend → refused (memory-only).
      {
        const basicText = {
          isEncryptionAvailable: () => true,
          getSelectedStorageBackend: () => 'basic_text',
          encryptString: (s) => Buffer.from(`ENC:${s}`, 'utf8'),
          decryptString: (b) => b.toString('utf8').replace(/^ENC:/, ''),
        };
        const vault = createTokenVault({ safeStorage: basicText, filePath: tokenFile });
        assert.equal(vault.mode(), 'memory-only');
        assert.equal(vault.save(account), false);
        assert.equal(fs.existsSync(tokenFile), false);
      }

      // 4. Usable safeStorage → encrypted file (no plaintext token on disk), restore, corrupt cleanup.
      {
        let decryptShouldThrow = false;
        const good = {
          isEncryptionAvailable: () => true,
          getSelectedStorageBackend: () => 'gnome_libsecret',
          encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').toString('base64').split('').reverse().join(''), 'utf8'),
          decryptString: (b) => {
            if (decryptShouldThrow) throw new Error('cannot decrypt');
            return Buffer.from(b.toString('utf8').split('').reverse().join(''), 'base64').toString('utf8');
          },
        };
        const vault = createTokenVault({ safeStorage: good, filePath: tokenFile });
        assert.equal(vault.mode(), 'os-keychain');
        assert.equal(vault.save(account), true);
        assert.equal(fs.existsSync(tokenFile), true);
        const rawFile = fs.readFileSync(tokenFile, 'utf8');
        assert.equal(rawFile.includes(TEST_TOKEN), false, 'token must never be stored in plaintext');
        if (process.platform !== 'win32') {
          assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600, 'vault file must be mode 0600');
        }
        // Fresh vault (simulating an app restart) restores the account.
        const restored = createTokenVault({ safeStorage: good, filePath: tokenFile });
        assert.deepEqual(restored.load(), account);

        // Corrupt/undecryptable file → deleted, treated as signed out.
        decryptShouldThrow = true;
        const broken = createTokenVault({ safeStorage: good, filePath: tokenFile });
        assert.equal(broken.load(), null);
        assert.equal(fs.existsSync(tokenFile), false, 'corrupt vault file must be removed');
        decryptShouldThrow = false;

        // Invalid JSON inside an encrypted blob → deleted.
        fs.writeFileSync(tokenFile, good.encryptString('{"token":123}'));
        assert.equal(createTokenVault({ safeStorage: good, filePath: tokenFile }).load(), null);
        assert.equal(fs.existsSync(tokenFile), false);

        // clear() deletes the file.
        vault.save(account);
        assert.equal(fs.existsSync(tokenFile), true);
        vault.clear();
        assert.equal(fs.existsSync(tokenFile), false);
        assert.equal(vault.load(), null);
      }

      // 5. Disk write failure degrades to memory-only (no plaintext fallback, session keeps token).
      {
        const good = {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(`ENC:${s}`, 'utf8'),
          decryptString: (b) => b.toString('utf8').replace(/^ENC:/, ''),
        };
        const blocker = path.join(tmp, 'not-a-dir');
        fs.writeFileSync(blocker, 'x');
        const vault = createTokenVault({ safeStorage: good, filePath: path.join(blocker, 'auth.bin') });
        assert.equal(vault.mode(), 'os-keychain');
        assert.equal(vault.save(account), false);
        assert.equal(vault.mode(), 'memory-only');
        assert.equal(vault.load().token, TEST_TOKEN);
        assert.equal(fs.statSync(blocker).isFile(), true);
      }

      // 6. Service integration: restored login across service instances on the same vault path.
      {
        const good = {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').toString('base64').split('').reverse().join(''), 'utf8'),
          decryptString: (b) => Buffer.from(b.toString('utf8').split('').reverse().join(''), 'base64').toString('utf8'),
        };
        const file2 = path.join(tmp, 'service-auth.bin');
        const clock = makeClock();
        const first = createGitHubUploadService({
          clientId: 'test-client-id-123',
          safeStorage: good,
          tokenFilePath: file2,
          fetchImpl: makeFetch(deviceFlowHandler()).fetchImpl,
          now: clock.now,
          setTimer: clock.setTimer,
          clearTimer: clock.clearTimer,
        });
        await first.startDeviceFlow();
        await clock.advance(5000);
        assert.equal(first.getState().phase, 'authenticated');
        assert.equal(first.getState().storageMode, 'os-keychain');
        assert.equal(fs.existsSync(file2), true);
        assert.equal(fs.readFileSync(file2, 'utf8').includes(TEST_TOKEN), false);

        const second = createGitHubUploadService({
          clientId: 'test-client-id-123',
          safeStorage: good,
          tokenFilePath: file2,
        });
        assert.equal(second.getState().phase, 'authenticated');
        assert.equal(second.getState().authenticated, true);
        assert.equal(second.getState().login, TEST_LOGIN);
        assert.equal(second.getState().storageMode, 'os-keychain');

        const loggedOut = second.logout();
        assert.equal(loggedOut.phase, 'idle');
        assert.equal(loggedOut.authenticated, false);
        assert.equal(loggedOut.login, null);
        assert.equal(fs.existsSync(file2), false, 'logout must delete the encrypted token file');

        const third = createGitHubUploadService({ clientId: 'test-client-id-123', safeStorage: good, tokenFilePath: file2 });
        assert.equal(third.getState().phase, 'idle');
        assert.equal(third.getState().authenticated, false);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('CDK-R96-01g: upload file list from .web.BDM + static dir (+README, optional pages.yml) with path-escape/type/size blocking', async () => {
    const tmp = makeTempDir();
    try {
      const bdmPath = path.join(tmp, 'my-app.web.BDM');
      await makeBdmZip(bdmPath);

      // (1) .web.BDM (deflate ZIP) + README.md + .github/workflows/pages.yml
      const withPages = buildUploadFileList({
        sourceKind: 'bdm',
        sourcePath: bdmPath,
        appName: '내 앱',
        appId: 'my-app',
        includePagesWorkflow: true,
      });
      assert.deepEqual(
        withPages.map((f) => f.path),
        ['index.html', 'app.js', 'manifest.json', 'styles.css', 'README.md', '.github/workflows/pages.yml'],
      );
      for (const file of withPages) {
        assert.ok(Buffer.isBuffer(file.bytes));
        assert.equal(file.size, file.bytes.length);
      }
      const readme = withPages.find((f) => f.path === 'README.md').bytes.toString('utf8');
      assert.ok(readme.includes('# 내 앱'));
      assert.ok(readme.includes('my-app'));
      assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(readme), false, 'README has no emails');
      const pages = withPages.find((f) => f.path === '.github/workflows/pages.yml').bytes.toString('utf8');
      assert.equal(pages, GITHUB_PAGES_WORKFLOW_YAML);
      assert.ok(pages.includes('actions/deploy-pages@v4'));
      assert.ok(pages.includes('actions/upload-pages-artifact@v3'));
      assert.ok(pages.includes('permissions:'));

      // Without the opt-in workflow there are only app files + README.
      const noPages = buildUploadFileList({
        sourceKind: 'bdm',
        sourcePath: bdmPath,
        appName: '내 앱',
        appId: 'my-app',
        includePagesWorkflow: false,
      });
      assert.deepEqual(
        noPages.map((f) => f.path),
        ['index.html', 'app.js', 'manifest.json', 'styles.css', 'README.md'],
      );

      // (2) Static directory source (store-pr/<id> layout) → same list; hidden files skipped.
      const dirSource = path.join(tmp, 'static-export');
      fs.mkdirSync(path.join(dirSource, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(dirSource, 'index.html'), '<html></html>');
      fs.writeFileSync(path.join(dirSource, 'app.js'), '1');
      fs.writeFileSync(path.join(dirSource, 'manifest.json'), '{}');
      fs.writeFileSync(path.join(dirSource, 'styles.css'), '');
      fs.writeFileSync(path.join(dirSource, 'assets', 'logo.png'), Buffer.from([1, 2, 3]));
      fs.writeFileSync(path.join(dirSource, '.DS_Store'), 'junk');
      // Symlink pointing outside the export folder must never be followed/uploaded.
      try {
        fs.symlinkSync('/etc/hostname', path.join(dirSource, 'leak.txt'));
      } catch {
        // symlink may be unsupported; the assertion below tolerates its absence
      }
      const fromDir = buildUploadFileList({
        sourceKind: 'dir',
        sourcePath: dirSource,
        appName: 'Static App',
        appId: 'static-app',
        includePagesWorkflow: true,
      });
      const dirPaths = fromDir.map((f) => f.path);
      assert.equal(dirPaths.includes('.DS_Store'), false);
      assert.equal(dirPaths.includes('leak.txt'), false);
      assert.ok(dirPaths.includes('assets/logo.png'));
      assert.ok(dirPaths.includes('README.md'));
      assert.ok(dirPaths.includes('.github/workflows/pages.yml'));
      assert.equal(dirPaths[0], 'index.html');

      // (3) Path escape attempts inside a .web.BDM ZIP are rejected outright.
      const maliciousCases = [
        ['../evil.txt', 'x'],
        ['/etc/passwd', 'x'],
        ['assets/../../evil.js', 'x'],
        ['.env', 'SECRET=1'],
        ['hidden/.secret.txt', 'x'],
        ['payload.exe', 'MZ'],
        ['index.html/../../x.js', 'x'],
        ['C:/evil.txt', 'x'],
      ];
      for (const [badName, content] of maliciousCases) {
        const badZipPath = path.join(tmp, `bad-${Math.random().toString(16).slice(2)}.web.BDM`);
        fs.writeFileSync(
          badZipPath,
          buildRawZip([
            { name: 'index.html', data: '<html></html>' },
            { name: badName, data: content },
          ]),
        );
        expectErrorCode(
          () => buildUploadFileList({ sourceKind: 'bdm', sourcePath: badZipPath }),
          'unsafe-path',
        );
      }

      // (4) ZIP without index.html → invalid-source; corrupt ZIP → unsupported-zip.
      const noIndexZip = path.join(tmp, 'no-index.web.BDM');
      fs.writeFileSync(noIndexZip, buildRawZip([{ name: 'app.js', data: '1' }]));
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'bdm', sourcePath: noIndexZip }), 'invalid-source');

      const corruptZip = path.join(tmp, 'corrupt.web.BDM');
      fs.writeFileSync(corruptZip, Buffer.from('not a zip at all'));
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'bdm', sourcePath: corruptZip }), 'unsupported-zip');

      // (5) Wrong extension / missing source / relative path / non-dir source.
      const plainFile = path.join(tmp, 'not-bdm.zip');
      fs.copyFileSync(bdmPath, plainFile);
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'bdm', sourcePath: plainFile }), 'invalid-source');
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'bdm', sourcePath: path.join(tmp, 'missing.web.BDM') }), 'invalid-source');
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'bdm', sourcePath: 'relative/app.web.BDM' }), 'invalid-source');
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'dir', sourcePath: bdmPath }), 'invalid-source');

      // (6) Dir with a disallowed non-hidden file type → unsafe-path (no silent partial upload).
      const badDir = path.join(tmp, 'bad-dir');
      fs.mkdirSync(badDir);
      fs.writeFileSync(path.join(badDir, 'index.html'), '<html></html>');
      fs.writeFileSync(path.join(badDir, 'secret.exe'), 'MZ');
      expectErrorCode(() => buildUploadFileList({ sourceKind: 'dir', sourcePath: badDir }), 'unsafe-path');

      // (7) Size limits → source-too-large (entry + total).
      expectErrorCode(
        () => buildUploadFileList({ sourceKind: 'bdm', sourcePath: bdmPath, maxTotalBytes: 8 }),
        'source-too-large',
      );
      expectErrorCode(
        () => buildUploadFileList({ sourceKind: 'bdm', sourcePath: bdmPath, maxFileBytes: 4 }),
        'source-too-large',
      );

      // (8) Path sanitizer unit cases.
      assert.equal(sanitizeUploadPath('assets/logo.png'), 'assets/logo.png');
      for (const bad of [
        '../a.js',
        '/abs/a.js',
        'C:\\evil.js',
        'a\\b.js',
        'a//b.js',
        'a/./b.js',
        'a/../b.js',
        'a/\u0001b.js',
        '',
        null,
        42,
        'a/'.repeat(100) + 'b.js',
      ]) {
        assert.equal(sanitizeUploadPath(bad), null, `expected null for ${JSON.stringify(bad)}`);
      }
      assert.equal(isAllowedStaticUploadPath('index.html'), true);
      assert.equal(isAllowedStaticUploadPath('assets/app.js'), true);
      assert.equal(isAllowedStaticUploadPath('.env'), false);
      assert.equal(isAllowedStaticUploadPath('.github/workflows/pages.yml'), false);
      assert.equal(isAllowedStaticUploadPath('run.sh'), false);
      assert.equal(isAllowedStaticUploadPath('id_rsa'), false);

      // (9) Raw stored ZIP parse check + README without app id fallback.
      const storedZip = path.join(tmp, 'stored.web.BDM');
      fs.writeFileSync(storedZip, buildRawZip([{ name: 'index.html', data: '<html></html>' }]));
      const stored = buildUploadFileList({ sourceKind: 'bdm', sourcePath: storedZip, appName: '', appId: '' });
      assert.deepEqual(stored.map((f) => f.path), ['index.html', 'README.md']);
      assert.ok(stored[1].bytes.toString('utf8').includes('Codock 앱'));
      assert.ok(buildReadmeMarkdown('x', 'y').startsWith('# x'));
      expectErrorCode(() => readZipEntriesFromBuffer(Buffer.from('xx')), 'unsupported-zip');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('CDK-R96-01h: upload REST — new empty repo initial commit; existing repo → codock-upload branch + PR (never writes its default branch)', async () => {
    const tmp = makeTempDir();
    try {
      const bdmPath = path.join(tmp, 'my-app.web.BDM');
      await makeBdmZip(bdmPath);

      // ── New repo path ────────────────────────────────────────────────
      {
        const uploadCalls = [];
        const baseHandler = deviceFlowHandler();
        const { fetchImpl, calls } = makeFetch((call, idx) => {
          if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
            return baseHandler(call, idx);
          }
          uploadCalls.push(call);
          const url = new URL(call.url);
          const p = url.pathname;
          if (p === `/repos/${TEST_LOGIN}/my-app` && call.method === 'GET') return { status: 404, body: { message: 'Not Found' } };
          if (p === '/user/repos' && call.method === 'POST') {
            return {
              status: 201,
              body: {
                html_url: `https://github.com/${TEST_LOGIN}/my-app`,
                default_branch: 'main',
                owner: { login: TEST_LOGIN },
              },
            };
          }
          if (p.startsWith(`/repos/${TEST_LOGIN}/my-app/contents/`) && call.method === 'PUT') {
            return { status: 201, body: { content: { path: p.split('/contents/')[1] } } };
          }
          return { status: 500, body: { message: 'unexpected' } };
        });
        const { service, clock, states, logs } = makeService({ fetchImpl });
        await authenticate(service, clock);
        const uploadCallsBefore = uploadCalls.length;

        const res = await service.upload({
          sourceKind: 'bdm',
          sourcePath: bdmPath,
          repoName: 'my-app',
          appName: '내 앱',
          appId: 'my-app',
          includePagesWorkflow: true,
        });
        assert.equal(res.ok, true, JSON.stringify(res));
        const result = res.result;
        assert.equal(result.mode, 'new-repo');
        assert.equal(result.repoUrl, `https://github.com/${TEST_LOGIN}/my-app`);
        assert.equal(result.branch, 'main');
        assert.equal(result.files, 6);
        assert.equal(result.includePagesWorkflow, true);
        assert.equal(result.pagesUrl, `https://${TEST_LOGIN}.github.io/my-app/`);
        assert.equal(result.prUrl, undefined);

        const state = service.getState();
        assert.equal(state.phase, 'done');
        assert.equal(state.authenticated, true);
        assert.equal(state.error, null);
        assert.equal(state.result.mode, 'new-repo');
        assert.equal(state.upload.done, 6);
        assert.equal(state.upload.total, 6);
        assert.equal(JSON.stringify(state).includes(TEST_TOKEN), false);

        // Calls: probe GET (404) → POST /user/repos → 6 PUT contents (no branch, no force).
        assert.equal(uploadCalls.length, 1 + 1 + 6);
        assert.equal(uploadCalls[0].method, 'GET');
        assert.equal(new URL(uploadCalls[0].url).pathname, `/repos/${TEST_LOGIN}/my-app`);
        assert.equal(uploadCalls[1].method, 'POST');
        assert.equal(new URL(uploadCalls[1].url).pathname, '/user/repos');
        assert.equal(uploadCalls[1].body.name, 'my-app');
        assert.equal(uploadCalls[1].body.private, false);
        assert.equal(uploadCalls[1].body.auto_init, false);
        const puts = uploadCalls.filter((c) => c.method === 'PUT');
        assert.equal(puts.length, 6);
        const putPaths = puts.map((c) => new URL(c.url).pathname.split('/contents/')[1]);
        assert.deepEqual(putPaths, [
          'index.html',
          'app.js',
          'manifest.json',
          'styles.css',
          'README.md',
          '.github/workflows/pages.yml',
        ]);
        const indexPut = puts[0];
        assert.equal(Buffer.from(indexPut.body.content, 'base64').toString('utf8'), '<!doctype html><html><body><div id="app">hi</div></body></html>');
        for (const put of puts) {
          assert.equal('force' in put.body, false, 'no request body may contain force');
          assert.equal('branch' in put.body, false, 'new empty repo initial commit omits branch');
          assert.equal(put.headers.Authorization, `Bearer ${TEST_TOKEN}`);
          assert.equal(put.headers.Accept, 'application/vnd.github+json');
        }
        for (const call of calls) {
          assert.equal(call.bodyRaw ? call.bodyRaw.includes('force') : false, false, `force appeared in ${call.url}`);
        }
        // Progress snapshots: done counts 0 → 1..6.
        const uploadingStates = states.filter((s) => s.phase === 'uploading' && s.upload);
        assert.ok(uploadingStates.length >= 7);
        assert.equal(uploadingStates[uploadingStates.length - 1].upload.done, 6);
        assert.equal(states[states.length - 1].phase, 'done');
        for (const line of logs) assert.equal(line.includes(TEST_TOKEN), false);
        assert.equal(uploadCallsBefore, 0);
      }

      // ── Existing repo path: branch + PR, never a direct default-branch write ──
      {
        const existingSha = 'b'.repeat(40);
        const baseSha = 'a'.repeat(40);
        const uploadCalls = [];
        const baseHandler = deviceFlowHandler();
        const branchName = 'codock-upload/my-app-20261228-020000-ab12';
        const { fetchImpl, calls } = makeFetch((call, idx) => {
          if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
            return baseHandler(call, idx);
          }
          uploadCalls.push(call);
          const url = new URL(call.url);
          const p = url.pathname;
          const prefix = `/repos/${TEST_LOGIN}/my-repo`;
          if (p === prefix && call.method === 'GET') {
            return {
              status: 200,
              body: {
                html_url: `https://github.com/${TEST_LOGIN}/my-repo`,
                default_branch: 'main',
                permissions: { push: true, pull: true, admin: false },
                owner: { login: TEST_LOGIN },
              },
            };
          }
          if (p === `${prefix}/git/ref/heads/main` && call.method === 'GET') {
            return { status: 200, body: { ref: 'refs/heads/main', object: { sha: baseSha } } };
          }
          if (p === `${prefix}/git/refs` && call.method === 'POST') {
            return { status: 201, body: { ref: call.body.ref } };
          }
          if (p.startsWith(`${prefix}/contents/`) && call.method === 'GET') {
            if (p.endsWith('/manifest.json')) return { status: 200, body: { sha: existingSha } };
            return { status: 404, body: { message: 'Not Found' } };
          }
          if (p.startsWith(`${prefix}/contents/`) && call.method === 'PUT') {
            return { status: 201, body: { content: { path: p.split('/contents/')[1] } } };
          }
          if (p === `${prefix}/pulls` && call.method === 'POST') {
            return { status: 201, body: { html_url: `https://github.com/${TEST_LOGIN}/my-repo/pull/7` } };
          }
          return { status: 500, body: { message: `unexpected ${call.method} ${p}` } };
        });
        const { service, clock } = makeService({
          fetchImpl,
          createBranchSuffix: () => '20261228-020000-ab12',
        });
        await authenticate(service, clock);

        const res = await service.upload({
          sourceKind: 'bdm',
          sourcePath: bdmPath,
          repoName: 'my-repo',
          appName: '내 앱',
          appId: 'my-app',
          includePagesWorkflow: false,
        });
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.result.mode, 'branch-pr');
        assert.equal(res.result.branch, branchName);
        assert.equal(res.result.prUrl, `https://github.com/${TEST_LOGIN}/my-repo/pull/7`);
        assert.equal(res.result.pagesUrl, undefined);
        assert.equal(res.result.files, 5);

        const probe = uploadCalls[0];
        assert.equal(probe.method, 'GET');
        assert.equal(new URL(probe.url).pathname, `/repos/${TEST_LOGIN}/my-repo`);

        const refCall = uploadCalls.find((c) => c.method === 'POST' && new URL(c.url).pathname.endsWith('/git/refs'));
        assert.ok(refCall);
        assert.equal(refCall.body.ref, `refs/heads/${branchName}`);
        assert.equal(refCall.body.sha, baseSha);

        const puts = uploadCalls.filter((c) => c.method === 'PUT');
        assert.equal(puts.length, 5);
        for (const put of puts) {
          assert.equal(put.body.branch, branchName, 'existing repo uploads must target the new branch');
          assert.notEqual(put.body.branch, 'main');
          assert.equal('force' in put.body, false);
        }
        // Existing file on the branch carries its sha (update), new files do not.
        const manifestPut = puts.find((c) => new URL(c.url).pathname.endsWith('/manifest.json'));
        assert.equal(manifestPut.body.sha, existingSha);
        const indexPut = puts.find((c) => new URL(c.url).pathname.endsWith('/index.html'));
        assert.equal('sha' in indexPut.body, false);
        // GET-before-PUT reads the file from the new branch (never from main).
        const contentGets = uploadCalls.filter((c) => c.method === 'GET' && new URL(c.url).pathname.includes('/contents/'));
        assert.equal(contentGets.length, 5);
        for (const g of contentGets) {
          assert.equal(new URL(g.url).searchParams.get('ref'), branchName);
        }

        const prCall = uploadCalls.find((c) => new URL(c.url).pathname.endsWith('/pulls'));
        assert.equal(prCall.body.head, branchName);
        assert.equal(prCall.body.base, 'main');
        assert.ok(String(prCall.body.title).includes('내 앱'));
        for (const call of calls) {
          if (call.method === 'PUT') {
            assert.notEqual(call.body.branch, 'main', 'default branch must never receive a direct PUT');
          }
        }
        // No write of any method touches /git/ref/heads/main (only the GET).
        const mainWrites = uploadCalls.filter(
          (c) => c.method !== 'GET' && c.url.includes('/git/ref/heads/main'),
        );
        assert.equal(mainWrites.length, 0);
      }

      // ── Existing repo without push permission → forbidden before any branch/upload ──
      {
        const baseHandler = deviceFlowHandler();
        const { fetchImpl, calls } = makeFetch((call, idx) => {
          if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
            return baseHandler(call, idx);
          }
          const p = new URL(call.url).pathname;
          if (p === `/repos/${TEST_LOGIN}/readonly-repo`) {
            return {
              status: 200,
              body: {
                html_url: `https://github.com/${TEST_LOGIN}/readonly-repo`,
                default_branch: 'main',
                permissions: { push: false, pull: true },
                owner: { login: TEST_LOGIN },
              },
            };
          }
          return { status: 500, body: { message: `unexpected ${p}` } };
        });
        const { service, clock } = makeService({ fetchImpl });
        await authenticate(service, clock);
        const countAfterAuth = calls.length;
        const res = await service.upload({
          sourceKind: 'bdm',
          sourcePath: bdmPath,
          repoName: 'readonly-repo',
          appName: 'X',
          appId: 'x',
        });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'forbidden');
        assert.equal(calls.length, countAfterAuth + 1, 'no write calls after forbidden probe');
        assert.equal(service.getState().phase, 'error');
        assert.equal(service.getState().error.code, 'forbidden');
      }

      // ── Existing empty repo (git/ref 409) → initial commit without branch ──
      {
        const baseHandler = deviceFlowHandler();
        const uploadCalls = [];
        const { fetchImpl } = makeFetch((call, idx) => {
          if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
            return baseHandler(call, idx);
          }
          uploadCalls.push(call);
          const p = new URL(call.url).pathname;
          if (p === `/repos/${TEST_LOGIN}/empty-repo` && call.method === 'GET') {
            return {
              status: 200,
              body: { html_url: `https://github.com/${TEST_LOGIN}/empty-repo`, default_branch: 'main', owner: { login: TEST_LOGIN } },
            };
          }
          if (p === `/repos/${TEST_LOGIN}/empty-repo/git/ref/heads/main`) {
            return { status: 409, body: { message: 'Git Repository is empty.' } };
          }
          if (p.startsWith(`/repos/${TEST_LOGIN}/empty-repo/contents/`) && call.method === 'PUT') {
            return { status: 201, body: {} };
          }
          return { status: 500, body: { message: `unexpected ${p}` } };
        });
        const { service, clock } = makeService({ fetchImpl });
        await authenticate(service, clock);
        const res = await service.upload({
          sourceKind: 'bdm',
          sourcePath: bdmPath,
          repoName: 'empty-repo',
          appName: 'Empty',
          appId: 'empty',
        });
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.result.mode, 'new-repo');
        assert.equal(res.result.branch, 'main');
        const puts = uploadCalls.filter((c) => c.method === 'PUT');
        assert.equal(puts.length, 5);
        for (const put of puts) assert.equal('branch' in put.body, false);
        assert.equal(uploadCalls.some((c) => new URL(c.url).pathname.endsWith('/git/refs')), false);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('CDK-R96-01i: upload security — force push / bad repo names / path escape / not-authenticated / HTTP error mapping / busy', async () => {
    const tmp = makeTempDir();
    try {
      const bdmPath = path.join(tmp, 'my-app.web.BDM');
      await makeBdmZip(bdmPath);
      const badZipPath = path.join(tmp, 'escape.web.BDM');
      fs.writeFileSync(
        badZipPath,
        buildRawZip([
          { name: 'index.html', data: '<html></html>' },
          { name: '../evil.js', data: 'x' },
        ]),
      );

      // Unauthenticated service rejects upload without any fetch.
      {
        const { fetchImpl, calls } = makeFetch(deviceFlowHandler());
        const { service } = makeService({ fetchImpl });
        const res = await service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'x-app' });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'not-authenticated');
        assert.equal(calls.length, 0);
        assert.equal(service.getState().phase, 'error');
      }

      const baseHandler = deviceFlowHandler();
      const setup = async (extra = {}) => {
        const uploadCalls = [];
        let override = null;
        const { fetchImpl, calls } = makeFetch((call, idx) => {
          if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
            return baseHandler(call, idx);
          }
          uploadCalls.push(call);
          if (override) {
            const out = override(call);
            if (out) return out;
          }
          if (new URL(call.url).pathname === `/repos/${TEST_LOGIN}/ok-app`) return { status: 404, body: { message: 'Not Found' } };
          if (new URL(call.url).pathname === '/user/repos' && call.method === 'POST') {
            return { status: 201, body: { html_url: `https://github.com/${TEST_LOGIN}/ok-app`, default_branch: 'main', owner: { login: TEST_LOGIN } } };
          }
          if (call.method === 'PUT') return { status: 201, body: {} };
          return { status: 500, body: { message: 'unexpected' } };
        });
        const ctx = makeService({ fetchImpl, ...extra });
        await authenticate(ctx.service, ctx.clock);
        return { ...ctx, calls, uploadCalls, setOverride: (fn) => { override = fn; } };
      };

      // 1. force: true → force-not-allowed, zero upload fetch calls.
      {
        const ctx = await setup();
        const before = ctx.calls.length;
        const res = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app', force: true });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'force-not-allowed');
        assert.equal(res.message, '강제 push는 허용되지 않습니다.');
        assert.equal(ctx.calls.length, before, 'force request must not call GitHub');
        assert.equal(ctx.service.getState().phase, 'error');
        assert.equal(ctx.service.getState().error.code, 'force-not-allowed');
      }

      // 2. Unknown extra key → invalid-request.
      {
        const ctx = await setup();
        const res = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app', extra: 1 });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'invalid-request');
      }

      // 3. Invalid repo names → invalid-repo-name, zero calls.
      {
        const ctx = await setup();
        const before = ctx.calls.length;
        for (const badName of ['', '   ', '..', 'a..b', 'foo.git', '한글저장소', '-bad', 'bad-', 'a'.repeat(101), 'has space', 'a/b']) {
          const res = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: badName });
          assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(badName)}`);
          assert.equal(res.code, 'invalid-repo-name');
        }
        assert.equal(ctx.calls.length, before);
      }

      // 4. Path-escape archive → unsafe-path, zero GitHub calls (validated before any write).
      {
        const ctx = await setup();
        const before = ctx.calls.length;
        const res = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: badZipPath, repoName: 'ok-app' });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'unsafe-path');
        assert.equal(ctx.calls.length, before, 'unsafe archive must abort before any GitHub request');
        assert.equal(ctx.service.getState().phase, 'error');
        assert.equal(ctx.service.getState().error.code, 'unsafe-path');
      }

      // 5. Source path policy rejection → invalid-source, zero calls.
      {
        const ctx = await setup({ isAllowedSourcePath: () => false });
        const before = ctx.calls.length;
        const res = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app' });
        assert.equal(res.ok, false);
        assert.equal(res.code, 'invalid-source');
        assert.equal(ctx.calls.length, before);
      }

      // 6. HTTP mappings through mock responses.
      for (const scenario of [
        { status: 401, body: { message: 'Bad credentials' }, expect: 'unauthorized' },
        { status: 403, body: { message: 'Forbidden' }, expect: 'forbidden' },
        { status: 403, body: { message: 'rate limited' }, headers: { 'x-ratelimit-remaining': '0' }, expect: 'rate-limit' },
        { status: 429, body: { message: 'slow down' }, expect: 'rate-limit' },
        { status: 422, body: { message: 'Validation Failed' }, expect: 'conflict' },
        { status: 500, body: { message: 'oops' }, expect: 'network' },
      ]) {
        const ctx = await setup();
        ctx.setOverride((call) => {
          if (new URL(call.url).pathname === `/repos/${TEST_LOGIN}/ok-app`) {
            return { status: scenario.status, body: scenario.body, headers: scenario.headers || {} };
          }
          return null;
        });
        const res = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app' });
        assert.equal(res.ok, false);
        assert.equal(res.code, scenario.expect, `status ${scenario.status} → ${scenario.expect}`);
        assert.equal(res.message, githubUploadErrorMessage(scenario.expect));
        for (const line of ctx.logs) assert.equal(line.includes(TEST_TOKEN), false);
        if (scenario.status === 401) {
          assert.equal(ctx.service.getState().authenticated, false, '401 must invalidate the stored token');
          const again = await ctx.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app' });
          assert.equal(again.code, 'not-authenticated');
        }
      }

      // 7. Concurrent upload → busy.
      {
        let release;
        const gate = new Promise((resolve) => {
          release = resolve;
        });
        let held = false;
        const slowFetch = makeFetch(async (call, idx) => {
          if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
            return baseHandler(call, idx);
          }
          if (new URL(call.url).pathname === `/repos/${TEST_LOGIN}/ok-app`) {
            if (!held) {
              held = true;
              await gate;
            }
            return { status: 404, body: { message: 'Not Found' } };
          }
          if (new URL(call.url).pathname === '/user/repos') {
            return { status: 201, body: { html_url: `https://github.com/${TEST_LOGIN}/ok-app`, default_branch: 'main', owner: { login: TEST_LOGIN } } };
          }
          if (call.method === 'PUT') return { status: 201, body: {} };
          return { status: 500, body: {} };
        });
        const svc = makeService({ fetchImpl: slowFetch.fetchImpl });
        await authenticate(svc.service, svc.clock);
        const first = svc.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app' });
        await flushAsync();
        assert.equal(svc.service.getState().phase, 'uploading');
        const second = await svc.service.upload({ sourceKind: 'bdm', sourcePath: bdmPath, repoName: 'ok-app' });
        assert.equal(second.ok, false);
        assert.equal(second.code, 'busy');
        release();
        const firstRes = await first;
        assert.equal(firstRes.ok, true);
        assert.equal(svc.service.getState().phase, 'done');
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('CDK-R96-01j: registerGitHubUploadIpc registers exactly 6 invokes, authorizes the sender FIRST, and rejects forged senders without touching state', async () => {
    const { fetchImpl, calls } = makeFetch(deviceFlowHandler());
    const { service, clock } = makeService({ fetchImpl });
    const ipc = makeMockIpcMain();
    const guard = makeMainGuard();
    registerGitHubUploadIpc({ ipcMain: ipc, service, authorize: guard.authorize });

    assert.deepEqual([...ipc.handlers.keys()].sort(), [
      'github:cancelDeviceFlow',
      'github:getState',
      'github:logout',
      'github:openVerification',
      'github:startDeviceFlow',
      'github:upload',
    ]);
    assert.equal(ipc.handlers.has('github:state'), false, 'github:state is push-only (main → renderer)');

    // Forged senders: wrong webContents, sub-frame, missing senderFrame, external origin, outside file.
    const outsideFrameUrl = pathToFileURL(path.join(os.tmpdir(), 'evil-index.html')).href;
    const otherMainFrame = { url: DIST_INDEX_URL };
    const evilFrame = { url: 'https://evil.com/index.html' };
    evilFrame.mainFrame = evilFrame;
    const outsideFrame = { url: outsideFrameUrl };
    outsideFrame.mainFrame = outsideFrame;
    const forgedCases = [
      { sender: { id: 'other-wc', mainFrame: otherMainFrame }, senderFrame: otherMainFrame },
      { sender: guard.mainWC, senderFrame: { url: DIST_INDEX_URL } },
      { sender: guard.mainWC, senderFrame: null },
      { sender: { id: 'evil-wc', mainFrame: evilFrame }, senderFrame: evilFrame },
      { sender: { id: 'outside-wc', mainFrame: outsideFrame }, senderFrame: outsideFrame },
    ];
    for (const event of forgedCases) {
      for (const channel of [
        'github:getState',
        'github:startDeviceFlow',
        'github:cancelDeviceFlow',
        'github:openVerification',
        'github:upload',
        'github:logout',
      ]) {
        await assert.rejects(
          () => Promise.resolve(ipc.invoke(channel, event, { force: true })),
          /허용되지 않은 IPC 호출 출처입니다/,
          `${channel} must reject forged sender`,
        );
      }
    }
    // Origin-only check: the main webContents with a non-app URL is still rejected (isAppUrl).
    const originalUrl = guard.mainFrame.url;
    guard.mainFrame.url = 'https://evil.com/index.html';
    await assert.rejects(
      () => Promise.resolve(ipc.invoke('github:getState', { sender: guard.mainWC, senderFrame: guard.mainFrame })),
      /허용되지 않은 IPC 호출 출처입니다/,
    );
    guard.mainFrame.url = originalUrl;
    // Forged upload with force:true must hit authorization first, never the service validator.
    assert.equal(service.getState().phase, 'idle');
    assert.equal(calls.length, 0);
    assert.equal(service.getState().error, null);

    // Legitimate main-frame sender works for every channel.
    const okEvent = { sender: guard.mainWC, senderFrame: guard.mainFrame };
    const idle = await ipc.invoke('github:getState', okEvent);
    assert.equal(idle.phase, 'idle');
    const started = await ipc.invoke('github:startDeviceFlow', okEvent);
    assert.equal(started.phase, 'awaiting_code');
    assert.equal(started.flow.userCode, TEST_USER_CODE);
    const opened = await ipc.invoke('github:openVerification', okEvent);
    assert.deepEqual(opened, { ok: true });
    const cancelled = await ipc.invoke('github:cancelDeviceFlow', okEvent);
    assert.equal(cancelled.phase, 'cancelled');
    const loggedOut = await ipc.invoke('github:logout', okEvent);
    assert.equal(loggedOut.phase, 'idle');
    assert.equal(loggedOut.authenticated, false);
    const badUpload = await ipc.invoke('github:upload', okEvent, { sourceKind: 'bdm', sourcePath: '/x.web.BDM', repoName: 'x', force: true });
    assert.equal(badUpload.ok, false);
    assert.equal(badUpload.code, 'force-not-allowed');
    await clock.advance(1000);
  });

  it('CDK-R96-01k: preload bridge exposes only the github API (7 calls, string-safe state listener, unsubscribe works)', () => {
    const pre = loadPreloadWithMockElectron();
    assert.equal(pre.exposed.length, 1);
    assert.equal(pre.exposed[0].key, 'codockElectron');
    const api = pre.api;
    assert.equal(typeof api.github, 'object');
    for (const fn of ['onState', 'getState', 'startDeviceFlow', 'cancelDeviceFlow', 'openVerification', 'upload', 'logout']) {
      assert.equal(typeof api.github[fn], 'function', `api.github.${fn} must be exposed`);
    }
    for (const group of ['windowControls', 'preview', 'device', 'workspace', 'export', 'mcp', 'cli']) {
      assert.equal(typeof api[group], 'object', `existing API group ${group} must remain`);
    }

    // onState subscription + unsubscribe.
    const received = [];
    const unsubscribe = api.github.onState((snapshot) => received.push(snapshot));
    assert.equal(typeof unsubscribe, 'function');
    const sample = { phase: 'idle', authenticated: false, login: null, storageMode: 'memory-only', flow: null, upload: null, result: null, error: null, updatedAt: 1 };
    assert.equal(pre.emitToRenderer('github:state', sample), 1);
    assert.deepEqual(received, [sample]);
    unsubscribe();
    assert.equal(pre.emitToRenderer('github:state', sample), 0, 'unsubscribe removes the listener');

    // Non-function callback guarded.
    assert.equal(typeof api.github.onState(null), 'function');
    assert.equal(typeof api.github.onState(undefined), 'function');
    assert.equal(pre.emitToRenderer('github:state', sample), 0);

    // Invokes hit exact channels; upload passes the request object through (null for non-object).
    api.github.getState();
    api.github.startDeviceFlow();
    api.github.cancelDeviceFlow();
    api.github.openVerification();
    api.github.upload({ sourceKind: 'bdm', sourcePath: '/a.web.BDM', repoName: 'my-app' });
    api.github.upload(undefined);
    api.github.logout();
    assert.deepEqual(pre.invokes, [
      ['github:getState'],
      ['github:startDeviceFlow'],
      ['github:cancelDeviceFlow'],
      ['github:openVerification'],
      ['github:upload', { sourceKind: 'bdm', sourcePath: '/a.web.BDM', repoName: 'my-app' }],
      ['github:upload', null],
      ['github:logout'],
    ]);

    // Legacy channels still route through the same bridge.
    api.preview.open({ meta: { id: 'x' } });
    api.windowControls.close();
    api.export.cancel('req-1');
    assert.deepEqual(pre.invokes.slice(7), [
      ['preview:open', { meta: { id: 'x' } }],
      ['window-controls', 'close'],
      ['export:cancel', 'req-1'],
    ]);

    // Round 35 preload guard invariants + channel inventory.
    const preloadSrc = readTextLf('electron/preload.ts');
    assert.equal(preloadSrc.includes("if (typeof cb !== 'function') return () => {};"), true);
    assert.equal(preloadSrc.includes('=> ipcRenderer.removeListener('), false);
    const channels = [...preloadSrc.matchAll(/'(github:[A-Za-z]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(channels)].sort(), [
      'github:cancelDeviceFlow',
      'github:getState',
      'github:logout',
      'github:openVerification',
      'github:startDeviceFlow',
      'github:state',
      'github:upload',
    ]);
  });

  it('CDK-R96-01l: end-to-end in Node — preload bridge + real service + mock ipcMain + renderer re-sanitization (token never crosses IPC)', async () => {
    const tmp = makeTempDir();
    try {
      const bdmPath = path.join(tmp, 'e2e-app.web.BDM');
      await makeBdmZip(bdmPath);

      const baseHandler = deviceFlowHandler();
      const { fetchImpl } = makeFetch((call, idx) => {
        if (call.url.startsWith('https://github.com/login/') || call.url === `${GITHUB_API_BASE}/user`) {
          return baseHandler(call, idx);
        }
        const p = new URL(call.url).pathname;
        if (p === `/repos/${TEST_LOGIN}/e2e-app` && call.method === 'GET') return { status: 404, body: { message: 'Not Found' } };
        if (p === '/user/repos' && call.method === 'POST') {
          return { status: 201, body: { html_url: `https://github.com/${TEST_LOGIN}/e2e-app`, default_branch: 'main', owner: { login: TEST_LOGIN } } };
        }
        if (call.method === 'PUT') return { status: 201, body: {} };
        return { status: 500, body: {} };
      });
      const clock = makeClock();
      const pre = loadPreloadWithMockElectron();
      const rendererSnapshots = [];
      pre.api.github.onState((raw) => rendererSnapshots.push(raw));

      const ipc = makeMockIpcMain();
      const guard = makeMainGuard();
      const service = createGitHubUploadService({
        clientId: 'test-client-id-123',
        fetchImpl,
        openExternal: () => Promise.resolve(),
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        sendState: (snapshot) => {
          pre.emitToRenderer('github:state', snapshot);
        },
      });
      registerGitHubUploadIpc({ ipcMain: ipc, service, authorize: guard.authorize });

      // The preload invokes api.github.* → wire them to the mock ipcMain with a valid main-frame event.
      const okEvent = { sender: guard.mainWC, senderFrame: guard.mainFrame };
      pre.api.github.getState(); // recorded in invokes; real path below uses ipc.invoke directly
      const invokeAsRenderer = (channel, ...args) => ipc.invoke(channel, okEvent, ...args);

      const idle = await invokeAsRenderer('github:getState');
      assert.equal(idle.phase, 'idle');

      const started = await invokeAsRenderer('github:startDeviceFlow');
      assert.equal(started.phase, 'awaiting_code');
      assert.equal(rendererSnapshots.length >= 1, true, 'state pushed to renderer over github:state');
      assert.equal(rendererSnapshots[rendererSnapshots.length - 1].flow.userCode, TEST_USER_CODE);

      await clock.advance(5000);
      const authed = await invokeAsRenderer('github:getState');
      assert.equal(authed.phase, 'authenticated');
      assert.equal(authed.login, TEST_LOGIN);
      assert.equal(authed.authenticated, true);

      const uploadRes = await invokeAsRenderer('github:upload', {
        sourceKind: 'bdm',
        sourcePath: bdmPath,
        repoName: 'e2e-app',
        appName: 'E2E 앱',
        appId: 'e2e-app',
        includePagesWorkflow: true,
      });
      assert.equal(uploadRes.ok, true, JSON.stringify(uploadRes));
      assert.equal(uploadRes.result.mode, 'new-repo');
      assert.equal(uploadRes.result.pagesUrl, `https://${TEST_LOGIN}.github.io/e2e-app/`);

      // Every snapshot the renderer received passes the renderer sanitizer and leaks no token.
      assert.ok(rendererSnapshots.length >= 5);
      for (const raw of rendererSnapshots) {
        const clean = sanitizeGitHubSnapshot(raw);
        assert.ok(clean, 'renderer snapshot must sanitize');
        const text = JSON.stringify(raw);
        assert.equal(text.includes(TEST_TOKEN), false, 'token must never cross IPC');
        assert.equal(text.includes(DEVICE_CODE), false, 'device code must never cross IPC');
      }
      assert.equal(rendererSnapshots[rendererSnapshots.length - 1].phase, 'done');

      // Logout pushes an idle snapshot to the renderer and wipes auth.
      const loggedOut = await invokeAsRenderer('github:logout');
      assert.equal(loggedOut.phase, 'idle');
      assert.equal(loggedOut.authenticated, false);
      assert.equal(rendererSnapshots[rendererSnapshots.length - 1].phase, 'idle');

      // Redaction helper strips token patterns anywhere.
      assert.equal(redactGitHubSecrets(`token=${TEST_TOKEN}`, [TEST_TOKEN]), 'token=[REDACTED]');
      assert.equal(redactGitHubSecrets('ghp_ABCDEFGHIJKLMNOPQRSTUVWX'), '[REDACTED]');
      assert.equal(redactGitHubSecrets('github_pat_1234567890abcdefghijklmnop'), '[REDACTED]');
      assert.equal(redactGitHubSecrets('no secret here'), 'no secret here');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * CDK-R96-02 — renderer model / GitHubUploadModal / ExportModal wiring
 * ═══════════════════════════════════════════════════════════════════════════ */

function sampleSnapshot(overrides = {}) {
  return {
    phase: 'authenticated',
    authenticated: true,
    login: TEST_LOGIN,
    storageMode: 'os-keychain',
    flow: null,
    upload: null,
    result: null,
    error: null,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function sampleState(overrides = {}) {
  const base = openGitHubUploadModal(createGitHubUploadModalState(), {
    sourcePath: '/Users/student/CodockExports/my-app/my-app.web.BDM',
    sourceKind: 'bdm',
    appName: '내 앱',
    appId: 'my-app',
    snapshot: sampleSnapshot(),
  });
  return { ...base, ...overrides };
}

describe('CDK-R96-02 — renderer GitHub upload model, modal, ExportModal wiring', () => {
  it('CDK-R96-02a: repo-name / login / user-code / URL validators and default repo derivation', () => {
    // validateRepoName
    assert.deepEqual(validateRepoName('my-app'), { ok: true, name: 'my-app' });
    assert.deepEqual(validateRepoName('  My_App.v2  '), { ok: true, name: 'My_App.v2' });
    assert.deepEqual(validateRepoName('a'), { ok: true, name: 'a' });
    assert.equal(validateRepoName('a'.repeat(100)).ok, true);
    for (const bad of ['', '   ', null, 42, '..', 'a..b', 'foo.git', 'foo.GIT', '한글', '-bad', 'bad-', '.hidden', 'has space', 'a/b', 'a'.repeat(101)]) {
      const res = validateRepoName(bad);
      assert.equal(res.ok, false, `repo name ${JSON.stringify(bad)} must be rejected`);
      assert.equal(typeof res.message, 'string');
      assert.ok(res.message.length > 0);
    }

    // deriveRepoNameFromApp
    assert.equal(deriveRepoNameFromApp('my-app', '내 앱'), 'my-app');
    assert.equal(deriveRepoNameFromApp('My App 1'), 'my-app-1');
    assert.equal(deriveRepoNameFromApp('앱', '내 앱'), 'codock-app');
    assert.equal(deriveRepoNameFromApp('', ''), 'codock-app');
    assert.equal(deriveRepoNameFromApp('App.git'), 'app');
    assert.equal(deriveRepoNameFromApp('a'.repeat(120)).length <= 60, true);
    assert.equal(validateRepoName(deriveRepoNameFromApp('--weird--name--')).ok, true);

    // sanitizeGitHubLogin
    assert.equal(sanitizeGitHubLogin('student-dev'), 'student-dev');
    assert.equal(sanitizeGitHubLogin('a'), 'a');
    assert.equal(sanitizeGitHubLogin('-bad'), null);
    assert.equal(sanitizeGitHubLogin('bad-'), null);
    assert.equal(sanitizeGitHubLogin('a--b'), null);
    assert.equal(sanitizeGitHubLogin('a'.repeat(40)), null);
    assert.equal(sanitizeGitHubLogin('user space'), null);
    assert.equal(sanitizeGitHubLogin(null), null);

    // sanitizeUserCode
    assert.equal(sanitizeUserCode('wdjb-mjht'), 'WDJB-MJHT');
    assert.equal(sanitizeUserCode(' WDJB-MJHT '), 'WDJB-MJHT');
    assert.equal(sanitizeUserCode('ABCD-1234'), 'ABCD-1234');
    assert.equal(sanitizeUserCode('ABCD1234'), null);
    assert.equal(sanitizeUserCode('<script>'), null);
    assert.equal(sanitizeUserCode(null), null);

    // URL validators (https + exact github.com host only)
    assert.equal(sanitizeRepoUrl('https://github.com/student-dev/my-app'), 'https://github.com/student-dev/my-app');
    assert.equal(sanitizeRepoUrl('http://github.com/student-dev/my-app'), null);
    assert.equal(sanitizeRepoUrl('https://github.com.evil.com/student-dev/my-app'), null);
    assert.equal(sanitizeRepoUrl('javascript:alert(1)'), null);
    assert.equal(sanitizePrUrl('https://github.com/student-dev/my-repo/pull/7'), 'https://github.com/student-dev/my-repo/pull/7');
    assert.equal(sanitizePrUrl('https://github.com/student-dev/my-repo/issues/7'), null);
    assert.equal(sanitizePagesUrl('https://student-dev.github.io/my-app/'), 'https://student-dev.github.io/my-app/');
    assert.equal(sanitizePagesUrl('https://student-dev.github.io/my-app'), 'https://student-dev.github.io/my-app');
    assert.equal(sanitizePagesUrl('https://evil.com/my-app/'), null);
    assert.equal(sanitizePagesUrl('https://student-dev.github.io.evil.com/my-app/'), null);
    assert.equal(sanitizeBranchName('codock-upload/my-app-20261228-020000-ab12'), 'codock-upload/my-app-20261228-020000-ab12');
    assert.equal(sanitizeBranchName('a..b'), null);
    assert.equal(sanitizeBranchName('a//b'), null);
    assert.equal(sanitizeBranchName('-bad'), null);
    assert.equal(sanitizeBranchName('has space'), null);
    assert.equal(sanitizeBranchName('x'.repeat(101)), null);

    assert.equal(sanitizeRepoNameInput('my-app'), 'my-app');
    assert.equal(sanitizeRepoNameInput('a\u0001b'), 'ab');
    assert.equal(sanitizeRepoNameInput('a'.repeat(150)).length, 100);
  });

  it('CDK-R96-02b: sanitizeGitHubSnapshot rebuilds whitelisted fields and drops untrusted values', () => {
    const clean = sanitizeGitHubSnapshot({
      ...sampleSnapshot(),
      flow: {
        userCode: 'wdjb-mjht',
        verificationUri: 'https://github.com/login/device',
        expiresIn: 900,
        expiresAt: 1_700_000_900_000,
        interval: 5,
        deviceCode: 'SECRET-DEVICE-CODE',
        token: TEST_TOKEN,
      },
      extraField: 'ignored',
    });
    assert.ok(clean);
    assert.deepEqual(Object.keys(clean).sort(), [
      'authenticated',
      'error',
      'flow',
      'login',
      'phase',
      'result',
      'storageMode',
      'updatedAt',
      'upload',
    ]);
    assert.equal(clean.flow.userCode, 'WDJB-MJHT');
    assert.equal(JSON.stringify(clean).includes('SECRET-DEVICE-CODE'), false);
    assert.equal(JSON.stringify(clean).includes(TEST_TOKEN), false);
    assert.equal('extraField' in clean, false);

    // Bad envelopes → null.
    assert.equal(sanitizeGitHubSnapshot(null), null);
    assert.equal(sanitizeGitHubSnapshot('x'), null);
    assert.equal(sanitizeGitHubSnapshot([]), null);
    assert.equal(sanitizeGitHubSnapshot({ phase: 'nope' }), null);

    // Unauthenticated strips login; unknown storage mode fails closed to memory-only.
    const anon = sanitizeGitHubSnapshot(sampleSnapshot({ authenticated: false, storageMode: 'plaintext-file' }));
    assert.equal(anon.authenticated, false);
    assert.equal(anon.login, null);
    assert.equal(anon.storageMode, 'memory-only');

    // Flow with a non-whitelisted verification URI is dropped entirely.
    const badFlow = sanitizeGitHubSnapshot(
      sampleSnapshot({
        phase: 'polling',
        flow: {
          userCode: 'WDJB-MJHT',
          verificationUri: 'https://evil.example.com/device',
          expiresIn: 900,
          expiresAt: 1_700_000_900_000,
          interval: 5,
        },
      }),
    );
    assert.equal(badFlow.flow, null);

    // Flow clamps timeout values.
    const clampedFlow = sanitizeGitHubSnapshot(
      sampleSnapshot({
        phase: 'polling',
        flow: {
          userCode: 'WDJB-MJHT',
          verificationUri: 'https://github.com/login/device',
          expiresIn: 999999,
          expiresAt: 9999999999999,
          interval: 9999,
        },
      }),
      1_700_000_000_000,
    );
    assert.equal(clampedFlow.flow.expiresIn, 3600);
    assert.equal(clampedFlow.flow.interval, 120);
    assert.ok(clampedFlow.flow.expiresAt <= 1_700_000_000_000 + 3600 * 1000);

    // Result: invalid URLs are dropped; valid URLs kept; unknown mode rejected.
    const goodResult = sanitizeGitHubSnapshot(
      sampleSnapshot({
        phase: 'done',
        result: {
          ok: true,
          mode: 'branch-pr',
          repoUrl: 'https://github.com/student-dev/my-repo',
          branch: 'codock-upload/x-1',
          prUrl: 'https://github.com/student-dev/my-repo/pull/12',
          pagesUrl: 'https://student-dev.github.io/my-repo/',
          files: 6,
          includePagesWorkflow: true,
        },
      }),
    );
    assert.equal(goodResult.result.mode, 'branch-pr');
    assert.equal(goodResult.result.prUrl, 'https://github.com/student-dev/my-repo/pull/12');
    assert.equal(goodResult.result.pagesUrl, 'https://student-dev.github.io/my-repo/');
    assert.equal(goodResult.result.files, 6);

    const badResult = sanitizeGitHubSnapshot(
      sampleSnapshot({
        phase: 'done',
        result: {
          ok: true,
          mode: 'new-repo',
          repoUrl: 'https://evil.com/student-dev/my-repo',
          branch: 'main',
          prUrl: 'javascript:alert(1)',
          pagesUrl: 'https://evil.com/x/',
          files: 1,
          includePagesWorkflow: false,
        },
      }),
    );
    assert.equal(badResult.result, null);

    // Error: raw message never echoed — fixed Korean text chosen from code.
    const rawErr = sanitizeGitHubSnapshot(
      sampleSnapshot({
        phase: 'error',
        error: { code: 'network', message: 'SECRET_RAW_REASON gho_TOKEN' },
      }),
    );
    assert.equal(rawErr.error.code, 'network');
    assert.equal(rawErr.error.message, GITHUB_UPLOAD_ERROR_MESSAGES.network);
    assert.equal(rawErr.error.message.includes('SECRET_RAW_REASON'), false);
    // Underscore codes (expired_token / access_denied) survive sanitization and map to Korean copy.
    const expiredErr = sanitizeGitHubSnapshot(sampleSnapshot({ phase: 'error', error: { code: 'expired_token', message: 'RAW' } }));
    assert.equal(expiredErr.error.code, 'expired_token');
    assert.ok(expiredErr.error.message.includes('만료'));
    const deniedErr = sanitizeGitHubSnapshot(sampleSnapshot({ phase: 'error', error: { code: 'access_denied' } }));
    assert.equal(deniedErr.error.code, 'access_denied');
    assert.ok(deniedErr.error.message.includes('승인을 취소'));
    for (const weird of ['__proto__', 'toString', 'constructor', 'SECRET_RAW', 'A B C', 123, null]) {
      const s = sanitizeGitHubSnapshot(sampleSnapshot({ phase: 'error', error: { code: weird } }));
      assert.equal(s.error.code, 'unknown');
      assert.equal(s.error.message, GITHUB_UPLOAD_ERROR_MESSAGES.unknown);
    }

    // Upload progress clamps done to total.
    const prog = sanitizeGitHubSnapshot(
      sampleSnapshot({ phase: 'uploading', upload: { repoName: 'my-app', total: 6, done: 99, currentPath: 'index.html' } }),
    );
    assert.equal(prog.upload.done, 6);
    assert.equal(prog.upload.currentPath, 'index.html');
  });

  it('CDK-R96-02c: Korean error copy table covers every code and never leaks raw keys', () => {
    const requiredCodes = [
      'config',
      'network',
      'invalid-response',
      'expired_token',
      'access_denied',
      'unauthorized',
      'forbidden',
      'rate-limit',
      'not-found',
      'conflict',
      'invalid-request',
      'force-not-allowed',
      'invalid-repo-name',
      'invalid-source',
      'unsafe-path',
      'source-too-large',
      'unsupported-zip',
      'not-authenticated',
      'busy',
      'cancelled',
      'open-failed',
      'bridge-unavailable',
      'unknown',
    ];
    for (const code of requiredCodes) {
      const msg = githubUploadErrorMessage(code);
      assert.ok(msg && msg.length > 5, `missing message for ${code}`);
      const stripped = msg.replace(/GitHub|Codock|client_id|public_repo|push|https:\/\/github\.com\/login\/device/g, '');
      assert.equal(/[A-Za-z]{4,}/.test(stripped), false, `${code} must be Korean copy: ${msg}`);
      assert.equal(msg.includes('__proto__'), false);
    }
    assert.ok(githubUploadErrorMessage('expired_token').includes('만료'));
    assert.ok(githubUploadErrorMessage('access_denied').includes('취소'));
    assert.ok(githubUploadErrorMessage('force-not-allowed').includes('강제 push'));
    assert.ok(githubUploadErrorMessage('unsafe-path').includes('안전하지 않은'));
    for (const weird of ['__proto__', 'toString', 'valueOf', 'constructor', 123, null, undefined, 'NOPE']) {
      assert.equal(githubUploadErrorMessage(weird), GITHUB_UPLOAD_ERROR_MESSAGES.unknown);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(GITHUB_UPLOAD_ERROR_MESSAGES, '__proto__'), false);
  });

  it('CDK-R96-02d: modal state machine — open/config, repo-name validation, snapshot apply, copy flag, submit gating, request build', () => {
    const idle = createGitHubUploadModalState();
    assert.equal(idle.open, false);
    assert.equal(idle.snapshot.phase, 'idle');
    assert.equal(canStartGitHubLogin(idle), true);
    assert.equal(canSubmitGitHubUpload(idle), false);
    assert.equal(buildGitHubUploadRequest(idle), null);

    const opened = openGitHubUploadModal(idle, {
      sourcePath: '/export/my-app.web.BDM',
      sourceKind: 'bdm',
      appName: '내 앱',
      appId: 'my-app',
    });
    assert.equal(opened.open, true);
    assert.equal(opened.repoName, 'my-app', 'repo name defaults from the app id');
    assert.equal(opened.repoNameError, null);
    assert.equal(opened.includePagesWorkflow, true);
    assert.equal(opened.sourcePath, '/export/my-app.web.BDM');
    assert.equal(canSubmitGitHubUpload(opened), false, 'not authenticated yet');
    assert.equal(canStartGitHubLogin(opened), true);

    // Live repo-name edits + validation errors.
    const bad = setGitHubRepoName(opened, '..');
    assert.equal(bad.repoName, '..');
    assert.ok(bad.repoNameError && bad.repoNameError.includes('..'));
    assert.equal(buildGitHubUploadRequest({ ...bad, snapshot: sampleSnapshot() }), null);
    const good = setGitHubRepoName(bad, 'my-new-app');
    assert.equal(good.repoNameError, null);

    // Toggle pages workflow.
    const toggled = toggleGitHubPagesWorkflow(good);
    assert.equal(toggled.includePagesWorkflow, false);
    assert.equal(toggleGitHubPagesWorkflow(toggled).includePagesWorkflow, true);

    // Snapshot application sanitizes untrusted input and ignores unusable payloads.
    assert.equal(applyGitHubSnapshot(good, null) === good, true);
    const withSnap = applyGitHubSnapshot(good, sampleSnapshot({ phase: 'authenticated' }));
    assert.equal(withSnap.snapshot.phase, 'authenticated');
    assert.equal(withSnap.snapshot.authenticated, true);
    assert.equal(canSubmitGitHubUpload(withSnap), true);

    // Request object matches the wire contract and NEVER carries force.
    const request = buildGitHubUploadRequest(withSnap);
    assert.deepEqual(request, {
      sourceKind: 'bdm',
      sourcePath: '/export/my-app.web.BDM',
      repoName: 'my-new-app',
      appName: '내 앱',
      appId: 'my-app',
      includePagesWorkflow: true,
    });
    assert.equal('force' in request, false);
    const noPagesReq = buildGitHubUploadRequest({ ...withSnap, includePagesWorkflow: false });
    assert.equal(noPagesReq.includePagesWorkflow, false);

    // Gating while busy phases are active.
    for (const phase of ['awaiting_code', 'polling', 'uploading']) {
      const busy = applyGitHubSnapshot(withSnap, sampleSnapshot({ phase, flow: phase === 'uploading' ? null : { userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900, expiresAt: Date.now() + 900000, interval: 5 } }));
      assert.equal(canStartGitHubLogin(busy), false);
      assert.equal(canSubmitGitHubUpload(busy), false);
      assert.equal(canCloseGitHubUpload(busy), phase !== 'uploading');
      assert.equal(buildGitHubUploadRequest(busy), null);
    }

    // Missing source path blocks upload.
    const noSource = openGitHubUploadModal(idle, { sourcePath: '', sourceKind: 'bdm', appName: 'x', appId: 'x', snapshot: sampleSnapshot() });
    assert.equal(canSubmitGitHubUpload(noSource), false);

    // Copied flag round-trip + clear; invalid codes ignored.
    const copied = markGitHubCodeCopied(withSnap, 'wdjb-mjht');
    assert.equal(copied.copied, true);
    assert.equal(copied.copiedCode, 'WDJB-MJHT');
    assert.equal(markGitHubCodeCopied(copied, null).copied, false);
    assert.equal(markGitHubCodeCopied(copied, 'not-a-code').copied, true);
    assert.equal(markGitHubCodeCopied(copied, 'not-a-code').copiedCode, 'WDJB-MJHT');

    // Local error set/clear; blank falls back to the unknown message.
    const withErr = setGitHubLocalError(withSnap, '직접 오류');
    assert.equal(withErr.localError, '직접 오류');
    assert.equal(setGitHubLocalError(withErr, '  ').localError, GITHUB_UPLOAD_ERROR_MESSAGES.unknown);
    assert.equal(setGitHubLocalError(withErr, null).localError, null);
    // Applying a fresh snapshot clears the previous local bridge error.
    assert.equal(applyGitHubSnapshot(withErr, sampleSnapshot({ phase: 'authenticated', updatedAt: 5 })).localError, null);

    // Close resets transient flags.
    const closed = closeGitHubUploadModal(copied);
    assert.equal(closed.open, false);
    assert.equal(closed.copied, false);
    assert.equal(closed.copiedCode, null);

    // Preview URL + formatting helpers.
    assert.equal(githubRepoPreviewUrl('student-dev', 'my-app'), 'https://student-dev.github.io/my-app/');
    assert.equal(githubRepoPreviewUrl(null, '..'), 'https://내아이디.github.io/내-저장소/');
    assert.equal(formatGitHubDuration(3000), '3초');
    assert.equal(formatGitHubDuration(65000), '1분 5초');
    assert.equal(formatGitHubDuration(60000), '1분');
    assert.equal(formatGitHubDuration(0), '0초');
    assert.equal(githubFlowRemainingMs(1000, 500), 500);
    assert.equal(githubFlowRemainingMs(1000, 1500), 0);
    assert.equal(githubPhaseLabelKo('polling'), 'GitHub 승인 기다리는 중');
    assert.equal(githubPhaseLabelKo('unknown'), 'GitHub 로그인 대기');
    assert.equal(isGitHubFlowPhase('awaiting_code'), true);
    assert.equal(isGitHubFlowPhase('polling'), true);
    assert.equal(isGitHubFlowPhase('uploading'), false);
  });

  it('CDK-R96-02e: GitHubUploadModal.tsx — dialog a11y, one-click code copy, Korean safe copy, no unsafe sinks', () => {
    const src = readTextLf('src/components/GitHubUploadModal.tsx');
    assert.ok(src.includes('role="dialog"'));
    assert.ok(src.includes('aria-modal="true"'));
    assert.ok(src.includes('aria-labelledby="github-upload-title"'));
    assert.ok(src.includes('aria-describedby="github-upload-desc"'));
    assert.ok(src.includes('id="github-upload-title"'));
    assert.ok(src.includes('id="github-upload-desc"'));
    assert.ok(src.includes('tabIndex={-1}'));

    // shared a11y hooks: Tab trap + Escape close + focus restore, backdrop dismiss guard.
    assert.ok(src.includes('useModalA11y(dialogRef, handleClose, dialogOpen)'));
    assert.ok(src.includes('useBackdropDismiss(handleClose, dialogOpen && !uploading && canCloseGitHubUpload(state))'));

    // bridge usage: only window.codockElectron.github.{onState,getState,startDeviceFlow,cancelDeviceFlow,openVerification,upload,logout}
    assert.ok(src.includes('window.codockElectron?.github'));
    assert.ok(src.includes('bridge.onState('));
    assert.ok(src.includes('bridge.getState()'));
    assert.ok(src.includes('bridge.startDeviceFlow()'));
    assert.ok(src.includes('bridge.cancelDeviceFlow()'));
    assert.ok(src.includes('bridge.openVerification()'));
    assert.ok(src.includes('bridge.upload(request)'));
    assert.ok(src.includes('bridge.logout()'));
    assert.ok(src.includes('applyGitHubSnapshot(prev, raw)'), 'renderer re-sanitizes IPC payloads through the shared model');
    assert.ok(src.includes('buildGitHubUploadRequest(current)'));
    assert.ok(src.includes('githubUploadErrorMessage('));

    // Korean copy + status semantics.
    for (const text of [
      'GitHub로 바로 올리기',
      'GitHub로 로그인',
      '코드 복사',
      '복사됨',
      'GitHub 열기',
      'GitHub에 올리기',
      '올리는 중…',
      '남은 시간',
      '시간 초과',
      '취소',
      '닫기',
      'GitHub 업로드 창 닫기',
      '강제 push 없음',
      '인증 코드 복사',
      'OS 키체인에 암호화 보관',
      '이번 세션에만 보관 (메모리)',
    ]) {
      assert.ok(src.includes(text), `missing Korean copy: ${text}`);
    }
    assert.ok(src.includes('role="alert"'));
    assert.ok(src.includes('role="timer"'));
    assert.ok(src.includes('role="progressbar"'));
    assert.ok(src.includes('role="status"'));
    assert.ok(src.includes('aria-busy={submitting}'));
    assert.ok(src.includes('aria-label="인증 코드 복사"'));
    assert.ok(src.includes('aria-label="GitHub 업로드 창 닫기"'));
    assert.ok(src.includes('aria-valuenow={progress.done}'));

    // defensive rendering: closed/disabled while uploading, external links noopener.
    assert.ok(src.includes('disabled={!closeAllowed}'));
    assert.ok(src.includes('disabled={!uploadAllowed}'));
    assert.ok(src.includes('disabled={!loginAllowed}'));
    assert.ok(src.includes('disabled={submitting}'));
    assert.ok(src.includes('target="_blank"'));
    assert.ok(src.includes('rel="noopener noreferrer"'));
    assert.ok(src.includes('navigator.clipboard'));

    // no unsafe sinks / no direct ipcRenderer access in the renderer.
    assert.equal(/dangerouslySetInnerHTML/.test(src), false);
    assert.equal(/\beval\s*\(/.test(src), false);
    assert.equal(/new Function\s*\(/.test(src), false);
    assert.equal(/\.innerHTML\b/.test(src), false);
    assert.equal(/document\.write\s*\(/.test(src), false);
    assert.equal(/ipcRenderer/.test(src), false);
    assert.equal(/\brequire\s*\(/.test(src), false);

    // shared model is dependency-free (compiled for both main and renderer).
    const modelSrc = readTextLf('src/components/githubUploadModel.ts');
    assert.equal(/^\s*import\s/m.test(modelSrc), false, 'githubUploadModel.ts must not import anything');
    assert.equal(/from ['"]electron['"]/.test(modelSrc), false);
    assert.equal(/from ['"]node:/.test(modelSrc), false);
  });

  it('CDK-R96-02f: ExportModal mounts GitHubUploadModal, types expose the bridge, studio.css + tsconfig include the model', () => {
    const exportSrc = readTextLf('src/panels/ExportModal.tsx');
    assert.ok(exportSrc.includes("import { GitHubUploadModal } from '../components/GitHubUploadModal';"));
    assert.ok(exportSrc.includes('data-testid="codock-export-github-card"'));
    assert.ok(exportSrc.includes('data-testid="codock-export-github-btn"'));
    assert.ok(exportSrc.includes('const openGitHubUpload = async () => {'));
    assert.ok(exportSrc.includes('window.codockElectron?.github'));
    assert.ok(exportSrc.includes('window.codockElectron.export.webBdm('));
    assert.ok(exportSrc.includes('setGithubSourcePath(safeRes.outputPath)'));
    assert.ok(exportSrc.includes('openPendingGitHubModal(safeRes.outputPath)'));
    assert.match(exportSrc, /<GitHubUploadModal\s+open=\{githubModal\.open\}\s+sourcePath=\{githubModal\.sourcePath\}\s+sourceKind="bdm"\s+appName=\{project\.meta\.name\}\s+appId=\{project\.meta\.id\}/);
    assert.ok(exportSrc.includes('GitHub로 바로 올리기'));
    assert.ok(exportSrc.includes('GitHub로 올리기'));

    const typesSrc = readTextLf('src/types/project.ts');
    assert.match(typesSrc, /export interface CodockGitHubUploadAPI \{[\s\S]*?onState\(cb: \(snapshot: GitHubUploadSnapshot\) => void\): \(\) => void;[\s\S]*?getState\(\): Promise<GitHubUploadSnapshot>;[\s\S]*?startDeviceFlow\(\): Promise<GitHubUploadSnapshot>;[\s\S]*?cancelDeviceFlow\(\): Promise<GitHubUploadSnapshot>;[\s\S]*?openVerification\(\): Promise<GitHubOpenVerificationResponse>;[\s\S]*?upload\(request: GitHubUploadRequest\): Promise<GitHubUploadResponse>;[\s\S]*?logout\(\): Promise<GitHubUploadSnapshot>;[\s\S]*?\}/);
    assert.ok(typesSrc.includes('github?: CodockGitHubUploadAPI;'));

    const css = readTextLf('src/styles/studio.css');
    for (const cls of [
      '.github-upload-backdrop',
      '.github-upload-modal',
      '.github-upload-header',
      '.github-upload-icon',
      '.github-upload-code',
      '.github-upload-copy',
      '.github-upload-steps',
      '.github-upload-countdown',
      '.github-upload-input',
      '.github-upload-error',
      '.github-upload-progress-track',
      '.github-upload-progress-bar',
      '.github-upload-result',
      '.github-upload-footer',
      '.github-upload-actions',
      '.github-upload-spin',
    ]) {
      assert.ok(css.includes(cls), `studio.css missing ${cls}`);
    }
    const mediaBlocks = [...css.matchAll(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
    assert.ok(mediaBlocks.some((block) => block.includes('.github-upload-modal') && block.includes('.github-upload-footer') && block.includes('.github-upload-actions .btn')), 'responsive mobile block for GitHub modal');

    const electronTsconfig = JSON.parse(readTextLf('tsconfig.electron.json'));
    assert.ok(electronTsconfig.include.includes('src/components/githubUploadModel.ts'));
  });

  it('CDK-R96-02g: modified sources are LF-clean, keep no secrets/emails, and expose the documented constants', () => {
    const modified = [
      'electron/githubUpload.ts',
      'electron/main.ts',
      'electron/preload.ts',
      'src/components/githubUploadModel.ts',
      'src/components/GitHubUploadModal.tsx',
      'src/panels/ExportModal.tsx',
      'src/types/project.ts',
      'src/styles/studio.css',
      'tsconfig.electron.json',
      'tests/codock-round96-github-upload.test.mjs',
    ];
    for (const rel of modified) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(LF(raw).includes('\r'), false, `${rel} must normalize to clean LF`);
      assert.equal(/[\u2028\u2029]/.test(raw), false, `${rel} must not contain JS line separators`);
    }
    for (const rel of [
      'electron/githubUpload.ts',
      'src/components/githubUploadModel.ts',
      'src/components/GitHubUploadModal.tsx',
    ]) {
      const text = readTextLf(rel);
      assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text), false, `${rel} must not contain email addresses`);
      assert.equal(/ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/.test(text), false, `${rel} must not contain tokens`);
    }
    assert.deepEqual([...GITHUB_UPLOAD_PHASES], [
      'idle',
      'awaiting_code',
      'polling',
      'authenticated',
      'uploading',
      'done',
      'error',
      'cancelled',
    ]);
    assert.equal(GITHUB_VERIFICATION_URI, 'https://github.com/login/device');
    assert.equal(GITHUB_OAUTH_SCOPE, 'public_repo');
    assert.equal(GITHUB_TOKEN_FILE_NAME, 'github-upload-auth.bin');
    assert.equal(GITHUB_UPLOAD_IPC_CHANNELS.state, 'github:state');
    // Service source must never send a force flag or a client secret.
    const serviceSrc = readTextLf('electron/githubUpload.ts');
    assert.equal(/client_secret/.test(serviceSrc), false);
    const forceKeyLines = serviceSrc.split('\n').filter((line) => /['"]?force['"]?\s*:/.test(line));
    assert.equal(forceKeyLines.length, 1, `only fs.rmSync may use force: true — found: ${JSON.stringify(forceKeyLines)}`);
    assert.ok(forceKeyLines[0].includes('fs.rmSync'), 'the sole force: option must be fs.rmSync cleanup');
    assert.equal(/--force/.test(serviceSrc), false);
    assert.equal(new GitHubUploadError('unsafe-path').code, 'unsafe-path');
  });
});

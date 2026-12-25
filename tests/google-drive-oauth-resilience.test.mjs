import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const driveSyncSrc = fs.readFileSync(path.resolve('src/utils/googleDriveSync.ts'), 'utf8');

function loadDriveSyncModule(mockGlobals) {
  const transpiled = ts.transpileModule(driveSyncSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function(
    'exports',
    'require',
    'module',
    'window',
    'document',
    'fetch',
    transpiled
  );
  fn(
    mod.exports,
    () => {
      throw new Error('unexpected require');
    },
    mod,
    mockGlobals.window,
    mockGlobals.document,
    mockGlobals.fetch
  );
  return mod.exports;
}

test('consumeOAuthRedirectCallback succeeds even when history.replaceState throws SecurityError', async () => {
  const store = new Map();
  const sessionStore = new Map([
    ['codock_google_oauth_state', JSON.stringify({ state: 'valid_state_abc', createdAt: Date.now() })],
  ]);
  const mockWindow = {
    location: {
      href: 'https://edit.codock.753210.xyz/?accessToken=tok_abc&email=teacher@example.com&state=valid_state_abc&keep=1',
      origin: 'https://edit.codock.753210.xyz',
      pathname: '/',
    },
    history: {
      replaceState() {
        throw new Error('SecurityError: restricted frame');
      },
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  const mod = loadDriveSyncModule({
    window: mockWindow,
    document: { title: 'Codock' },
    fetch: async () => {
      throw new Error('should not fetch userinfo when email provided');
    },
  });

  const session = await mod.consumeOAuthRedirectCallback();
  assert.ok(session);
  assert.equal(session.accessToken, 'tok_abc');
  assert.equal(session.email, 'teacher@example.com');
  assert.equal(store.get('codock_google_access_token'), 'tok_abc');
});

test('fetchGoogleUserEmail uses AbortController timeout and clears timer in finally', () => {
  assert.match(
    driveSyncSrc,
    /const OAUTH_USERINFO_TIMEOUT_MS = 8_000;/,
    'fetchGoogleUserEmail should define an explicit timeout constant'
  );
  assert.match(
    driveSyncSrc,
    /async function fetchGoogleUserEmail[\s\S]*?new AbortController\(\)[\s\S]*?signal:\s*controller\.signal[\s\S]*?finally\s*\{\s*globalThis\.clearTimeout\(timer\);/,
    'fetchGoogleUserEmail should pass AbortSignal and always clear timeout in finally'
  );
});

test('startGoogleOAuthLogin guards onMessage with early settled check against duplicate messages', () => {
  assert.match(
    driveSyncSrc,
    /const onMessage = async \(event: MessageEvent\) => \{\s*if \(settled\) return;/,
    'onMessage should bail out immediately if OAuth flow is already settled'
  );
});

test('consumeOAuthRedirectCallback parses expires_in and loadGoogleAuth auto-clears expired tokens', async () => {
  const store = new Map();
  const sessionStore = new Map([
    ['codock_google_oauth_state', JSON.stringify({ state: 'valid_state_exp', createdAt: Date.now() })],
  ]);
  const mockWindow = {
    location: {
      href: 'https://edit.codock.753210.xyz/?accessToken=%20tok_exp%20&email=user@example.com&expires_in=3600&state=valid_state_exp',
      origin: 'https://edit.codock.753210.xyz',
      pathname: '/',
    },
    history: {
      replaceState() {},
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  const mod = loadDriveSyncModule({
    window: mockWindow,
    document: { title: 'Codock' },
    fetch: async () => {
      throw new Error('unexpected fetch');
    },
  });

  const session = await mod.consumeOAuthRedirectCallback();
  assert.ok(session);
  assert.equal(session.accessToken, 'tok_exp');
  assert.equal(typeof session.expiresAt, 'number');
  assert.equal(mod.isGoogleAuthExpired(session), false);

  // Force expiration in storage and verify loadGoogleAuth clears it and returns null
  store.set(
    'codock_google_auth',
    JSON.stringify({ accessToken: 'tok_old', email: 'user@example.com', savedAt: 1000, expiresAt: Date.now() - 5000 })
  );
  store.set('codock_google_access_token', 'tok_old');
  assert.equal(mod.loadGoogleAuth(), null);
  assert.equal(store.has('codock_google_auth'), false);
  assert.equal(store.has('codock_google_access_token'), false);
});

test('isAllowedOAuthOrigin requires HTTPS for external 753210.xyz origins and rejects spoofed hosts', () => {
  const mod = loadDriveSyncModule({
    window: { location: { origin: 'https://edit.codock.753210.xyz' } },
    document: { title: 'Codock' },
    fetch: async () => {
      throw new Error('unexpected fetch');
    },
  });
  assert.equal(mod.isAllowedOAuthOrigin('https://login.bodock.753210.xyz'), true);
  assert.equal(mod.isAllowedOAuthOrigin('https://edit.codock.753210.xyz'), true);
  assert.equal(mod.isAllowedOAuthOrigin('http://login.bodock.753210.xyz'), false);
  assert.equal(mod.isAllowedOAuthOrigin('https://evil-753210.xyz'), false);
  assert.equal(mod.isAllowedOAuthOrigin('https://753210.xyz.evil.com'), false);
  assert.equal(mod.isAllowedOAuthOrigin('https://other.753210.xyz'), false);
});

test('startGoogleOAuthLogin ignores postMessage from foreign event.source and parses expires_in from popup', async () => {
  const store = new Map();
  const sessionStore = new Map();
  let openedUrl = '';
  let messageHandler = null;
  const popup = { closed: false, close() { this.closed = true; } };
  const foreignWindow = {};
  const mockWindow = {
    location: { origin: 'https://edit.codock.753210.xyz', pathname: '/' },
    open: (url) => {
      openedUrl = String(url);
      return popup;
    },
    addEventListener: (ev, fn) => {
      if (ev === 'message') messageHandler = fn;
    },
    removeEventListener: (ev, fn) => {
      if (ev === 'message' && messageHandler === fn) messageHandler = null;
    },
    setInterval: () => 1,
    clearInterval: () => {},
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  const mod = loadDriveSyncModule({
    window: mockWindow,
    document: { title: 'Codock' },
    fetch: async () => {
      throw new Error('unexpected fetch');
    },
  });

  const promise = mod.startGoogleOAuthLogin();
  assert.ok(messageHandler);

  // Message with missing/null source must be ignored
  await messageHandler({
    origin: 'https://login.bodock.753210.xyz',
    source: null,
    data: { type: 'bodock-oauth-result', accessToken: 'null_source_token', email: 'evil@example.com' },
  });
  assert.equal(store.has('codock_google_auth'), false);

  // Spoofed message from a different window must be ignored
  await messageHandler({
    origin: 'https://login.bodock.753210.xyz',
    source: foreignWindow,
    data: { type: 'bodock-oauth-result', accessToken: 'spoofed_token', email: 'evil@example.com' },
  });
  assert.equal(store.has('codock_google_auth'), false);

  const issuedState = new URL(openedUrl).searchParams.get('state');
  assert.ok(issuedState && issuedState.length === 64);

  // Legitimate message from popup resolves with expiresAt
  await messageHandler({
    origin: 'https://login.bodock.753210.xyz',
    source: popup,
    data: { type: 'bodock-oauth-result', accessToken: 'real_token', email: 'ok@example.com', expires_in: 1800, state: issuedState },
  });
  const session = await promise;
  assert.ok(session);
  assert.equal(session.accessToken, 'real_token');
  assert.equal(session.email, 'ok@example.com');
  assert.equal(typeof session.expiresAt, 'number');
});

test('listDriveProjects rejects blank token immediately and clears stored auth on HTTP 401', async () => {
  const store = new Map([
    ['codock_google_auth', JSON.stringify({ accessToken: 'stale', email: 'a@b.com', savedAt: Date.now() })],
    ['codock_google_access_token', 'stale'],
  ]);
  let fetchCount = 0;
  const mockWindow = {
    location: { origin: 'https://edit.codock.753210.xyz', pathname: '/' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  const mod = loadDriveSyncModule({
    window: mockWindow,
    document: { title: 'Codock' },
    fetch: async () => {
      fetchCount += 1;
      return { status: 401, ok: false, text: async () => 'Unauthorized' };
    },
  });

  await assert.rejects(() => mod.listDriveProjects('   '), /GOOGLE_AUTH_EXPIRED/);
  assert.equal(fetchCount, 0);

  store.set('codock_google_access_token', 'stale');
  await assert.rejects(() => mod.listDriveProjects('stale'), /GOOGLE_AUTH_EXPIRED/);
  assert.equal(fetchCount, 1);
  assert.equal(store.has('codock_google_access_token'), false);
});

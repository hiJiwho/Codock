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
  const mockWindow = {
    location: {
      href: 'https://edit.codock.753210.xyz/?accessToken=tok_abc&email=teacher@example.com&keep=1',
      origin: 'https://edit.codock.753210.xyz',
      pathname: '/',
    },
    history: {
      replaceState() {
        throw new Error('SecurityError: restricted frame');
      },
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createCodockSDK } = require('../dist-electron/sdk/codock-sdk.js');

function withMockWindow(mockWin, fn) {
  const prevWin = globalThis.window;
  globalThis.window = mockWin;
  try {
    return fn();
  } finally {
    if (prevWin === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWin;
    }
  }
}

test('createCodockSDK detects widget mode from URL search and hash query params', () => {
  const fromSearch = withMockWindow(
    { location: { search: '?mode=widget&widget=w_top', hash: '' } },
    () => createCodockSDK(),
  );
  assert.equal(fromSearch.widget.isWidgetMode, true);
  assert.equal(fromSearch.widget.id, 'w_top');

  const fromHash = withMockWindow(
    { location: { search: '', hash: '#/home?bodock_mode=widget&widget=w_hash' } },
    () => createCodockSDK(),
  );
  assert.equal(fromHash.widget.isWidgetMode, true);
  assert.equal(fromHash.widget.id, 'w_hash');

  const normalMode = withMockWindow(
    { location: { search: '?mode=app', hash: '' } },
    () => createCodockSDK(),
  );
  assert.equal(normalMode.widget.isWidgetMode, false);
});

test('net.jsonPick blocks inherited prototype keys and empty paths while reading own properties', () => {
  const sdk = createCodockSDK();
  const sample = { user: { name: 'Kim', score: 0 }, items: ['a', 'b'] };

  assert.equal(sdk.net.jsonPick(sample, 'user.name'), 'Kim');
  assert.equal(sdk.net.jsonPick(sample, 'user.score'), '0');
  assert.equal(sdk.net.jsonPick(JSON.stringify(sample), 'items.1'), 'b');

  // Prototype-chain keys must never leak
  assert.equal(sdk.net.jsonPick(sample, 'toString'), '');
  assert.equal(sdk.net.jsonPick(sample, 'constructor.name'), '');
  assert.equal(sdk.net.jsonPick(sample, '__proto__'), '');
  assert.equal(sdk.net.jsonPick(sample, ''), '');
  assert.equal(sdk.net.jsonPick(sample, '   '), '');
});

test('delay handles non-finite ms safely and sysApi.getModuleUrl normalizes store casing/whitespace', async () => {
  const sdk = createCodockSDK();

  const start = Date.now();
  await sdk.delay(Number.POSITIVE_INFINITY);
  await sdk.delay(Number.NaN);
  await sdk.delay(-50);
  assert.ok(Date.now() - start < 500, 'non-finite or negative delay should resolve immediately');

  assert.equal(sdk.sysApi.getModuleUrl(' STORE '), 'https://store.753210.xyz');
  assert.equal(sdk.sysApi.getModuleUrl('Store'), 'https://store.753210.xyz');
  assert.equal(sdk.sysApi.getModuleUrl(' NEIS '), 'https://neis.sys.mod.bodock.753210.xyz');
});

test('event.emit iterates safely when listener unsubscribes itself during emit', () => {
  const sdk = createCodockSDK();
  const seen = [];
  let unsubFirst = null;
  unsubFirst = sdk.event.on('ping', (p) => {
    seen.push(`first:${p}`);
    unsubFirst?.();
  });
  sdk.event.on('ping', (p) => {
    seen.push(`second:${p}`);
  });

  sdk.event.emit('ping', 1);
  sdk.event.emit('ping', 2);
  assert.deepEqual(seen, ['first:1', 'second:1', 'second:2']);
});

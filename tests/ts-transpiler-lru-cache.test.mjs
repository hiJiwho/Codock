import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  MAX_TRANSPILE_CACHE_ENTRIES,
  clearTranspileCache,
  registerExternalTsTranspiler,
  transpileCodockTsAsync,
} = require('../dist-electron/sdk/ts-transpiler-browser.js');

test('transpileCodockTsAsync caches identical tsCode across repeated calls and clears on transpiler change', async () => {
  let calls = 0;
  try {
    registerExternalTsTranspiler(async (code) => {
      calls += 1;
      return `/*v1*/${code}`;
    });

    const a1 = await transpileCodockTsAsync('const n: number = 1;');
    const a2 = await transpileCodockTsAsync('const n: number = 1;');
    assert.equal(a1, '/*v1*/const n: number = 1;');
    assert.equal(a2, a1);
    assert.equal(calls, 1, 'second call with identical tsCode should hit LRU cache');

    // Re-registering external transpiler invalidates cache cleanly
    registerExternalTsTranspiler(async (code) => {
      calls += 1;
      return `/*v2*/${code}`;
    });
    const a3 = await transpileCodockTsAsync('const n: number = 1;');
    assert.equal(a3, '/*v2*/const n: number = 1;');
    assert.equal(calls, 2);

    clearTranspileCache();
    const a4 = await transpileCodockTsAsync('const n: number = 1;');
    assert.equal(a4, '/*v2*/const n: number = 1;');
    assert.equal(calls, 3);
  } finally {
    registerExternalTsTranspiler(null);
  }
});

test('transpileCodockTsAsync evicts least-recently-used entry past MAX_TRANSPILE_CACHE_ENTRIES', async () => {
  const seen = [];
  try {
    registerExternalTsTranspiler(async (code) => {
      seen.push(code);
      return `//ok\n${code}`;
    });

    // Fill cache to capacity (0..MAX-1)
    for (let i = 0; i < MAX_TRANSPILE_CACHE_ENTRIES; i++) {
      await transpileCodockTsAsync(`const k${i}: number = ${i};`);
    }
    assert.equal(seen.length, MAX_TRANSPILE_CACHE_ENTRIES);

    // Touch entry 0 so entry 1 becomes least-recently-used
    await transpileCodockTsAsync('const k0: number = 0;');
    assert.equal(seen.length, MAX_TRANSPILE_CACHE_ENTRIES);

    // Insert one more entry to trigger eviction of entry 1
    await transpileCodockTsAsync('const overflow: number = 999;');
    assert.equal(seen.length, MAX_TRANSPILE_CACHE_ENTRIES + 1);

    // Entry 0 should still be cached
    await transpileCodockTsAsync('const k0: number = 0;');
    assert.equal(seen.length, MAX_TRANSPILE_CACHE_ENTRIES + 1);

    // Entry 1 should have been evicted and recompiled
    await transpileCodockTsAsync('const k1: number = 1;');
    assert.equal(seen.length, MAX_TRANSPILE_CACHE_ENTRIES + 2);
  } finally {
    registerExternalTsTranspiler(null);
  }
});

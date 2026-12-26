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
const assetModule = () => require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
const sdkExtModule = () => require(path.join(ROOT, 'dist-electron/sdk/codock-sdk-extension.js'));
const p2pProtoModule = () => require(path.join(ROOT, 'dist-electron/sdk/p2p-mcp-protocol.js'));

const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeAsset(overrides = {}) {
  return {
    id: 'a1',
    name: 'logo.png',
    kind: 'image',
    mimeType: 'image/png',
    dataUri: VALID_PNG_DATA_URI,
    sizeBytes: 100,
    createdAt: 1,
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

describe('Codock Round 77 — deep static audit: SHA-256 surrogate parity, UTF-8 byte cap, boundary hardening (CDK-R77-01..08)', () => {
  // ── CDK-R77-01: sha256HexAsync vs sha256Hex lone-surrogate parity ──

  it('CDK-R77-01a: sha256HexAsync matches sha256Hex for lone high/low surrogates on the forced WebCrypto path', async () => {
    const sync = syncModule();
    const samples = [
      'a\ud800b',
      '\udc00',
      'x\ud800\ud800y',
      '\udfff\ud800',
      '한글 \ud800 끝',
      'ok 😀 pair \ud83d\ude00 then \ud83d lone',
    ];
    for (const text of samples) {
      const expected = sync.sha256Hex(text);
      // minChars: 0 forces crypto.subtle.digest; before R77 it hashed TextEncoder's U+FFFD and diverged.
      assert.equal(await sync.sha256HexAsync(text, 0), expected, `async digest must match sync for ${JSON.stringify(text)}`);
      assert.equal(await sync.sha256HexAsync(text), expected);
    }
  });

  it('CDK-R77-01b: a large payload above the subtle threshold with a trailing lone surrogate still matches sync and uses WebCrypto', async () => {
    const sync = syncModule();
    const big = 'a'.repeat(sync.TUNNEL_SUBTLE_HASH_MIN_CHARS) + '\ud800';
    assert.ok(big.length > sync.TUNNEL_SUBTLE_HASH_MIN_CHARS);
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
        const asyncHash = await sync.sha256HexAsync(big);
        assert.equal(calls, 1, 'crypto.subtle.digest is still used for the large payload');
        assert.equal(asyncHash, sync.sha256Hex(big));
      },
    );
    const low = 'b'.repeat(sync.TUNNEL_SUBTLE_HASH_MIN_CHARS) + '\udc00';
    assert.equal(await sync.sha256HexAsync(low), sync.sha256Hex(low));
  });

  it('CDK-R77-01c: well-formed text (incl. surrogate pairs/emoji) still takes the native TextEncoder path and matches node:crypto', async () => {
    const sync = syncModule();
    const big = '가나다 😀 abc '.repeat(100_000); // 1.1M UTF-16 units, no lone surrogates
    assert.ok(big.length >= sync.TUNNEL_SUBTLE_HASH_MIN_CHARS);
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
        const asyncHash = await sync.sha256HexAsync(big);
        assert.equal(calls, 1);
        assert.equal(asyncHash, nodeSha256(big));
        assert.equal(asyncHash, sync.sha256Hex(big));
      },
    );
  });

  it('CDK-R77-01d: source guard — lone-surrogate detector routes to the pure-JS encoder before TextEncoder', () => {
    const src = readLf('sdk/tunnel-project-sync.ts');
    assert.match(src, /function hasLoneSurrogate\(text: string\): boolean \{/);
    assert.match(src, /function utf8EncodeForSubtle\(text: string\): Uint8Array \{\s*if \(hasLoneSurrogate\(text\)\) \{\s*return utf8Encode\(text\);\s*\}/);
    assert.match(src, /new TextEncoder\(\)\.encode\(text\)/);
    assert.match(src, /subtle\.digest\('SHA-256', utf8EncodeForSubtle\(text\)\)/);
    assert.doesNotMatch(src, /from 'node:crypto'|from 'crypto'|require\(/);
  });

  // ── CDK-R77-02: createLocalProjectCopy non-array options tolerance ──

  it('CDK-R77-02a: createLocalProjectCopy tolerates non-array existingNames/existingIds values', () => {
    const lib = libraryModule();
    const project = { meta: { id: 'group-maker', name: '모둠 편성기' }, uiJson: '{"ROOT":{}}' };
    for (const bad of [5, 'not-an-array', { length: 2 }, { a: 1 }, true]) {
      const entry = lib.createLocalProjectCopy(project, { existingNames: bad, existingIds: bad, now: 1767000000000, slotSeed: 'abc123' });
      assert.equal(entry.name, '모둠 편성기 (사본)');
      assert.equal(entry.project.meta.id, 'group-maker-copy');
      assert.equal(entry.project.meta.name, '모둠 편성기 (사본)');
      assert.equal(entry.slotId, `lp_${(1767000000000).toString(36)}_abc123`);
    }
    // Arrays with non-string entries are still honoured for the valid names/ids.
    const withGarbage = lib.createLocalProjectCopy(project, { existingNames: [null, 7, '모둠 편성기 (사본)'], existingIds: [null, 'group-maker-copy'] });
    assert.equal(withGarbage.name, '모둠 편성기 (사본 2)');
    assert.equal(withGarbage.project.meta.id, 'group-maker-copy-2');
  });

  it('CDK-R77-02b: createLocalProjectCopy with null/undefined options uses defaults and still rejects invalid projects', () => {
    const lib = libraryModule();
    const project = { meta: { id: 'group-maker', name: '모둠 편성기' }, uiJson: '{"ROOT":{}}' };
    const a = lib.createLocalProjectCopy(project, null);
    assert.equal(a.name, '모둠 편성기 (사본)');
    assert.equal(a.project.meta.id, 'group-maker-copy');
    const b = lib.createLocalProjectCopy(project, undefined);
    assert.equal(b.name, '모둠 편성기 (사본)');
    assert.throws(() => lib.createLocalProjectCopy(null), /사본으로 만들/);
    assert.throws(() => lib.createLocalProjectCopy([1, 2]), /사본으로 만들/);
  });

  it('CDK-R77-02c: source guard — createLocalProjectCopy guards the existingNames/existingIds spread with Array.isArray', () => {
    const src = readLf('sdk/local-project-library.ts');
    assert.match(src, /\.\.\.\(Array\.isArray\(options\?\.existingNames\) \? options\.existingNames : \[\]\)/);
    assert.match(src, /\.\.\.\(Array\.isArray\(options\?\.existingIds\) \? options\.existingIds : \[\]\)/);
    assert.match(src, /slotId: createSlotId\(now, options\?\.slotSeed\)/);
    assert.doesNotMatch(src, /\.\.\.\(options\.existingNames \?\? \[\]\)/);
  });

  // ── CDK-R77-03: pruneLocalProjectLibraryBySize measures UTF-8 bytes ──

  it('CDK-R77-03a: a Korean-heavy copy whose UTF-16 length fits but whose UTF-8 bytes exceed the cap is pruned', () => {
    const lib = libraryModule();
    const ko = [{ slotId: 'lp_ko', name: '한글 사본', savedAt: '', project: { blob: '나'.repeat(120) } }];
    const serialized = lib.serializeLocalProjectLibrary(ko);
    assert.ok(serialized.length <= 300, 'UTF-16 length is at or below the cap');
    assert.ok(Buffer.byteLength(serialized, 'utf8') > 300, 'UTF-8 bytes are above the cap');
    assert.deepEqual(lib.pruneLocalProjectLibraryBySize(ko, 300), []);
  });

  it('CDK-R77-03b: ASCII behaviour is unchanged — the cap is inclusive and the oldest entries drop first', () => {
    const lib = libraryModule();
    const mk = (i) => ({ slotId: `lp_${i}`, name: `n${i}`, savedAt: '', project: { meta: { name: `n${i}` }, blob: 'x'.repeat(50) } });
    const big = [mk(1), mk(2), mk(3)];
    const pruned = lib.pruneLocalProjectLibraryBySize(big, 300);
    assert.ok(pruned.length < big.length);
    assert.equal(pruned[0].slotId, 'lp_1');
    assert.ok(Buffer.byteLength(lib.serializeLocalProjectLibrary(pruned), 'utf8') <= 300);
    // An entry whose UTF-8 byte length is exactly the cap is kept.
    const single = [mk(9)];
    const exact = Buffer.byteLength(lib.serializeLocalProjectLibrary(single), 'utf8');
    assert.equal(lib.pruneLocalProjectLibraryBySize(single, exact).length, 1);
    assert.deepEqual(lib.pruneLocalProjectLibraryBySize(single, exact - 1), []);
    assert.deepEqual(lib.pruneLocalProjectLibraryBySize([], 10), []);
  });

  it('CDK-R77-03c: mixed Korean/ASCII pruning keeps the newest entries that fit and measures with UTF-8 bytes', () => {
    const lib = libraryModule();
    const entries = [
      { slotId: 'lp_1', name: '새 사본', savedAt: '', project: { blob: '가'.repeat(30) } },
      { slotId: 'lp_2', name: '둘째', savedAt: '', project: { blob: '나'.repeat(30) } },
      { slotId: 'lp_3', name: '셋째', savedAt: '', project: { blob: '다'.repeat(30) } },
    ];
    const one = Buffer.byteLength(lib.serializeLocalProjectLibrary([entries[0]]), 'utf8');
    const pruned = lib.pruneLocalProjectLibraryBySize(entries, one);
    assert.ok(Buffer.byteLength(lib.serializeLocalProjectLibrary(pruned), 'utf8') <= one);
    assert.ok(pruned.length >= 1);
    assert.equal(pruned[0].slotId, 'lp_1');
  });

  it('CDK-R77-03d: source guard — UTF-8 measurement with TextEncoder and manual fallback replaces the .length compare', () => {
    const src = readLf('sdk/local-project-library.ts');
    assert.match(src, /function measureUtf8Bytes\(text: string\): number \{/);
    assert.match(src, /new TextEncoder\(\)\.encode\(text\)\.byteLength/);
    assert.match(src, /while \(list\.length > 0 && measureUtf8Bytes\(serializeLocalProjectLibrary\(list\)\) > limit\)/);
    assert.doesNotMatch(src, /serializeLocalProjectLibrary\(list\)\.length > limit/);
  });

  // ── CDK-R77-04: synthesizeWavDataUri non-object notes ──

  it('CDK-R77-04a: synthesizeWavDataUri([null]) returns a valid empty WAV data URI instead of throwing', () => {
    const assets = assetModule();
    const uri = assets.synthesizeWavDataUri([null]);
    assert.equal(typeof uri, 'string');
    assert.ok(uri.startsWith('data:audio/wav;base64,'));
    assert.equal(uri, assets.synthesizeWavDataUri([]));
  });

  it('CDK-R77-04b: mixed note arrays skip null/primitive/array entries and keep valid notes identical', () => {
    const assets = assetModule();
    const note = { freq: 440, durationSec: 0.05 };
    const mixed = [null, note, 'x', 42, [], undefined, { freq: 880, durationSec: 0.05 }];
    assert.equal(assets.synthesizeWavDataUri(mixed), assets.synthesizeWavDataUri([note, { freq: 880, durationSec: 0.05 }]));
    // Notes objects with missing/NaN fields are still clamped to the 0.01s default (pre-existing behaviour).
    const weird = assets.synthesizeWavDataUri([{}, { freq: NaN, durationSec: NaN }]);
    assert.ok(weird.startsWith('data:audio/wav;base64,'));
  });

  it('CDK-R77-04c: source guard — note list is filtered to plain objects with the CDK-R77-04 comment', () => {
    const src = readLf('sdk/asset-utils.ts');
    assert.match(src, /\/\/ CDK-R77-04|\(CDK-R77-04/);
    assert.match(src, /\.filter\(\(n\): n is \{ freq: number; durationSec: number; gain\?: number \} => Boolean\(n\) && typeof n === 'object' && !Array\.isArray\(n\)\)/);
  });

  // ── CDK-R77-05: asset list normalization ──

  it('CDK-R77-05a: getAssetUsageSummary tolerates non-array lists and null/garbage entries', () => {
    const assets = assetModule();
    const valid = makeAsset();
    for (const bad of [null, undefined, 42, 'not-an-array', {}, { length: 1 }]) {
      const summary = assets.getAssetUsageSummary(bad);
      assert.equal(summary.count, 0);
      assert.equal(summary.totalBytes, 0);
      assert.deepEqual(summary.oversizedAssets, []);
      assert.deepEqual(summary.warnings, []);
    }
    const mixed = assets.getAssetUsageSummary([null, undefined, 7, 'x', valid]);
    assert.equal(mixed.count, 1);
    assert.equal(mixed.totalBytes, 100);
    const normal = assets.getAssetUsageSummary([valid, makeAsset({ id: 'a2', sizeBytes: 200 })]);
    assert.equal(normal.count, 2);
    assert.equal(normal.totalBytes, 300);
  });

  it('CDK-R77-05b: resolveAssetSrc tolerates a non-array asset list, null entries and non-string src', () => {
    const assets = assetModule();
    const valid = makeAsset();
    assert.equal(assets.resolveAssetSrc('asset:a1', null), 'asset:a1');
    assert.equal(assets.resolveAssetSrc('asset:a1', 'not-an-array'), 'asset:a1');
    assert.equal(assets.resolveAssetSrc('asset:a1', 42), 'asset:a1');
    assert.equal(assets.resolveAssetSrc('asset:a1', [null, valid]), VALID_PNG_DATA_URI);
    assert.equal(assets.resolveAssetSrc(42, [valid]), '');
    assert.equal(assets.resolveAssetSrc(null, [valid]), '');
    assert.equal(assets.resolveAssetSrc('logo.png', [null, valid]), VALID_PNG_DATA_URI);
  });

  it('CDK-R77-05c: validateAssetFile tolerates null entries in existingAssets when summing usage', () => {
    const assets = assetModule();
    const res = assets.validateAssetFile({
      name: 'x.png',
      mimeType: 'image/png',
      sizeBytes: 100,
      existingAssets: [null, undefined, makeAsset(), makeAsset({ id: 'a2', sizeBytes: 200 })],
    });
    assert.equal(res.ok, true);
    assert.equal(res.kind, 'image');
    assert.equal(res.warning, undefined);
  });

  it('CDK-R77-05d: source guard — normalizeAssetList is used by usage summary, resolveAssetSrc and validateAssetFile', () => {
    const src = readLf('sdk/asset-utils.ts');
    assert.match(src, /function normalizeAssetList\(assets: unknown\): CodockAsset\[\] \{\s*if \(!Array\.isArray\(assets\)\) return \[\];\s*return assets\.filter\(/);
    const uses = src.match(/normalizeAssetList\(/g) ?? [];
    assert.ok(uses.length >= 4, `expected definition + 3 call sites, got ${uses.length}`);
    assert.match(src, /const list = normalizeAssetList\(assets\);/);
    assert.match(src, /count: list\.length,/);
    assert.match(src, /const assetList = normalizeAssetList\(assets\);/);
    assert.doesNotMatch(src, /const totalBytes = assets\.reduce\(/);
  });

  // ── CDK-R77-06: sdk-extension AI summary/export metadata null entries ──

  it('CDK-R77-06a: buildSdkAiContextSummary skips null/malformed extension entries and keeps valid ones', () => {
    const ext = sdkExtModule();
    const valid = { sourceUrl: 'https://raw.githubusercontent.com/org/repo/main/codock-sdk.json', manifest: { id: 'ext-demo', name: 'Demo', version: '1.0.0', blocks: [] } };
    const summary = ext.buildSdkAiContextSummary([null, undefined, {}, 7, { manifest: null }, valid]);
    assert.match(summary, /UNTRUSTED_SDK_DATA_START/);
    assert.match(summary, /- Demo \(ext-demo@1\.0\.0, targets: all\)/);
    assert.match(summary, /UNTRUSTED_SDK_DATA_END/);
    assert.equal(summary, ext.buildSdkAiContextSummary([valid]));
  });

  it('CDK-R77-06b: buildSdkAiContextSummary returns an empty string for non-array input', () => {
    const ext = sdkExtModule();
    assert.equal(ext.buildSdkAiContextSummary(null), '');
    assert.equal(ext.buildSdkAiContextSummary(undefined), '');
    assert.equal(ext.buildSdkAiContextSummary('not-an-array'), '');
    assert.equal(ext.buildSdkAiContextSummary({ length: 2 }), '');
    assert.equal(ext.buildSdkAiContextSummary([]), '');
  });

  it('CDK-R77-06c: extractSdkExportMetadata skips null/malformed entries and tolerates non-array input', () => {
    const ext = sdkExtModule();
    const valid = { sourceUrl: 'https://raw.githubusercontent.com/org/repo/main/codock-sdk.json', manifest: { id: 'ext-demo', name: 'Demo', version: '1.0.0' } };
    const meta = ext.extractSdkExportMetadata([null, {}, { manifest: null }, valid]);
    assert.deepEqual(meta, [
      { id: 'ext-demo', name: 'Demo', version: '1.0.0', sourceUrl: 'https://raw.githubusercontent.com/org/repo/main/codock-sdk.json' },
    ]);
    assert.deepEqual(ext.extractSdkExportMetadata(null), []);
    assert.deepEqual(ext.extractSdkExportMetadata('not-an-array'), []);
    assert.deepEqual(ext.extractSdkExportMetadata([null]), []);
  });

  it('CDK-R77-06d: source guard — both helpers guard Array.isArray and ext.manifest access', () => {
    const src = readLf('sdk/codock-sdk-extension.ts');
    const aiIdx = src.indexOf('export function buildSdkAiContextSummary(');
    const aiFn = src.slice(aiIdx, aiIdx + 1600);
    assert.match(aiFn, /if \(!Array\.isArray\(extensions\) \|\| extensions\.length === 0\) return '';/);
    assert.match(aiFn, /const m = ext && typeof ext === 'object' \? ext\.manifest : null;/);
    const metaIdx = src.indexOf('export function extractSdkExportMetadata(');
    const metaFn = src.slice(metaIdx, metaIdx + 700);
    assert.match(metaFn, /if \(!Array\.isArray\(extensions\) \|\| extensions\.length === 0\) return \[\];/);
    assert.match(metaFn, /\.filter\(/);
  });

  // ── CDK-R77-07: scanJsonDuplicateOrTooDeep non-string input + NaN maxDepth ──

  it('CDK-R77-07a: scanJsonDuplicateOrTooDeep returns invalid-json for non-string input instead of throwing', () => {
    const proto = p2pProtoModule();
    for (const bad of [null, undefined, 42, {}, [], true]) {
      assert.equal(proto.scanJsonDuplicateOrTooDeep(bad), 'invalid-json');
      assert.equal(proto.hasDuplicateJsonKeys(bad), true);
    }
  });

  it('CDK-R77-07b: a non-finite or invalid maxDepth falls back to P2P_MAX_JSON_DEPTH instead of disabling the limit', () => {
    const proto = p2pProtoModule();
    const deep = '['.repeat(proto.P2P_MAX_JSON_DEPTH + 4) + ']'.repeat(proto.P2P_MAX_JSON_DEPTH + 4);
    assert.equal(proto.scanJsonDuplicateOrTooDeep(deep), 'too-deep');
    for (const badDepth of [NaN, Infinity, -Infinity, 0, -5, 'x']) {
      assert.equal(proto.scanJsonDuplicateOrTooDeep(deep, badDepth), 'too-deep', `maxDepth=${String(badDepth)}`);
    }
    // Explicit valid depths still apply as before (2 nested containers = ok at depth 2, too-deep at depth 1).
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"a":{"b":1}}', 2), 'ok');
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"a":{"b":1}}', 1), 'too-deep');
  });

  it('CDK-R77-07c: existing duplicate-key / invalid-json classifications are unchanged', () => {
    const proto = p2pProtoModule();
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"a":1,"a":2}'), 'duplicate-key');
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"\\u0061":1,"a":2}'), 'duplicate-key');
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"\\x":1}'), 'invalid-json');
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"a":1,"b":[1,2,{"c":true}]}'), 'ok');
    assert.equal(proto.hasDuplicateJsonKeys('{"a":1}'), false);
  });

  it('CDK-R77-07d: source guard — early non-string return and safeMaxDepth guard', () => {
    const src = readLf('sdk/p2p-mcp-protocol.ts');
    assert.match(src, /if \(typeof jsonText !== 'string'\) return 'invalid-json';/);
    assert.match(src, /const safeMaxDepth =\s*typeof maxDepth === 'number' && Number\.isFinite\(maxDepth\) && maxDepth >= 1\s*\?\s*Math\.floor\(maxDepth\)\s*:\s*P2P_MAX_JSON_DEPTH;/);
    assert.match(src, /if \(stack\.length >= safeMaxDepth\) \{\s*return 'too-deep';/);
    assert.doesNotMatch(src, /stack\.length >= maxDepth/);
  });

  // ── CDK-R77-08: docs + immutable contracts ──

  it('CDK-R77-08a: Round 77 audit report documents CDK-R77-01..08 against the main@d22cf32 baseline and the 1,595 target', () => {
    const report = readLf('audit/codock_deep_audit_round77_2026-12-27.md');
    for (const id of ['CDK-R77-01', 'CDK-R77-02', 'CDK-R77-03', 'CDK-R77-04', 'CDK-R77-05', 'CDK-R77-06', 'CDK-R77-07', 'CDK-R77-08']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /d22cf32/);
    assert.match(report, /1,572/);
    assert.match(report, /1,595/);
    assert.match(report, /hasLoneSurrogate/);
    assert.match(report, /utf8EncodeForSubtle/);
    assert.match(report, /measureUtf8Bytes/);
    assert.match(report, /createLocalProjectCopy/);
    assert.match(report, /synthesizeWavDataUri/);
    assert.match(report, /normalizeAssetList/);
    assert.match(report, /extractSdkExportMetadata/);
    assert.match(report, /scanJsonDuplicateOrTooDeep/);
  });

  it('CDK-R77-08b: user review guide gains a Round 77 section covering every CDK-R77 item', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑮ Round 77/);
    for (const id of ['CDK-R77-01', 'CDK-R77-02', 'CDK-R77-03', 'CDK-R77-04', 'CDK-R77-05', 'CDK-R77-06', 'CDK-R77-07', 'CDK-R77-08']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /서로게이트/);
    assert.match(guide, /UTF-8/);
    assert.match(guide, /1,595/);
  });

  it('CDK-R77-08c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch, workflows untouched', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-project-sync.ts',
      'sdk/local-project-library.ts',
      'sdk/asset-utils.ts',
      'sdk/codock-sdk-extension.ts',
      'sdk/p2p-mcp-protocol.ts',
      'tests/codock-round77-deep-audit.test.mjs',
      'audit/codock_deep_audit_round77_2026-12-27.md',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    assert.deepEqual(fs.readdirSync(path.join(ROOT, '.github/workflows')).sort(), ['build.yml']);
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
    assert.doesNotMatch(buildYml, /CDK-R77/);
  });

  it('CDK-R77-08d: changed SDK modules stay pure (no Node/DOM imports added by R77) and the token stays memory-only', () => {
    for (const rel of ['sdk/tunnel-project-sync.ts', 'sdk/local-project-library.ts', 'sdk/asset-utils.ts', 'sdk/p2p-mcp-protocol.ts']) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /from 'node:crypto'|from 'crypto'|require\(|import .*from 'fs'|import .*from 'path'/, `${rel} must stay import-pure`);
    }
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelTokenRef = useRef<string \| null>\(null\);/);
    for (const line of app.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//')) continue;
      if (/localStorage|sessionStorage/.test(line)) {
        assert.doesNotMatch(line, /tunnelTokenRef|readTunnelSessionTokenFromHash|\btoken\b/i, `storage line must not touch the tunnel token: ${trimmed}`);
      }
    }
  });
});

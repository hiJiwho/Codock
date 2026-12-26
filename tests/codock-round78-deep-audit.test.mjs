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

const namedTunnelModule = () => require(path.join(ROOT, 'dist-electron/sdk/named-tunnel-config.js'));
const bdmModule = () => require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
const assetModule = () => require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
const irModule = () => require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
const libraryModule = () => require(path.join(ROOT, 'dist-electron/sdk/local-project-library.js'));
const autosaveModule = () => require(path.join(ROOT, 'dist-electron/src/utils/autosaveHelper.js'));
const resilienceModule = () => require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));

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

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    length: 0,
    key: () => null,
    dump: () => map,
  };
}

const VALID_UI_JSON = JSON.stringify({
  ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'root_1' }, nodes: ['n1'] },
  n1: { type: { resolvedName: 'CodockText' }, props: { compId: 'title_text', text: '안녕' }, nodes: [] },
});

describe('Codock Round 78 — deep fuzz audit: lone-surrogate redaction/URL encoding, non-array & timestamp boundaries, asset string guards (CDK-R78-01..08)', () => {
  // ── CDK-R78-01: redactNamedTunnelTokenInText lone-surrogate token ──

  it('CDK-R78-01a: redactNamedTunnelTokenInText never throws URIError for a token containing a lone high/low surrogate', () => {
    const nt = namedTunnelModule();
    const tokens = [
      'abcdefgh\ud800',
      'cdk_abcd\udc00efgh1234',
      '\ud800\ud800\ud800\ud800\ud800\ud800\ud800\ud800',
      'token-😀-ok-pair-\ud83d-tail',
    ];
    for (const token of tokens) {
      assert.equal(typeof nt.redactNamedTunnelTokenInText('plain log line', token), 'string');
      assert.equal(nt.redactNamedTunnelTokenInText('plain log line', token), 'plain log line');
    }
  });

  it('CDK-R78-01b: a lone-surrogate token still masks its own literal occurrence in log text', () => {
    const nt = namedTunnelModule();
    const token = 'cdk_abcd\ud800efgh1234';
    const out = nt.redactNamedTunnelTokenInText(`error: ${token} leaked`, token);
    assert.equal(out, 'error: [REDACTED_TUNNEL_TOKEN] leaked');
  });

  it('CDK-R78-01c: well-formed tokens (including paired emoji) keep literal + percent-encoded redaction', () => {
    const nt = namedTunnelModule();
    const token = 'cdk_abcdef0123456789abcdef0123456789ab';
    assert.equal(nt.redactNamedTunnelTokenInText(`token=${token}`, token), 'token=[REDACTED_TUNNEL_TOKEN]');
    assert.equal(
      nt.redactNamedTunnelTokenInText(`x ${encodeURIComponent(token)} y`, token),
      'x [REDACTED_TUNNEL_TOKEN] y',
    );
    const emojiToken = 'abcd-😀-token-12345678';
    assert.ok(nt.redactNamedTunnelTokenInText(`pre ${emojiToken} post`, emojiToken).includes('[REDACTED_TUNNEL_TOKEN]'));
    assert.ok(
      nt.redactNamedTunnelTokenInText(`pre ${encodeURIComponent(emojiToken)} post`, emojiToken).includes('[REDACTED_TUNNEL_TOKEN]'),
    );
  });

  it('CDK-R78-01d: source guard — addEncodedVariants encodes through a try/catch helper', () => {
    const src = readLf('sdk/named-tunnel-config.ts');
    assert.match(src, /const safeEncodeUriComponent = \(value: string\): string \| null => \{\s*try \{\s*return encodeURIComponent\(value\);\s*\} catch \{\s*return null;\s*\}\s*\};/);
    assert.match(src, /if \(encUpper === null\) return;/);
    assert.doesNotMatch(src, /const encUpper = encodeURIComponent\(raw\);/);
  });

  // ── CDK-R78-02: resolveBodockWebModuleUrl lone surrogate + system-tier host label ──

  it('CDK-R78-02a: resolveBodockWebModuleUrl encodes lone surrogates as U+FFFD instead of throwing URIError', () => {
    const bdm = bdmModule();
    assert.equal(
      bdm.resolveBodockWebModuleUrl('my-app\ud800', 'third'),
      'https://fast.bodock.753210.xyz/?module=my-app%EF%BF%BD',
    );
    assert.equal(
      bdm.resolveBodockWebModuleUrl('\udc00auth', 'first'),
      'https://fast.bodock.753210.xyz/?module=%EF%BF%BDauth',
    );
    assert.equal(bdm.resolveBodockWebModuleUrl(undefined, 'third'), 'https://fast.bodock.753210.xyz/?module=');
  });

  it('CDK-R78-02b: system-tier ids that are a safe single DNS label keep the *.sys.mod.bodock.753210.xyz host', () => {
    const bdm = bdmModule();
    assert.equal(bdm.resolveBodockWebModuleUrl('sys-webview', 'system'), 'https://webview.sys.mod.bodock.753210.xyz');
    assert.equal(bdm.resolveBodockWebModuleUrl('auth', 'system'), 'https://auth.sys.mod.bodock.753210.xyz');
    assert.equal(bdm.resolveBodockWebModuleUrl('  SYS-MEAL  ', 'system'), 'https://meal.sys.mod.bodock.753210.xyz');
  });

  it('CDK-R78-02c: a hostile/unsafe system-tier id can no longer rewrite the host or path', () => {
    const bdm = bdmModule();
    const hostile = [
      'evil.example:8080/x@y',
      'foo/../bar',
      'a.b.c',
      'id with space',
      '-leading',
      'a'.repeat(70),
    ];
    for (const id of hostile) {
      const url = bdm.resolveBodockWebModuleUrl(id, 'system');
      assert.ok(url.startsWith('https://fast.bodock.753210.xyz/?module='), `must fall back to the canonical query URL for ${JSON.stringify(id)}: ${url}`);
      assert.ok(!url.includes('.sys.mod.bodock.753210.xyz'));
      assert.equal(new URL(url).hostname, 'fast.bodock.753210.xyz');
    }
  });

  it('CDK-R78-02d: source guard — toWellFormedUriText and SYSTEM_MODULE_HOST_LABEL_RE guard the system host', () => {
    const src = readLf('sdk/bdm-manifest.ts');
    assert.match(src, /function toWellFormedUriText\(text: string\): string \{/);
    assert.match(src, /const SYSTEM_MODULE_HOST_LABEL_RE = \/\^\[a-z0-9\]\(\?:\[a-z0-9-\]\{0,61\}\[a-z0-9\]\)\?\$\/;/);
    assert.match(src, /if \(SYSTEM_MODULE_HOST_LABEL_RE\.test\(label\)\) \{/);
  });

  // ── CDK-R78-03: inlineAssetDataUris non-array assets ──

  it('CDK-R78-03a: inlineAssetDataUris tolerates a non-array asset list (number/object/string) without TypeError', () => {
    const assets = assetModule();
    const html = '<img src="asset:a1" />';
    assert.equal(assets.inlineAssetDataUris(html, 5), html);
    assert.equal(assets.inlineAssetDataUris(html, {}), html);
    assert.equal(assets.inlineAssetDataUris(html, { length: 1 }), html);
    assert.equal(assets.inlineAssetDataUris(html, 'not-an-array'), html);
    assert.equal(assets.inlineAssetDataUris(html, null), html);
    assert.equal(assets.inlineAssetDataUris(html, [null, undefined, 7]), html);
  });

  it('CDK-R78-03b: inlineAssetDataUris still inlines asset: references for a valid asset array', () => {
    const assets = assetModule();
    const out = assets.inlineAssetDataUris('<img src="asset:a1" />', [makeAsset()]);
    assert.equal(out, `<img src="${VALID_PNG_DATA_URI}" />`);
    const byName = assets.inlineAssetDataUris('<div style="background:url(logo.png)"></div>', [null, makeAsset()]);
    assert.ok(byName.includes(VALID_PNG_DATA_URI));
  });

  it('CDK-R78-03c: source guard — inlineAssetDataUris normalizes assets with normalizeAssetList', () => {
    const src = readLf('sdk/asset-utils.ts');
    assert.match(src, /export function inlineAssetDataUris\(html: string, assets: CodockAsset\[\] = \[\]\): string \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*const list = normalizeAssetList\(assets\);/);
    assert.match(src, /if \(typeof html !== 'string' \|\| !html \|\| list\.length === 0\) return html;/);
    assert.doesNotMatch(src, /if \(!html \|\| !assets \|\| assets\.length === 0\) return html;/);
  });

  // ── CDK-R78-04: out-of-range finite timestamps (RangeError: Invalid time value) ──

  it('CDK-R78-04a: createLocalProjectCopy falls back to now for out-of-range finite timestamps instead of RangeError', () => {
    const lib = libraryModule();
    const project = { meta: { id: 'abc-app', name: 'abc' } };
    for (const now of [1e20, -1e20, 8.7e15, -8.7e15, Number.MAX_SAFE_INTEGER]) {
      const entry = lib.createLocalProjectCopy(project, { now });
      assert.equal(typeof entry.savedAt, 'string');
      assert.ok(Number.isFinite(Date.parse(entry.savedAt)), `savedAt must be a valid ISO date for now=${now}: ${entry.savedAt}`);
      assert.equal(entry.name, 'abc (사본)');
      assert.ok(entry.slotId.startsWith('lp_'));
    }
  });

  it('CDK-R78-04b: createLocalProjectCopy keeps the exact savedAt for a valid timestamp', () => {
    const lib = libraryModule();
    const entry = lib.createLocalProjectCopy({ meta: { id: 'abc-app', name: 'abc' } }, { now: 1700000000000 });
    assert.equal(entry.savedAt, '2023-11-14T22:13:20.000Z');
    assert.ok(entry.slotId.startsWith(`lp_${(1700000000000).toString(36)}_`));
  });

  it('CDK-R78-04c: writeLocalDraftThrottled fast path accepts an out-of-range finite now without throwing', () => {
    const auto = autosaveModule();
    const pr = resilienceModule();
    const storage = createMemoryStorage();
    const tracker = { lastBackupAt: Date.now() - 1000 };
    const res = auto.writeLocalDraftThrottled(
      storage,
      { schemaVersion: 2, meta: { id: 'abc-app', name: 'abc' } },
      tracker,
      { now: 1e20 },
    );
    assert.equal(res.ok, true);
    assert.equal(res.backedUp, false);
    assert.ok(Number.isFinite(Date.parse(res.savedAt)));
    assert.equal(storage.getItem(pr.DRAFT_SAVED_AT_KEY), res.savedAt);
    assert.ok(storage.getItem(pr.DRAFT_STORAGE_KEY));
  });

  it('CDK-R78-04d: writeLocalDraftThrottled fast path keeps the exact savedAt for a valid now', () => {
    const auto = autosaveModule();
    const storage = createMemoryStorage();
    const tracker = { lastBackupAt: Date.now() - 1000 };
    const res = auto.writeLocalDraftThrottled(
      storage,
      { schemaVersion: 2, meta: { id: 'abc-app', name: 'abc' } },
      tracker,
      { now: 1234567890123 },
    );
    assert.equal(res.ok, true);
    assert.equal(res.savedAt, '2009-02-13T23:31:30.123Z');
  });

  it('CDK-R78-04e: source guard — both timestamp sites bound finite values to the Date range', () => {
    const libSrc = readLf('sdk/local-project-library.ts');
    const autoSrc = readLf('src/utils/autosaveHelper.ts');
    assert.match(libSrc, /const MAX_DATE_MS = 8_640_000_000_000_000;/);
    assert.match(libSrc, /Math\.abs\(raw\) <= MAX_DATE_MS \? raw : Date\.now\(\)/);
    assert.match(libSrc, /const now = safeTimestampMs\(options\?\.now\);/);
    assert.match(autoSrc, /const MAX_DATE_MS = 8_640_000_000_000_000;/);
    assert.match(autoSrc, /Math\.abs\(options\.now\) <= MAX_DATE_MS/);
  });

  // ── CDK-R78-05: isValidCraftUiJson / findDuplicateCompIds non-string input ──

  it('CDK-R78-05a: isValidCraftUiJson answers false (never TypeError) for non-string input', () => {
    const ir = irModule();
    for (const value of [{}, [], 123, 0, true, null, undefined, { ROOT: {} }, ['ROOT']]) {
      assert.equal(ir.isValidCraftUiJson(value), false, `expected false for ${String(value)}`);
    }
  });

  it('CDK-R78-05b: findDuplicateCompIds answers [] for non-string uiJson', () => {
    const ir = irModule();
    for (const value of [{}, [], 123, true, null, undefined]) {
      assert.deepEqual(ir.findDuplicateCompIds(value), []);
    }
  });

  it('CDK-R78-05c: valid Craft.js JSON still validates and duplicate compIds are still detected', () => {
    const ir = irModule();
    assert.equal(ir.isValidCraftUiJson(VALID_UI_JSON), true);
    assert.equal(ir.isValidCraftUiJson('{"ROOT":[]}'), false);
    assert.equal(ir.isValidCraftUiJson('not json'), false);
    assert.deepEqual(ir.findDuplicateCompIds(VALID_UI_JSON), []);
    const dup = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'same_id' }, nodes: [] },
      n1: { type: { resolvedName: 'CodockText' }, props: { compId: 'same_id' }, nodes: [] },
    });
    assert.deepEqual(ir.findDuplicateCompIds(dup), ['same_id']);
  });

  it('CDK-R78-05d: source guard — typeof string check precedes trim in both helpers', () => {
    const src = readLf('sdk/ir-core.ts');
    assert.match(src, /if \(typeof uiJson !== 'string' \|\| !uiJson\.trim\(\)\) return false;/);
    assert.match(src, /if \(typeof uiJson !== 'string' \|\| !isValidCraftUiJson\(uiJson\)\) return \[\];/);
  });

  // ── CDK-R78-06: local project library non-array lists ──

  it('CDK-R78-06a: pruneLocalProjectLibraryBySize tolerates a non-array list and still prunes a valid list', () => {
    const lib = libraryModule();
    for (const value of [null, undefined, {}, 42, 'not-an-array']) {
      assert.deepEqual(lib.pruneLocalProjectLibraryBySize(value), []);
    }
    const bigName = '가'.repeat(60);
    const entries = [
      { slotId: 'lp_1', name: bigName, savedAt: '', project: { meta: { name: bigName } } },
      { slotId: 'lp_2', name: bigName, savedAt: '', project: { meta: { name: bigName } } },
    ];
    assert.equal(lib.pruneLocalProjectLibraryBySize(entries, 10_000_000).length, 2);
    assert.equal(lib.pruneLocalProjectLibraryBySize(entries, 300).length, 0);
  });

  it('CDK-R78-06b: serializeLocalProjectLibrary serializes a non-array list as []', () => {
    const lib = libraryModule();
    assert.equal(lib.serializeLocalProjectLibrary(null), '[]');
    assert.equal(lib.serializeLocalProjectLibrary({ length: 2 }), '[]');
    assert.equal(lib.serializeLocalProjectLibrary([{ slotId: 'lp_1' }]), '[{"slotId":"lp_1"}]');
  });

  it('CDK-R78-06c: upsertLocalProjectEntry tolerates a non-array list, null entries and a null entry argument', () => {
    const lib = libraryModule();
    const a = { slotId: 'lp_a', name: 'A', savedAt: '', project: {} };
    const b = { slotId: 'lp_b', name: 'B', savedAt: '', project: {} };
    assert.deepEqual(lib.upsertLocalProjectEntry(null, a), [a]);
    assert.deepEqual(lib.upsertLocalProjectEntry({}, a), [a]);
    assert.deepEqual(lib.upsertLocalProjectEntry([null, a], b), [b, a]);
    assert.deepEqual(lib.upsertLocalProjectEntry([a, b], { ...a, name: 'A2' }).map((e) => e.slotId), ['lp_a', 'lp_b']);
    assert.equal(lib.upsertLocalProjectEntry([a], null).length, 1);
  });

  it('CDK-R78-06d: removeLocalProjectEntry tolerates a non-array list and skips null entries', () => {
    const lib = libraryModule();
    const a = { slotId: 'lp_a', name: 'A', savedAt: '', project: {} };
    const b = { slotId: 'lp_b', name: 'B', savedAt: '', project: {} };
    assert.deepEqual(lib.removeLocalProjectEntry(null, 'lp_a'), []);
    assert.deepEqual(lib.removeLocalProjectEntry(undefined, 'lp_a'), []);
    assert.deepEqual(lib.removeLocalProjectEntry([null, a, b], 'lp_a'), [b]);
    assert.deepEqual(lib.removeLocalProjectEntry([a, b], 'missing'), [a, b]);
  });

  // ── CDK-R78-07: asset-utils string boundary helpers ──

  it('CDK-R78-07a: inferAssetMimeType tolerates null/non-string name and mimeType', () => {
    const assets = assetModule();
    assert.equal(assets.inferAssetMimeType('a.png', null), 'image/png');
    assert.equal(assets.inferAssetMimeType(null, 'image/png'), 'image/png');
    assert.equal(assets.inferAssetMimeType(42, undefined), '');
    assert.equal(assets.inferAssetMimeType('clip.WAV', ''), 'audio/wav');
    assert.equal(assets.inferAssetMimeType('x.mp3', {}), 'audio/mpeg');
  });

  it('CDK-R78-07b: encodeSvgDataUri tolerates null/non-string svg', () => {
    const assets = assetModule();
    assert.equal(assets.encodeSvgDataUri(null), 'data:image/svg+xml;base64,');
    assert.equal(assets.encodeSvgDataUri(undefined), 'data:image/svg+xml;base64,');
    const svg = ' <svg xmlns="http://www.w3.org/2000/svg"></svg> ';
    assert.equal(
      assets.encodeSvgDataUri(svg),
      `data:image/svg+xml;base64,${Buffer.from(svg.trim(), 'utf8').toString('base64')}`,
    );
  });

  it('CDK-R78-07c: estimateDataUriBytes returns 0 for null/non-string and keeps byte math for valid data URIs', () => {
    const assets = assetModule();
    assert.equal(assets.estimateDataUriBytes(null), 0);
    assert.equal(assets.estimateDataUriBytes(undefined), 0);
    assert.equal(assets.estimateDataUriBytes({}), 0);
    assert.equal(assets.estimateDataUriBytes('abc'), 3);
    assert.equal(assets.estimateDataUriBytes(VALID_PNG_DATA_URI), Buffer.from(VALID_PNG_DATA_URI.split(',')[1], 'base64').length);
  });

  it('CDK-R78-07d: foldAsciiLower returns an empty string for non-string input and keeps ASCII folding', () => {
    const assets = assetModule();
    assert.equal(assets.foldAsciiLower(null), '');
    assert.equal(assets.foldAsciiLower(5), '');
    assert.equal(assets.foldAsciiLower({}), '');
    assert.equal(assets.foldAsciiLower('URL(Asset:A1) İ'), 'url(asset:a1) İ');
  });

  it('CDK-R78-07e: validateAssetFile rejects a null/garbage opts object instead of throwing', () => {
    const assets = assetModule();
    for (const value of [null, undefined, 'x', 42]) {
      const res = assets.validateAssetFile(value);
      assert.equal(res.ok, false);
      assert.match(res.error, /올바르지 않습니다/);
    }
    const ok = assets.validateAssetFile({ name: 'a.png', mimeType: 'image/png', sizeBytes: 10 });
    assert.equal(ok.ok, true);
    assert.equal(ok.kind, 'image');
  });

  // ── CDK-R78-08: docs + immutable contracts ──

  it('CDK-R78-08a: Round 78 audit report documents CDK-R78-01..08 against main@23ee1ff, 1,602 baseline and the 1,625 target', () => {
    const report = readLf('audit/codock_deep_audit_round78_2026-12-27.md');
    for (const id of ['CDK-R78-01', 'CDK-R78-02', 'CDK-R78-03', 'CDK-R78-04', 'CDK-R78-05', 'CDK-R78-06', 'CDK-R78-07', 'CDK-R78-08']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /23ee1ff/);
    assert.match(report, /1,602/);
    assert.match(report, /1,625/);
    assert.match(report, /redactNamedTunnelTokenInText/);
    assert.match(report, /resolveBodockWebModuleUrl/);
    assert.match(report, /inlineAssetDataUris/);
    assert.match(report, /writeLocalDraftThrottled/);
    assert.match(report, /isValidCraftUiJson/);
    assert.match(report, /pruneLocalProjectLibraryBySize/);
    assert.match(report, /inferAssetMimeType/);
  });

  it('CDK-R78-08b: user review guide gains a Round 78 section covering every CDK-R78 item', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑯ Round 78/);
    for (const id of ['CDK-R78-01', 'CDK-R78-02', 'CDK-R78-03', 'CDK-R78-04', 'CDK-R78-05', 'CDK-R78-06', 'CDK-R78-07', 'CDK-R78-08']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /서로게이트/);
    assert.match(guide, /1,625/);
  });

  it('CDK-R78-08c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, workflows untouched', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    assert.deepEqual(fs.readdirSync(path.join(ROOT, '.github/workflows')).sort(), ['build.yml']);
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
    assert.doesNotMatch(buildYml, /CDK-R78/);
  });

  it('CDK-R78-08d: changed files have no lookbehind regex and no new empty catch; SDK modules stay import-pure', () => {
    const changed = [
      'sdk/named-tunnel-config.ts',
      'sdk/bdm-manifest.ts',
      'sdk/asset-utils.ts',
      'sdk/local-project-library.ts',
      'sdk/ir-core.ts',
      'src/utils/autosaveHelper.ts',
      'tests/codock-round78-deep-audit.test.mjs',
      'audit/codock_deep_audit_round78_2026-12-27.md',
    ];
    for (const rel of changed) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
    }
    for (const rel of changed.filter((r) => r !== 'sdk/ir-core.ts')) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not add an empty catch`);
    }
    for (const rel of ['sdk/named-tunnel-config.ts', 'sdk/bdm-manifest.ts', 'sdk/asset-utils.ts', 'sdk/local-project-library.ts', 'sdk/ir-core.ts']) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /from 'node:crypto'|from 'crypto'|require\(|import .*from 'fs'|import .*from 'path'/, `${rel} must stay import-pure`);
    }
  });

  it('CDK-R78-08e: Round 78 suite adds at least 23 tests (1,602 baseline → 1,625+ target)', () => {
    const src = readLf('tests/codock-round78-deep-audit.test.mjs');
    const cases = src.match(/^\s+it\('/gm) ?? [];
    assert.ok(cases.length >= 23, `expected >=23 new it() cases, got ${cases.length}`);
  });
});

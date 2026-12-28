import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_PARENT = path.resolve(ROOT, '..');
const LANG_SDK_REPO = path.join(WORKSPACE_PARENT, 'lang-sdk');
const EXT_SDK_REPO = path.join(WORKSPACE_PARENT, 'ext-sdk');
const require = createRequire(import.meta.url);

const clientMod = () => require(path.join(ROOT, 'dist-electron/sdk/sdk-registry-client.js'));
const verifierMod = () => require(path.join(ROOT, 'dist-electron/sdk/sdk-package-verifier.js'));
const nsMod = () => require(path.join(ROOT, 'dist-electron/sdk/sdk-block-namespace.js'));
const trustMod = () => require(path.join(ROOT, 'dist-electron/sdk/sdk-trust-policy.js'));

function sha256HexSync(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeResponse(bodyText, { status = 200, headers = {}, stream = false } = {}) {
  const bytes = Buffer.from(bodyText, 'utf8');
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const base = {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) ?? null,
    },
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    async text() {
      return bodyText;
    },
  };
  if (stream) {
    let sent = false;
    base.body = {
      getReader() {
        return {
          async read() {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: new Uint8Array(bytes) };
          },
          async cancel() {},
          releaseLock() {},
        };
      },
    };
  }
  return base;
}

/**
 * Minimal deterministic ZIP builder for testing S2 structural & cryptographic checks.
 */
function buildCustomZip(entries, options = {}) {
  const { crc32 } = verifierMod();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '');
    const method = entry.method ?? 8;
    const compressed =
      entry.rawCompressed !== undefined
        ? Buffer.from(entry.rawCompressed)
        : method === 0
          ? rawData
          : zlib.deflateRawSync(rawData);
    const flags = entry.flags ?? 0x0800;
    const crc = entry.crc !== undefined ? entry.crc : crc32(new Uint8Array(rawData));
    const compSize = entry.compressedSize ?? compressed.length;
    const uncompSize = entry.uncompressedSize ?? rawData.length;
    const externalAttrs = entry.externalAttrs ?? ((0o100644 << 16) >>> 0);
    const extra = entry.extra ? Buffer.from(entry.extra) : Buffer.alloc(0);
    const lfhNameBuf = entry.lfhName ? Buffer.from(entry.lfhName, 'utf8') : nameBuf;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(entry.lhFlags ?? flags, 6);
    lfh.writeUInt16LE(entry.lhMethod ?? method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x0021, 12);
    lfh.writeUInt32LE(entry.lhCrc ?? crc, 14);
    lfh.writeUInt32LE(compSize, 18);
    lfh.writeUInt32LE(uncompSize, 22);
    lfh.writeUInt16LE(lfhNameBuf.length, 26);
    lfh.writeUInt16LE(extra.length, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4); // Unix made-by
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x0021, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compSize, 20);
    cdh.writeUInt32LE(uncompSize, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(extra.length, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(externalAttrs, 38);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, lfhNameBuf, extra, compressed);
    cdParts.push(cdh, nameBuf, extra);
    offset += lfh.length + lfhNameBuf.length + extra.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(options.diskNumber ?? 0, 4);
  eocd.writeUInt16LE(options.cdStartDisk ?? 0, 6);
  eocd.writeUInt16LE(options.entriesOnDisk ?? entries.length, 8);
  eocd.writeUInt16LE(options.totalEntries ?? entries.length, 10);
  eocd.writeUInt32LE(options.cdSize ?? cdBuf.length, 12);
  eocd.writeUInt32LE(options.cdOffset ?? offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * S5: Remote registry.json Loader, Cache, Single-flight, Timeout, Offline Fallback
 * ═══════════════════════════════════════════════════════════════════════════════ */
describe('S5 — SDK Registry Client: loader, cache, timeout & offline fallback', () => {
  it('S5-01: loads primary lang & ext registries with redirect:error and credentials:omit', async () => {
    const c = clientMod();
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      if (url === c.LANG_SDK_REGISTRY_PRIMARY_URL) {
        return makeResponse(JSON.stringify(c.BUNDLED_LANG_REGISTRY_SNAPSHOT), { stream: true });
      }
      if (url === c.EXT_SDK_REGISTRY_PRIMARY_URL) {
        return makeResponse(JSON.stringify(c.BUNDLED_EXT_REGISTRY_SNAPSHOT), { stream: true });
      }
      return makeResponse('not found', { status: 404 });
    };

    const client = c.createSdkRegistryClient({ fetchImpl });
    const combined = await client.loadAllRegistries();

    assert.equal(combined.lang.status, 'fresh');
    assert.equal(combined.lang.stale, false);
    assert.equal(combined.lang.registry.packages.length, 5);
    assert.equal(combined.ext.status, 'fresh');
    assert.equal(combined.ext.stale, false);
    assert.equal(combined.ext.registry.packages.length, 2);
    assert.equal(combined.namespaceAudit.ok, true);
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.init.redirect, 'error');
      assert.equal(call.init.credentials, 'omit');
      assert.ok(call.init.signal instanceof AbortSignal);
    }
  });

  it('S5-02: falls back from primary URL to raw GitHub fallback URL on primary failure', async () => {
    const c = clientMod();
    const seenUrls = [];
    const fetchImpl = async (url) => {
      seenUrls.push(url);
      if (url === c.LANG_SDK_REGISTRY_PRIMARY_URL) {
        return makeResponse('service unavailable', { status: 503 });
      }
      if (url === c.LANG_SDK_REGISTRY_FALLBACK_URL) {
        return makeResponse(JSON.stringify(c.BUNDLED_LANG_REGISTRY_SNAPSHOT));
      }
      return makeResponse('not found', { status: 404 });
    };

    const client = c.createSdkRegistryClient({ fetchImpl });
    const res = await client.loadLangRegistry();
    assert.equal(res.status, 'fresh');
    assert.equal(res.sourceUrl, c.LANG_SDK_REGISTRY_FALLBACK_URL);
    assert.deepEqual(seenUrls, [c.LANG_SDK_REGISTRY_PRIMARY_URL, c.LANG_SDK_REGISTRY_FALLBACK_URL]);
    assert.equal(res.errors.length, 1);
  });

  it('S5-03: enforces https, host allowlist, no credentials/ports, and 512KiB byte cap', async () => {
    const c = clientMod();
    assert.throws(() => c.assertSafeRegistryUrl('http://lang.sdks.codock.753210.xyz/registry.json'), /E_URL_PROTOCOL_FORBIDDEN/);
    assert.throws(() => c.assertSafeRegistryUrl('https://evil.example.com/registry.json'), /E_URL_HOST_FORBIDDEN/);
    assert.throws(() => c.assertSafeRegistryUrl('https://user:pass@lang.sdks.codock.753210.xyz/registry.json'), /E_URL_INVALID/);
    assert.throws(() => c.assertSafeRegistryUrl('https://lang.sdks.codock.753210.xyz:8443/registry.json'), /E_URL_INVALID/);

    // Exceeds 512KiB via Content-Length header
    const bigHeaderResp = makeResponse('{}', { headers: { 'content-length': String(c.SDK_REGISTRY_MAX_BYTES + 1) } });
    await assert.rejects(() => c.readResponseTextWithLimit(bigHeaderResp), /E_RESPONSE_TOO_LARGE/);

    // Exceeds 512KiB via streaming body without Content-Length
    const oversized = 'x'.repeat(c.SDK_REGISTRY_MAX_BYTES + 64);
    const bigStreamResp = makeResponse(oversized, { stream: true });
    await assert.rejects(() => c.readResponseTextWithLimit(bigStreamResp), /E_RESPONSE_TOO_LARGE/);
  });

  it('S5-04: blocks prototype pollution keys via JSON reviver', () => {
    const c = clientMod();
    assert.throws(() => c.parseSafeRegistryJson('{"__proto__":{"polluted":true}}'), /E_PROTO_POLLUTION/);
    assert.throws(() => c.parseSafeRegistryJson('{"packages":[{"constructor":{"x":1}}]}'), /E_PROTO_POLLUTION/);
    assert.throws(() => c.parseSafeRegistryJson('{"prototype":{}}'), /E_PROTO_POLLUTION/);
  });

  it('S5-05: 5-minute TTL cache with injectable clock & storage + single-flight deduplication', async () => {
    const c = clientMod();
    let now = 1_700_000_000_000;
    let fetchCount = 0;
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    };

    const fetchImpl = async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return makeResponse(JSON.stringify(c.BUNDLED_EXT_REGISTRY_SNAPSHOT));
    };

    const client = c.createSdkRegistryClient({
      fetchImpl,
      clock: () => now,
      storage,
      ttlMs: 5 * 60 * 1000,
    });

    // Single-flight: 5 concurrent calls share 1 fetch
    const concurrent = await Promise.all([
      client.loadExtRegistry(),
      client.loadExtRegistry(),
      client.loadExtRegistry(),
      client.loadExtRegistry(),
      client.loadExtRegistry(),
    ]);
    assert.equal(fetchCount, 1);
    for (const r of concurrent) {
      assert.equal(r.status, 'fresh');
      assert.equal(r.stale, false);
    }

    // Within 5-min TTL -> cache hit, no fetch
    now += 4 * 60 * 1000;
    const cachedRes = await client.loadExtRegistry();
    assert.equal(cachedRes.status, 'cache');
    assert.equal(cachedRes.stale, false);
    assert.equal(fetchCount, 1);

    // Cold client instance restores from injected storage within TTL
    const secondClient = c.createSdkRegistryClient({
      fetchImpl,
      clock: () => now,
      storage,
      ttlMs: 5 * 60 * 1000,
    });
    const restored = await secondClient.loadExtRegistry();
    assert.equal(restored.status, 'cache');
    assert.equal(fetchCount, 1);

    // After 5-min TTL -> re-fetches
    now += 2 * 60 * 1000;
    const refreshed = await client.loadExtRegistry();
    assert.equal(refreshed.status, 'fresh');
    assert.equal(fetchCount, 2);
  });

  it('S5-06: AbortController timeout + stale-cache -> offline-fallback -> error chain (never throws)', async () => {
    const c = clientMod();
    let now = 1_700_000_000_000;
    let mode = 'ok';

    const fetchImpl = async (_url, init) => {
      if (mode === 'ok') {
        return makeResponse(JSON.stringify(c.BUNDLED_LANG_REGISTRY_SNAPSHOT));
      }
      if (mode === 'timeout') {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      throw new Error('network offline');
    };

    const client = c.createSdkRegistryClient({
      fetchImpl,
      clock: () => now,
      timeoutMs: 30,
      ttlMs: 5 * 60 * 1000,
    });

    // Populate LKG cache
    const first = await client.loadLangRegistry();
    assert.equal(first.status, 'fresh');

    // Expire TTL and simulate timeout -> stale-cache
    now += 6 * 60 * 1000;
    mode = 'timeout';
    const staleRes = await client.loadLangRegistry();
    assert.equal(staleRes.status, 'stale-cache');
    assert.equal(staleRes.stale, true);
    assert.equal(staleRes.registry.packages.length, 5);
    assert.ok(staleRes.errors.some((e) => e.includes('E_TIMEOUT')));

    // Cold client with offline network -> offline-fallback bundled snapshot
    mode = 'offline';
    const coldClient = c.createSdkRegistryClient({ fetchImpl, timeoutMs: 30 });
    const offlineRes = await coldClient.loadLangRegistry();
    assert.equal(offlineRes.status, 'offline-fallback');
    assert.equal(offlineRes.stale, true);
    assert.equal(offlineRes.registry.packages.length, 5);
    assert.ok(offlineRes.errors.length >= 2);

    // Cold client with offline snapshot disabled -> status:'error', never throws
    const noFallbackClient = c.createSdkRegistryClient({
      fetchImpl,
      offlineLangSnapshot: null,
      timeoutMs: 30,
    });
    const errRes = await noFallbackClient.loadLangRegistry();
    assert.equal(errRes.status, 'error');
    assert.equal(errRes.stale, true);
    assert.equal(errRes.registry, null);
    assert.ok(errRes.errors.length >= 2);
  });

  it('S5-07: fallback URLs point at main (never feat/*) and bundled lang snapshot matches merged registry.json', async () => {
    const c = clientMod();

    assert.equal(
      c.LANG_SDK_REGISTRY_FALLBACK_URL,
      'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/registry.json',
    );
    assert.equal(
      c.EXT_SDK_REGISTRY_FALLBACK_URL,
      'https://raw.githubusercontent.com/hiJiwho/Codock-ext-sdk/main/registry.json',
    );
    assert.ok(!c.LANG_SDK_REGISTRY_FALLBACK_URL.includes('/feat/'));
    assert.ok(!c.EXT_SDK_REGISTRY_FALLBACK_URL.includes('/feat/'));

    // Snapshot mirrors Codock-lang-sdk main registry.json (PR #1+#2+#3 merged, sha256 53478711…).
    assert.equal(c.BUNDLED_LANG_REGISTRY_SNAPSHOT.generatedAt, '2026-12-28T06:48:43.895Z');
    const validated = c.validateLangRegistryPayload(c.BUNDLED_LANG_REGISTRY_SNAPSHOT);
    assert.equal(validated.ok, true, validated.errors.join(' | '));
    assert.equal(validated.value.packages.length, 5);
    const byId = new Map(validated.value.packages.map((p) => [p.id, p]));
    const expected = {
      electron: ['cc91751aacf0150703ae9ef281b615af1a0cbb00d97dca37ad5cf27d25de5584', 9000],
      flutter: ['2abfb8c83a411be07b7b83f7dc74164491977657248643b6c3c581166efe2039', 9070],
      'html-ts': ['923af612def56d6277de074b968b41256585696451d06168adc2d6d4c4ff914f', 9520],
      java: ['fe5b433adfa8458d8d9d57aaeacfa5c29d3fca403d2298524206e26b3637028a', 6706],
      'python-cef': ['139e1c92a1b140f9524844527ed841a52d63b0e221f092b6842eff8e0afebc09', 9165],
    };
    for (const [id, [sha256, sizeBytes]] of Object.entries(expected)) {
      assert.equal(byId.get(id).sha256, sha256, `${id} sha256`);
      assert.equal(byId.get(id).sizeBytes, sizeBytes, `${id} sizeBytes`);
      assert.deepEqual(byId.get(id).compatibility, { bdmSchemaVersion: 3, minBodockKernelVersion: '0.8.0.0' });
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * S6: ZIP Double SHA-256 + Symlink / Path Traversal / ZIP Bomb / CRC / Encryption
 * ═══════════════════════════════════════════════════════════════════════════════ */
describe('S6 — SDK Package ZIP Verifier: double SHA-256 & structural defenses', () => {
  it('S6-01: verifies real ext-sdk ZIP bundles (web-bdm & flutter-bdm) end-to-end in strict mode', async () => {
    const v = verifierMod();
    const extRegPath = path.join(EXT_SDK_REPO, 'registry.json');
    if (!fs.existsSync(extRegPath)) return;
    const extReg = JSON.parse(fs.readFileSync(extRegPath, 'utf8'));

    for (const pkg of extReg.packages) {
      const zipPath = path.join(EXT_SDK_REPO, 'dist', `${pkg.id}-${pkg.version}.zip`);
      const zipBytes = new Uint8Array(fs.readFileSync(zipPath));
      const res = await v.verifySdkPackageZip(zipBytes, pkg);
      assert.equal(res.ok, true, `Expected ${pkg.id} to verify cleanly, got: ${res.errors.join(' | ')}`);
      assert.equal(res.zipSha256, pkg.sha256);
      assert.equal(res.payloadSha256, pkg.contentSha256);
      assert.deepEqual([...res.blockIds].sort(), [...pkg.blocks].sort());
    }
  });

  it('S6-02: verifies compliant lang SDK ZIP with double SHA-256 and rejects real legacy lang-sdk manifest self-declared verified', async () => {
    const v = verifierMod();

    // Build a compliant lang SDK ZIP (no verified/official/badge in sdk.manifest.json)
    const blocksJson = JSON.stringify({
      sdkId: 'demo-lang',
      blocks: [
        { type: 'demo-lang.hello', label: 'Hello' },
        { type: 'demo-lang.world', label: 'World' },
      ],
    });
    const entryJs = 'export const ok = true;\n';
    const payloadMap = new Map([
      ['blocks/blocks.json', new Uint8Array(Buffer.from(blocksJson, 'utf8'))],
      ['blocks/index.mjs', new Uint8Array(Buffer.from(entryJs, 'utf8'))],
    ]);
    const payloadSha = await v.computeLangPayloadSha256(payloadMap);
    const manifest = {
      schemaVersion: 1,
      id: 'demo-lang',
      name: 'Demo Lang',
      version: '1.0.0',
      kind: 'lang',
      entry: 'blocks/index.mjs',
      files: ['blocks/blocks.json', 'blocks/index.mjs'],
      sha256: payloadSha,
    };
    const zipBytes = buildCustomZip([
      { name: 'blocks/blocks.json', data: blocksJson },
      { name: 'blocks/index.mjs', data: entryJs },
      { name: 'sdk.manifest.json', data: JSON.stringify(manifest) },
    ]);
    const target = {
      id: 'demo-lang',
      version: '1.0.0',
      kind: 'lang',
      sha256: sha256HexSync(zipBytes),
      manifestPayloadSha256: payloadSha,
      sizeBytes: zipBytes.byteLength,
      blockCount: 2,
    };

    const okRes = await v.verifySdkPackageZip(zipBytes, target);
    assert.equal(okRes.ok, true, okRes.errors.join(' | '));
    assert.deepEqual(okRes.blockIds, ['demo-lang.hello', 'demo-lang.world']);

    // Real lang-sdk/packages/electron-1.0.0.zip has "verified": true in sdk.manifest.json
    const langRegPath = path.join(LANG_SDK_REPO, 'registry.json');
    if (fs.existsSync(langRegPath)) {
      const langReg = JSON.parse(fs.readFileSync(langRegPath, 'utf8'));
      const electronPkg = langReg.packages.find((p) => p.id === 'electron');
      const electronZip = new Uint8Array(
        fs.readFileSync(path.join(LANG_SDK_REPO, 'packages', 'electron-1.0.0.zip')),
      );
      // Strict default MUST reject self-declared verified even for 1st-party
      const strictRes = await v.verifySdkPackageZip(electronZip, electronPkg);
      assert.equal(strictRes.ok, false);
      assert.ok(strictRes.errors.some((e) => e.includes('E_VERIFIED_SPOOFING')));

      // Legacy opt-in verifies outer SHA-256 + manifestPayloadSha256 + 4 blocks
      const legacyRes = await v.verifySdkPackageZip(electronZip, electronPkg, {
        allowLegacyLangManifestVerifiedField: true,
      });
      assert.equal(legacyRes.ok, true, legacyRes.errors.join(' | '));
      assert.equal(legacyRes.zipSha256, electronPkg.sha256);
      assert.equal(legacyRes.payloadSha256, electronPkg.manifestPayloadSha256);
      assert.equal(legacyRes.blockIds.length, electronPkg.blockCount);
    }
  });

  it('S6-03: rejects all-zero SHA-256, sizeBytes mismatch, ZIP hash mismatch, and manifest.files[] drift', async () => {
    const v = verifierMod();
    const dummy = buildCustomZip([{ name: 'a.txt', data: 'hello' }]);

    // All-zero placeholder
    const zeroRes = await v.verifySdkPackageZip(dummy, {
      id: 'demo',
      version: '1.0.0',
      kind: 'ext',
      sha256: '0'.repeat(64),
      contentSha256: 'a'.repeat(64),
      sizeBytes: dummy.byteLength,
    });
    assert.equal(zeroRes.ok, false);
    assert.ok(zeroRes.errors.some((e) => e.includes('E_SHA256_PLACEHOLDER')));

    // Size & ZIP SHA mismatch
    const mismatchRes = await v.verifySdkPackageZip(dummy, {
      id: 'demo',
      version: '1.0.0',
      kind: 'ext',
      sha256: 'f'.repeat(64),
      contentSha256: 'a'.repeat(64),
      sizeBytes: dummy.byteLength + 10,
    });
    assert.equal(mismatchRes.ok, false);
    assert.ok(mismatchRes.errors.some((e) => e.includes('E_SIZE_MISMATCH')));
    assert.ok(mismatchRes.errors.some((e) => e.includes('E_ZIP_SHA256_MISMATCH')));

    // Extra undeclared file in ZIP
    const payloadMap = new Map([['build/exporter.mjs', new Uint8Array(Buffer.from('export {};'))]]);
    const contentSha = await v.computeExtContentSha256(payloadMap);
    const manifest = {
      id: 'demo-ext',
      version: '1.0.0',
      kind: 'ext',
      entry: 'build/exporter.mjs',
      files: ['build/exporter.mjs'],
      blocks: ['demo-ext.run'],
      sha256: contentSha,
    };
    const extraFileZip = buildCustomZip([
      { name: 'build/exporter.mjs', data: 'export {};' },
      { name: 'sneaky.txt', data: 'undeclared' },
      { name: 'sdk.manifest.json', data: JSON.stringify(manifest) },
    ]);
    const extraRes = await v.verifySdkPackageZip(extraFileZip, {
      id: 'demo-ext',
      version: '1.0.0',
      kind: 'ext',
      sha256: sha256HexSync(extraFileZip),
      contentSha256: contentSha,
      sizeBytes: extraFileZip.byteLength,
      blocks: ['demo-ext.run'],
    });
    assert.equal(extraRes.ok, false);
    assert.ok(extraRes.errors.some((e) => e.includes('E_MANIFEST_FILES_MISMATCH')));
  });

  it('S6-04: rejects Unix symlink, path traversal, BiDi/control chars, duplicates, ZIP bomb, ZIP64, multi-disk, encrypted, and CRC mismatch', async () => {
    const v = verifierMod();

    // Unix symlink (0o120777 << 16 => upper mode 0xA1FF, S_IFLNK = 0xA000)
    const symlinkZip = buildCustomZip([
      { name: 'link.txt', data: '/etc/passwd', externalAttrs: (0o120777 << 16) >>> 0 },
    ]);
    await assert.rejects(() => v.readAndVerifyZipArchive(symlinkZip), /E_ZIP_SYMLINK/);

    // Path traversal variants
    for (const badPath of ['../evil.txt', '/etc/passwd', 'C:\\evil.txt', 'a\\b.txt', 'a\u202eb.txt', 'a\x01b.txt']) {
      const badZip = buildCustomZip([{ name: badPath, data: 'x' }]);
      await assert.rejects(() => v.readAndVerifyZipArchive(badZip), /E_ZIP_PATH_TRAVERSAL/);
    }

    // Duplicate entry
    const dupZip = buildCustomZip([
      { name: 'dup.txt', data: '1' },
      { name: 'dup.txt', data: '2' },
    ]);
    await assert.rejects(() => v.readAndVerifyZipArchive(dupZip), /E_ZIP_DUPLICATE_ENTRY/);

    // ZIP bomb: compression ratio > 100x (50 KiB of zeros compresses to ~60 bytes => >800x)
    const bombZip = buildCustomZip([{ name: 'zeros.bin', data: Buffer.alloc(64 * 1024, 0) }]);
    await assert.rejects(() => v.readAndVerifyZipArchive(bombZip), /E_ZIP_BOMB/);

    // ZIP bomb: entry count limit
    const manyZip = buildCustomZip([
      { name: 'a.txt', data: 'a' },
      { name: 'b.txt', data: 'b' },
      { name: 'c.txt', data: 'c' },
    ]);
    await assert.rejects(() => v.readAndVerifyZipArchive(manyZip, { limits: { maxEntries: 2 } }), /E_ZIP_BOMB/);

    // ZIP64 extra field tag 0x0001
    const zip64Extra = Buffer.alloc(4);
    zip64Extra.writeUInt16LE(0x0001, 0);
    zip64Extra.writeUInt16LE(0, 2);
    const zip64Zip = buildCustomZip([{ name: 'a.txt', data: 'a', extra: zip64Extra }]);
    await assert.rejects(() => v.readAndVerifyZipArchive(zip64Zip), /E_ZIP64_FORBIDDEN/);

    // Multi-disk archive
    const multiDiskZip = buildCustomZip([{ name: 'a.txt', data: 'a' }], { diskNumber: 1 });
    await assert.rejects(() => v.readAndVerifyZipArchive(multiDiskZip), /E_ZIP_MULTIDISK_FORBIDDEN/);

    // Encrypted entry
    const encZip = buildCustomZip([{ name: 'a.txt', data: 'a', flags: 0x0001 }]);
    await assert.rejects(() => v.readAndVerifyZipArchive(encZip), /E_ZIP_ENCRYPTED_FORBIDDEN/);

    // CRC-32 mismatch
    const badCrcZip = buildCustomZip([{ name: 'a.txt', data: 'hello', crc: 0x12345678, lhCrc: 0x12345678 }]);
    await assert.rejects(() => v.readAndVerifyZipArchive(badCrcZip), /E_ZIP_CRC_MISMATCH/);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * S7: <sdk-id>.* Block Prefix Namespace Auto-Registration & Collision Guard
 * ═══════════════════════════════════════════════════════════════════════════════ */
describe('S7 — SDK Block Namespace Auto-Registration & Collision Guard', () => {
  it('S7-01: auto-registers all real lang-sdk + ext-sdk blocks globally with zero collisions', () => {
    const ns = nsMod();
    const descriptors = [];

    if (fs.existsSync(path.join(LANG_SDK_REPO, 'registry.json'))) {
      const langReg = JSON.parse(fs.readFileSync(path.join(LANG_SDK_REPO, 'registry.json'), 'utf8'));
      for (const pkg of langReg.packages) {
        const blocksSpec = JSON.parse(
          fs.readFileSync(path.join(LANG_SDK_REPO, 'sdks', pkg.id, 'blocks', 'blocks.json'), 'utf8'),
        );
        descriptors.push({
          id: pkg.id,
          kind: 'lang',
          blockPrefix: pkg.blockPrefix,
          blocks: blocksSpec.blocks,
          sourceRepo: 'Codock-lang-sdk',
        });
      }
    }

    if (fs.existsSync(path.join(EXT_SDK_REPO, 'registry.json'))) {
      const extReg = JSON.parse(fs.readFileSync(path.join(EXT_SDK_REPO, 'registry.json'), 'utf8'));
      for (const pkg of extReg.packages) {
        descriptors.push({
          id: pkg.id,
          kind: 'ext',
          blockPrefix: `${pkg.id}.`,
          blocks: pkg.blocks,
          sourceRepo: 'Codock-ext-sdk',
        });
      }
    }

    if (descriptors.length > 0) {
      const audit = ns.auditGlobalSdkNamespaces(descriptors);
      assert.equal(audit.ok, true, audit.errors.map((e) => e.message).join(' | '));
      assert.equal(audit.packages.length, 7);
      assert.equal(audit.totalBlocks, 28);
    }
  });

  it('S7-02: rejects prefix violations, blockPrefix mismatch, collisions, reserved prefixes, and proto keys atomically', () => {
    const ns = nsMod();
    const reg = new ns.SdkBlockNamespaceRegistry();

    // Valid registration
    const r1 = reg.registerPackage({
      id: 'alpha',
      kind: 'lang',
      blockPrefix: 'alpha.',
      blocks: [{ type: 'alpha.init' }, { type: 'alpha.run' }],
    });
    assert.equal(r1.ok, true);
    assert.equal(reg.getBlockOwner('alpha.init'), 'alpha');

    // blockPrefix !== `${id}.`
    const badPrefix = reg.registerPackage({
      id: 'beta',
      kind: 'lang',
      blockPrefix: 'wrong.',
      blocks: [{ type: 'beta.go' }],
    });
    assert.equal(badPrefix.ok, false);
    assert.ok(badPrefix.errors.some((e) => e.code === 'E_BLOCK_PREFIX_MISMATCH'));
    assert.equal(reg.hasPackage('beta'), false, 'atomic rollback must not commit beta');

    // Block prefix violation (stealing alpha.* namespace)
    const steal = reg.registerPackage({
      id: 'gamma',
      kind: 'ext',
      blocks: ['gamma.ok', 'alpha.init'],
    });
    assert.equal(steal.ok, false);
    assert.ok(steal.errors.some((e) => e.code === 'E_BLOCK_NAMESPACE_VIOLATION'));
    assert.equal(reg.hasBlock('gamma.ok'), false, 'atomic rollback must not commit partial blocks');

    // Duplicate package ID across lang & ext
    const dupPkg = reg.registerPackage({
      id: 'alpha',
      kind: 'ext',
      blocks: ['alpha.ext-block'],
    });
    assert.equal(dupPkg.ok, false);
    assert.ok(dupPkg.errors.some((e) => e.code === 'E_DUPLICATE_PACKAGE_ID'));

    // Intra-SDK duplicate block ID
    const dupBlk = reg.registerPackage({
      id: 'delta',
      kind: 'ext',
      blocks: ['delta.same', 'delta.same'],
    });
    assert.equal(dupBlk.ok, false);
    assert.ok(dupBlk.errors.some((e) => e.code === 'E_BLOCK_COLLISION'));

    // Reserved prefixes sys- and mod-
    for (const badId of ['sys-core', 'mod-admin']) {
      const res = reg.registerPackage({ id: badId, kind: 'ext', blocks: [`${badId}.x`] });
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => e.code === 'E_RESERVED_SDK_ID'));
    }

    // Prototype pollution keys as SDK ID or block suffix
    for (const protoKey of ['__proto__', 'constructor', 'prototype']) {
      const res1 = reg.registerPackage({ id: protoKey, kind: 'ext', blocks: [] });
      assert.equal(res1.ok, false);
      assert.ok(res1.errors.some((e) => e.code === 'E_PROTO_POLLUTION'));

      const res2 = reg.registerPackage({ id: 'safe-sdk', kind: 'ext', blocks: [`safe-sdk.${protoKey}`] });
      assert.equal(res2.ok, false);
      assert.ok(res2.errors.some((e) => e.code === 'E_PROTO_POLLUTION'));
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * S8: "미검증" Badge Policy, Spoofing Rejection & UI Contract
 * ═══════════════════════════════════════════════════════════════════════════════ */
describe('S8 — Trust Badge Policy, Self-Declaration Spoofing & UI Contract', () => {
  it('S8-01: allows verified:true only for official 1st-party starters and forces 3rd-party to 미검증', () => {
    const t = trustMod();

    // Official lang starter
    const officialLang = t.evaluatePackageTrust({
      id: 'electron',
      kind: 'lang',
      verified: true,
      badge: '공식 검증됨',
      author: 'hiJiwho',
    });
    assert.equal(officialLang.verified, true);
    assert.equal(officialLang.badge, '공식 검증됨');
    assert.equal(officialLang.demoted, false);
    assert.equal(officialLang.tampered, false);

    // Official ext starter (ext registry uses badge: null for official verified)
    const officialExt = t.evaluatePackageTrust({
      id: 'web-bdm',
      kind: 'ext',
      verified: true,
      badge: null,
    });
    assert.equal(officialExt.verified, true);
    assert.equal(officialExt.badge, '공식 검증됨');
    assert.equal(officialExt.tampered, false);

    // 3rd-party claiming verified:true + badge:"공식 검증됨" -> forced demotion + violation recorded
    const spoofedThirdParty = t.evaluatePackageTrust({
      id: 'community-cool-sdk',
      kind: 'ext',
      verified: true,
      badge: '공식 검증됨',
      author: 'random-user',
    });
    assert.equal(spoofedThirdParty.verified, false);
    assert.equal(spoofedThirdParty.badge, '미검증');
    assert.equal(spoofedThirdParty.demoted, true);
    assert.ok(spoofedThirdParty.violations.some((v) => v.code === 'E_UNVERIFIED_SPOOFING_DEMOTED'));

    // Official verified with tampered badge -> E_BADGE_TAMPER
    const tamperedOfficial = t.evaluatePackageTrust({
      id: 'flutter',
      kind: 'lang',
      verified: true,
      badge: '가짜 배지',
      author: 'hiJiwho',
    });
    assert.equal(tamperedOfficial.tampered, true);
    assert.equal(tamperedOfficial.verified, false);
    assert.ok(tamperedOfficial.violations.some((v) => v.code === 'E_BADGE_TAMPER'));
  });

  it('S8-02: rejects manifest self-declaration of verified/official/badge with E_VERIFIED_SPOOFING (1st-party no exception)', () => {
    const t = trustMod();
    for (const field of ['verified', 'official', 'badge']) {
      const check = t.assertNoManifestTrustSelfDeclaration({
        id: 'electron', // 1st-party starter — still NO exception!
        version: '1.0.0',
        [field]: field === 'badge' ? '공식 검증됨' : true,
      });
      assert.equal(check.ok, false);
      assert.equal(check.violations[0].code, 'E_VERIFIED_SPOOFING');
      assert.equal(check.violations[0].field, field);
    }

    const clean = t.assertNoManifestTrustSelfDeclaration({ id: 'electron', version: '1.0.0' });
    assert.equal(clean.ok, true);
    assert.equal(clean.violations.length, 0);
  });

  it('S8-03: enforces UI contract (aria-label, 미검증 badge, https allowlist links, zero innerHTML/dangerouslySetInnerHTML)', () => {
    const t = trustMod();

    // Store list items model
    const items = t.buildSdkStoreListItems([
      {
        id: 'web-bdm',
        name: 'Web BDM',
        version: '1.0.0',
        kind: 'ext',
        verified: true,
        badge: null,
        url: 'https://adds.sdks.codock.753210.xyz/dist/web-bdm-1.0.0.zip',
        blocks: ['web-bdm.meal-alarm'],
      },
      {
        id: 'third-party-ext',
        name: 'Community Ext',
        version: '0.1.0',
        kind: 'ext',
        verified: true, // spoof attempt
        badge: '공식 검증됨',
        url: 'javascript:alert(1)',
        homepage: 'https://evil.example.com/phish',
        blocks: ['third-party-ext.hello'],
      },
    ]);

    assert.equal(items[0].badgeView.label, '공식 검증됨');
    assert.ok(items[0].badgeView.ariaLabel.includes('공식 검증됨'));
    assert.equal(items[0].safeDownloadUrl, 'https://adds.sdks.codock.753210.xyz/dist/web-bdm-1.0.0.zip');

    assert.equal(items[1].badgeView.label, '미검증');
    assert.ok(items[1].badgeView.ariaLabel.includes('미검증'));
    assert.equal(items[1].trust.demoted, true);
    assert.equal(items[1].safeDownloadUrl, null, 'javascript: URL must be blocked');
    assert.equal(items[1].safeDeveloperUrl, null, 'non-allowlisted host must be blocked');

    // Static contract check on React UI files
    const badgeSrc = fs.readFileSync(path.join(ROOT, 'src/components/SdkTrustBadge.tsx'), 'utf8');
    const panelSrc = fs.readFileSync(path.join(ROOT, 'src/panels/SdkStorePanel.tsx'), 'utf8');

    for (const [name, src] of [
      ['SdkTrustBadge.tsx', badgeSrc],
      ['SdkStorePanel.tsx', panelSrc],
    ]) {
      assert.ok(!src.includes('dangerouslySetInnerHTML'), `${name} must not use dangerouslySetInnerHTML`);
      assert.ok(!src.includes('innerHTML'), `${name} must not use innerHTML`);
      assert.ok(src.includes('aria-label'), `${name} must expose aria-label`);
    }
    assert.ok(badgeSrc.includes('role="status"'));
    assert.ok(panelSrc.includes('SdkTrustBadge'));
    assert.ok(panelSrc.includes('rel="noopener noreferrer"'));
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * S11: Standalone App (lang) vs Bo-dock Module (ext) Platform Boundary Enforcement
 * ═══════════════════════════════════════════════════════════════════════════════ */
describe('S11 — Standalone App vs Bo-dock Module Boundary (No BodockSDK in lang SDKs)', () => {
  it('S11-01: rejects lang ZIP containing BodockSDK references in templates, blocks, build, or manifest', async () => {
    const v = verifierMod();

    const forbiddenSamples = [
      { file: 'templates/index.html', content: '<script src="bodock-sdk.js"></script>' },
      { file: 'templates/app.js', content: 'window.BodockSDK.getMeal();' },
      { file: 'blocks/index.mjs', content: 'import { BodockSDK } from "@bodock/sdk";' },
      { file: 'build/helper.mjs', content: 'const api = bodockSdk.init();' },
      { file: 'templates/pkg.json', content: '{"dependencies":{"bodock-sdk":"^2.0.0"}}' },
    ];

    for (const sample of forbiddenSamples) {
      const blocksJson = JSON.stringify({
        sdkId: 'bad-lang',
        blocks: [{ type: 'bad-lang.run', label: 'Run' }],
      });
      const baseFiles = new Map([
        ['blocks/blocks.json', new Uint8Array(Buffer.from(blocksJson, 'utf8'))],
        ['blocks/index.mjs', new Uint8Array(Buffer.from('export const ok = true;\n', 'utf8'))],
      ]);
      baseFiles.set(sample.file, new Uint8Array(Buffer.from(sample.content, 'utf8')));

      const payloadSha = await v.computeLangPayloadSha256(baseFiles);
      const manifest = {
        schemaVersion: 1,
        id: 'bad-lang',
        name: 'Bad Lang',
        version: '1.0.0',
        kind: 'lang',
        entry: 'blocks/index.mjs',
        files: Array.from(baseFiles.keys()).sort(),
        sha256: payloadSha,
      };
      const zipEntries = [
        ...Array.from(baseFiles.entries()).map(([name, data]) => ({ name, data })),
        { name: 'sdk.manifest.json', data: JSON.stringify(manifest) },
      ];
      const zipBytes = buildCustomZip(zipEntries);
      const res = await v.verifySdkPackageZip(zipBytes, {
        id: 'bad-lang',
        version: '1.0.0',
        kind: 'lang',
        sha256: sha256HexSync(zipBytes),
        manifestPayloadSha256: payloadSha,
        sizeBytes: zipBytes.byteLength,
        blockCount: 1,
      });

      assert.equal(res.ok, false, `Expected rejection for ${sample.file} (${sample.content})`);
      assert.ok(
        res.errors.some((e) => e.includes('E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP')),
        `Expected E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP for ${sample.file}, got: ${res.errors.join(' | ')}`,
      );
      assert.equal(res.requiresBodockSdk, false);
      assert.equal(res.boundaryLabel, '독립 앱 · BodockSDK 미사용');
    }
  });

  it('S11-02: allows BodockSDK references inside ext ZIP packages (real web-bdm + synthetic ext)', async () => {
    const v = verifierMod();

    // Real ext-sdk web-bdm-1.0.0.zip bundles build/vendor/bodock-sdk.js and must pass
    const extRegPath = path.join(EXT_SDK_REPO, 'registry.json');
    if (fs.existsSync(extRegPath)) {
      const extReg = JSON.parse(fs.readFileSync(extRegPath, 'utf8'));
      const webBdm = extReg.packages.find((p) => p.id === 'web-bdm');
      const zipBytes = new Uint8Array(
        fs.readFileSync(path.join(EXT_SDK_REPO, 'dist', `${webBdm.id}-${webBdm.version}.zip`)),
      );
      const res = await v.verifySdkPackageZip(zipBytes, webBdm);
      assert.equal(res.ok, true, res.errors.join(' | '));
      assert.equal(res.requiresBodockSdk, true);
      assert.equal(res.boundaryLabel, '보독 모듈 · BodockSDK 사용');
      assert.ok(res.files.has('build/vendor/bodock-sdk.js'));
    }

    // Direct assertSdkPlatformBoundary check for ext with BodockSDK
    const extFiles = new Map([
      ['build/exporter.mjs', new Uint8Array(Buffer.from('window.BodockSDK.toast("ok");'))],
    ]);
    const boundary = v.assertSdkPlatformBoundary('ext', extFiles);
    assert.equal(boundary.ok, true);
    assert.equal(boundary.requiresBodockSdk, true);
    assert.equal(boundary.boundaryLabel, '보독 모듈 · BodockSDK 사용');
  });

  it('S11-03: verifies all 5 real Codock-lang-sdk starter packages pass standalone boundary check', async () => {
    const v = verifierMod();
    const langRegPath = path.join(LANG_SDK_REPO, 'registry.json');
    if (!fs.existsSync(langRegPath)) return;
    const langReg = JSON.parse(fs.readFileSync(langRegPath, 'utf8'));
    assert.equal(langReg.packages.length, 5);

    for (const pkg of langReg.packages) {
      const zipBytes = new Uint8Array(
        fs.readFileSync(path.join(LANG_SDK_REPO, 'packages', `${pkg.id}-${pkg.version}.zip`)),
      );
      const res = await v.verifySdkPackageZip(zipBytes, pkg, {
        allowLegacyLangManifestVerifiedField: true,
      });
      assert.equal(res.ok, true, `Expected real lang-sdk "${pkg.id}" to pass boundary check, got: ${res.errors.join(' | ')}`);
      assert.equal(res.requiresBodockSdk, false);
      assert.equal(res.boundaryLabel, '독립 앱 · BodockSDK 미사용');
    }
  });

  it('S11-04: enforces requiresBodockSdk:false in registry/namespace and exposes boundary labels in trust policy & UI', () => {
    const c = clientMod();
    const ns = nsMod();
    const t = trustMod();

    // Registry client enforces requiresBodockSdk: false on valid lang packages
    const validLang = c.validateLangRegistryPayload(c.BUNDLED_LANG_REGISTRY_SNAPSHOT);
    assert.equal(validLang.ok, true);
    for (const pkg of validLang.value.packages) {
      assert.equal(pkg.requiresBodockSdk, false);
      assert.equal(pkg.trust.boundaryLabel, '독립 앱 · BodockSDK 미사용');
    }

    // Registry client rejects lang package with requiresBodockSdk: true
    const tamperedLang = JSON.parse(JSON.stringify(c.BUNDLED_LANG_REGISTRY_SNAPSHOT));
    tamperedLang.packages[0].requiresBodockSdk = true;
    const badLang = c.validateLangRegistryPayload(tamperedLang);
    assert.equal(badLang.ok, false);
    assert.ok(badLang.errors.some((e) => e.includes('E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP')));

    // Namespace registry rejects lang package declaring requiresBodockSdk: true & attaches boundaryLabel
    const reg = new ns.SdkBlockNamespaceRegistry();
    const badNs = reg.registerPackage({
      id: 'bad-standalone',
      kind: 'lang',
      requiresBodockSdk: true,
      blocks: [{ type: 'bad-standalone.run' }],
    });
    assert.equal(badNs.ok, false);
    assert.ok(badNs.errors.some((e) => e.code === 'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP'));

    const okLangNs = reg.registerPackage({
      id: 'good-standalone',
      kind: 'lang',
      blocks: [{ type: 'good-standalone.run' }],
    });
    assert.equal(okLangNs.ok, true);
    assert.equal(okLangNs.registered.requiresBodockSdk, false);
    assert.equal(okLangNs.registered.boundaryLabel, '독립 앱 · BodockSDK 미사용');

    const okExtNs = reg.registerPackage({
      id: 'good-module',
      kind: 'ext',
      blocks: ['good-module.widget'],
    });
    assert.equal(okExtNs.ok, true);
    assert.equal(okExtNs.registered.requiresBodockSdk, true);
    assert.equal(okExtNs.registered.boundaryLabel, '보독 모듈 · BodockSDK 사용');

    // UI store items & SdkStorePanel.tsx contract
    const storeItems = t.buildSdkStoreListItems([
      { id: 'electron', name: 'Electron', version: '1.0.0', kind: 'lang', verified: true, badge: '공식 검증됨', author: 'hiJiwho' },
      { id: 'web-bdm', name: 'Web BDM', version: '1.0.0', kind: 'ext', verified: true, badge: null },
    ]);
    assert.equal(storeItems[0].requiresBodockSdk, false);
    assert.equal(storeItems[0].boundaryLabel, '독립 앱 · BodockSDK 미사용');
    assert.equal(storeItems[1].requiresBodockSdk, true);
    assert.equal(storeItems[1].boundaryLabel, '보독 모듈 · BodockSDK 사용');

    const panelSrc = fs.readFileSync(path.join(ROOT, 'src/panels/SdkStorePanel.tsx'), 'utf8');
    assert.ok(panelSrc.includes('item.boundaryLabel'));
    assert.ok(panelSrc.includes('data-sdk-requires-bodock'));
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * S12: defaultInflateRaw Uint8Array/Cancel Fix + Google OAuth Popup & Electron Loopback
 * ═══════════════════════════════════════════════════════════════════════════════ */
describe('S12 — defaultInflateRaw Node 22 compat & Google OAuth Popup / Electron Loopback', () => {
  it('S12-01: defaultInflateRaw passes Uint8Array (not ArrayBuffer) and never hangs on write failure', async () => {
    const v = verifierMod();
    const original = new TextEncoder().encode('hello node 22 DecompressionStream!');
    const deflated = new Uint8Array(zlib.deflateRawSync(Buffer.from(original)));
    const inflated = await v.defaultInflateRaw(deflated, 1024 * 1024);
    assert.deepEqual(Buffer.from(inflated), Buffer.from(original));

    // Verify with a fake DecompressionStream that strictly rejects ArrayBuffer
    const OrigDS = globalThis.DecompressionStream;
    try {
      class StrictUint8ArrayDS {
        constructor(format) {
          assert.equal(format, 'deflate-raw');
          const inner = new OrigDS(format);
          this.readable = inner.readable;
          const innerWriter = inner.writable.getWriter();
          this.writable = new WritableStream({
            async write(chunk) {
              if (!(chunk instanceof Uint8Array)) {
                throw new TypeError('ERR_INVALID_ARG_TYPE: chunk must be Uint8Array');
              }
              await innerWriter.write(chunk);
            },
            async close() {
              await innerWriter.close();
            },
            async abort(reason) {
              await innerWriter.abort(reason);
            },
          });
        }
      }
      globalThis.DecompressionStream = StrictUint8ArrayDS;
      const out = await v.defaultInflateRaw(deflated, 1024 * 1024);
      assert.deepEqual(Buffer.from(out), Buffer.from(original));

      // Verify failing writer cancels reader immediately instead of hanging
      class FailingWriteDS {
        constructor() {
          this.readable = new ReadableStream({ start() {} });
          this.writable = new WritableStream({
            write() {
              throw new TypeError('Simulated write failure');
            },
          });
        }
      }
      globalThis.DecompressionStream = FailingWriteDS;
      await assert.rejects(
        () =>
          Promise.race([
            v.defaultInflateRaw(deflated, 1024),
            new Promise((_, reject) => setTimeout(() => reject(new Error('HUNG!')), 500)),
          ]),
        /Simulated write failure/,
      );
    } finally {
      globalThis.DecompressionStream = OrigDS;
    }
  });

  it('S12-02: web Google OAuth uses popup + postMessage with zero top-level redirects', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
    assert.ok(src.includes("const LOGIN_ORIGIN_BASE = 'https://login.bodock.753210.xyz/';"));
    assert.ok(src.includes('window.open('));
    assert.ok(src.includes("data.type !== 'bodock-oauth-result'"));
    assert.ok(src.includes("window.location.protocol === 'file:'"));
    assert.ok(src.includes('startLoopbackLogin'));

    // Ensure no top-level redirect calls exist
    assert.ok(!/location\.href\s*=/.test(src), 'Must not assign location.href');
    assert.ok(!/location\.replace\s*\(/.test(src), 'Must not call location.replace');
    assert.ok(!/location\.assign\s*\(/.test(src), 'Must not call location.assign');
  });

  it('S12-03: Electron OAuth popup allowlist restricts window.open & child navigation hosts', () => {
    const oauth = require(path.join(ROOT, 'dist-electron/electron/oauthPopup.js'));

    // Only login.bodock.753210.xyz with app=codock may open in-app popup
    assert.equal(
      oauth.isAllowedOAuthPopupOpenUrl('https://login.bodock.753210.xyz/?app=codock&target=web&scope=drive.appdata'),
      true,
    );
    assert.equal(oauth.isAllowedOAuthPopupOpenUrl('https://login.bodock.753210.xyz/?app=other'), false);
    assert.equal(oauth.isAllowedOAuthPopupOpenUrl('http://login.bodock.753210.xyz/?app=codock'), false);
    assert.equal(oauth.isAllowedOAuthPopupOpenUrl('https://evil.example.com/?app=codock'), false);
    assert.equal(oauth.isAllowedOAuthPopupOpenUrl('https://login.bodock.753210.xyz:8443/?app=codock'), false);

    // Child window navigation allowlist
    assert.equal(oauth.isAllowedOAuthNavigationUrl('https://login.bodock.753210.xyz/callback'), true);
    assert.equal(oauth.isAllowedOAuthNavigationUrl('https://accounts.google.com/o/oauth2/v2/auth'), true);
    assert.equal(oauth.isAllowedOAuthNavigationUrl('https://ssl.gstatic.com/accounts/static/logo.png'), true);
    assert.equal(oauth.isAllowedOAuthNavigationUrl('https://myaccount.google.com/'), true);
    assert.equal(oauth.isAllowedOAuthNavigationUrl('https://evil.example.com/phish'), false);
    assert.equal(oauth.isAllowedOAuthNavigationUrl('http://accounts.google.com/'), false);

    // Sandboxed BrowserWindow options
    const opts = oauth.buildElectronOAuthPopupWindowOptions();
    assert.equal(opts.webPreferences.nodeIntegration, false);
    assert.equal(opts.webPreferences.contextIsolation, true);
    assert.equal(opts.webPreferences.sandbox, true);

    // Verify electron/main.ts wires setWindowOpenHandler + did-create-window + IPC
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    assert.ok(mainSrc.includes('isAllowedOAuthPopupOpenUrl(url)'));
    assert.ok(mainSrc.includes('did-create-window'));
    assert.ok(mainSrc.includes('isAllowedOAuthNavigationUrl'));
    assert.ok(mainSrc.includes("ipcMain.handle('oauth:startLoopbackLogin'"));
    assert.ok(mainSrc.includes('shell.openExternal'));
  });

  it('S12-04: loopback 127.0.0.1 OAuth server accepts matching state and rejects mismatched state', async () => {
    const oauth = require(path.join(ROOT, 'dist-electron/electron/oauthPopup.js'));

    // Valid callback
    const srv1 = await oauth.createLoopbackOAuthServer({ expectedState: 'state-ok-123', timeoutMs: 5000 });
    assert.ok(srv1.port > 0);
    assert.ok(srv1.redirectUrl.startsWith('http://127.0.0.1:'));
    assert.ok(srv1.loginUrl.includes('target=desktop'));
    assert.ok(srv1.loginUrl.includes(`port=${srv1.port}`));

    const cbUrl = `${srv1.redirectUrl}?auth=success&accessToken=tok-abc&email=user%40example.com&state=state-ok-123`;
    const resp1 = await fetch(cbUrl);
    assert.equal(resp1.status, 200);
    const res1 = await srv1.waitForResult();
    assert.equal(res1.ok, true);
    assert.equal(res1.accessToken, 'tok-abc');
    assert.equal(res1.email, 'user@example.com');
    assert.equal(res1.state, 'state-ok-123');

    // Mismatched state callback -> rejected 400
    const srv2 = await oauth.createLoopbackOAuthServer({ expectedState: 'expected-state', timeoutMs: 5000 });
    const resp2 = await fetch(`${srv2.redirectUrl}?auth=success&accessToken=tok-evil&state=wrong-state`);
    assert.equal(resp2.status, 400);
    const res2 = await srv2.waitForResult();
    assert.equal(res2.ok, false);
    assert.ok(res2.error.includes('state'));
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const {
  validateElectronRuntimeDir,
  exportElectronApp,
  retryFsOperation,
  resolveRuntimeFetch,
} = require('../dist-electron/electron/exporters/electronExporter.js');

const ELECTRON_VERSION = '35.2.0';

function makeValidAsarBuffer(jsonStr = '{"files":{}}') {
  const jsonBuf = Buffer.from(jsonStr, 'utf8');
  const padding = (4 - (jsonBuf.length % 4)) % 4;
  const headerPayloadSize = 8 + jsonBuf.length + padding;
  const headerPickleSize = 4 + headerPayloadSize;
  const buf = Buffer.alloc(8 + headerPickleSize);
  buf.writeUInt32LE(4, 0);
  buf.writeUInt32LE(headerPickleSize, 4);
  buf.writeUInt32LE(headerPayloadSize, 8);
  buf.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(buf, 16);
  return buf;
}

function populateValidRuntime(dir, platform) {
  if (platform.startsWith('darwin-')) {
    const exe = path.join(dir, 'Electron.app', 'Contents', 'MacOS', 'Electron');
    const asar = path.join(dir, 'Electron.app', 'Contents', 'Resources', 'default_app.asar');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.mkdirSync(path.dirname(asar), { recursive: true });
    fs.writeFileSync(exe, Buffer.from('mock-darwin-electron'));
    fs.writeFileSync(asar, makeValidAsarBuffer());
    return;
  }
  const exe = path.join(dir, platform === 'win32-x64' ? 'electron.exe' : 'electron');
  const asar = path.join(dir, 'resources', 'default_app.asar');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.mkdirSync(path.dirname(asar), { recursive: true });
  fs.writeFileSync(exe, Buffer.from(`mock-${platform}-electron`));
  fs.writeFileSync(asar, makeValidAsarBuffer());
}

async function makeMockRuntimeZipBuffer(platform, { corruptAsar = false } = {}) {
  const zip = new JSZip();
  const asarContent = corruptAsar ? Buffer.from('NOT-AN-ASAR-AT-ALL-BROKEN') : makeValidAsarBuffer();
  if (platform.startsWith('darwin-')) {
    zip.file('Electron.app/Contents/MacOS/Electron', Buffer.from('mock-darwin-electron'));
    zip.file('Electron.app/Contents/Resources/default_app.asar', asarContent);
  } else {
    zip.file(platform === 'win32-x64' ? 'electron.exe' : 'electron', Buffer.from(`mock-${platform}-electron`));
    zip.file('resources/default_app.asar', asarContent);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function makeChunkedStream(buf, chunkSize = 64) {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= buf.length) {
        controller.close();
        return;
      }
      const next = buf.subarray(offset, Math.min(offset + chunkSize, buf.length));
      offset += next.length;
      controller.enqueue(new Uint8Array(next));
    },
  });
}

function assertNoCacheLeftovers(cacheParent, cachePlatformDir) {
  assert.equal(fs.existsSync(cachePlatformDir), false, 'invalid cache platform dir must not remain');
  if (fs.existsSync(cacheParent)) {
    const leftovers = fs
      .readdirSync(cacheParent)
      .filter((name) => name.includes('.staging-') || name.includes('.download-'));
    assert.deepEqual(leftovers, [], 'no .staging-* or .download-* leftovers may remain');
  }
}

function makeSampleProject() {
  return {
    meta: {
      id: 'cache-test-app',
      name: 'Cache Test App',
      version: '1.0.0',
      author: 'tester',
      description: 'Electron cache test',
      category: 'tools',
      projectKind: 'electron-app',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'Container' },
        isCanvas: true,
        props: {},
        displayName: 'Container',
        custom: {},
        hidden: false,
        nodes: ['t1'],
        linkedNodes: {},
      },
      t1: {
        type: { resolvedName: 'Text' },
        isCanvas: false,
        props: { text: 'Hello' },
        displayName: 'Text',
        custom: {},
        hidden: false,
        parent: 'ROOT',
        nodes: [],
        linkedNodes: {},
      },
    }),
    tsCode: '',
  };
}

function withTempHome(fn) {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-cache-home-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  process.env.HOME = tmpHome;
  process.env.USERPROFILE = tmpHome;
  return Promise.resolve()
    .then(() => fn(tmpHome))
    .finally(() => {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = prevUserProfile;
      fs.rmSync(tmpHome, { recursive: true, force: true });
    });
}

describe('Electron runtime cache validator & self-healing', () => {
  it('accepts valid runtime directories for win32-x64, linux-x64, and darwin-arm64', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-rt-valid-'));
    try {
      for (const platform of ['win32-x64', 'linux-x64', 'darwin-arm64']) {
        const dir = path.join(tmpRoot, platform);
        populateValidRuntime(dir, platform);
        const res = validateElectronRuntimeDir(dir, platform);
        assert.equal(res.valid, true, `${platform} should be valid: ${res.reason}`);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects corrupt default_app.asar (bad magic, oversized header, truncated)', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-rt-bad-asar-'));
    try {
      const dirBadMagic = path.join(tmpRoot, 'bad-magic');
      populateValidRuntime(dirBadMagic, 'win32-x64');
      const badMagicBuf = makeValidAsarBuffer();
      badMagicBuf.writeUInt32LE(99, 0);
      fs.writeFileSync(path.join(dirBadMagic, 'resources', 'default_app.asar'), badMagicBuf);
      assert.equal(validateElectronRuntimeDir(dirBadMagic, 'win32-x64').valid, false);

      const dirBadSize = path.join(tmpRoot, 'bad-size');
      populateValidRuntime(dirBadSize, 'win32-x64');
      const badSizeBuf = makeValidAsarBuffer();
      badSizeBuf.writeUInt32LE(999999, 4);
      fs.writeFileSync(path.join(dirBadSize, 'resources', 'default_app.asar'), badSizeBuf);
      assert.equal(validateElectronRuntimeDir(dirBadSize, 'win32-x64').valid, false);

      const dirTiny = path.join(tmpRoot, 'tiny');
      populateValidRuntime(dirTiny, 'linux-x64');
      fs.writeFileSync(path.join(dirTiny, 'resources', 'default_app.asar'), Buffer.from('tiny'));
      assert.equal(validateElectronRuntimeDir(dirTiny, 'linux-x64').valid, false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects empty or partial runtime directories', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-rt-partial-'));
    try {
      const emptyDir = path.join(tmpRoot, 'empty');
      fs.mkdirSync(emptyDir, { recursive: true });
      assert.equal(validateElectronRuntimeDir(emptyDir, 'win32-x64').valid, false);

      const partialDir = path.join(tmpRoot, 'partial');
      fs.mkdirSync(partialDir, { recursive: true });
      fs.writeFileSync(path.join(partialDir, 'electron.exe'), Buffer.from('exe'));
      assert.equal(validateElectronRuntimeDir(partialDir, 'win32-x64').valid, false);

      const emptyExeDir = path.join(tmpRoot, 'empty-exe');
      populateValidRuntime(emptyExeDir, 'win32-x64');
      fs.writeFileSync(path.join(emptyExeDir, 'electron.exe'), Buffer.alloc(0));
      assert.equal(validateElectronRuntimeDir(emptyExeDir, 'win32-x64').valid, false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('heals corrupt/partial cache by deleting and re-downloading via injected fetchFn when autoDownloadRuntime is true', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      populateValidRuntime(cachePlatformDir, 'win32-x64');
      fs.writeFileSync(path.join(cachePlatformDir, 'resources', 'default_app.asar'), Buffer.from('CORRUPT-DATA-0000'));
      // Also plant a stale staging dir to ensure stale cleanup works
      const staleStaging = path.join(cacheParent, 'win32-x64.staging-99999-1000');
      fs.mkdirSync(staleStaging, { recursive: true });
      fs.writeFileSync(path.join(staleStaging, 'leftover.tmp'), 'stale');

      const outDir = path.join(tmpHome, 'out');
      const zipBuf = await makeMockRuntimeZipBuffer('win32-x64');
      let fetchCount = 0;
      const mockFetch = async () => {
        fetchCount += 1;
        return new Response(makeChunkedStream(zipBuf, 32), {
          status: 200,
          headers: { 'content-length': String(zipBuf.length) },
        });
      };

      const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: { fetchFn: mockFetch, retryBaseDelayMs: 5 },
      });

      assert.equal(fetchCount, 1, 'corrupt cache should trigger re-download');
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.equal(path.basename(results[0].outputPath), 'cache-test-app-win32-x64');
      assert.equal(fs.statSync(results[0].outputPath).isDirectory(), true, 'outputPath must be runnable folder');
      assert.equal(validateElectronRuntimeDir(cachePlatformDir, 'win32-x64').valid, true);

      // Verify executable & asar contents match
      assert.deepEqual(
        fs.readFileSync(path.join(results[0].outputPath, 'electron.exe')),
        Buffer.from('mock-win32-x64-electron')
      );
      assert.deepEqual(
        fs.readFileSync(path.join(results[0].outputPath, 'resources', 'default_app.asar')),
        makeValidAsarBuffer()
      );
      assert.equal(fs.existsSync(path.join(results[0].outputPath, 'resources', 'app', 'main.js')), true);

      // Verify zero .staging-* / .download-* leftovers including previously stale ones
      const leftovers = fs
        .readdirSync(cacheParent)
        .filter((name) => name.includes('.staging-') || name.includes('.download-'));
      assert.deepEqual(leftovers, []);
    });
  });

  it('returns honest ok:false (RUNTIME_DOWNLOAD_FAILED) and cleans up when downloaded archive fails validation', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');
      const badZipBuf = await makeMockRuntimeZipBuffer('win32-x64', { corruptAsar: true });
      let fetchCalls = 0;

      const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () => {
            fetchCalls += 1;
            return new Response(badZipBuf, {
              status: 200,
              headers: { 'content-length': String(badZipBuf.length) },
            });
          },
          maxRetries: 2,
          retryBaseDelayMs: 5,
        },
      });

      assert.equal(fetchCalls, 1, 'archive validation failure should not waste retries');
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false, 'must NOT silently fall back to ok:true stub ZIP');
      assert.equal(results[0].errorCode, 'RUNTIME_DOWNLOAD_FAILED');
      assert.equal(results[0].outputPath, undefined);
      assert.match(results[0].message, /런타임 검증 실패/);
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);

      // Ensure no stub .zip was written into outDir
      const outEntries = fs.existsSync(outDir) ? fs.readdirSync(outDir) : [];
      assert.deepEqual(outEntries, [], 'must not emit stub bundle ZIP on auto-download failure');
    });
  });

  it('returns honest ok:false (RUNTIME_DOWNLOAD_FAILED) on network throw and HTTP 500 without stub ZIP fallback', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');

      // 1) Network error
      const netResults = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () => {
            throw new TypeError('fetch failed: ECONNRESET');
          },
          maxRetries: 1,
          retryBaseDelayMs: 5,
        },
      });
      assert.equal(netResults.length, 1);
      assert.equal(netResults[0].ok, false);
      assert.equal(netResults[0].errorCode, 'RUNTIME_DOWNLOAD_FAILED');
      assert.match(netResults[0].message, /ECONNRESET/);
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);
      assert.deepEqual(fs.readdirSync(outDir), []);

      // 2) HTTP 500
      const http500Results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () => new Response('Internal Server Error', { status: 500 }),
          maxRetries: 1,
          retryBaseDelayMs: 5,
        },
      });
      assert.equal(http500Results.length, 1);
      assert.equal(http500Results[0].ok, false);
      assert.equal(http500Results[0].errorCode, 'RUNTIME_DOWNLOAD_FAILED');
      assert.match(http500Results[0].message, /500/);
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);
      assert.deepEqual(fs.readdirSync(outDir), []);
    });
  });

  it('fails and cleans up on mid-stream error or Content-Length mismatch', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');
      const zipBuf = await makeMockRuntimeZipBuffer('win32-x64');

      // 1) Mid-stream body error
      const errStreamResults = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () => {
            let sent = false;
            const stream = new ReadableStream({
              pull(controller) {
                if (!sent) {
                  sent = true;
                  controller.enqueue(new Uint8Array(zipBuf.subarray(0, 32)));
                } else {
                  controller.error(new Error('stream broken mid-download'));
                }
              },
            });
            return new Response(stream, {
              status: 200,
              headers: { 'content-length': String(zipBuf.length) },
            });
          },
          maxRetries: 1,
          retryBaseDelayMs: 5,
        },
      });
      assert.equal(errStreamResults[0].ok, false);
      assert.equal(errStreamResults[0].errorCode, 'RUNTIME_DOWNLOAD_FAILED');
      assert.match(errStreamResults[0].message, /stream broken mid-download/);
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);

      // 2) Content-Length mismatch (truncated stream)
      const truncated = zipBuf.subarray(0, Math.floor(zipBuf.length / 2));
      const mismatchResults = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () =>
            new Response(makeChunkedStream(truncated, 32), {
              status: 200,
              headers: { 'content-length': String(zipBuf.length) },
            }),
          maxRetries: 1,
          retryBaseDelayMs: 5,
        },
      });
      assert.equal(mismatchResults[0].ok, false);
      assert.equal(mismatchResults[0].errorCode, 'RUNTIME_DOWNLOAD_FAILED');
      assert.match(mismatchResults[0].message, /불완전|Content-Length/);
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);
    });
  });

  it('aborts and cleans up when response body stalls past stallTimeoutMs', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');
      let readerCanceled = false;

      const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () => {
            const stalledStream = new ReadableStream({
              start(controller) {
                // Emit one small chunk, then stall forever (headers arrived, body hangs)
                controller.enqueue(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
              },
              cancel() {
                readerCanceled = true;
              },
            });
            return new Response(stalledStream, {
              status: 200,
              headers: { 'content-length': '10000' },
            });
          },
          stallTimeoutMs: 40,
          overallTimeoutMs: 200,
          maxRetries: 0,
        },
      });

      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false);
      assert.equal(results[0].errorCode, 'RUNTIME_DOWNLOAD_FAILED');
      assert.match(results[0].message, /타임아웃|aborted|중단/);
      assert.equal(readerCanceled, true, 'stalled body reader must be canceled on timeout');
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);
    });
  });

  it('respects caller AbortSignal during runtime download and marks canceled:true', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');
      const ac = new AbortController();

      const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        signal: ac.signal,
        runtimeDownload: {
          fetchFn: async () => {
            setTimeout(() => ac.abort(), 25);
            const slowStream = new ReadableStream({
              start() {
                // wait for caller abort
              },
            });
            return new Response(slowStream, { status: 200 });
          },
          stallTimeoutMs: 5_000,
          overallTimeoutMs: 10_000,
          maxRetries: 2,
        },
      });

      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false);
      assert.equal(results[0].canceled, true);
      assert.equal(results[0].errorCode, 'EXPORT_ABORTED');
      assertNoCacheLeftovers(cacheParent, cachePlatformDir);
    });
  });

  it('retries transient HTTP 500 / network failures and succeeds on subsequent attempt', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'linux-x64');
      const outDir = path.join(tmpHome, 'out');
      const zipBuf = await makeMockRuntimeZipBuffer('linux-x64');
      let attempts = 0;

      const results = await exportElectronApp(makeSampleProject(), ['linux-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async () => {
            attempts += 1;
            if (attempts === 1) {
              return new Response('Bad Gateway', { status: 502 });
            }
            if (attempts === 2) {
              throw new TypeError('temporary socket hang up');
            }
            return new Response(makeChunkedStream(zipBuf, 64), {
              status: 200,
              headers: { 'content-length': String(zipBuf.length) },
            });
          },
          maxRetries: 3,
          retryBaseDelayMs: 5,
        },
      });

      assert.equal(attempts, 3, 'should retry 502 and network error then succeed on 3rd attempt');
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.equal(fs.statSync(results[0].outputPath).isDirectory(), true);
      assert.equal(validateElectronRuntimeDir(cachePlatformDir, 'linux-x64').valid, true);
    });
  });

  it('resumes partial download via HTTP Range (206) when server advertises Accept-Ranges: bytes', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');
      const zipBuf = await makeMockRuntimeZipBuffer('win32-x64');
      const splitAt = Math.floor(zipBuf.length / 2);
      const seenRanges = [];

      const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true, {
        runtimeDownload: {
          fetchFn: async (_url, init) => {
            const rangeHeader = init?.headers?.Range || init?.headers?.range || null;
            seenRanges.push(rangeHeader);

            if (!rangeHeader) {
              let sent = false;
              const partialErrStream = new ReadableStream({
                pull(controller) {
                  if (!sent) {
                    sent = true;
                    controller.enqueue(new Uint8Array(zipBuf.subarray(0, splitAt)));
                  } else {
                    controller.error(new Error('connection dropped halfway'));
                  }
                },
              });
              return new Response(partialErrStream, {
                status: 200,
                headers: {
                  'accept-ranges': 'bytes',
                  'content-length': String(zipBuf.length),
                },
              });
            }

            assert.equal(rangeHeader, `bytes=${splitAt}-`);
            const rest = zipBuf.subarray(splitAt);
            return new Response(makeChunkedStream(rest, 64), {
              status: 206,
              headers: {
                'accept-ranges': 'bytes',
                'content-length': String(rest.length),
                'content-range': `bytes ${splitAt}-${zipBuf.length - 1}/${zipBuf.length}`,
              },
            });
          },
          maxRetries: 2,
          retryBaseDelayMs: 5,
        },
      });

      assert.deepEqual(seenRanges, [null, `bytes=${splitAt}-`]);
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.equal(validateElectronRuntimeDir(cachePlatformDir, 'win32-x64').valid, true);
    });
  });

  it('retries Windows file-lock errors (EBUSY, EPERM, ENOTEMPTY) and stops immediately on non-retryable errors', async () => {
    let calls = 0;
    const value = await retryFsOperation(
      async () => {
        calls += 1;
        if (calls === 1) {
          const e = new Error('resource busy');
          e.code = 'EBUSY';
          throw e;
        }
        if (calls === 2) {
          const e = new Error('operation not permitted');
          e.code = 'EPERM';
          throw e;
        }
        if (calls === 3) {
          const e = new Error('directory not empty');
          e.code = 'ENOTEMPTY';
          throw e;
        }
        return 'ok-after-lock';
      },
      { attempts: 5, delayMs: 2 }
    );
    assert.equal(value, 'ok-after-lock');
    assert.equal(calls, 4);

    // Exhausted retries should rethrow with original error code
    let exhaustedCalls = 0;
    await assert.rejects(
      () =>
        retryFsOperation(
          async () => {
            exhaustedCalls += 1;
            const e = new Error('still busy');
            e.code = 'EBUSY';
            throw e;
          },
          { attempts: 3, delayMs: 2 }
        ),
      (err) => err?.code === 'EBUSY'
    );
    assert.equal(exhaustedCalls, 3);

    // Non-retryable error (ENOENT) should not retry
    let nonRetryCalls = 0;
    await assert.rejects(
      () =>
        retryFsOperation(
          async () => {
            nonRetryCalls += 1;
            const e = new Error('missing');
            e.code = 'ENOENT';
            throw e;
          },
          { attempts: 5, delayMs: 2 }
        ),
      (err) => err?.code === 'ENOENT'
    );
    assert.equal(nonRetryCalls, 1);

    // resolveRuntimeFetch falls back to global fetch in Node environment
    assert.equal(typeof resolveRuntimeFetch(), 'function');
  });

  it('outputs bundle ZIP with actionable broken-cache warning when autoDownloadRuntime is false', async () => {
    await withTempHome(async (tmpHome) => {
      const cachePlatformDir = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`, 'win32-x64');
      populateValidRuntime(cachePlatformDir, 'win32-x64');
      fs.writeFileSync(path.join(cachePlatformDir, 'resources', 'default_app.asar'), Buffer.from('CORRUPT-DATA-0000'));

      const outDir = path.join(tmpHome, 'out');
      const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, false);
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.match(results[0].outputPath, /\.zip$/);
      assert.equal(fs.existsSync(cachePlatformDir), false, 'broken cache dir should be deleted');

      const warning = (results[0].warnings || []).join('\n');
      assert.ok(warning.includes(cachePlatformDir), 'warning must include cache path');
      assert.match(warning, /손상/);
      assert.match(warning, /런타임 자동 다운로드/);
      assert.match(warning, /삭제/);

      const zip = await JSZip.loadAsync(fs.readFileSync(results[0].outputPath));
      const readme = await zip.file('README_PACKAGING.md').async('string');
      assert.match(readme, /손상/);
      assert.ok(readme.includes(cachePlatformDir));
      assert.match(readme, /런타임 자동 다운로드/);
    });
  });
});

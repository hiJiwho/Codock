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
  return zip.generateAsync({ type: 'nodebuffer' });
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
      // Bad magic (first uint32LE != 4)
      const dirBadMagic = path.join(tmpRoot, 'bad-magic');
      populateValidRuntime(dirBadMagic, 'win32-x64');
      const badMagicBuf = makeValidAsarBuffer();
      badMagicBuf.writeUInt32LE(99, 0);
      fs.writeFileSync(path.join(dirBadMagic, 'resources', 'default_app.asar'), badMagicBuf);
      assert.equal(validateElectronRuntimeDir(dirBadMagic, 'win32-x64').valid, false);

      // Header size exceeds file size
      const dirBadSize = path.join(tmpRoot, 'bad-size');
      populateValidRuntime(dirBadSize, 'win32-x64');
      const badSizeBuf = makeValidAsarBuffer();
      badSizeBuf.writeUInt32LE(999999, 4);
      fs.writeFileSync(path.join(dirBadSize, 'resources', 'default_app.asar'), badSizeBuf);
      assert.equal(validateElectronRuntimeDir(dirBadSize, 'win32-x64').valid, false);

      // Truncated / too small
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
      // missing resources/default_app.asar
      assert.equal(validateElectronRuntimeDir(partialDir, 'win32-x64').valid, false);

      const emptyExeDir = path.join(tmpRoot, 'empty-exe');
      populateValidRuntime(emptyExeDir, 'win32-x64');
      fs.writeFileSync(path.join(emptyExeDir, 'electron.exe'), Buffer.alloc(0));
      assert.equal(validateElectronRuntimeDir(emptyExeDir, 'win32-x64').valid, false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('heals corrupt/partial cache by deleting and re-downloading when autoDownloadRuntime is true', async () => {
    await withTempHome(async (tmpHome) => {
      const cachePlatformDir = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`, 'win32-x64');
      populateValidRuntime(cachePlatformDir, 'win32-x64');
      fs.writeFileSync(path.join(cachePlatformDir, 'resources', 'default_app.asar'), Buffer.from('CORRUPT-DATA-0000'));

      const outDir = path.join(tmpHome, 'out');
      const zipBuf = await makeMockRuntimeZipBuffer('win32-x64');
      let fetchCount = 0;
      const prevFetch = globalThis.fetch;
      globalThis.fetch = async () => {
        fetchCount += 1;
        return new Response(zipBuf, { status: 200 });
      };
      try {
        const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true);
        assert.equal(fetchCount, 1, 'corrupt cache should trigger re-download');
        assert.equal(results.length, 1);
        assert.equal(results[0].ok, true);
        assert.equal(path.basename(results[0].outputPath), 'cache-test-app-win32-x64');
        assert.equal(validateElectronRuntimeDir(cachePlatformDir, 'win32-x64').valid, true);
      } finally {
        globalThis.fetch = prevFetch;
      }
    });
  });

  it('cleans up staging dir and falls back to ZIP if downloaded archive fails validation', async () => {
    await withTempHome(async (tmpHome) => {
      const cacheParent = path.join(tmpHome, '.codock', 'electron-cache', `v${ELECTRON_VERSION}`);
      const cachePlatformDir = path.join(cacheParent, 'win32-x64');
      const outDir = path.join(tmpHome, 'out');
      const badZipBuf = await makeMockRuntimeZipBuffer('win32-x64', { corruptAsar: true });
      const prevFetch = globalThis.fetch;
      globalThis.fetch = async () => new Response(badZipBuf, { status: 200 });
      try {
        const results = await exportElectronApp(makeSampleProject(), ['win32-x64'], outDir, true);
        assert.equal(results.length, 1);
        assert.equal(results[0].ok, true);
        assert.match(results[0].outputPath, /\.zip$/);
        assert.ok(results[0].warnings?.some((w) => w.includes('런타임 검증 실패')));
        assert.equal(fs.existsSync(cachePlatformDir), false);
        if (fs.existsSync(cacheParent)) {
          const leftoverStaging = fs.readdirSync(cacheParent).filter((name) => name.includes('.staging-'));
          assert.equal(leftoverStaging.length, 0, 'staging dir must be cleaned on validation failure');
        }
      } finally {
        globalThis.fetch = prevFetch;
      }
    });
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

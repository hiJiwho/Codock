import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CloudflareTunnelManager } = require('../dist-electron/electron/mcp/tunnelManager.js');

describe('CloudflareTunnelManager stop/start race & timer cleanup', () => {
  it('settles an in-flight start() immediately when stop() is called without waiting for the 15s timeout', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-cf-fake-'));
    const isWin = process.platform === 'win32';
    const fakeBin = path.join(tmpDir, isWin ? 'fake-cloudflared.cmd' : 'fake-cloudflared.sh');
    if (isWin) {
      fs.writeFileSync(fakeBin, `@echo off\r\n"${process.execPath}" -e "setTimeout(() => {}, 30000)"\r\n`, 'utf8');
    } else {
      fs.writeFileSync(fakeBin, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    }
    const prevBin = process.env.CLOUDFLARED_BIN;
    process.env.CLOUDFLARED_BIN = fakeBin;

    const mgr = new CloudflareTunnelManager();
    try {
      const startedAt = Date.now();
      const startPromise = mgr.start(34567);
      await new Promise((r) => setTimeout(r, 60));
      mgr.stop();
      const state = await startPromise;
      const elapsed = Date.now() - startedAt;

      assert.ok(elapsed < 3000, `start() should settle immediately on stop(), took ${elapsed}ms`);
      assert.equal(state.running, false);
      assert.equal(state.url, null);
      assert.equal(state.error, null, 'intentional stop() must not record a spurious error');
    } finally {
      mgr.stop();
      if (prevBin === undefined) delete process.env.CLOUDFLARED_BIN;
      else process.env.CLOUDFLARED_BIN = prevBin;
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('ignores stale exit events from a superseded tunnel process when start() is called again', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-cf-race-'));
    const isWin = process.platform === 'win32';
    const fakeBin = path.join(tmpDir, isWin ? 'fake-cloudflared.cmd' : 'fake-cloudflared.sh');
    if (isWin) {
      fs.writeFileSync(
        fakeBin,
        `@echo off\r\n"${process.execPath}" -e "console.error('https://fresh-unit-test.trycloudflare.com'); setTimeout(() => {}, 5000)"\r\n`,
        'utf8'
      );
    } else {
      fs.writeFileSync(
        fakeBin,
        '#!/bin/sh\necho "https://fresh-unit-test.trycloudflare.com" >&2\nsleep 5\n',
        { mode: 0o755 }
      );
    }
    const prevBin = process.env.CLOUDFLARED_BIN;
    process.env.CLOUDFLARED_BIN = fakeBin;

    const mgr = new CloudflareTunnelManager();
    try {
      const p1 = mgr.start(34568);
      const p2 = mgr.start(34569);
      const [s1, s2] = await Promise.all([p1, p2]);
      assert.equal(s1.running, false);
      assert.equal(s2.running, true);
      assert.equal(s2.url, 'https://fresh-unit-test.trycloudflare.com');
      assert.equal(s2.error, null);
    } finally {
      mgr.stop();
      if (prevBin === undefined) delete process.env.CLOUDFLARED_BIN;
      else process.env.CLOUDFLARED_BIN = prevBin;
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

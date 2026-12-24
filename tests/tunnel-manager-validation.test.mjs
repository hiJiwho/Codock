import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  CloudflareTunnelManager,
  resolveCloudflaredBinary,
} = require('../dist-electron/electron/mcp/tunnelManager.js');

test('resolveCloudflaredBinary skips directory paths and accepts regular files', () => {
  const prev = process.env.CLOUDFLARED_BIN;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-cf-bin-'));
  const fakeBin = path.join(tmpDir, 'cloudflared');
  try {
    // Directory path must be ignored
    process.env.CLOUDFLARED_BIN = tmpDir;
    const dirRes = resolveCloudflaredBinary();
    assert.notEqual(dirRes.bin, tmpDir, 'directory path must not be returned as cloudflared binary');

    // Regular file path should be returned as bundled
    fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', 'utf8');
    process.env.CLOUDFLARED_BIN = fakeBin;
    const fileRes = resolveCloudflaredBinary();
    assert.equal(fileRes.bin, fakeBin);
    assert.equal(fileRes.bundled, true);
  } finally {
    if (prev === undefined) delete process.env.CLOUDFLARED_BIN;
    else process.env.CLOUDFLARED_BIN = prev;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CloudflareTunnelManager.start rejects invalid localPort immediately without spawning', async () => {
  const manager = new CloudflareTunnelManager();
  const invalidPorts = [0, -1, 65536, 3.14, Number.NaN, Number.POSITIVE_INFINITY];

  for (const badPort of invalidPorts) {
    const logs = [];
    const startedAt = Date.now();
    const state = await manager.start(badPort, (m) => logs.push(m));
    const elapsedMs = Date.now() - startedAt;

    assert.equal(state.running, false);
    assert.equal(state.url, null);
    assert.match(state.error ?? '', /올바르지 않은 로컬 MCP 포트/);
    assert.ok(logs.some((l) => l.includes('올바르지 않은 로컬 MCP 포트')));
    assert.ok(elapsedMs < 1000, `expected immediate rejection for port=${badPort}, took ${elapsedMs}ms`);
  }
});

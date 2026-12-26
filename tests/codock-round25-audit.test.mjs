import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 25 main.ts, tunnelManager, McpPanel & AssetStudioPanel regressions', () => {
  it('CDK-R25-01: electron/main.ts resolveSafeWorkspaceDir rejects non-string and NUL bytes', () => {
    const src = readTextLf('electron/main.ts');
    const start = src.indexOf('function resolveSafeWorkspaceDir(');
    const body = src.slice(start, start + 500);
    assert.ok(body.includes("typeof dir !== 'string' || dir.includes('\\0')"));
  });

  it('CDK-R25-02: electron/main.ts will-download cancels download if safe path setup throws', () => {
    const src = readTextLf('electron/main.ts');
    const start = src.indexOf('function attachMainDownloadHandler(');
    const body = src.slice(start, start + 1400);
    const catchIdx = body.indexOf('} catch (err) {');
    assert.ok(catchIdx > -1);
    const catchBody = body.slice(catchIdx, catchIdx + 120);
    assert.ok(catchBody.includes('event.preventDefault();'));
  });

  it('CDK-R25-03: tunnelManager matches TRY_CF_REGEX before truncating rollingOutput to 2048 chars', () => {
    const src = readTextLf('electron/mcp/tunnelManager.ts');
    const start = src.indexOf('const handleChunk =');
    const body = src.slice(start, start + 750);
    assert.ok(body.includes('const combinedOutput = rollingOutput + text;'));
    assert.ok(body.includes('rollingOutput = combinedOutput.slice(-2048);'));
    assert.ok(body.includes('const match = combinedOutput.match(TRY_CF_REGEX);'));
  });

  it('CDK-R25-04: McpPanel checks next.running before emitting MCP start success toast', () => {
    const src = readTextLf('src/panels/McpPanel.tsx');
    const start = src.indexOf('const toggleServer = async () =>');
    const body = src.slice(start, start + 1200);
    assert.ok(body.includes('if (!next.running)'));
    assert.ok(body.includes('MCP 서버 시작 실패:'));
    assert.ok(body.includes('MCP 서버를 시작하지 못했습니다.'));
  });

  it('CDK-R25-05: AssetStudioPanel validates uploaded dataUri and guards thumbnail img src', () => {
    const src = readTextLf('src/panels/AssetStudioPanel.tsx');
    const uploadIdx = src.indexOf('const dataUri = await readFileAsDataUri(file);');
    assert.ok(uploadIdx > -1);
    assert.ok(src.slice(uploadIdx, uploadIdx + 260).includes('if (!isSafeAssetDataUri(dataUri))'));
    const cardIdx = src.indexOf('className="asset-card-top"');
    assert.ok(cardIdx > -1);
    assert.ok(src.slice(cardIdx, cardIdx + 500).includes('isSafeAssetDataUri(asset.dataUri) ? ('));
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});

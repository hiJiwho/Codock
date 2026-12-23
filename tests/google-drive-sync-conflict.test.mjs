import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = process.cwd();
const DRIVE_SYNC_PATH = path.join(ROOT, 'src/utils/googleDriveSync.ts');

function loadDriveSyncModule(fetchImpl) {
  const tsSource = fs.readFileSync(DRIVE_SYNC_PATH, 'utf8');
  const transpiled = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const context = vm.createContext({
    module: mod,
    exports: mod.exports,
    fetch: fetchImpl,
    AbortController,
    URL,
    URLSearchParams,
    Date,
    Math,
    Error,
    setTimeout,
    clearTimeout,
    globalThis: { setTimeout, clearTimeout },
    navigator: { onLine: true },
  });
  new vm.Script(transpiled.outputText, { filename: 'googleDriveSync.js' }).runInContext(context);
  return mod.exports;
}

function makeResponse(status, body, ok = status >= 200 && status < 300) {
  return {
    status,
    ok,
    async json() {
      if (typeof body === 'string') return JSON.parse(body);
      return body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

const SAMPLE_PROJECT = {
  schemaVersion: 2,
  meta: {
    id: 'meal-alarm',
    name: '급식 알리미',
    version: '1.0.0',
    description: '테스트',
    author: 'tester',
    category: 'education',
  },
  uiJson: '{}',
  blocksXml: '',
  tsCode: '',
  dartCode: '',
};

describe('Google Drive sync conflict & metadata hardening', () => {
  it('throws DriveConflictError instead of silently overwriting when an unlinked local project matches an existing Drive filename', async () => {
    const calls = [];
    const { saveDriveProject, DriveConflictError } = loadDriveSyncModule(async (url, init) => {
      calls.push({ url, method: init?.method || 'GET' });
      if (url.includes('spaces=appDataFolder')) {
        return makeResponse(200, {
          files: [
            {
              id: 'remote-file-123',
              name: 'meal-alarm.codock.json',
              modifiedTime: '2026-12-23T10:00:00.000Z',
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${init?.method} ${url}`);
    });

    await assert.rejects(
      () => saveDriveProject('token-1', SAMPLE_PROJECT),
      (err) => {
        assert.ok(err instanceof DriveConflictError);
        assert.equal(err.code, 'DRIVE_CONFLICT');
        assert.equal(err.fileId, 'remote-file-123');
        assert.equal(err.remoteModifiedTime, '2026-12-23T10:00:00.000Z');
        return true;
      }
    );
    assert.equal(calls.length, 1, 'must stop before sending PATCH upload');
  });

  it('overwrites existing matched Drive file when forceOverwrite is true and uses unique multipart boundary', async () => {
    const requests = [];
    const { saveDriveProject } = loadDriveSyncModule(async (url, init) => {
      requests.push({ url, method: init?.method || 'GET', headers: init?.headers });
      if (url.includes('spaces=appDataFolder')) {
        return makeResponse(200, {
          files: [
            {
              id: 'remote-file-123',
              name: 'meal-alarm.codock.json',
              modifiedTime: '2026-12-23T10:00:00.000Z',
            },
          ],
        });
      }
      return makeResponse(200, {
        id: 'remote-file-123',
        name: 'meal-alarm.codock.json',
        modifiedTime: '2026-12-23T10:05:00.000Z',
      });
    });

    const saved = await saveDriveProject('token-1', SAMPLE_PROJECT, undefined, {
      forceOverwrite: true,
    });
    assert.equal(saved.id, 'remote-file-123');
    assert.equal(requests.length, 2);
    assert.equal(requests[1].method, 'PATCH');
    assert.match(
      String(requests[1].headers['Content-Type']),
      /^multipart\/related; boundary=codock_drive_\d+_[a-z0-9]+$/
    );
  });

  it('skips doomed PATCH and directly POSTs a fresh file when getDriveFileMeta returns 404', async () => {
    const methods = [];
    const { saveDriveProject } = loadDriveSyncModule(async (url, init) => {
      const method = init?.method || 'GET';
      methods.push({ method, url });
      if (method === 'GET' && url.includes('/deleted-id?fields=')) {
        return makeResponse(404, { error: { message: 'Not Found' } }, false);
      }
      if (method === 'POST' && url.includes('uploadType=multipart')) {
        return makeResponse(200, {
          id: 'fresh-file-999',
          name: 'meal-alarm.codock.json',
          modifiedTime: '2026-12-23T11:00:00.000Z',
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const saved = await saveDriveProject('token-1', SAMPLE_PROJECT, 'deleted-id', {
      expectedModifiedTime: '2026-12-23T09:00:00.000Z',
    });
    assert.equal(saved.id, 'fresh-file-999');
    assert.deepEqual(
      methods.map((m) => m.method),
      ['GET', 'POST'],
      'must not issue a guaranteed-404 PATCH before POST'
    );
  });

  it('formats 429 rate-limit errors in Korean and guards malformed JSON in getDriveFileMeta', async () => {
    const { getDriveFileMeta: metaRateLimited } = loadDriveSyncModule(async () =>
      makeResponse(429, 'rateLimitExceeded', false)
    );
    await assert.rejects(
      () => metaRateLimited('token-1', 'file-1'),
      /요청 한도를 초과했습니다/
    );

    const { getDriveFileMeta: metaBadJson } = loadDriveSyncModule(async () =>
      makeResponse(200, '<html>bad gateway</html>', true)
    );
    await assert.rejects(
      () => metaBadJson('token-1', 'file-1'),
      /Google Drive 파일 메타 정보를 해석할 수 없습니다/
    );
  });
});

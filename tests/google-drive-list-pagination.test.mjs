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
      return typeof body === 'string' ? JSON.parse(body) : body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

describe('listDriveProjects nextPageToken pagination', () => {
  it('follows nextPageToken across multiple pages, deduplicates by id, filters .codock.json, and sorts by modifiedTime desc', async () => {
    const requestedUrls = [];
    const { listDriveProjects } = loadDriveSyncModule(async (url) => {
      requestedUrls.push(url);
      const parsed = new URL(url);
      assert.match(parsed.searchParams.get('fields') ?? '', /nextPageToken/);
      const token = parsed.searchParams.get('pageToken');
      if (!token) {
        return makeResponse(200, {
          nextPageToken: 'page-2-token',
          files: [
            { id: 'f1', name: 'old.codock.json', modifiedTime: '2026-12-01T00:00:00.000Z' },
            { id: 'ignored', name: 'notes.txt', modifiedTime: '2026-12-20T00:00:00.000Z' },
          ],
        });
      }
      if (token === 'page-2-token') {
        return makeResponse(200, {
          nextPageToken: 'page-3-token',
          files: [
            { id: 'f2', name: 'mid.codock.json', modifiedTime: '2026-12-10T00:00:00.000Z' },
            // duplicate id from page 1 with newer timestamp
            { id: 'f1', name: 'old.codock.json', modifiedTime: '2026-12-02T00:00:00.000Z' },
          ],
        });
      }
      if (token === 'page-3-token') {
        return makeResponse(200, {
          files: [
            { id: 'f3', name: 'newest.codock.json', modifiedTime: '2026-12-24T00:00:00.000Z' },
          ],
        });
      }
      throw new Error(`Unexpected pageToken: ${token}`);
    });

    const projects = await listDriveProjects('token-abc');
    assert.equal(requestedUrls.length, 3);
    assert.deepEqual(
      Array.from(projects, (p) => p.id),
      ['f3', 'f2', 'f1'],
    );
    assert.equal(projects[2].modifiedTime, '2026-12-02T00:00:00.000Z');
  });

  it('breaks cleanly if server repeats a seen nextPageToken to prevent infinite loops', async () => {
    let calls = 0;
    const { listDriveProjects } = loadDriveSyncModule(async () => {
      calls += 1;
      return makeResponse(200, {
        nextPageToken: 'stuck-token',
        files: [{ id: `f-${calls}`, name: `proj-${calls}.codock.json`, modifiedTime: '2026-12-24T00:00:00.000Z' }],
      });
    });

    const projects = await listDriveProjects('token-loop');
    assert.equal(calls, 2, 'must stop immediately when stuck-token repeats');
    assert.equal(projects.length, 2);
  });
});

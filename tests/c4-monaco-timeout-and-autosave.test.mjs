import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

const { CODOCK_PROJECT_SCHEMA_VERSION, computeProjectHash, DRAFT_SAVED_AT_KEY, DRAFT_STORAGE_KEY } = require('../dist-electron/sdk/project-resilience.js');
const {
  AUTOSAVE_BACKUP_INTERVAL_MS,
  hashSerializedJson,
  writeLocalDraftThrottled,
} = require('../dist-electron/src/utils/autosaveHelper.js');

const CODE_EDITOR_SRC = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

describe('C-4: Monaco fallback timeout >= 15s & throttled single-stringify autosave', () => {
  it('raises MONACO_LOAD_TIMEOUT_MS to 15~20 seconds in CodeEditor.tsx', () => {
    const match = CODE_EDITOR_SRC.match(/MONACO_LOAD_TIMEOUT_MS\s*=\s*(\d+)/);
    assert.ok(match, 'MONACO_LOAD_TIMEOUT_MS must be defined');
    const ms = Number(match[1]);
    assert.ok(ms >= 15000 && ms <= 20000, `expected 15000..20000ms, got ${ms}`);
  });

  it('throttles backup writes within AUTOSAVE_BACKUP_INTERVAL_MS and matches computeProjectHash without double stringify', () => {
    const store = new Map();
    let getCount = 0;
    let setCount = 0;
    const mockStorage = {
      getItem(k) {
        getCount += 1;
        return store.has(k) ? store.get(k) : null;
      },
      setItem(k, v) {
        setCount += 1;
        store.set(k, v);
      },
      removeItem(k) {
        store.delete(k);
      },
    };

    const sampleProject = {
      meta: { id: 'c4-test', name: 'C4 Test' },
      uiJson: '{}',
      tsCode: 'console.log(1);',
    };
    const tracker = { lastBackupAt: 0 };

    // 1st write: performs full backup write
    const r1 = writeLocalDraftThrottled(mockStorage, sampleProject, tracker, { now: 1000 });
    assert.equal(r1.ok, true);
    assert.equal(r1.backedUp, true);
    assert.equal(r1.hash, computeProjectHash(sampleProject));
    assert.equal(r1.hash, hashSerializedJson(JSON.stringify(sampleProject)));

    // 2nd write within interval: writes primary slot + savedAt timestamp (2 setItems, 0 getItems) with schemaVersion: 2
    getCount = 0;
    setCount = 0;
    const updated = { ...sampleProject, tsCode: 'console.log(2);' };
    const r2 = writeLocalDraftThrottled(mockStorage, updated, tracker, { now: 2000 });
    assert.equal(r2.ok, true);
    assert.equal(r2.backedUp, false);
    assert.equal(getCount, 0, 'throttled autosave must not read prevRaw from localStorage');
    assert.equal(setCount, 2, 'throttled autosave must write primary draft slot and savedAt timestamp');
    assert.equal(
      store.get(DRAFT_STORAGE_KEY),
      JSON.stringify({ ...updated, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION })
    );
    assert.equal(store.get(DRAFT_SAVED_AT_KEY), new Date(2000).toISOString());
    assert.equal(r2.hash, computeProjectHash(updated));

    // 3rd write after interval elapses: performs backup again
    const r3 = writeLocalDraftThrottled(mockStorage, updated, tracker, {
      now: 1000 + AUTOSAVE_BACKUP_INTERVAL_MS + 1,
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.backedUp, true);
  });

  it('wires writeLocalDraftThrottled into App.tsx autosave and reuses returned hash', () => {
    assert.ok(APP_SRC.includes('writeLocalDraftThrottled('));
    assert.ok(APP_SRC.includes('writeRes.hash ?? computeProjectHash(project)'));
  });
});

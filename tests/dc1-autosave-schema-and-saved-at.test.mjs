import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  CODOCK_PROJECT_SCHEMA_VERSION,
  DRAFT_RECOVERY_BACKUP_KEY,
  DRAFT_SAVED_AT_KEY,
  DRAFT_STORAGE_KEY,
  safeReadLocalDraft,
} = require('../dist-electron/sdk/project-resilience.js');
const {
  AUTOSAVE_BACKUP_INTERVAL_MS,
  writeLocalDraftThrottled,
} = require('../dist-electron/src/utils/autosaveHelper.js');

function createMockStorage() {
  const store = new Map();
  return {
    store,
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
  };
}

function makeFallbackProject() {
  return {
    schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
    meta: {
      id: 'dc1-app',
      name: 'DC1 Test',
      version: '0.1.0',
      description: '',
      author: 'Tester',
      category: 'education',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
      projectKind: 'bodock-web',
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        isCanvas: true,
        props: {},
        displayName: 'PageContainer',
        custom: {},
        hidden: false,
        nodes: [],
        linkedNodes: {},
      },
    }),
    widgetUiJson: '',
    blocksXml: '',
    tsCode: 'console.log("init");',
    dartCode: '',
  };
}

test('D-C1: fast-path throttled write includes schemaVersion: 2 and updates codock_draft_saved_at without false v1 migration', () => {
  const storage = createMockStorage();
  const tracker = { lastBackupAt: 0 };
  const fallback = makeFallbackProject();

  // Raw project without schemaVersion (as created in memory before first migration)
  const rawInitial = { ...fallback };
  delete rawInitial.schemaVersion;

  // 1st write (backup path)
  const r1 = writeLocalDraftThrottled(storage, rawInitial, tracker, { now: 10_000 });
  assert.equal(r1.ok, true);
  assert.equal(r1.backedUp, true);

  // 2nd write within 15s (fast path)
  const rawUpdated = { ...rawInitial, tsCode: 'console.log("fast-path-edit");' };
  const t2 = 15_000;
  const r2 = writeLocalDraftThrottled(storage, rawUpdated, tracker, { now: t2 });
  assert.equal(r2.ok, true);
  assert.equal(r2.backedUp, false);
  assert.equal(r2.savedAt, new Date(t2).toISOString());

  // Verify stored payload has schemaVersion: 2 and codock_draft_saved_at is updated
  const storedPayload = JSON.parse(storage.getItem(DRAFT_STORAGE_KEY));
  assert.equal(storedPayload.schemaVersion, CODOCK_PROJECT_SCHEMA_VERSION);
  assert.equal(storage.getItem(DRAFT_SAVED_AT_KEY), new Date(t2).toISOString());

  // Verify safeReadLocalDraft reads back cleanly with NO false v1 migration
  const loaded = safeReadLocalDraft(storage, fallback);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.migratedFrom, null, 'fast-path draft must not trigger false schema v1 migration');
  assert.equal(loaded.savedAt, new Date(t2).toISOString());
  assert.equal(loaded.project.tsCode, 'console.log("fast-path-edit");');

  // 3rd write after AUTOSAVE_BACKUP_INTERVAL_MS rotates previous draft into recovery backup
  const rawThird = { ...rawInitial, tsCode: 'console.log("third-edit");' };
  const r3 = writeLocalDraftThrottled(storage, rawThird, tracker, {
    now: 10_000 + AUTOSAVE_BACKUP_INTERVAL_MS + 1,
  });
  assert.equal(r3.ok, true);
  assert.equal(r3.backedUp, true);
  const backupPayload = JSON.parse(storage.getItem(DRAFT_RECOVERY_BACKUP_KEY));
  assert.equal(backupPayload.tsCode, 'console.log("fast-path-edit");');
  assert.equal(backupPayload.schemaVersion, CODOCK_PROJECT_SCHEMA_VERSION);
});

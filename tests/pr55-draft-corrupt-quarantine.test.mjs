import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CODOCK_PROJECT_SCHEMA_VERSION,
  DRAFT_STORAGE_KEY,
  DRAFT_RECOVERY_BACKUP_KEY,
  DRAFT_RECOVERY_SAVED_AT_KEY,
  DRAFT_CORRUPT_BACKUP_KEY,
  DRAFT_CORRUPT_SAVED_AT_KEY,
  safeReadLocalDraft,
  safeWriteLocalDraft,
} from '../dist-electron/sdk/project-resilience.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const VALID_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'Container' },
    isCanvas: true,
    props: { padding: 16 },
    displayName: 'Container',
    nodes: ['node-1'],
  },
  'node-1': {
    type: { resolvedName: 'Text' },
    props: { text: 'Hello Codock', compId: 'txt_hello' },
    displayName: 'Text',
    nodes: [],
  },
});

function makeValidProject(overrides = {}) {
  return {
    schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
    meta: {
      id: 'pr55-quarantine-app',
      name: '격리 테스트 앱',
      version: '1.0.0',
      author: 'Codock Tester',
      description: 'PR #55 draft quarantine regression fixture',
      category: 'education',
      projectKind: 'bodock-web',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
      ...(overrides.meta || {}),
    },
    uiJson: overrides.uiJson ?? VALID_UI_JSON,
    widgetUiJson: overrides.widgetUiJson ?? '',
    customHtml: overrides.customHtml ?? '',
    customCss: overrides.customCss ?? '',
    tsCode: overrides.tsCode ?? 'console.log("ok");',
    dartCode: overrides.dartCode ?? '',
    blocksXml: overrides.blocksXml ?? '',
    assets: overrides.assets ?? [],
  };
}

function createMemoryStorage(options = {}) {
  const store = new Map();
  const throwOnSetItem = Boolean(options.throwOnSetItem);
  return {
    _store: store,
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (throwOnSetItem) {
        const err = new Error('QuotaExceededError: storage full');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

test('PR #55: broken JSON draft is quarantined, primary removed, and valid backup restored', () => {
  const storage = createMemoryStorage();
  const fallback = makeValidProject();
  const backupProject = makeValidProject({ meta: { id: 'backup-ok', name: '정상 백업' } });
  const backupSavedAt = '2026-12-23T01:00:00.000Z';
  const corruptRaw = '{"meta": {"id": "broken"';

  storage.setItem(DRAFT_RECOVERY_BACKUP_KEY, JSON.stringify(backupProject));
  storage.setItem(DRAFT_RECOVERY_SAVED_AT_KEY, backupSavedAt);
  storage.setItem(DRAFT_STORAGE_KEY, corruptRaw);

  const res = safeReadLocalDraft(storage, fallback);

  assert.equal(res.ok, true);
  assert.equal(res.recoveredFromBackup, true);
  assert.equal(res.wasCorrupt, true);
  assert.equal(res.project.meta.id, 'backup-ok');
  assert.equal(res.savedAt, backupSavedAt);
  assert.equal(storage.getItem(DRAFT_CORRUPT_BACKUP_KEY), corruptRaw);
  assert.ok(storage.getItem(DRAFT_CORRUPT_SAVED_AT_KEY), 'quarantine timestamp should be recorded');
  assert.equal(storage.getItem(DRAFT_STORAGE_KEY), null, 'corrupt primary draft should be removed');
});

test('PR #55: structurally corrupt draft (wasCorrupt=true) is also quarantined and primary removed', () => {
  const storage = createMemoryStorage();
  const fallback = makeValidProject();
  const backupProject = makeValidProject({ meta: { id: 'backup-structural', name: '구조 복구 백업' } });
  const corruptStructuralRaw = JSON.stringify({ notMeta: true, uiJson: '{broken-ui-json' });

  storage.setItem(DRAFT_RECOVERY_BACKUP_KEY, JSON.stringify(backupProject));
  storage.setItem(DRAFT_STORAGE_KEY, corruptStructuralRaw);

  const res = safeReadLocalDraft(storage, fallback);

  assert.equal(res.ok, true);
  assert.equal(res.recoveredFromBackup, true);
  assert.equal(res.wasCorrupt, true);
  assert.equal(res.project.meta.id, 'backup-structural');
  assert.equal(storage.getItem(DRAFT_CORRUPT_BACKUP_KEY), corruptStructuralRaw);
  assert.ok(storage.getItem(DRAFT_CORRUPT_SAVED_AT_KEY));
  assert.equal(storage.getItem(DRAFT_STORAGE_KEY), null);
});

test('PR #55: broken JSON draft with no backup is quarantined and returns ok:false CORRUPT_JSON', () => {
  const storage = createMemoryStorage();
  const fallback = makeValidProject({ meta: { id: 'fallback-app', name: '기본 앱' } });
  const corruptRaw = '<<<not-json>>>';

  storage.setItem(DRAFT_STORAGE_KEY, corruptRaw);

  const res = safeReadLocalDraft(storage, fallback);

  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'CORRUPT_JSON');
  assert.equal(res.wasCorrupt, true);
  assert.equal(res.recoveredFromBackup, false);
  assert.equal(res.project.meta.id, 'fallback-app');
  assert.equal(storage.getItem(DRAFT_CORRUPT_BACKUP_KEY), corruptRaw);
  assert.ok(storage.getItem(DRAFT_CORRUPT_SAVED_AT_KEY));
  assert.equal(storage.getItem(DRAFT_STORAGE_KEY), null);
});

test('PR #55: valid draft does not create quarantine keys', () => {
  const storage = createMemoryStorage();
  const fallback = makeValidProject();
  const validDraft = makeValidProject({ meta: { id: 'healthy-draft', name: '정상 초안' } });

  const writeRes = safeWriteLocalDraft(storage, validDraft);
  assert.equal(writeRes.ok, true);

  const res = safeReadLocalDraft(storage, fallback);

  assert.equal(res.ok, true);
  assert.equal(res.wasCorrupt, false);
  assert.equal(res.recoveredFromBackup, false);
  assert.equal(res.project.meta.id, 'healthy-draft');
  assert.equal(storage.getItem(DRAFT_CORRUPT_BACKUP_KEY), null);
  assert.equal(storage.getItem(DRAFT_CORRUPT_SAVED_AT_KEY), null);
  assert.ok(storage.getItem(DRAFT_STORAGE_KEY));
});

test('PR #55: quarantine ignores storage.setItem errors and continues recovery without throwing', () => {
  const fallback = makeValidProject();
  const backupProject = makeValidProject({ meta: { id: 'backup-after-quota', name: '쿼터 후 복구' } });

  // Case 1: with valid backup
  const storageWithBackup = createMemoryStorage();
  storageWithBackup.setItem(DRAFT_RECOVERY_BACKUP_KEY, JSON.stringify(backupProject));
  storageWithBackup.setItem(DRAFT_STORAGE_KEY, '{corrupt-under-quota');

  const throwingWrapper1 = {
    getItem: (k) => storageWithBackup.getItem(k),
    setItem: () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: (k) => storageWithBackup.removeItem(k),
  };

  const res1 = safeReadLocalDraft(throwingWrapper1, fallback);
  assert.equal(res1.ok, true);
  assert.equal(res1.recoveredFromBackup, true);
  assert.equal(res1.wasCorrupt, true);
  assert.equal(res1.project.meta.id, 'backup-after-quota');
  assert.equal(storageWithBackup.getItem(DRAFT_STORAGE_KEY), null);
  assert.equal(storageWithBackup.getItem(DRAFT_CORRUPT_BACKUP_KEY), null);

  // Case 2: without backup
  const storageNoBackup = createMemoryStorage();
  storageNoBackup.setItem(DRAFT_STORAGE_KEY, '{corrupt-no-backup');

  const throwingWrapper2 = {
    getItem: (k) => storageNoBackup.getItem(k),
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: (k) => storageNoBackup.removeItem(k),
  };

  const res2 = safeReadLocalDraft(throwingWrapper2, fallback);
  assert.equal(res2.ok, false);
  assert.equal(res2.errorCode, 'CORRUPT_JSON');
  assert.equal(res2.wasCorrupt, true);
  assert.equal(storageNoBackup.getItem(DRAFT_STORAGE_KEY), null);
});

test('PR #55: ERROR_HANDLING_AND_OFFLINE.md §1.2 matches actual backup and quarantine storage keys', () => {
  const doc = fs.readFileSync(path.join(repoRoot, 'docs', 'ERROR_HANDLING_AND_OFFLINE.md'), 'utf8');
  assert.equal(DRAFT_CORRUPT_BACKUP_KEY, 'codock_draft_corrupt_backup');
  assert.equal(DRAFT_CORRUPT_SAVED_AT_KEY, 'codock_draft_corrupt_saved_at');
  assert.ok(doc.includes('codock_draft_recovery_backup'));
  assert.ok(doc.includes('codock_draft_recovery_saved_at'));
  assert.ok(doc.includes('codock_draft_corrupt_backup'));
  assert.equal(doc.includes('codock_studio_draft_v1_backup'), false);
});

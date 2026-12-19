import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBdmManifest } from '../dist-electron/sdk/bdm-manifest.js';

const ROOT = process.cwd();

test('Track 2: googleDriveSync requests app=codock & scope=drive.appdata only', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
  assert.match(src, /app:\s*'codock'/);
  assert.match(src, /scope:\s*'drive\.appdata'/);
  assert.match(src, /appDataFolder/);
});

test('Track 2: App.tsx enforces mandatory login gate on web and storage choice on Electron', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.match(src, /data-testid="codock-web-login-gate"/);
  assert.match(src, /data-testid="codock-storage-choice"/);
  assert.match(src, /codock_storage_mode/);
});

test('Track 2: firebase.json and .firebaserc configure both codock-edit-753210 and codock-by-jiwho', () => {
  const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
  const rc = JSON.parse(fs.readFileSync(path.join(ROOT, '.firebaserc'), 'utf8'));
  const targets = fb.hosting.map((h) => h.target);
  assert.ok(targets.includes('codock-edit-753210'));
  assert.ok(targets.includes('codock-by-jiwho'));
  assert.ok(rc.targets.bodock.hosting['codock-by-jiwho']);
});

test('Track 3-3: buildBdmManifest sets hasWidget true when widgetEnabled is true and false otherwise', () => {
  const baseProject = {
    meta: {
      id: 'sample-mod',
      name: '샘플 위젯',
      version: '1.0.0',
      category: 'utility',
      description: '테스트',
      author: 'tester',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: '{}',
    widgetUiJson: '{}',
    tsCode: '',
    blocklyXml: '',
  };
  const mOn = buildBdmManifest(baseProject, { kind: 'flutter' });
  assert.equal(mOn.hasWidget, true);
  assert.equal(mOn.widget?.entry, 'buildWidget');

  const mOff = buildBdmManifest(
    { ...baseProject, meta: { ...baseProject.meta, widgetEnabled: false } },
    { kind: 'flutter' },
  );
  assert.equal(mOff.hasWidget, false);
  assert.equal(mOff.widget, undefined);
});

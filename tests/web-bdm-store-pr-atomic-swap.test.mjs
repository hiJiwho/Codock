import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportWebBdm } from '../dist-electron/electron/exporters/webBdmExporter.js';

const ROOT = process.cwd();
const WEB_BDM_SRC = fs.readFileSync(path.join(ROOT, 'electron/exporters/webBdmExporter.ts'), 'utf8').replace(/\r\n?/g, '\n');

const MINIMAL_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { padding: 16, gap: 8, background: '#ffffff' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

describe('webBdmExporter storePrFolder atomic swap & unique stagingDir', () => {
  it('uses random unique suffix and backup-and-rollback swap instead of deleting storePrDir before rename', () => {
    assert.ok(
      WEB_BDM_SRC.includes('crypto.randomBytes(4).toString(\'hex\')'),
      'stagingDir must include a random suffix to prevent same-millisecond collisions'
    );
    assert.ok(
      WEB_BDM_SRC.includes('backupDir') && WEB_BDM_SRC.includes('movedExistingToBackup'),
      'storePrDir swap must back up existing folder and roll back if rename fails'
    );
    assert.ok(
      !WEB_BDM_SRC.includes('fs.rmSync(storePrDir, { recursive: true, force: true });\n        fs.mkdirSync'),
      'must not destructively remove storePrDir before renaming stagingDir'
    );
  });

  it('replaces existing store-pr folder cleanly and leaves zero staging/backup leftovers', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-store-pr-swap-'));
    try {
      const storePrDir = path.join(outDir, 'store-pr', 'swap-test-app');
      fs.mkdirSync(storePrDir, { recursive: true });
      fs.writeFileSync(path.join(storePrDir, 'stale.txt'), 'old', 'utf8');

      const res = await exportWebBdm(
        {
          meta: {
            id: 'swap-test-app',
            name: 'Swap Test App',
            version: '0.1.0.0',
            author: 'Tester',
            description: 'Atomic swap regression test',
            category: 'education',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
            projectKind: 'bodock-web',
          },
          uiJson: MINIMAL_UI_JSON,
          tsCode: "codock.toast('ok', 'info');\n",
        },
        outDir,
        { storePrFolder: true }
      );

      assert.equal(res.ok, true, res.message);
      assert.equal(fs.existsSync(path.join(storePrDir, 'manifest.json')), true);
      assert.equal(fs.existsSync(path.join(storePrDir, 'stale.txt')), false);

      const siblings = fs.readdirSync(path.join(outDir, 'store-pr'));
      assert.deepEqual(siblings, ['swap-test-app'], 'no staging or backup directories may remain');
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

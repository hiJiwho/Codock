import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  loadProjectFromDir,
  saveProjectToDir,
} = require('../dist-electron/electron/mcp/mcpServer.js');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codock-mcp-resilience-'));
}

describe('MCP server project file quarantine & backup integrity', () => {
  it('quarantines structurally corrupt codock.project.json (valid JSON, wasCorrupt=true) and restores .bak', () => {
    const dir = makeTempDir();
    try {
      const goodProject = {
        meta: {
          id: 'good-app',
          name: '정상 앱',
          version: '1.0.0',
          author: 'tester',
          description: '정상 백업',
          category: 'education',
          widgetEnabled: false,
          defaultSpanX: 2,
          defaultSpanY: 2,
        },
        uiJson: JSON.stringify({
          ROOT: {
            type: { resolvedName: 'PageContainer' },
            isCanvas: true,
            props: { title: '정상 앱', padding: 20 },
            nodes: [],
          },
        }),
        blocksXml: '',
        tsCode: 'codock.toast("ok");\n',
        dartCode: '',
      };

      // Save twice so .bak holds a valid copy
      saveProjectToDir(dir, goodProject);
      saveProjectToDir(dir, { ...goodProject, tsCode: 'codock.toast("v2");\n' });

      // Overwrite primary with structurally corrupt but valid JSON (array)
      fs.writeFileSync(path.join(dir, 'codock.project.json'), '[]', 'utf8');

      const loaded = loadProjectFromDir(dir);
      assert.equal(loaded.meta.id, 'good-app');
      assert.equal(loaded.tsCode, 'codock.toast("ok");\n');

      const files = fs.readdirSync(dir);
      const quarantined = files.filter((f) => f.startsWith('codock.project.json.corrupt.'));
      assert.equal(
        quarantined.length,
        1,
        'structurally corrupt primary file must be quarantined before restoring backup'
      );
      assert.equal(fs.readFileSync(path.join(dir, quarantined[0]), 'utf8'), '[]');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not overwrite a valid .bak backup when primary codock.project.json is corrupt during saveProjectToDir', () => {
    const dir = makeTempDir();
    try {
      const v1 = {
        meta: {
          id: 'keep-bak',
          name: '백업 보존',
          version: '1.0.0',
          author: 'tester',
          description: 'v1',
          category: 'education',
          widgetEnabled: false,
          defaultSpanX: 2,
          defaultSpanY: 2,
        },
        uiJson: JSON.stringify({
          ROOT: {
            type: { resolvedName: 'PageContainer' },
            isCanvas: true,
            props: { title: 'v1', padding: 20 },
            nodes: [],
          },
        }),
        blocksXml: '',
        tsCode: '// v1 valid backup\n',
        dartCode: '',
      };
      saveProjectToDir(dir, v1);
      saveProjectToDir(dir, { ...v1, tsCode: '// v2\n' });

      // Corrupt the primary file on disk before saving v3
      fs.writeFileSync(path.join(dir, 'codock.project.json'), '{broken json', 'utf8');
      saveProjectToDir(dir, { ...v1, tsCode: '// v3\n' });

      const bakContent = fs.readFileSync(path.join(dir, 'codock.project.json.bak'), 'utf8');
      assert.ok(
        bakContent.includes('// v1 valid backup'),
        'valid .bak must not be clobbered by corrupt primary file'
      );
      const primaryContent = fs.readFileSync(path.join(dir, 'codock.project.json'), 'utf8');
      assert.ok(primaryContent.includes('// v3'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

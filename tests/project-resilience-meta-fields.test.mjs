import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { migrateAndSanitizeProject } from '../dist-electron/sdk/project-resilience.js';

const FALLBACK = {
  schemaVersion: 2,
  meta: {
    id: 'fallback-app',
    name: '기본 앱',
    version: '0.1.0.0',
    author: 'Tester',
    description: '',
    category: 'education',
    projectKind: 'bodock-web',
    runtimeEngine: 'web',
    distributionMode: 'bodock-bdm',
    packagingMode: 'bdm',
    permissionScope: 'bdm-sandbox',
    codingPreference: 'blocks',
    widgetEnabled: false,
    defaultSpanX: 2,
    defaultSpanY: 2,
  },
  uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: [] } }),
  widgetUiJson: '',
  blocksXml: '',
  tsCode: '',
  dartCode: '',
  assets: [],
  npmDependencies: {},
};

describe('migrateAndSanitizeProject meta field preservation & validation', () => {
  it('preserves user-saved defaultSpanX, defaultSpanY, runtimeEngine, distributionMode, and codingPreference', () => {
    const raw = {
      ...FALLBACK,
      meta: {
        ...FALLBACK.meta,
        id: 'custom-widget-app',
        widgetEnabled: true,
        defaultSpanX: 4,
        defaultSpanY: 3,
        runtimeEngine: 'flutter',
        distributionMode: 'standalone-app',
        codingPreference: 'typescript',
      },
    };

    const { project, repairedFields, wasCorrupt } = migrateAndSanitizeProject(raw, FALLBACK);
    assert.equal(wasCorrupt, false);
    assert.deepEqual(repairedFields, []);
    assert.equal(project.meta.defaultSpanX, 4);
    assert.equal(project.meta.defaultSpanY, 3);
    assert.equal(project.meta.runtimeEngine, 'flutter');
    assert.equal(project.meta.distributionMode, 'standalone-app');
    assert.equal(project.meta.codingPreference, 'typescript');
  });

  it('repairs out-of-range or non-numeric defaultSpanX and defaultSpanY back to fallback', () => {
    const raw = {
      ...FALLBACK,
      meta: {
        ...FALLBACK.meta,
        defaultSpanX: 99,
        defaultSpanY: 'bad',
      },
    };

    const { project, repairedFields } = migrateAndSanitizeProject(raw, FALLBACK);
    assert.equal(project.meta.defaultSpanX, 2);
    assert.equal(project.meta.defaultSpanY, 2);
    assert.ok(repairedFields.includes('meta.defaultSpanX'));
    assert.ok(repairedFields.includes('meta.defaultSpanY'));
  });
});

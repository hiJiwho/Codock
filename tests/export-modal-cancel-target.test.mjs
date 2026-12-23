import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const EXPORT_MODAL_SRC = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');

describe('ExportModal cancelCurrentExport reports active export target', () => {
  it('tracks activeTargetRef in beginExportSignal and uses it in cancelCurrentExport', () => {
    assert.ok(
      EXPORT_MODAL_SRC.includes("const activeTargetRef = useRef<ExportResult['target']>('web-bdm');"),
      'ExportModal must declare activeTargetRef'
    );
    assert.ok(
      EXPORT_MODAL_SRC.includes('activeTargetRef.current = target;'),
      'beginExportSignal must record the active export target'
    );
    const cancelIdx = EXPORT_MODAL_SRC.indexOf('const cancelCurrentExport = () => {');
    assert.ok(cancelIdx > -1, 'cancelCurrentExport must exist');
    const cancelSlice = EXPORT_MODAL_SRC.slice(cancelIdx, cancelIdx + 450);
    assert.ok(
      cancelSlice.includes('target: activeTargetRef.current'),
      'cancelCurrentExport must report activeTargetRef.current instead of hardcoded web-bdm'
    );
    assert.equal(
      cancelSlice.includes("target: 'web-bdm'"),
      false,
      'cancelCurrentExport must not hardcode target: web-bdm'
    );
  });

  it('passes explicit target to every beginExportSignal invocation across all export handlers', () => {
    assert.equal(
      EXPORT_MODAL_SRC.includes('beginExportSignal()'),
      false,
      'no bare beginExportSignal() calls should remain'
    );
    for (const target of ['web-bdm', 'flutter-bdm', 'flutter-app', 'web-deploy', 'electron']) {
      assert.ok(
        EXPORT_MODAL_SRC.includes(`beginExportSignal('${target}')`),
        `expected beginExportSignal('${target}') call in ExportModal.tsx`
      );
    }
  });
});

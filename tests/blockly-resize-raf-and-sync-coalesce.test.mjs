import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const blocklySrc = fs.readFileSync(path.resolve('src/logic/BlocklyWorkspace.tsx'), 'utf8');

test('BlocklyWorkspace coalesces ResizeObserver svgResize calls via requestAnimationFrame and cancels on cleanup', () => {
  assert.match(
    blocklySrc,
    /let resizeRaf: number \| null = null;\s*const resizeObs = new ResizeObserver\(\(\) => \{\s*if \(disposed \|\| workspaceRef\.current !== ws \|\| resizeRaf !== null\) return;\s*resizeRaf = window\.requestAnimationFrame\(\(\) => \{\s*resizeRaf = null;\s*if \(!disposed && workspaceRef\.current === ws\) \{\s*Blockly\.svgResize\(ws\);/,
    'ResizeObserver should coalesce Blockly.svgResize calls with requestAnimationFrame'
  );
  assert.match(
    blocklySrc,
    /if \(resizeRaf !== null\) \{\s*window\.cancelAnimationFrame\(resizeRaf\);\s*resizeRaf = null;\s*\}/,
    'cleanup should cancel any pending resizeRaf'
  );
});

test('BlocklyWorkspace coalesces same-tick emitSync calls into a single microtask and clears queue on flush/unmount', () => {
  assert.match(
    blocklySrc,
    /let queuedSyncPayload: \{ xmlText: string; ts: string \} \| null = null;\s*let syncMicrotaskScheduled = false;/,
    'emitSync should track queuedSyncPayload and syncMicrotaskScheduled'
  );
  assert.match(
    blocklySrc,
    /queuedSyncPayload = \{ xmlText, ts \};\s*if \(syncMicrotaskScheduled\) return;\s*syncMicrotaskScheduled = true;/,
    'emitSync should coalesce multiple same-tick updates into one scheduled microtask'
  );
  assert.ok(
    blocklySrc.includes("queuedSyncPayload = { xmlText, ts: '' };"),
    'empty-code sync path should reuse coalesced emitSync'
  );
  assert.match(
    blocklySrc,
    /flushWorkspaceSyncNow\(\);\s*disposed = true;\s*queuedSyncPayload = null;\s*pendingSyncRef\.current = false;/,
    'cleanup should clear queuedSyncPayload after flushing'
  );
});

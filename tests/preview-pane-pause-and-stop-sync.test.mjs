import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/panels/PreviewPane.tsx'),
  'utf8'
);

test('PreviewPane guards handleTogglePause when iframe is not mounted yet', () => {
  const pauseIdx = source.indexOf('const handleTogglePause = useCallback(() => {');
  const stopIdx = source.indexOf('const handleStop = useCallback(() => {');
  assert.ok(pauseIdx >= 0 && stopIdx > pauseIdx);
  const pauseBlock = source.slice(pauseIdx, stopIdx);
  assert.match(pauseBlock, /if\s*\(stopped \|\| !shouldMount\)\s*return;/);
  assert.match(pauseBlock, /\[appendLog, paused, shouldMount, stopped\]/);
});

test('PreviewPane synchronously updates stoppedRef on stop, restart, and scenario switch', () => {
  const restartBlock = source.slice(
    source.indexOf('const handleRestart = useCallback(() => {'),
    source.indexOf('const handleTogglePause = useCallback(() => {')
  );
  assert.match(restartBlock, /stoppedRef\.current\s*=\s*false;/);

  const stopBlock = source.slice(
    source.indexOf('const handleStop = useCallback(() => {'),
    source.indexOf('const handleScenarioChange = useCallback(')
  );
  assert.match(stopBlock, /stoppedRef\.current\s*=\s*true;/);

  const scenarioBlock = source.slice(
    source.indexOf('const handleScenarioChange = useCallback('),
    source.indexOf('// External keyboard shortcut triggers')
  );
  assert.match(scenarioBlock, /stoppedRef\.current\s*=\s*false;/);
});

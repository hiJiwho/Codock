import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/PreviewPane.tsx'), 'utf8');

test('PreviewPane resets stale logs, filter, stoppedRef, and previewState when switching projects', () => {
  assert.match(src, /const prevProjectIdRef = useRef\(project\.meta\.id\);/);
  assert.match(
    src,
    /if \(project\.meta\.id !== prevProjectIdRef\.current\)\s*\{\s*prevProjectIdRef\.current = project\.meta\.id;\s*stoppedRef\.current = false;\s*activeBuildVersionRef\.current \+= 1;\s*setLogs\(\[\]\);\s*setLogFilter\('all'\);\s*setPreviewState\(\(prev\) => createInitialPreviewState\(prev\.requestedScenario\)\);/
  );
});

test('PreviewPane labels stopped/paused overlay action buttons and marks decorative icons aria-hidden', () => {
  assert.match(src, /<Square size=\{22\} aria-hidden="true" \/>/);
  assert.match(src, /<Pause size=\{18\} aria-hidden="true" \/>/);
  assert.match(src, /onClick=\{handleRestart\}\s+aria-label="프리뷰 다시 시작 \(F5\)"/);
  assert.match(src, /onClick=\{handleTogglePause\}\s+aria-label="프리뷰 재개"/);
});

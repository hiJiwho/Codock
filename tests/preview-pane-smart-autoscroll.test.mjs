import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const previewPaneSrc = fs.readFileSync(path.resolve('src/panels/PreviewPane.tsx'), 'utf8');

test('PreviewPane pauses log auto-scroll when user scrolls up and resumes near bottom or on filter/project change', () => {
  assert.ok(
    previewPaneSrc.includes('const autoScrollLogsRef = useRef(true);'),
    'PreviewPane should track whether log auto-scroll is pinned to bottom'
  );
  assert.match(
    previewPaneSrc,
    /onScroll=\{\(e\) => \{\s*const el = e\.currentTarget;\s*autoScrollLogsRef\.current = el\.scrollHeight - el\.scrollTop - el\.clientHeight <= 24;\s*\}\}/,
    'log list onScroll should update autoScrollLogsRef based on distance from bottom'
  );
  assert.match(
    previewPaneSrc,
    /if \(logListRef\.current && autoScrollLogsRef\.current\) \{\s*logListRef\.current\.scrollTop = logListRef\.current\.scrollHeight;\s*\}/,
    'log auto-scroll effect should respect autoScrollLogsRef'
  );
  assert.match(
    previewPaneSrc,
    /useEffect\(\(\) => \{\s*autoScrollLogsRef\.current = true;\s*\}, \[logFilter, project\.meta\.id\]\);/,
    'switching log filter or project should re-enable bottom auto-scroll'
  );
});

test('PreviewPane formatLogTime guards non-finite timestamps', () => {
  assert.match(
    previewPaneSrc,
    /const safeTs = Number\.isFinite\(ts\) \? ts : Date\.now\(\);/,
    'formatLogTime should guard NaN/Infinity timestamps'
  );
});

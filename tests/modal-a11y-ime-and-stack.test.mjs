import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/utils/useModalA11y.ts'),
  'utf8'
);

test('useModalA11y ignores IME composition events before handling Escape/Tab', () => {
  const keydownIdx = source.indexOf('const handleKeyDown = (e: KeyboardEvent) => {');
  assert.ok(keydownIdx >= 0);
  const keydownHead = source.slice(keydownIdx, keydownIdx + 220);
  assert.match(keydownHead, /if\s*\(e\.isComposing \|\| e\.keyCode === 229\)\s*return;/);
});

test('useModalA11y deduplicates modal stack entries and restores focus only when closing the top modal', () => {
  assert.match(
    source,
    /const existingIdx = activeModalStack\.indexOf\(dialogRef\);\s*if\s*\(existingIdx >= 0\)\s*activeModalStack\.splice\(existingIdx, 1\);/
  );
  assert.match(
    source,
    /const wasTopModal = activeModalStack\[activeModalStack\.length - 1\] === dialogRef;/
  );
  assert.match(
    source,
    /if\s*\(wasTopModal && prevFocus && prevFocus\.isConnected\)/
  );
});

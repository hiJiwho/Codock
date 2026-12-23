import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/builder/components/FreeCanvas.tsx'),
  'utf8'
);

test('FreeItem cleans up window mousemove/mouseup/blur drag and resize listeners on unmount and re-entry', () => {
  assert.match(source, /const\s+activeDragCleanupRef\s*=\s*useRef<\(\(\) => void\) \| null>\(null\)/);
  assert.match(source, /activeDragCleanupRef\.current\?\.\(\);\s*\n\s*activeDragCleanupRef\.current\s*=\s*null;/);

  const moveBlock = source.slice(
    source.indexOf('const startMove ='),
    source.indexOf('const startResize =')
  );
  assert.match(moveBlock, /activeDragCleanupRef\.current\?\.\(\);/);
  assert.match(moveBlock, /window\.addEventListener\('blur', cleanup\);/);
  assert.match(moveBlock, /window\.removeEventListener\('blur', cleanup\);/);
  assert.match(moveBlock, /activeDragCleanupRef\.current\s*=\s*cleanup;/);

  const resizeBlock = source.slice(
    source.indexOf('const startResize ='),
    source.indexOf('const resolvedBg =')
  );
  assert.match(resizeBlock, /activeDragCleanupRef\.current\?\.\(\);/);
  assert.match(resizeBlock, /window\.addEventListener\('blur', cleanup\);/);
  assert.match(resizeBlock, /window\.removeEventListener\('blur', cleanup\);/);
  assert.match(resizeBlock, /activeDragCleanupRef\.current\s*=\s*cleanup;/);
});

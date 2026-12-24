import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const freeCanvasSrc = fs.readFileSync(
  path.resolve('src/builder/components/FreeCanvas.tsx'),
  'utf8'
);

test('FreeItem guards non-finite coordinates and dimensions via safeFiniteNumber', () => {
  assert.match(
    freeCanvasSrc,
    /const safeFiniteNumber = \(v: unknown, fallback: number\) => \{[\s\S]*?Number\.isFinite\(n\) \? n : fallback/,
    'safeFiniteNumber helper should fall back on NaN/Infinity'
  );
  assert.match(
    freeCanvasSrc,
    /const curX = safeFiniteNumber\(props\.x, 0\);[\s\S]*?const curY = safeFiniteNumber\(props\.y, 0\);/,
    'Keyboard nudging should guard non-finite props.x and props.y'
  );
  const startRefMatches = freeCanvasSrc.match(/x: safeFiniteNumber\(x, 0\), y: safeFiniteNumber\(y, 0\), w: safeFiniteNumber\(width, 180\), h: safeFiniteNumber\(height, 56\)/g) ?? [];
  assert.equal(startRefMatches.length, 2, 'Both startMove and startResize should guard non-finite x/y/width/height');
});

test('FreeItem resize handles support keyboard resizing with IME guard, ARIA values, and no nudge conflict', () => {
  assert.match(
    freeCanvasSrc,
    /const handleResizeKeyDown = \(e: React\.KeyboardEvent, dir: 'se' \| 'e' \| 's'\) => \{[\s\S]*?e\.nativeEvent\.isComposing \|\| e\.keyCode === 229/,
    'handleResizeKeyDown must guard Korean IME composition'
  );
  assert.match(
    freeCanvasSrc,
    /target\.getAttribute\?\.\('role'\) === 'separator'/,
    'Window nudge keydown handler must ignore focused resize separator handles'
  );
  for (const dir of ['e', 's', 'se']) {
    assert.ok(
      freeCanvasSrc.includes(`onKeyDown={(e) => handleResizeKeyDown(e, '${dir}')}`),
      `Resize handle '${dir}' should wire onKeyDown`
    );
  }
  const tabIndexMatches = freeCanvasSrc.match(/tabIndex=\{0\}\s+onMouseDown=\{\(e\) => startResize/g) ?? [];
  assert.equal(tabIndexMatches.length, 3, 'All 3 resize handles should be keyboard focusable with tabIndex={0}');
  assert.match(freeCanvasSrc, /aria-valuemin=\{48\}/, 'Horizontal/corner resize handles should expose aria-valuemin');
  assert.match(freeCanvasSrc, /aria-valuemin=\{32\}/, 'Vertical resize handle should expose aria-valuemin');
});

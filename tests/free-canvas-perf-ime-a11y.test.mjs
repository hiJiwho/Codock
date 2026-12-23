import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const src = fs.readFileSync(path.join(ROOT, 'src/builder/components/FreeCanvas.tsx'), 'utf8');

describe('FreeCanvas & FreeItem drag/resize perf, undo throttle, IME, and a11y', () => {
  it('memoizes FreeCanvasContext value and bails out unchanged snap guide updates', () => {
    assert.ok(
      src.includes('prev.x === next.x && prev.y === next.y ? prev : next'),
      'FreeCanvas setGuides must bail out when snap coordinates have not changed',
    );
    assert.ok(
      src.includes('const contextValue = useMemo(() => ({ canvasRef, setGuides }), [setGuides])'),
      'FreeCanvas must memoize FreeCanvasContext.Provider value',
    );
  });

  it('throttles Craft.js undo history during drag and resize and ignores non-primary mouse buttons', () => {
    assert.ok(
      src.includes('DRAG_HISTORY_THROTTLE_MS'),
      'FreeItem must define DRAG_HISTORY_THROTTLE_MS for throttled drag/resize history',
    );
    const throttledCalls = src.match(/,\s*DRAG_HISTORY_THROTTLE_MS\)/g) || [];
    assert.equal(
      throttledCalls.length,
      2,
      'FreeItem must pass DRAG_HISTORY_THROTTLE_MS to both drag and resize setProp calls',
    );
    const buttonGuards = src.match(/if\s*\(e\.button\s*!==\s*0\)\s*return;/g) || [];
    assert.equal(
      buttonGuards.length,
      2,
      'Both startMove and startResize must ignore non-primary (e.g. right-click) mouse buttons',
    );
  });

  it('guards Korean IME composition, Escape-blur race, and adds a11y labels on inline edit and handles', () => {
    assert.ok(
      src.includes('if (e.isComposing || e.keyCode === 229) return;'),
      'FreeItem Arrow nudging must ignore IME composition events',
    );
    assert.ok(
      src.includes('if (e.nativeEvent.isComposing || e.keyCode === 229) return;'),
      'FreeItem inline text input must ignore Enter/Escape during IME composition',
    );
    assert.ok(
      src.includes('skipBlurCommitRef.current = true;'),
      'Escape cancel must suppress subsequent onBlur commit',
    );
    assert.ok(
      src.includes('aria-label={`${compId} 텍스트 편집`}'),
      'Inline text edit input must have an aria-label',
    );
    assert.ok(
      src.includes('aria-label="너비 조절 핸들"') &&
        src.includes('aria-label="높이 조절 핸들"') &&
        src.includes('aria-label="크기 조절 핸들"'),
      'Resize handles must expose accessible labels',
    );
  });
});

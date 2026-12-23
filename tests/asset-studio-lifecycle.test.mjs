import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/panels/AssetStudioPanel.tsx'),
  'utf8'
);

test('AssetStudioPanel clears copy timer on repeat click and unmount', () => {
  assert.match(source, /const\s+isMountedRef\s*=\s*useRef\(true\)/);
  assert.match(source, /const\s+copyTimerRef\s*=\s*useRef<number \| null>\(null\)/);

  const cleanupBlock = source.slice(
    source.indexOf('useEffect(() => {'),
    source.indexOf('const stopAudio = () => {')
  );
  assert.match(cleanupBlock, /isMountedRef\.current\s*=\s*false;/);
  assert.match(cleanupBlock, /window\.clearTimeout\(copyTimerRef\.current\)/);

  const copyBlock = source.slice(
    source.indexOf('const handleCopyId ='),
    source.indexOf('const handleDragStart =')
  );
  assert.match(copyBlock, /window\.clearTimeout\(copyTimerRef\.current\)/);
  assert.match(copyBlock, /copyTimerRef\.current\s*=\s*window\.setTimeout\(/);
  assert.match(copyBlock, /if\s*\(!isMountedRef\.current\)\s*return;/);
});

test('AssetStudioPanel guards audio callbacks and async file reads against stale instances and unmount', () => {
  const audioBlock = source.slice(
    source.indexOf('const togglePlayAudio ='),
    source.indexOf('const handleFiles = async')
  );
  const guards = audioBlock.match(/if\s*\(!isMountedRef\.current \|\| audioRef\.current !== audio\)\s*return;/g) || [];
  assert.equal(
    guards.length,
    3,
    `expected stale-audio + unmount guard in onended, onerror, and play().catch() (found ${guards.length})`
  );

  const filesBlock = source.slice(
    source.indexOf('const handleFiles = async'),
    source.indexOf('const handleAddPreset =')
  );
  const fileGuards = filesBlock.match(/if\s*\(!isMountedRef\.current\)\s*return;/g) || [];
  assert.ok(
    fileGuards.length >= 2,
    `expected unmount guards after await readFileAsDataUri and before post-loop state commit (found ${fileGuards.length})`
  );
});

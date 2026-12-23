import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/panels/McpPanel.tsx'),
  'utf8'
);

test('McpPanel guards async toggleServer against re-entry and post-unmount state updates', () => {
  assert.match(source, /const\s+isMountedRef\s*=\s*useRef\(true\)/);
  assert.match(source, /const\s+busyRef\s*=\s*useRef\(false\)/);
  assert.match(source, /if\s*\(busyRef\.current\)\s*return;/);

  const toggleBlock = source.slice(
    source.indexOf('const toggleServer = async () => {'),
    source.indexOf('const copyText = async')
  );
  const mountChecks = toggleBlock.match(/isMountedRef\.current/g) || [];
  assert.ok(
    mountChecks.length >= 4,
    `expected unmount guards on stop, start, catch, and finally paths (found ${mountChecks.length})`
  );
  assert.match(toggleBlock, /busyRef\.current\s*=\s*false;/);
});

test('McpPanel ignores onLog events after cleanup and checks navigator.clipboard availability', () => {
  const logHandlerIdx = source.indexOf('const unsubscribe = api.onLog(');
  assert.ok(logHandlerIdx >= 0);
  const logBlock = source.slice(logHandlerIdx, logHandlerIdx + 200);
  assert.match(logBlock, /if\s*\(cancelled\)\s*return;/);

  const copyBlock = source.slice(
    source.indexOf('const copyText = async'),
    source.indexOf('const activeEndpoint =')
  );
  assert.match(copyBlock, /!navigator\.clipboard\?\.writeText/);
  assert.match(copyBlock, /if\s*\(isMountedRef\.current\)\s*onNotify/);
});

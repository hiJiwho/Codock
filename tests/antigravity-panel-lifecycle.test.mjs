import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs
  .readFileSync(path.resolve('src/panels/AntigravityPanel.tsx'), 'utf8')
  .replace(/\r\n/g, '\n');

test('AntigravityPanel prevents concurrent launch races and kills orphaned sessions after unmount', () => {
  assert.match(source, /const\s+isMountedRef\s*=\s*useRef\(true\)/);
  assert.match(source, /const\s+launchingRef\s*=\s*useRef\(false\)/);

  const launchBlock = source.slice(
    source.indexOf('const launch = async'),
    source.indexOf('const runAntigravityPrompt = async')
  );
  assert.match(launchBlock, /if\s*\(launchingRef\.current\)\s*return false;/);
  assert.match(launchBlock, /const prevSessionId = sessionIdRef\.current;/);
  assert.match(launchBlock, /void cli\.kill\(res\.sessionId\)\.catch\(\(\) => \{\}\);/);
  assert.match(launchBlock, /sessionIdRef\.current\s*=\s*res\.sessionId;/);
  assert.match(launchBlock, /launchingRef\.current\s*=\s*false;/);
});

test('AntigravityPanel guards onOutput cleanup and reads fresh sessionIdRef in stopSession/sendLine', () => {
  const onOutputIdx = source.indexOf('const unsubscribe = cli.onOutput(');
  assert.ok(onOutputIdx >= 0);
  const onOutputBlock = source.slice(onOutputIdx, onOutputIdx + 260);
  assert.match(onOutputBlock, /if\s*\(cancelled\)\s*return;/);

  const stopBlock = source.slice(
    source.indexOf('const stopSession = async'),
    source.indexOf('const sendLine = async')
  );
  assert.match(stopBlock, /const activeSessionId = sessionIdRef\.current;/);
  assert.match(stopBlock, /if\s*\(sessionIdRef\.current === activeSessionId\)/);
  assert.match(stopBlock, /if\s*\(isMountedRef\.current\)\s*setSessionId\(null\);/);

  const sendIdx = source.indexOf('const sendLine = async');
  const sendEndIdx = source.indexOf('\n  return (', sendIdx);
  assert.ok(sendIdx >= 0 && sendEndIdx > sendIdx);
  const sendBlock = source.slice(sendIdx, sendEndIdx);
  assert.match(sendBlock, /const activeSessionId = sessionIdRef\.current;/);
  assert.match(sendBlock, /if\s*\(isMountedRef\.current\)/);
});

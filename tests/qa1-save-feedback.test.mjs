import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function loadTsModule(relPath) {
  const fullPath = path.resolve(relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, () => {
    throw new Error('unexpected require');
  }, mod);
  return mod.exports;
}

const saveFeedback = loadTsModule('src/utils/saveFeedback.ts');
const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');

test('shouldEmitSaveToast allows first save and throttles rapid clicks within cooldown window', () => {
  assert.equal(saveFeedback.shouldEmitSaveToast(0, 1000), true);
  assert.equal(saveFeedback.shouldEmitSaveToast(1000, 1500, 1500), false);
  assert.equal(saveFeedback.shouldEmitSaveToast(1000, 2499, 1500), false);
  assert.equal(saveFeedback.shouldEmitSaveToast(1000, 2500, 1500), true);
  assert.equal(saveFeedback.shouldEmitSaveToast(Number.NaN, 1000, 1500), true);
});

test('formatLocalSaveToastMessage returns clear Korean confirmation for normal and retry saves', () => {
  assert.match(saveFeedback.formatLocalSaveToastMessage(false), /저장했습니다/);
  assert.match(saveFeedback.formatLocalSaveToastMessage(true), /임시 백업을 정리한 뒤/);
});

test('App.tsx wires save button visual feedback, cooldown toast, timer cleanup, and accessible toast-bar', () => {
  assert.match(appSource, /shouldEmitSaveToast\(lastSaveToastAtRef\.current, now\)/);
  assert.match(appSource, /data-saved=\{justSaved \? 'true' : 'false'\}/);
  assert.match(appSource, /saveFeedbackTimerRef\.current !== null/);
  assert.match(appSource, /className="toast-bar" role="status" aria-live="polite"/);
  assert.match(appSource, /id="codock-project-name"\s+name="projectName"/);
});

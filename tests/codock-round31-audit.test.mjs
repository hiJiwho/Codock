import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 31 starter-templates & CSS resilience/a11y regressions', () => {
  it('CDK-R31-01: GROUP_MAKER_TS wraps storage get/remove and validates restored groups/groupCount', () => {
    const src = readTextLf('sdk/starter-templates.ts');
    const restoreIdx = src.indexOf('async function restoreGroups()');
    const endIdx = src.indexOf("codock.ui.onClick('btn_make_groups'");
    assert.ok(restoreIdx > -1 && endIdx > restoreIdx);
    const restoreBlock = src.slice(restoreIdx, endIdx);
    assert.ok(restoreBlock.includes('try {'));
    assert.ok(restoreBlock.includes('catch {'));
    assert.ok(restoreBlock.includes('Array.isArray(g)'));
    assert.ok(restoreBlock.includes('Number.isFinite(saved.groupCount) && saved.groupCount >= 2'));

    const resetIdx = src.indexOf("codock.ui.onClick('btn_reset_groups'");
    const resetBlock = src.slice(resetIdx, resetIdx + 360);
    assert.ok(resetBlock.includes('try {'));
    assert.ok(resetBlock.includes('codock.storage.remove(GROUP_STORAGE_KEY)'));
  });

  it('CDK-R31-02: SUPPLIES_CHECK_TS wraps storage set/get and validates restored item shape', () => {
    const src = readTextLf('sdk/starter-templates.ts');
    const saveIdx = src.indexOf('async function saveSupplies()');
    const saveBlock = src.slice(saveIdx, saveIdx + 260);
    assert.ok(saveBlock.includes('try {'));
    assert.ok(saveBlock.includes('catch {'));

    const initIdx = src.indexOf('async function initSupplies()');
    const initBlock = src.slice(initIdx, initIdx + 540);
    assert.ok(initBlock.includes('try {'));
    assert.ok(initBlock.includes("typeof item.name === 'string'"));
    assert.ok(initBlock.includes('Boolean(item.done)'));
  });

  it('CDK-R31-03: QUIZ_BUZZER_TS wraps storage set/get and requires finite non-negative scores', () => {
    const src = readTextLf('sdk/starter-templates.ts');
    const saveIdx = src.indexOf('async function saveQuiz()');
    const saveBlock = src.slice(saveIdx, saveIdx + 260);
    assert.ok(saveBlock.includes('try {'));
    assert.ok(saveBlock.includes('catch {'));

    const initIdx = src.indexOf('async function initQuiz()');
    const initBlock = src.slice(initIdx, initIdx + 620);
    assert.ok(initBlock.includes('try {'));
    assert.ok(initBlock.includes('Number.isFinite(saved.scoreA)'));
    assert.ok(initBlock.includes('Number.isFinite(saved.scoreB)'));
    assert.ok(initBlock.includes('Math.max(0, saved.scoreA)'));
  });

  it('CDK-R31-04: CLASS_TIMETABLE_TS checks Array.isArray(tt?.periods) and all starter TS templates compile cleanly', async () => {
    const src = readTextLf('sdk/starter-templates.ts');
    assert.ok(src.includes('const periods = Array.isArray(tt?.periods) ? tt.periods : [];'));

    const transpiled = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const mod = await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`);
    for (const name of ['GROUP_MAKER_TS', 'SUPPLIES_CHECK_TS', 'QUIZ_BUZZER_TS', 'CLASS_TIMETABLE_TS']) {
      const result = ts.transpileModule(mod[name], {
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      });
      const errors = (result.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
      assert.equal(errors.length, 0, `${name} must transpile with zero TS errors`);
    }
  });

  it('CDK-R31-05: figma-builder.css reveals keyboard-focused .fb-layer-del and expands prefers-reduced-motion', () => {
    const css = readTextLf('src/styles/figma-builder.css');
    const focusIdx = css.indexOf('.fb-layer-row:focus-within .fb-layer-del');
    assert.ok(focusIdx > -1);
    assert.ok(css.slice(focusIdx, focusIdx + 140).includes('display: inline-flex;'));

    const rmIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(rmIdx > -1);
    const rmBlock = css.slice(rmIdx, rmIdx + 420);
    for (const sel of ['.fb-asset-card,', '.fb-artboard-wrap,', '.fb-preset-chip,', '.fb-layer-row,', '.fb-btn']) {
      assert.ok(rmBlock.includes(sel), `missing reduced-motion selector: ${sel}`);
    }
  });

  it('CDK-R31-06: studio.css preserves --vvh height under 960px and fixes reduced-motion hover selectors', () => {
    const css = readTextLf('src/styles/studio.css');
    const secIdx = css.indexOf('Mobile / Tablet Responsive Layout');
    assert.ok(secIdx > -1);
    const mqIdx = css.indexOf('@media (max-width: 960px)', secIdx);
    assert.ok(mqIdx > -1);
    const appFrameBlock = css.slice(mqIdx, mqIdx + 160);
    assert.ok(appFrameBlock.includes('height: var(--vvh, 100dvh);'));

    const rmIdx = css.indexOf('/* Support 200% browser text zoom');
    const rmBlock = css.slice(Math.max(0, rmIdx - 360), rmIdx);
    assert.ok(!rmBlock.includes('.template-card:hover,'));
    for (const sel of [
      '.mode-tab:hover,',
      '.palette-item:hover,',
      '.ide-activity-btn:hover,',
      '.home-branch-card:hover,',
      '.home-template-card:hover,',
    ]) {
      assert.ok(rmBlock.includes(sel), `missing reduced-motion selector: ${sel}`);
    }
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});

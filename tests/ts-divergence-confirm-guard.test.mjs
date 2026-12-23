import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_TS_DIVERGENCE_BURST_WINDOW_MS,
  TS_DIVERGENCE_CONFIRM_MESSAGE,
  createTsDivergenceGuard,
  isTsCodeDiverged,
  normalizeLineEndings,
} = require('../dist-electron/src/logic/tsDivergenceGuard.js');

const ROOT = process.cwd();
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
const CODE_EDITOR_SRC = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');

/**
 * Mirrors App.tsx's BlocklyWorkspace onSyncFromBlocks handler so tests exercise
 * the exact state transitions (project.tsCode, project.blocksXml,
 * lastBlockGeneratedTsRef, and window.confirm invocation count).
 */
function createSyncHarness({ initialTs, initialXml = '', confirmImpl, now, burstWindowMs }) {
  const guard = createTsDivergenceGuard({ now, burstWindowMs });
  let project = { tsCode: initialTs, blocksXml: initialXml };
  let lastBlockGeneratedTs = '';
  let confirmCalls = 0;

  function onSyncFromBlocks(blocksXml, tsCode, { deferProjectRefUpdate = false } = {}) {
    const currentTs = project.tsCode;
    const isDiverged = isTsCodeDiverged(currentTs, lastBlockGeneratedTs);
    if (isDiverged) {
      const confirmed = guard.confirmOverwrite(isDiverged, () => {
        confirmCalls += 1;
        return confirmImpl(TS_DIVERGENCE_CONFIRM_MESSAGE);
      });
      if (!confirmed) {
        project = { ...project, blocksXml };
        return;
      }
    }
    lastBlockGeneratedTs = tsCode;
    if (!deferProjectRefUpdate) {
      project = { ...project, blocksXml, tsCode };
    } else {
      // Simulate React 18 batched state where latestProjectRef.current.tsCode
      // has not yet re-rendered before the next synchronous Blockly event fires.
      project = { ...project, blocksXml };
    }
  }

  return {
    guard,
    onSyncFromBlocks,
    getProject: () => project,
    getLastBlockGeneratedTs: () => lastBlockGeneratedTs,
    getConfirmCalls: () => confirmCalls,
  };
}

describe('PR #49: TS divergence single-confirm / burst-debounce guard', () => {
  it('triggers EXACTLY ONE window.confirm across a 4-event Blockly block-add burst on Cancel, keeping TS code and saving blocksXml', () => {
    let clock = 1_000;
    const harness = createSyncHarness({
      initialTs: '// User-edited TS code\ncodock.toast("keep me");',
      now: () => clock,
      confirmImpl: () => {
        // User takes 2.5s to read the confirm modal before clicking Cancel.
        // Burst window must start AFTER confirm returns, not before.
        clock += 2_500;
        return false;
      },
    });

    // Single block add fires 4 consecutive Blockly change events (create, move, change, move)
    harness.onSyncFromBlocks('<xml v="1"/>', '// gen 1');
    clock += 2;
    harness.onSyncFromBlocks('<xml v="2"/>', '// gen 2');
    clock += 10;
    harness.onSyncFromBlocks('<xml v="3"/>', '// gen 3');
    clock += 35;
    harness.onSyncFromBlocks('<xml v="4"/>', '// gen 4');

    assert.equal(harness.getConfirmCalls(), 1, 'must prompt exactly once for the entire burst');
    assert.equal(
      harness.getProject().tsCode,
      '// User-edited TS code\ncodock.toast("keep me");',
      'Cancel must preserve existing TS code'
    );
    assert.equal(
      harness.getProject().blocksXml,
      '<xml v="4"/>',
      'Cancel must still save latest blocksXml'
    );
    assert.equal(
      harness.getLastBlockGeneratedTs(),
      '',
      'Cancel must not update lastBlockGeneratedTsRef'
    );
  });

  it('prompts again for a later new user action after the burst window elapses, and Confirm applies generated TS', () => {
    let clock = 10_000;
    const answers = [false, true];
    const harness = createSyncHarness({
      initialTs: '// Template TS code',
      now: () => clock,
      confirmImpl: () => {
        clock += 500;
        return answers.shift();
      },
    });

    // First user action: 3-event burst, user clicks Cancel
    harness.onSyncFromBlocks('<xml a="1"/>', '// block A1');
    clock += 5;
    harness.onSyncFromBlocks('<xml a="2"/>', '// block A2');
    clock += 15;
    harness.onSyncFromBlocks('<xml a="3"/>', '// block A3');

    assert.equal(harness.getConfirmCalls(), 1);
    assert.equal(harness.getProject().tsCode, '// Template TS code');
    assert.equal(harness.getProject().blocksXml, '<xml a="3"/>');

    // Later new user action well after burst window elapses -> prompts again, user clicks Confirm
    clock += DEFAULT_TS_DIVERGENCE_BURST_WINDOW_MS + 100;
    harness.onSyncFromBlocks('<xml b="1"/>', '// block B1');
    clock += 4;
    harness.onSyncFromBlocks('<xml b="2"/>', '// block B2');

    assert.equal(harness.getConfirmCalls(), 2, 'later user action must prompt again once');
    assert.equal(
      harness.getProject().tsCode,
      '// block B2',
      'Confirm must apply generated TS code'
    );
    assert.equal(harness.getProject().blocksXml, '<xml b="2"/>');
    assert.equal(
      harness.getLastBlockGeneratedTs(),
      '// block B2',
      'Confirm must update lastBlockGeneratedTsRef'
    );
  });

  it('does not double-prompt on Confirm even when follow-up burst events fire before React flushes project.tsCode', () => {
    let clock = 5_000;
    const harness = createSyncHarness({
      initialTs: '// Custom TS',
      now: () => clock,
      confirmImpl: () => {
        clock += 1_200;
        return true;
      },
    });

    // Event 1: Confirm clicked, React state flush deferred
    harness.onSyncFromBlocks('<xml c="1"/>', '// generated 1', { deferProjectRefUpdate: true });
    // Event 2 arrives 3ms later before React re-renders (project.tsCode still '// Custom TS')
    clock += 3;
    harness.onSyncFromBlocks('<xml c="2"/>', '// generated 2');

    assert.equal(
      harness.getConfirmCalls(),
      1,
      'must not re-prompt on Confirm follow-up burst event'
    );
    assert.equal(harness.getProject().tsCode, '// generated 2');
    assert.equal(harness.getLastBlockGeneratedTs(), '// generated 2');
  });

  it('suppresses re-entrant calls while confirm dialog is open and resets cleanly after reset()', () => {
    let clock = 2_000;
    let confirmCalls = 0;
    const guard = createTsDivergenceGuard({ now: () => clock });

    let reentrantResult = null;
    const outerResult = guard.confirmOverwrite(true, () => {
      confirmCalls += 1;
      // Simulate a synchronous re-entrant event while confirm is on the stack
      reentrantResult = guard.confirmOverwrite(true, () => {
        confirmCalls += 1;
        return true;
      });
      return false;
    });

    assert.equal(confirmCalls, 1, 're-entrant event must not open a nested confirm dialog');
    assert.equal(reentrantResult, false, 're-entrant event must default to cancel/preserve TS');
    assert.equal(outerResult, false);

    // Calling reset() clears cooldown immediately (e.g. on manual TS edit or project switch)
    guard.reset();
    clock += 1;
    const afterReset = guard.confirmOverwrite(true, () => {
      confirmCalls += 1;
      return true;
    });
    assert.equal(confirmCalls, 2, 'reset() must allow immediate re-prompting');
    assert.equal(afterReset, true);
  });

  it('never prompts when TS code is not diverged from lastBlockGeneratedTs', () => {
    const guard = createTsDivergenceGuard();
    let confirmCalls = 0;
    const allowed = guard.confirmOverwrite(false, () => {
      confirmCalls += 1;
      return false;
    });
    assert.equal(allowed, true);
    assert.equal(confirmCalls, 0);
  });

  it('wires createTsDivergenceGuard in src/App.tsx while preserving Korean confirm text and resets', () => {
    assert.ok(
      APP_SRC.includes("from './logic/tsDivergenceGuard';") &&
        APP_SRC.includes('createTsDivergenceGuard'),
      'App.tsx must import createTsDivergenceGuard from tsDivergenceGuard'
    );
    assert.ok(
      APP_SRC.includes('tsDivergenceGuardRef = useRef(createTsDivergenceGuard())'),
      'App.tsx must hold a tsDivergenceGuardRef'
    );
    const syncIdx = APP_SRC.indexOf('onSyncFromBlocks={(blocksXml, tsCode) => {');
    assert.ok(syncIdx > -1);
    const syncSlice = APP_SRC.slice(syncIdx, syncIdx + 900);
    assert.ok(
      syncSlice.includes('tsDivergenceGuardRef.current.confirmOverwrite('),
      'onSyncFromBlocks must route window.confirm through tsDivergenceGuardRef.current.confirmOverwrite'
    );
    assert.ok(
      syncSlice.includes(
        'TS 코드 탭에 직접 수정하거나 템플릿에서 불러온 코드가 있습니다.\\n블록 기준으로 TS 코드를 덮어쓰시겠습니까?\\n(취소를 누르면 블록만 저장되고 기존 TS 코드는 유지됩니다.)'
      ),
      'App.tsx must preserve the exact Korean confirm text'
    );
    assert.ok(
      APP_SRC.includes('tsDivergenceGuardRef.current.reset();'),
      'App.tsx must reset the divergence guard on project/TS changes'
    );
  });
});

describe('PR #50: no repeat confirm after visiting 3. TS 코드 tab without editing', () => {
  it('normalizes CRLF/CR/LF when checking TS divergence', () => {
    assert.equal(normalizeLineEndings('a\r\nb\rc\nd'), 'a\nb\nc\nd');
    assert.equal(normalizeLineEndings(null), '');
    assert.equal(
      isTsCodeDiverged(
        '// Auto-generated from Codock Blocks (TypeScript)\r\ncodock.toast("hi");\r\n',
        '// Auto-generated from Codock Blocks (TypeScript)\ncodock.toast("hi");\n'
      ),
      false,
      'CRLF vs LF only difference must NOT be treated as diverged'
    );
    assert.equal(
      isTsCodeDiverged(
        '// Auto-generated from Codock Blocks (TypeScript)\ncodock.toast("edited");\n',
        '// Auto-generated from Codock Blocks (TypeScript)\ncodock.toast("hi");\n'
      ),
      true,
      'real content edit must still be treated as diverged'
    );
  });

  it('syncs quietly on next block add after OK -> visit TS tab (CRLF/no-op onChange) -> return to blocks', () => {
    let clock = 1_000;
    const harness = createSyncHarness({
      initialTs: '// Starter template TS\ncodock.toast("starter");\n',
      now: () => clock,
      confirmImpl: () => {
        clock += 200;
        return true;
      },
    });

    // Step 1: Add first block -> confirms once, user clicks OK
    const gen1 = '// Auto-generated from Codock Blocks (TypeScript)\ncodock.toast("step1");\n';
    harness.onSyncFromBlocks('<xml step="1"/>', gen1);
    assert.equal(harness.getConfirmCalls(), 1);
    assert.equal(harness.getProject().tsCode, gen1);
    assert.equal(harness.getLastBlockGeneratedTs(), gen1);

    // Step 2: Simulate visiting '3. TS 코드' tab where Monaco emits CRLF-normalized value with no user edit
    const monacoCrlfValue = gen1.replace(/\n/g, '\r\n');
    const isNoOp =
      normalizeLineEndings(monacoCrlfValue) ===
      normalizeLineEndings(harness.getProject().tsCode);
    assert.equal(isNoOp, true, 'CRLF-only onChange from Monaco must be recognized as no-op');

    // Step 3: Even if a project already holds CRLF while lastBlockGeneratedTs has LF,
    // returning to '2. 블록 코딩' and adding another block must NOT re-prompt.
    assert.equal(
      isTsCodeDiverged(monacoCrlfValue, harness.getLastBlockGeneratedTs()),
      false
    );
    clock += DEFAULT_TS_DIVERGENCE_BURST_WINDOW_MS + 1_000;
    const gen2 =
      '// Auto-generated from Codock Blocks (TypeScript)\ncodock.toast("step1");\ncodock.toast("step2");\n';
    harness.onSyncFromBlocks('<xml step="2"/>', gen2);
    assert.equal(
      harness.getConfirmCalls(),
      1,
      'must NOT show confirm again after visiting TS tab without editing'
    );
    assert.equal(harness.getProject().tsCode, gen2);
    assert.equal(harness.getLastBlockGeneratedTs(), gen2);
  });

  it('wires isTsCodeDiverged and EOL-normalized onChangeTs guards in App.tsx and CodeEditor.tsx', () => {
    assert.ok(
      APP_SRC.includes('const isDiverged = isTsCodeDiverged(currentTs, lastBlockGeneratedTsRef.current);'),
      'App.tsx onSyncFromBlocks must use isTsCodeDiverged'
    );
    const guardMatches = APP_SRC.match(
      /normalizeLineEndings\(tsCode\)\s*===\s*normalizeLineEndings\(latestProjectRef\.current\.tsCode\)/g
    );
    assert.equal(
      guardMatches?.length,
      2,
      'App.tsx must guard both code and split onChangeTs handlers against no-op/EOL-only updates'
    );
    assert.ok(
      CODE_EDITOR_SRC.includes(
        'if (normalizeLineEndings(next) === normalizeLineEndings(tsCode)) return;'
      ),
      'CodeEditor.tsx handleChange must ignore no-op/EOL-only TypeScript onChange events'
    );
  });
});

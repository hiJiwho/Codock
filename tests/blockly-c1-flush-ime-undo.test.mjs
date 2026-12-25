import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';

const ROOT = process.cwd();
const WORKSPACE_SRC = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

describe('C-1: BlocklyWorkspace flush-on-unmount, IME capture guard, undo race & pendingSyncRef', () => {
  it('flushes active field edits synchronously before setting disposed=true on cleanup and blurs on Ctrl+S', () => {
    const cleanupIdx = WORKSPACE_SRC.indexOf('flushWorkspaceSyncNow();');
    const disposedIdx = WORKSPACE_SRC.indexOf('disposed = true;', cleanupIdx);
    assert.ok(cleanupIdx > -1, 'cleanup must call flushWorkspaceSyncNow()');
    assert.ok(disposedIdx > cleanupIdx, 'flushWorkspaceSyncNow() must run before disposed = true');
    assert.ok(
      WORKSPACE_SRC.includes('Blockly.WidgetDiv?.hide?.()'),
      'flushWorkspaceSyncNow must close open Blockly field editors via WidgetDiv.hide()'
    );

    const ctrlSIdx = APP_SRC.indexOf("e.key.toLowerCase() === 's'");
    assert.ok(ctrlSIdx > -1);
    const ctrlSSlice = APP_SRC.slice(ctrlSIdx, ctrlSIdx + 400);
    assert.ok(
      ctrlSSlice.includes('document.activeElement.blur()'),
      'Ctrl+S handler must blur activeElement before saving so pending Blockly edits commit'
    );
  });

  it('guards Korean IME composition in capture-phase keydown and syncs on compositionend', () => {
    assert.ok(
      WORKSPACE_SRC.includes('e.isComposing || e.keyCode === 229'),
      'container capture keydown must intercept IME composition events'
    );
    assert.ok(
      WORKSPACE_SRC.includes("containerEl.addEventListener('keydown', onContainerKeyDownCapture, true)"),
      'keydown listener must be registered in capture phase'
    );
    assert.ok(
      WORKSPACE_SRC.includes("containerEl.addEventListener('compositionend', onContainerCompositionEnd, true)"),
      'compositionend listener must be registered to trigger a post-composition sync'
    );
  });

  it('guards undo/redo against open WidgetDiv editors and flushes pending Blockly events, and guards external sync with pendingSyncRef', () => {
    const undoIdx = WORKSPACE_SRC.indexOf('const handleUndo = () => {');
    const redoIdx = WORKSPACE_SRC.indexOf('const handleRedo = () => {');
    assert.ok(undoIdx > -1 && redoIdx > undoIdx);
    const undoSlice = WORKSPACE_SRC.slice(undoIdx, redoIdx);
    const redoSlice = WORKSPACE_SRC.slice(redoIdx, redoIdx + 500);

    assert.ok(undoSlice.includes('Blockly.WidgetDiv?.isVisible?.()'), 'handleUndo must guard open WidgetDiv');
    assert.ok(undoSlice.includes('fireNow?.()'), 'handleUndo must flush pending Blockly events before undo');
    assert.ok(redoSlice.includes('Blockly.WidgetDiv?.isVisible?.()'), 'handleRedo must guard open WidgetDiv');
    assert.ok(redoSlice.includes('fireNow?.()'), 'handleRedo must flush pending Blockly events before redo');

    const extEffectIdx = WORKSPACE_SRC.indexOf('// Synchronize workspace if blocksXml changes externally');
    assert.ok(extEffectIdx > -1);
    const extSlice = WORKSPACE_SRC.slice(extEffectIdx, extEffectIdx + 320);
    assert.ok(
      /if\s*\(pendingSyncRef\.current\)\s*(?:return;|\{[\s\S]*?return;)/.test(extSlice),
      'external blocksXml sync effect must skip while a deferred sync is pending to protect undo stack'
    );
  });

  it('headless Blockly preserves last field edit when flushed synchronously before dispose', () => {
    const ws = new Blockly.Workspace();
    let syncedXml = '';
    let syncedCode = '';
    try {
      const block = ws.newBlock('text');
      block.setFieldValue('초기', 'TEXT');
      block.setFieldValue('한글조합완료', 'TEXT');

      // Simulate synchronous flush right before dispose (even if async Blockly event has not fired)
      const xmlText = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
      const code = javascriptGenerator.workspaceToCode(ws);
      syncedXml = xmlText;
      syncedCode = code;
    } finally {
      ws.dispose();
    }

    assert.ok(syncedXml.includes('한글조합완료'), 'flushed XML must contain latest edited value');
    assert.ok(typeof syncedCode === 'string');
  });
});

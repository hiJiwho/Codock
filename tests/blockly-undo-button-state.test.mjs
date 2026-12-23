import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as Blockly from 'blockly';

const ROOT = process.cwd();
const WORKSPACE_SRC = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');

describe('BlocklyWorkspace canUndo/canRedo state sync on field edits', () => {
  it('refreshes history state after autoConnect and in a microtask, and syncs BLOCK_CHANGE without desyncing lastEmittedXmlRef', () => {
    const listenerStart = WORKSPACE_SRC.indexOf('const listener = (ev: Blockly.Events.Abstract) => {');
    assert.ok(listenerStart > -1, 'listener must exist in BlocklyWorkspace.tsx');
    const slice = WORKSPACE_SRC.slice(listenerStart, listenerStart + 1600);

    assert.ok(
      slice.includes('queueMicrotask(updateHistoryState);'),
      'listener must schedule queueMicrotask(updateHistoryState) so deferred Blockly undo stack updates enable Undo/Redo buttons'
    );
    assert.ok(
      slice.includes('ev.type === Blockly.Events.BLOCK_CHANGE'),
      'empty-code branch must sync BLOCK_CHANGE field edits so lastEmittedXmlRef stays aligned with blocksXml'
    );
    const elseIdx = slice.indexOf('} else {');
    assert.ok(elseIdx > -1, 'empty-code else branch must exist');
    const elseSlice = slice.slice(elseIdx, elseIdx + 350);
    assert.ok(
      elseSlice.indexOf('if (') < elseSlice.indexOf('lastEmittedXmlRef.current = xmlText;'),
      'lastEmittedXmlRef must only be updated when onSyncRef is actually invoked'
    );
  });

  it('enables undo stack after field value edit and restores original value on undo(false)', async () => {
    const ws = new Blockly.Workspace();
    let canUndo = false;
    let canRedo = false;
    const syncHistory = () => {
      canUndo = ws.getUndoStack().length > 0;
      canRedo = ws.getRedoStack().length > 0;
    };

    ws.addChangeListener(() => {
      syncHistory();
      queueMicrotask(syncHistory);
    });

    Blockly.Events.disable();
    const block = ws.newBlock('text');
    block.setFieldValue('초기값', 'TEXT');
    Blockly.Events.enable();
    ws.clearUndo();
    syncHistory();
    assert.equal(canUndo, false);

    block.setFieldValue('수정값', 'TEXT');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(canUndo, true, 'canUndo must become true after editing a block field');
    assert.equal(block.getFieldValue('TEXT'), '수정값');

    ws.undo(false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(block.getFieldValue('TEXT'), '초기값');
    assert.equal(canRedo, true, 'canRedo must become true after undo');
    ws.dispose();
  });
});

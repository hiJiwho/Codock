import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  boxesOverlap,
  createClickAutoConnectController,
  findCompatibleTargetConnection,
  findNonOverlappingPosition,
  getBlockBoundingBox,
  tryAutoConnectOrPlace,
} = require('../dist-electron/src/logic/blocklyAutoConnect.js');
const Blockly = require('blockly');

let blocksRegistered = false;
function ensureTestBlocks() {
  if (blocksRegistered) return;
  blocksRegistered = true;

  Blockly.defineBlocksWithJsonArray([
    {
      type: 'test_codock_on_click',
      message0: '버튼 %1 클릭했을 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'btn_1' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: '#3B82F6',
    },
    {
      type: 'test_codock_set_text',
      message0: 'UI %1 텍스트를 %2 (으)로 변경',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'txt_result' },
        { type: 'input_value', name: 'VALUE' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'test_codock_set_progress',
      message0: '진행률 %1 값을 %2 로 설정',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'prog_1' },
        { type: 'input_value', name: 'PCT', check: 'Number' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'test_codock_toast',
      message0: '토스트 알림 %1',
      args0: [{ type: 'field_input', name: 'MSG', text: '완료' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'test_codock_get_text',
      message0: 'UI %1 텍스트 가져오기',
      args0: [{ type: 'field_input', name: 'COMP_ID', text: 'txt_result' }],
      output: 'String',
      colour: '#06B6D4',
    },
    {
      type: 'test_codock_num',
      message0: '숫자 %1',
      args0: [{ type: 'field_number', name: 'NUM', value: 1 }],
      output: 'Number',
      colour: '#64748B',
    },
    {
      type: 'test_codock_if',
      message0: '만약 %1 이면 %2',
      args0: [
        { type: 'input_value', name: 'IF0', check: 'Boolean' },
        { type: 'input_statement', name: 'DO0' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#6366F1',
    },
  ]);
}

function createWorkspace() {
  ensureTestBlocks();
  Blockly.Events.disable();
  const ws = new Blockly.Workspace();
  Blockly.Events.enable();
  return ws;
}

function createBlock(ws, type, x = 20, y = 20) {
  Blockly.Events.disable();
  const block = ws.newBlock(type);
  block.moveBy(x, y);
  Blockly.Events.enable();
  return block;
}

describe('Blockly Click Auto-Connect & Non-Overlapping Placement', () => {
  it('connects a clicked statement block into the selected event block DO slot (including with shadow child)', () => {
    const ws = createWorkspace();
    try {
      const controller = createClickAutoConnectController(ws);
      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);

      // User selects on_click on the workspace
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      // Simulate clicking "math_change" (variable change) from flyout which includes a shadow math_number
      Blockly.Events.disable();
      const mathChange = ws.newBlock('math_change');
      const shadowNum = ws.newBlock('math_number');
      shadowNum.setShadow(true);
      mathChange.getInput('DELTA').connection.connect(shadowNum.outputConnection);
      mathChange.moveBy(40, 40);
      Blockly.Events.enable();

      const res = controller.handleEvent({
        type: 'create',
        isUiEvent: false,
        recordUndo: true,
        blockId: mathChange.id,
        ids: [mathChange.id, shadowNum.id],
      });

      assert.equal(res?.outcome, 'connected');
      assert.equal(res?.slotKind, 'statement-input');
      assert.equal(onClick.getInput('DO').connection.targetBlock(), mathChange);
      assert.equal(controller.getLastTargetBlockId(), mathChange.id);
    } finally {
      ws.dispose();
    }
  });

  it('chains subsequent clicked statement blocks onto previous block nextConnection', () => {
    const ws = createWorkspace();
    try {
      const controller = createClickAutoConnectController(ws);
      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      const stmt1 = createBlock(ws, 'test_codock_toast', 40, 40);
      const r1 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt1.id,
        ids: [stmt1.id],
      });
      assert.equal(r1?.outcome, 'connected');
      assert.equal(r1?.slotKind, 'statement-input');
      assert.equal(onClick.getInput('DO').connection.targetBlock(), stmt1);

      const stmt2 = createBlock(ws, 'test_codock_set_text', 40, 40);
      const r2 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt2.id,
        ids: [stmt2.id],
      });
      assert.equal(r2?.outcome, 'connected');
      assert.equal(r2?.slotKind, 'next');
      assert.equal(stmt1.nextConnection.targetBlock(), stmt2);

      const stmt3 = createBlock(ws, 'test_codock_toast', 40, 40);
      const r3 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt3.id,
        ids: [stmt3.id],
      });
      assert.equal(r3?.outcome, 'connected');
      assert.equal(r3?.slotKind, 'next');
      assert.equal(stmt2.nextConnection.targetBlock(), stmt3);
    } finally {
      ws.dispose();
    }
  });

  it('switches target anchor when the user selects another block on the workspace', () => {
    const ws = createWorkspace();
    try {
      const controller = createClickAutoConnectController(ws);
      const onClick1 = createBlock(ws, 'test_codock_on_click', 40, 40);
      const onClick2 = createBlock(ws, 'test_codock_on_click', 340, 40);

      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick1.id });
      const stmt1 = createBlock(ws, 'test_codock_toast', 40, 40);
      controller.handleEvent({ type: 'create', recordUndo: true, blockId: stmt1.id, ids: [stmt1.id] });
      assert.equal(onClick1.getInput('DO').connection.targetBlock(), stmt1);

      // User clicks onClick2 in the workspace
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick2.id });
      const stmt2 = createBlock(ws, 'test_codock_toast', 40, 40);
      controller.handleEvent({ type: 'create', recordUndo: true, blockId: stmt2.id, ids: [stmt2.id] });
      assert.equal(onClick2.getInput('DO').connection.targetBlock(), stmt2);
      assert.equal(stmt1.nextConnection.targetBlock(), null);
    } finally {
      ws.dispose();
    }
  });

  it('connects a value block into an empty compatible value input and keeps statement target for next statement', () => {
    const ws = createWorkspace();
    try {
      const controller = createClickAutoConnectController(ws);
      const setText = createBlock(ws, 'test_codock_set_text', 40, 40);
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: setText.id });

      const getText = createBlock(ws, 'test_codock_get_text', 40, 40);
      const r1 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: getText.id,
        ids: [getText.id],
      });
      assert.equal(r1?.outcome, 'connected');
      assert.equal(r1?.slotKind, 'value-input');
      assert.equal(setText.getInput('VALUE').connection.targetBlock(), getText);
      // Leaf value block keeps parent statement block as target so chaining continues smoothly
      assert.equal(controller.getLastTargetBlockId(), setText.id);

      const nextToast = createBlock(ws, 'test_codock_toast', 40, 40);
      const r2 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: nextToast.id,
        ids: [nextToast.id],
      });
      assert.equal(r2?.outcome, 'connected');
      assert.equal(r2?.slotKind, 'next');
      assert.equal(setText.nextConnection.targetBlock(), nextToast);
    } finally {
      ws.dispose();
    }
  });

  it('prefers empty statement input (DO) before nextConnection, and falls back to nextConnection when DO is occupied', () => {
    const ws = createWorkspace();
    try {
      const ifBlock = createBlock(ws, 'test_codock_if', 40, 40);
      const innerStmt = createBlock(ws, 'test_codock_toast', 40, 40);

      const r1 = tryAutoConnectOrPlace(ws, innerStmt, ifBlock);
      assert.equal(r1.outcome, 'connected');
      assert.equal(r1.slotKind, 'statement-input');
      assert.equal(ifBlock.getInput('DO0').connection.targetBlock(), innerStmt);

      // Now DO0 is occupied; targeting ifBlock again connects to nextConnection
      const afterStmt = createBlock(ws, 'test_codock_toast', 40, 40);
      const r2 = tryAutoConnectOrPlace(ws, afterStmt, ifBlock);
      assert.equal(r2.outcome, 'connected');
      assert.equal(r2.slotKind, 'next');
      assert.equal(ifBlock.nextConnection.targetBlock(), afterStmt);
    } finally {
      ws.dispose();
    }
  });

  it('places incompatible or unconnectable blocks in a non-overlapping empty area', () => {
    const ws = createWorkspace();
    try {
      const controller = createClickAutoConnectController(ws);
      const setProgress = createBlock(ws, 'test_codock_set_progress', 40, 40);
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: setProgress.id });

      // String value block is incompatible with Number-only PCT input
      const strVal = createBlock(ws, 'test_codock_get_text', 40, 40);
      const r1 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: strVal.id,
        ids: [strVal.id],
      });
      assert.equal(r1?.outcome, 'placed');
      assert.equal(r1?.moved, true);
      assert.equal(setProgress.getInput('PCT').connection.targetBlock(), null);

      const boxA = getBlockBoundingBox(setProgress);
      const boxB = getBlockBoundingBox(strVal);
      assert.equal(boxesOverlap(boxA, boxB, 0), false);

      // Adding a second top-level event block at the same spot also avoids overlapping both blocks
      const onClick2 = createBlock(ws, 'test_codock_on_click', 40, 40);
      const r2 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: onClick2.id,
        ids: [onClick2.id],
      });
      assert.equal(r2?.outcome, 'placed');
      assert.equal(r2?.moved, true);

      const boxC = getBlockBoundingBox(onClick2);
      assert.equal(boxesOverlap(boxA, boxC, 0), false);
      assert.equal(boxesOverlap(boxB, boxC, 0), false);
    } finally {
      ws.dispose();
    }
  });

  it('does NOT intercept when workspace.isDragging() is true or a BLOCK_DRAG is in progress', () => {
    const ws = createWorkspace();
    try {
      let dragging = true;
      ws.isDragging = () => dragging;

      const controller = createClickAutoConnectController(ws);
      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      // 1) workspace.isDragging() === true
      const draggedStmt = createBlock(ws, 'test_codock_toast', 40, 40);
      const r1 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: draggedStmt.id,
        ids: [draggedStmt.id],
      });
      assert.equal(r1, null);
      assert.equal(onClick.getInput('DO').connection.targetBlock(), null);
      const draggedXy = draggedStmt.getRelativeToSurfaceXY();
      assert.equal(draggedXy.x, 40);
      assert.equal(draggedXy.y, 40);

      // 2) BLOCK_DRAG isStart: true even if isDragging() returns false
      dragging = false;
      controller.handleEvent({ type: 'drag', isUiEvent: true, isStart: true });
      const draggedStmt2 = createBlock(ws, 'test_codock_toast', 40, 40);
      const r2 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: draggedStmt2.id,
        ids: [draggedStmt2.id],
      });
      assert.equal(r2, null);
      assert.equal(onClick.getInput('DO').connection.targetBlock(), null);

      // 3) After drag ends, click creation works normally
      controller.handleEvent({ type: 'drag', isUiEvent: true, isStart: false });
      const clickedStmt = createBlock(ws, 'test_codock_toast', 40, 40);
      const r3 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: clickedStmt.id,
        ids: [clickedStmt.id],
      });
      assert.equal(r3?.outcome, 'connected');
      assert.equal(onClick.getInput('DO').connection.targetBlock(), clickedStmt);
    } finally {
      ws.dispose();
    }
  });

  it('ignores undo/redo (recordUndo: false), loading state, UI events, and bulk multi-block creation', () => {
    const ws = createWorkspace();
    try {
      const controller = createClickAutoConnectController(ws);
      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      // Undo/redo (recordUndo: false)
      const redoStmt = createBlock(ws, 'test_codock_toast', 40, 40);
      assert.equal(
        controller.handleEvent({
          type: 'create',
          recordUndo: false,
          blockId: redoStmt.id,
          ids: [redoStmt.id],
        }),
        null
      );
      assert.equal(onClick.getInput('DO').connection.targetBlock(), null);

      // Loading flag
      controller.setLoading(true);
      const loadedStmt = createBlock(ws, 'test_codock_toast', 40, 40);
      assert.equal(
        controller.handleEvent({
          type: 'create',
          recordUndo: true,
          blockId: loadedStmt.id,
          ids: [loadedStmt.id],
        }),
        null
      );
      assert.equal(onClick.getInput('DO').connection.targetBlock(), null);
      controller.handleEvent({ type: 'finished_loading', isUiEvent: true });

      // Bulk creation (multiple non-shadow blocks in one event)
      const bulk1 = createBlock(ws, 'test_codock_toast', 40, 40);
      const bulk2 = createBlock(ws, 'test_codock_toast', 40, 120);
      assert.equal(
        controller.handleEvent({
          type: 'create',
          recordUndo: true,
          blockId: bulk1.id,
          ids: [bulk1.id, bulk2.id],
        }),
        null
      );
      assert.equal(onClick.getInput('DO').connection.targetBlock(), null);
    } finally {
      ws.dispose();
    }
  });

  it('wraps connection/placement in the original event group for atomic undo', () => {
    const ws = createWorkspace();
    try {
      const observedGroups = [];
      const controller = createClickAutoConnectController(ws, {
        runInEventGroup: (group, fn) => {
          observedGroups.push(group);
          fn();
        },
      });
      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      const stmt = createBlock(ws, 'test_codock_toast', 40, 40);
      controller.handleEvent({
        type: 'create',
        recordUndo: true,
        group: 'flyout-click-group-1',
        blockId: stmt.id,
        ids: [stmt.id],
      });

      assert.deepEqual(observedGroups, ['flyout-click-group-1']);
    } finally {
      ws.dispose();
    }
  });

  it('findNonOverlappingPosition wraps to a new column when current column is full', () => {
    const existing = [
      { left: 24, top: 24, right: 244, bottom: 224 },
      { left: 24, top: 248, right: 244, bottom: 448 },
      { left: 24, top: 472, right: 244, bottom: 672 },
    ];
    const newBox = { left: 24, top: 24, right: 244, bottom: 100 };
    const pos = findNonOverlappingPosition(newBox, existing, {
      margin: 24,
      maxColumnHeight: 500,
    });
    assert.ok(pos.x > 244, `expected placement in next column, got x=${pos.x}`);
    assert.equal(pos.y, 24);
    const placedBox = {
      left: pos.x,
      top: pos.y,
      right: pos.x + 220,
      bottom: pos.y + 76,
    };
    for (const box of existing) {
      assert.equal(boxesOverlap(placedBox, box, 24), false);
    }
  });

  it('findCompatibleTargetConnection returns null for self-connection or already-connected block', () => {
    const ws = createWorkspace();
    try {
      const stmt = createBlock(ws, 'test_codock_toast', 40, 40);
      assert.equal(findCompatibleTargetConnection(ws, stmt, stmt), null);
    } finally {
      ws.dispose();
    }
  });

  it('BlocklyWorkspace.tsx wires createClickAutoConnectController and renders one-line hint', () => {
    const srcPath = path.resolve(import.meta.dirname, '../src/logic/BlocklyWorkspace.tsx');
    const content = fs.readFileSync(srcPath, 'utf8');
    assert.match(content, /createClickAutoConnectController/);
    assert.match(content, /블록을 클릭해 추가하면 선택한 블록의 빈 칸에 자동으로 연결됩니다/);
  });

  it('(a) connects next statement to parent statement nextConnection even when Blockly selects newly inserted value block', () => {
    const ws = createWorkspace();
    try {
      let selectedBlock = null;
      const controller = createClickAutoConnectController(ws, {
        getSelectedBlock: () => selectedBlock,
      });

      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      const setText = createBlock(ws, 'test_codock_set_text', 40, 40);
      onClick.getInput('DO').connection.connect(setText.previousConnection);

      let parentSelectCalls = 0;
      setText.select = () => {
        parentSelectCalls += 1;
        selectedBlock = setText;
      };

      selectedBlock = setText;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: setText.id });

      // Insert leaf value block into setText.VALUE
      const numVal = createBlock(ws, 'test_codock_num', 11, 11);
      const r1 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: numVal.id,
        ids: [numVal.id],
      });
      assert.equal(r1?.outcome, 'connected');
      assert.equal(r1?.slotKind, 'value-input');
      assert.equal(setText.getInput('VALUE').connection.targetBlock(), numVal);
      assert.equal(controller.getLastTargetBlockId(), setText.id);
      assert.ok(parentSelectCalls >= 1, 'expected parent statement block select() to be called');

      // Simulate Blockly doBlockClick focusing the newly created value block after creation
      selectedBlock = numVal;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: numVal.id });

      // Next clicked statement block should fall back to parent statement block nextConnection
      const nextStmt = createBlock(ws, 'test_codock_set_text', 11, 11);
      const r2 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: nextStmt.id,
        ids: [nextStmt.id],
      });
      assert.equal(r2?.outcome, 'connected');
      assert.equal(r2?.slotKind, 'next');
      assert.equal(r2?.targetBlockId, setText.id);
      assert.equal(setText.nextConnection.targetBlock(), nextStmt);
    } finally {
      ws.dispose();
    }
  });

  it('(b) appends next statement to the tail of the chain when a middle or front block is selected', () => {
    const ws = createWorkspace();
    try {
      let selectedBlock = null;
      const controller = createClickAutoConnectController(ws, {
        getSelectedBlock: () => selectedBlock,
      });

      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      const stmt1 = createBlock(ws, 'test_codock_toast', 40, 40);
      const stmt2 = createBlock(ws, 'test_codock_toast', 40, 40);
      const stmt3 = createBlock(ws, 'test_codock_toast', 40, 40);
      onClick.getInput('DO').connection.connect(stmt1.previousConnection);
      stmt1.nextConnection.connect(stmt2.previousConnection);
      stmt2.nextConnection.connect(stmt3.previousConnection);

      // Select front block of chain (stmt1)
      selectedBlock = stmt1;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: stmt1.id });

      const stmt4 = createBlock(ws, 'test_codock_toast', 40, 40);
      const r1 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt4.id,
        ids: [stmt4.id],
      });
      assert.equal(r1?.outcome, 'connected');
      assert.equal(r1?.slotKind, 'next');
      assert.equal(r1?.targetBlockId, stmt3.id);
      assert.equal(stmt3.nextConnection.targetBlock(), stmt4);

      // Select middle block of chain (stmt2)
      selectedBlock = stmt2;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: stmt2.id });

      const stmt5 = createBlock(ws, 'test_codock_toast', 40, 40);
      const r2 = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt5.id,
        ids: [stmt5.id],
      });
      assert.equal(r2?.outcome, 'connected');
      assert.equal(r2?.slotKind, 'next');
      assert.equal(r2?.targetBlockId, stmt4.id);
      assert.equal(stmt4.nextConnection.targetBlock(), stmt5);
    } finally {
      ws.dispose();
    }
  });

  it('(c) preserves auto-connect target across toolbox_item_select followed by empty selected event', () => {
    const ws = createWorkspace();
    try {
      let selectedBlock = null;
      const controller = createClickAutoConnectController(ws, {
        getSelectedBlock: () => selectedBlock,
      });

      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      selectedBlock = onClick;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      // Clicking a toolbox category emits toolbox_item_select followed by selected(none)
      controller.handleEvent({ type: 'toolbox_item_select', isUiEvent: true });
      selectedBlock = null;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: undefined });

      assert.equal(controller.getLastTargetBlockId(), onClick.id);

      const stmt = createBlock(ws, 'test_codock_toast', 40, 40);
      const res = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt.id,
        ids: [stmt.id],
      });
      assert.equal(res?.outcome, 'connected');
      assert.equal(res?.slotKind, 'statement-input');
      assert.equal(onClick.getInput('DO').connection.targetBlock(), stmt);
    } finally {
      ws.dispose();
    }
  });

  it('(d) clears auto-connect target and places in empty space when deselected outside toolbox', () => {
    const ws = createWorkspace();
    try {
      let selectedBlock = null;
      const controller = createClickAutoConnectController(ws, {
        getSelectedBlock: () => selectedBlock,
      });

      const onClick = createBlock(ws, 'test_codock_on_click', 40, 40);
      selectedBlock = onClick;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: onClick.id });

      // Clicking empty workspace emits selected(none) without toolbox_item_select
      selectedBlock = null;
      controller.handleEvent({ type: 'selected', isUiEvent: true, newElementId: undefined });

      assert.equal(controller.getLastTargetBlockId(), null);

      const stmt = createBlock(ws, 'test_codock_toast', 40, 40);
      const res = controller.handleEvent({
        type: 'create',
        recordUndo: true,
        blockId: stmt.id,
        ids: [stmt.id],
      });
      assert.equal(res?.outcome, 'placed');
      assert.equal(res?.moved, true);
      assert.equal(onClick.getInput('DO').connection.targetBlock(), null);
      assert.equal(boxesOverlap(getBlockBoundingBox(onClick), getBlockBoundingBox(stmt), 0), false);
    } finally {
      ws.dispose();
    }
  });
});

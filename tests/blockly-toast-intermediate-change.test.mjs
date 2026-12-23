import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';

const ROOT = process.cwd();
const WORKSPACE_SRC = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');

describe('BlocklyWorkspace intermediate field edit & Toast block preservation', () => {
  it('ignores BLOCK_FIELD_INTERMEDIATE_CHANGE before invoking onSyncRef and defers sync out of Blockly listener', () => {
    const listenerStart = WORKSPACE_SRC.indexOf('const listener = (ev: Blockly.Events.Abstract) => {');
    assert.ok(listenerStart > -1, 'listener must exist in BlocklyWorkspace.tsx');
    const listenerSlice = WORKSPACE_SRC.slice(listenerStart, listenerStart + 2200);

    assert.ok(
      listenerSlice.includes('Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE'),
      'listener must ignore BLOCK_FIELD_INTERMEDIATE_CHANGE so window.confirm does not fire mid-keystroke during Backspace'
    );
    const guardIdx = listenerSlice.indexOf('BLOCK_FIELD_INTERMEDIATE_CHANGE');
    const syncIdx = listenerSlice.indexOf('onSyncRef.current(');
    assert.ok(guardIdx > -1 && guardIdx < syncIdx, 'intermediate change guard must run before onSyncRef');
    assert.ok(
      listenerSlice.includes('queueMicrotask(() => {'),
      'onSyncRef must be deferred out of the synchronous Blockly event dispatch'
    );
  });

  it('keeps codock_toast intact and emits non-empty toast call when TEXT shadow field is cleared to empty string', () => {
    assert.equal(
      new Blockly.Events.BlockFieldIntermediateChange(null, 'TEXT', 'a', '').isUiEvent,
      false,
      'Blockly 12 marks BLOCK_FIELD_INTERMEDIATE_CHANGE as isUiEvent=false (why explicit filtering is required)'
    );

    const prevOnStart = Blockly.Blocks['codock_on_start'];
    const prevToast = Blockly.Blocks['codock_toast'];
    const prevGenOnStart = javascriptGenerator.forBlock['codock_on_start'];
    const prevGenToast = javascriptGenerator.forBlock['codock_toast'];

    Blockly.Blocks['codock_on_start'] = {
      init() {
        this.appendDummyInput().appendField('앱이 시작되었을 때');
        this.appendStatementInput('DO');
      },
    };
    Blockly.Blocks['codock_toast'] = {
      init() {
        this.appendValueInput('MSG').appendField('알림(Toast) 띄우기');
        this.appendDummyInput().appendField(new Blockly.FieldDropdown([['info', 'info']]), 'LEVEL');
        this.setPreviousStatement(true);
        this.setNextStatement(true);
      },
    };
    javascriptGenerator.forBlock['codock_on_start'] = (b, g) =>
      `(async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}})();\n`;
    javascriptGenerator.forBlock['codock_toast'] = (b, g) =>
      `codock.toast(String(${g.valueToCode(b, 'MSG', 0) || "'알림'"}), ${JSON.stringify(b.getFieldValue('LEVEL') || 'info')});\n`;

    const ws = new Blockly.Workspace();
    try {
      const xml =
        '<xml xmlns="https://developers.google.com/blockly/xml">' +
        '<block type="codock_on_start" x="32" y="32">' +
        '<statement name="DO">' +
        '<block type="codock_toast"><field name="LEVEL">info</field>' +
        '<value name="MSG"><shadow type="text"><field name="TEXT">a</field></shadow></value>' +
        '</block>' +
        '</statement>' +
        '</block>' +
        '</xml>';
      Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), ws);

      const textShadow = ws.getAllBlocks(false).find((b) => b.type === 'text');
      assert.ok(textShadow, 'text shadow block must exist');
      textShadow.setFieldValue('', 'TEXT');

      const toastBlock = ws.getAllBlocks(false).find((b) => b.type === 'codock_toast');
      assert.ok(toastBlock, 'codock_toast block must remain in workspace after clearing TEXT');

      const outXml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
      assert.ok(outXml.includes('type="codock_toast"'), 'serialized blocksXml must still contain codock_toast');

      const code = javascriptGenerator.workspaceToCode(ws);
      assert.ok(code.includes('codock.toast(String(\'\'), "info");'), 'generated TS must keep codock.toast call');
    } finally {
      ws.dispose();
      if (prevOnStart === undefined) delete Blockly.Blocks['codock_on_start'];
      else Blockly.Blocks['codock_on_start'] = prevOnStart;
      if (prevToast === undefined) delete Blockly.Blocks['codock_toast'];
      else Blockly.Blocks['codock_toast'] = prevToast;
      if (prevGenOnStart === undefined) delete javascriptGenerator.forBlock['codock_on_start'];
      else javascriptGenerator.forBlock['codock_on_start'] = prevGenOnStart;
      if (prevGenToast === undefined) delete javascriptGenerator.forBlock['codock_toast'];
      else javascriptGenerator.forBlock['codock_toast'] = prevGenToast;
    }
  });
});

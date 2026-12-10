import * as Blockly from 'blockly';
import { javascriptGenerator, Order } from 'blockly/javascript';

let registered = false;

export function registerCodockBlocks(): void {
  if (registered) return;
  registered = true;

  Blockly.defineBlocksWithJsonArray([
    {
      type: 'codock_on_click',
      message0: '버튼 %1 클릭했을 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'btn_save' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: '#3B82F6',
      tooltip: 'Craft.js 버튼의 컴포넌트 ID를 클릭했을 때 실행할 TS 로직',
    },
    {
      type: 'codock_set_text',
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
      type: 'codock_get_value',
      message0: '입력창 %1 의 값 가져오기',
      args0: [{ type: 'field_input', name: 'COMP_ID', text: 'input_notice' }],
      output: 'String',
      colour: '#06B6D4',
    },
    {
      type: 'codock_toast',
      message0: 'Bo-dock 알림(Toast) 띄우기 %1 종류 %2',
      args0: [
        { type: 'input_value', name: 'MSG' },
        {
          type: 'field_dropdown',
          name: 'LEVEL',
          options: [
            ['정보 (info)', 'info'],
            ['성공 (success)', 'success'],
            ['경고 (warn)', 'warn'],
            ['오류 (error)', 'error'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_kv_set',
      message0: '저장소(KV) 키 %1 에 값 %2 저장',
      args0: [
        { type: 'field_input', name: 'KEY', text: 'notice' },
        { type: 'input_value', name: 'VAL' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_kv_get',
      message0: '저장소(KV) 키 %1 불러오기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'notice' }],
      output: 'String',
      colour: '#8B5CF6',
    },
  ]);

  javascriptGenerator.forBlock['codock_on_click'] = (block, generator) => {
    const compId = block.getFieldValue('COMP_ID') || 'btn_1';
    const body = generator.statementToCode(block, 'DO');
    return `codock.ui.onClick(${JSON.stringify(compId)}, async (): Promise<void> => {\n${body}});\n`;
  };

  javascriptGenerator.forBlock['codock_set_text'] = (block, generator) => {
    const compId = block.getFieldValue('COMP_ID') || 'txt_1';
    const val = generator.valueToCode(block, 'VALUE', Order.NONE) || "''";
    return `codock.ui.setText(${JSON.stringify(compId)}, String(${val}));\n`;
  };

  javascriptGenerator.forBlock['codock_get_value'] = (block) => {
    const compId = block.getFieldValue('COMP_ID') || 'input_1';
    return [`codock.ui.getValue(${JSON.stringify(compId)})`, Order.FUNCTION_CALL];
  };

  javascriptGenerator.forBlock['codock_toast'] = (block, generator) => {
    const msg = generator.valueToCode(block, 'MSG', Order.NONE) || "'알림'";
    const level = block.getFieldValue('LEVEL') || 'info';
    return `codock.toast(String(${msg}), ${JSON.stringify(level)});\n`;
  };

  javascriptGenerator.forBlock['codock_kv_set'] = (block, generator) => {
    const key = block.getFieldValue('KEY') || 'key';
    const val = generator.valueToCode(block, 'VAL', Order.NONE) || "''";
    return `await codock.kv.set(${JSON.stringify(key)}, String(${val}));\n`;
  };

  javascriptGenerator.forBlock['codock_kv_get'] = (block) => {
    const key = block.getFieldValue('KEY') || 'key';
    return [`(await codock.kv.get(${JSON.stringify(key)})) ?? ''`, Order.AWAIT];
  };
}

export const CODOCK_TOOLBOX = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category',
      name: 'UI 이벤트 & 제어',
      colour: '#3B82F6',
      contents: [
        { kind: 'block', type: 'codock_on_click' },
        { kind: 'block', type: 'codock_set_text' },
        { kind: 'block', type: 'codock_get_value' },
      ],
    },
    {
      kind: 'category',
      name: 'Bo-dock SDK',
      colour: '#10B981',
      contents: [
        { kind: 'block', type: 'codock_toast' },
        { kind: 'block', type: 'codock_kv_set' },
        { kind: 'block', type: 'codock_kv_get' },
      ],
    },
    {
      kind: 'category',
      name: '논리 & 텍스트',
      colour: '#F59E0B',
      contents: [
        { kind: 'block', type: 'controls_if' },
        { kind: 'block', type: 'logic_compare' },
        { kind: 'block', type: 'text' },
        { kind: 'block', type: 'text_join' },
        { kind: 'block', type: 'math_number' },
      ],
    },
    {
      kind: 'category',
      name: '변수',
      custom: 'VARIABLE',
      colour: '#EC4899',
    },
  ],
};

export const CODOCK_BLOCKLY_THEME = Blockly.Theme.defineTheme('codockDark', {
  name: 'codockDark',
  base: Blockly.Themes.Classic,
  componentStyles: {
    workspaceBackgroundColour: '#0A0D14',
    toolboxBackgroundColour: '#0F141F',
    toolboxForegroundColour: '#E2E8F0',
    flyoutBackgroundColour: '#151C2C',
    flyoutForegroundColour: '#F1F5F9',
    flyoutOpacity: 0.96,
    scrollbarColour: '#334155',
    insertionMarkerColour: '#22D3EE',
  },
});

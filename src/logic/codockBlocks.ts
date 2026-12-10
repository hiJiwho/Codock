import * as Blockly from 'blockly';
import { javascriptGenerator, Order } from 'blockly/javascript';

let registered = false;

export function registerCodockBlocks(): void {
  if (registered) return;
  registered = true;

  Blockly.defineBlocksWithJsonArray([
    /* --- 1. UI 이벤트 & 제어 --- */
    {
      type: 'codock_on_start',
      message0: '앱이 시작되었을 때 %1 %2',
      args0: [
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: '#3B82F6',
      tooltip: '앱이 열리자마자 실행할 초기화 로직',
    },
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
      type: 'codock_set_value',
      message0: '입력창 %1 의 값을 %2 (으)로 설정',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'input_notice' },
        { type: 'input_value', name: 'VALUE' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'codock_set_visible',
      message0: 'UI %1 표시 상태 %2',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'card_main' },
        {
          type: 'field_dropdown',
          name: 'VISIBLE',
          options: [
            ['보이기', 'true'],
            ['숨기기', 'false'],
          ],
        },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },

    /* --- 2. Bo-dock 알림 & 저장소 (KV) --- */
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
        { type: 'field_input', name: 'KEY', text: 'latest_notice' },
        { type: 'input_value', name: 'VAL' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_kv_get',
      message0: '저장소(KV) 키 %1 불러오기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'latest_notice' }],
      output: 'String',
      colour: '#10B981',
    },
    {
      type: 'codock_kv_remove',
      message0: '저장소(KV) 키 %1 삭제하기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'latest_notice' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },

    /* --- 3. Bo-dock 시스템 · OS · 모듈 --- */
    {
      type: 'codock_clipboard_set',
      message0: '클립보드에 복사하기 %1',
      args0: [{ type: 'input_value', name: 'TEXT' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_clipboard_get',
      message0: '클립보드 텍스트 읽어오기',
      output: 'String',
      colour: '#8B5CF6',
    },
    {
      type: 'codock_open_url',
      message0: '외부 브라우저로 URL 열기 %1',
      args0: [{ type: 'input_value', name: 'URL' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_open_module',
      message0: 'Bo-dock 다른 모듈 실행 ID %1',
      args0: [{ type: 'field_input', name: 'MOD_ID', text: 'meals' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_emit_event',
      message0: 'Bo-dock 이벤트 발행 토픽 %1 데이터 %2',
      args0: [
        { type: 'field_input', name: 'TOPIC', text: 'notice.updated' },
        { type: 'input_value', name: 'PAYLOAD' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },

    /* --- 4. 네트워크 · NEIS 급식 · 타이머 --- */
    {
      type: 'codock_neis_meals',
      message0: '오늘의 급식 메뉴(텍스트) 가져오기',
      output: 'String',
      colour: '#F59E0B',
    },
    {
      type: 'codock_net_fetch',
      message0: 'HTTP GET 요청 URL %1 응답 텍스트',
      args0: [{ type: 'input_value', name: 'URL' }],
      output: 'String',
      colour: '#F59E0B',
    },
    {
      type: 'codock_delay',
      message0: '%1 밀리초(ms) 기다리기',
      args0: [{ type: 'field_number', name: 'MS', value: 1000, min: 0 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#F59E0B',
    },
  ]);

  javascriptGenerator.forBlock['codock_on_start'] = (block, generator) => {
    const body = generator.statementToCode(block, 'DO');
    return `(async (): Promise<void> => {\n${body}})();\n`;
  };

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

  javascriptGenerator.forBlock['codock_set_value'] = (block, generator) => {
    const compId = block.getFieldValue('COMP_ID') || 'input_1';
    const val = generator.valueToCode(block, 'VALUE', Order.NONE) || "''";
    return `codock.ui.setValue(${JSON.stringify(compId)}, String(${val}));\n`;
  };

  javascriptGenerator.forBlock['codock_set_visible'] = (block) => {
    const compId = block.getFieldValue('COMP_ID') || 'card_1';
    const vis = block.getFieldValue('VISIBLE') === 'true';
    return `codock.ui.setVisible(${JSON.stringify(compId)}, ${vis});\n`;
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

  javascriptGenerator.forBlock['codock_kv_remove'] = (block) => {
    const key = block.getFieldValue('KEY') || 'key';
    return `await codock.kv.remove(${JSON.stringify(key)});\n`;
  };

  javascriptGenerator.forBlock['codock_clipboard_set'] = (block, generator) => {
    const text = generator.valueToCode(block, 'TEXT', Order.NONE) || "''";
    return `await codock.os.clipboardSet(String(${text}));\n`;
  };

  javascriptGenerator.forBlock['codock_clipboard_get'] = () => {
    return [`(await codock.os.clipboardGet())`, Order.AWAIT];
  };

  javascriptGenerator.forBlock['codock_open_url'] = (block, generator) => {
    const url = generator.valueToCode(block, 'URL', Order.NONE) || "'https://github.com'";
    return `codock.os.openUrl(String(${url}));\n`;
  };

  javascriptGenerator.forBlock['codock_open_module'] = (block) => {
    const modId = block.getFieldValue('MOD_ID') || 'meals';
    return `codock.module.open(${JSON.stringify(modId)});\n`;
  };

  javascriptGenerator.forBlock['codock_emit_event'] = (block, generator) => {
    const topic = block.getFieldValue('TOPIC') || 'event';
    const payload = generator.valueToCode(block, 'PAYLOAD', Order.NONE) || "''";
    return `codock.event.emit(${JSON.stringify(topic)}, String(${payload}));\n`;
  };

  javascriptGenerator.forBlock['codock_neis_meals'] = () => {
    return [`(await codock.neis.getTodayMeals()).join(', ')`, Order.FUNCTION_CALL];
  };

  javascriptGenerator.forBlock['codock_net_fetch'] = (block, generator) => {
    const url = generator.valueToCode(block, 'URL', Order.NONE) || "''";
    return [`(await codock.net.fetchText(String(${url})))`, Order.AWAIT];
  };

  javascriptGenerator.forBlock['codock_delay'] = (block) => {
    const ms = Number(block.getFieldValue('MS') || 1000);
    return `await codock.delay(${ms});\n`;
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
        { kind: 'block', type: 'codock_on_start' },
        { kind: 'block', type: 'codock_on_click' },
        { kind: 'block', type: 'codock_set_text' },
        { kind: 'block', type: 'codock_get_value' },
        { kind: 'block', type: 'codock_set_value' },
        { kind: 'block', type: 'codock_set_visible' },
      ],
    },
    {
      kind: 'category',
      name: 'Bo-dock 알림 · 저장소',
      colour: '#10B981',
      contents: [
        { kind: 'block', type: 'codock_toast' },
        { kind: 'block', type: 'codock_kv_set' },
        { kind: 'block', type: 'codock_kv_get' },
        { kind: 'block', type: 'codock_kv_remove' },
      ],
    },
    {
      kind: 'category',
      name: 'Bo-dock 시스템 · OS',
      colour: '#8B5CF6',
      contents: [
        { kind: 'block', type: 'codock_clipboard_set' },
        { kind: 'block', type: 'codock_clipboard_get' },
        { kind: 'block', type: 'codock_open_url' },
        { kind: 'block', type: 'codock_open_module' },
        { kind: 'block', type: 'codock_emit_event' },
      ],
    },
    {
      kind: 'category',
      name: '네트워크 · 급식 · 타이머',
      colour: '#F59E0B',
      contents: [
        { kind: 'block', type: 'codock_neis_meals' },
        { kind: 'block', type: 'codock_net_fetch' },
        { kind: 'block', type: 'codock_delay' },
      ],
    },
    {
      kind: 'category',
      name: '논리 · 텍스트 · 수학',
      colour: '#64748B',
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
    workspaceBackgroundColour: '#080B12',
    toolboxBackgroundColour: '#0E131F',
    toolboxForegroundColour: '#E2E8F0',
    flyoutBackgroundColour: '#151C2C',
    flyoutForegroundColour: '#F1F5F9',
    flyoutOpacity: 0.96,
    scrollbarColour: '#334155',
    insertionMarkerColour: '#22D3EE',
  },
});

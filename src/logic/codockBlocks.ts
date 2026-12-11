import * as Blockly from 'blockly';
import { javascriptGenerator, Order } from 'blockly/javascript';
import type { ProjectKind } from '../types/project';

let registered = false;

let dynamicCompIdOptions: Array<[string, string]> = [
  ['btn_save', 'btn_save'],
  ['btn_copy', 'btn_copy'],
  ['input_notice', 'input_notice'],
  ['txt_result', 'txt_result'],
  ['stat_count', 'stat_count'],
  ['stat_time', 'stat_time'],
  ['card_main', 'card_main'],
];

export function setCodockCompIdOptions(
  entries: Array<{ compId: string; label?: string }>
): void {
  const next: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const id = e.compId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const display = e.label && e.label !== id ? `${id} (${e.label})` : id;
    next.push([display, id]);
  }
  if (next.length > 0) {
    dynamicCompIdOptions = next;
  }
}

function getDynamicCompIdMenu(currentVal?: string): Array<[string, string]> {
  const list = [...dynamicCompIdOptions];
  if (currentVal && !list.some(([, v]) => v === currentVal)) {
    list.unshift([currentVal, currentVal]);
  }
  return list.length > 0 ? list : [['comp_1', 'comp_1']];
}

const COMP_ID_BLOCK_TYPES = [
  'codock_on_click',
  'codock_on_change',
  'codock_set_text',
  'codock_get_text',
  'codock_get_value',
  'codock_set_value',
  'codock_set_visible',
  'codock_set_progress',
  'codock_set_bg',
  'codock_set_image',
  'codock_ui_set_style',
];

export function registerCodockBlocks(): void {
  if (registered) return;
  registered = true;

  Blockly.defineBlocksWithJsonArray([
    /* --- 1. UI 이벤트 & 타이머 --- */
    {
      type: 'codock_on_start',
      message0: '앱이 시작되었을 때 %1 %2',
      args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'DO' }],
      colour: '#3B82F6',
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
    },
    {
      type: 'codock_on_change',
      message0: '입력/토글 %1 값이 바뀔 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'input_notice' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: '#3B82F6',
    },
    {
      type: 'codock_interval',
      message0: '%1 밀리초마다 반복 실행 %2 %3',
      args0: [
        { type: 'field_number', name: 'MS', value: 1000, min: 100 },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: '#3B82F6',
    },

    /* --- 2. UI 조작 --- */
    {
      type: 'codock_set_text',
      message0: 'UI %1 텍스트/수치를 %2 (으)로 변경',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'txt_result' },
        { type: 'input_value', name: 'VALUE' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'codock_get_text',
      message0: 'UI %1 의 텍스트 가져오기',
      args0: [{ type: 'field_input', name: 'COMP_ID', text: 'txt_result' }],
      output: 'String',
      colour: '#06B6D4',
    },
    {
      type: 'codock_get_value',
      message0: '입력/선택 %1 의 값 가져오기',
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
    {
      type: 'codock_set_progress',
      message0: '진행률 바 %1 값을 %2 % 로 설정',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'prog_1' },
        { type: 'input_value', name: 'PCT' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'codock_set_bg',
      message0: 'UI %1 배경색을 %2 (으)로 변경',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'card_main' },
        { type: 'input_value', name: 'COLOR' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'codock_set_image',
      message0: '이미지 %1 주소를 %2 (으)로 변경',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'img_1' },
        { type: 'input_value', name: 'URL' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },

    /* --- 3. 앱 공용 기능 (Electron / Web 모두 동작) --- */
    {
      type: 'codock_toast',
      message0: '알림(Toast) 띄우기 %1 종류 %2',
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
      type: 'codock_alert',
      message0: '팝업 경고창 띄우기 %1',
      args0: [{ type: 'input_value', name: 'MSG' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_kv_set',
      message0: '로컬 저장소 키 %1 에 값 %2 저장',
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
      message0: '로컬 저장소 키 %1 불러오기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'latest_notice' }],
      output: 'String',
      colour: '#10B981',
    },
    {
      type: 'codock_kv_remove',
      message0: '로컬 저장소 키 %1 삭제하기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'latest_notice' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_clipboard_set',
      message0: '클립보드에 복사하기 %1',
      args0: [{ type: 'input_value', name: 'TEXT' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_clipboard_get',
      message0: '클립보드 텍스트 읽어오기',
      output: 'String',
      colour: '#10B981',
    },
    {
      type: 'codock_open_url',
      message0: '외부 브라우저로 URL 열기 %1',
      args0: [{ type: 'input_value', name: 'URL' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_now',
      message0: '현재 %1 텍스트 가져오기',
      args0: [
        {
          type: 'field_dropdown',
          name: 'FMT',
          options: [
            ['날짜 + 시간', 'datetime'],
            ['날짜만', 'date'],
            ['시간만', 'time'],
          ],
        },
      ],
      output: 'String',
      colour: '#10B981',
    },
    {
      type: 'codock_delay',
      message0: '%1 밀리초(ms) 기다리기',
      args0: [{ type: 'field_number', name: 'MS', value: 1000, min: 0 }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },
    {
      type: 'codock_console_log',
      message0: '콘솔에 로그 출력 %1',
      args0: [{ type: 'input_value', name: 'MSG' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#10B981',
    },

    /* --- 4. 네트워크 & JSON --- */
    {
      type: 'codock_net_fetch',
      message0: 'HTTP GET 요청 URL %1 응답 텍스트',
      args0: [{ type: 'input_value', name: 'URL' }],
      output: 'String',
      colour: '#F59E0B',
    },
    {
      type: 'codock_net_json',
      message0: 'HTTP GET JSON 요청 URL %1',
      args0: [{ type: 'input_value', name: 'URL' }],
      output: 'String',
      colour: '#F59E0B',
    },
    {
      type: 'codock_json_pick',
      message0: 'JSON %1 에서 키 %2 값 꺼내기',
      args0: [
        { type: 'input_value', name: 'JSON' },
        { type: 'field_input', name: 'KEY', text: 'title' },
      ],
      output: 'String',
      colour: '#F59E0B',
    },

    /* --- 5. Bo-dock 전용 SDK (Bo-dock 웹/플러터 모드 전용) --- */
    {
      type: 'codock_open_module',
      message0: '[Bo-dock] 다른 모듈 실행 ID %1',
      args0: [{ type: 'field_input', name: 'MOD_ID', text: 'meals' }],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_emit_event',
      message0: '[Bo-dock] 이벤트 버스 발행 토픽 %1 데이터 %2',
      args0: [
        { type: 'field_input', name: 'TOPIC', text: 'notice.updated' },
        { type: 'input_value', name: 'PAYLOAD' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_on_event',
      message0: '[Bo-dock] 이벤트 %1 수신했을 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'TOPIC', text: 'notice.updated' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: '#8B5CF6',
    },
    {
      type: 'codock_neis_meals',
      message0: '[Bo-dock NEIS] 오늘의 급식 메뉴 가져오기',
      output: 'String',
      colour: '#8B5CF6',
    },
    {
      type: 'codock_neis_timetable',
      message0: '[Bo-dock NEIS] 오늘의 시간표 가져오기',
      output: 'String',
      colour: '#8B5CF6',
    },
    /* --- 6. Bo-dock SDK v2.0 확장 --- */
    {
      type: 'codock_bodock_school_profile',
      message0: '[Bo-dock] 학교/학급 프로필 가져오기',
      output: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_bodock_meal_offset',
      message0: '[Bo-dock NEIS] 급식 조회 (기준일 %1)',
      args0: [
        {
          type: 'field_dropdown',
          name: 'OFFSET',
          options: [
            ['오늘 (0)', '0'],
            ['내일 (+1)', '1'],
            ['어제 (-1)', '-1'],
          ],
        },
      ],
      output: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_bodock_schedule',
      message0: '[Bo-dock NEIS] 이번 달 학사일정 가져오기',
      output: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_bodock_theme_mode',
      message0: '[Bo-dock] 현재 테마 모드 (dark/light)',
      output: 'String',
      colour: '#8B5CF6',
    },
    {
      type: 'codock_bodock_widget_size',
      message0: '[Bo-dock 위젯] 현재 크기 클래스 (micro~large)',
      output: 'String',
      colour: '#8B5CF6',
    },
    {
      type: 'codock_bodock_widget_open_app',
      message0: '[Bo-dock 위젯] 메인 앱 열기',
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    {
      type: 'codock_bodock_widget_refresh',
      message0: '[Bo-dock 위젯] 새로고침 요청',
      previousStatement: null,
      nextStatement: null,
      colour: '#8B5CF6',
    },
    /* --- 7. Electron 전용 Node.js & NPM 모듈 --- */
    {
      type: 'codock_node_read_file',
      message0: '[Node.js] 로컬 파일 읽기 경로 %1',
      args0: [{ type: 'input_value', name: 'PATH' }],
      output: 'String',
      colour: '#0EA5E9',
    },
    {
      type: 'codock_node_write_file',
      message0: '[Node.js] 로컬 파일 쓰기 경로 %1 내용 %2',
      args0: [
        { type: 'input_value', name: 'PATH' },
        { type: 'input_value', name: 'CONTENT' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#0EA5E9',
    },
    {
      type: 'codock_node_exec',
      message0: '[Node.js] 쉘 명령 실행 %1',
      args0: [{ type: 'input_value', name: 'CMD' }],
      output: 'String',
      colour: '#0EA5E9',
    },
    {
      type: 'codock_node_platform',
      message0: '[Node.js] 현재 OS 플랫폼 (win32/darwin/linux)',
      output: 'String',
      colour: '#0EA5E9',
    },
    {
      type: 'codock_npm_import',
      message0: '[NPM 모듈 추가] 패키지 %1 버전 %2 별칭 %3',
      args0: [
        { type: 'field_input', name: 'PKG', text: 'dayjs' },
        { type: 'field_input', name: 'VER', text: '^1.11.0' },
        { type: 'field_input', name: 'ALIAS', text: 'dayjs' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#0EA5E9',
    },
    /* --- 8. 고급 UI & 예외 처리 --- */
    {
      type: 'codock_ui_set_style',
      message0: 'UI %1 CSS 속성 %2 값을 %3 (으)로 설정',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'card_main' },
        { type: 'field_input', name: 'PROP', text: 'background-color' },
        { type: 'input_value', name: 'VALUE' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#06B6D4',
    },
    {
      type: 'codock_try_catch',
      message0: '시도 (try) %1 %2 오류 발생 시 (catch) %3 %4',
      args0: [
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'TRY' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'CATCH' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: '#6366F1',
    },
  ]);

  /* Code Generators */
  javascriptGenerator.forBlock['codock_on_start'] = (b, g) =>
    `(async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}})();\n`;
  javascriptGenerator.forBlock['codock_on_click'] = (b, g) =>
    `codock.ui.onClick(${JSON.stringify(b.getFieldValue('COMP_ID') || 'btn_1')}, async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}});\n`;
  javascriptGenerator.forBlock['codock_on_change'] = (b, g) =>
    `codock.ui.onChange(${JSON.stringify(b.getFieldValue('COMP_ID') || 'input_1')}, async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}});\n`;
  javascriptGenerator.forBlock['codock_interval'] = (b, g) =>
    `setInterval(async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}}, ${Number(b.getFieldValue('MS') || 1000)});\n`;

  javascriptGenerator.forBlock['codock_set_text'] = (b, g) =>
    `codock.ui.setText(${JSON.stringify(b.getFieldValue('COMP_ID') || 'txt_1')}, String(${g.valueToCode(b, 'VALUE', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_get_text'] = (b) => [
    `codock.ui.getText(${JSON.stringify(b.getFieldValue('COMP_ID') || 'txt_1')})`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_get_value'] = (b) => [
    `codock.ui.getValue(${JSON.stringify(b.getFieldValue('COMP_ID') || 'input_1')})`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_set_value'] = (b, g) =>
    `codock.ui.setValue(${JSON.stringify(b.getFieldValue('COMP_ID') || 'input_1')}, String(${g.valueToCode(b, 'VALUE', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_set_visible'] = (b) =>
    `codock.ui.setVisible(${JSON.stringify(b.getFieldValue('COMP_ID') || 'card_1')}, ${b.getFieldValue('VISIBLE') === 'true'});\n`;
  javascriptGenerator.forBlock['codock_set_progress'] = (b, g) =>
    `codock.ui.setProgress(${JSON.stringify(b.getFieldValue('COMP_ID') || 'prog_1')}, Number(${g.valueToCode(b, 'PCT', Order.NONE) || '50'}));\n`;
  javascriptGenerator.forBlock['codock_set_bg'] = (b, g) =>
    `codock.ui.setBg(${JSON.stringify(b.getFieldValue('COMP_ID') || 'card_1')}, String(${g.valueToCode(b, 'COLOR', Order.NONE) || "'#111827'"}));\n`;
  javascriptGenerator.forBlock['codock_set_image'] = (b, g) =>
    `codock.ui.setImage(${JSON.stringify(b.getFieldValue('COMP_ID') || 'img_1')}, String(${g.valueToCode(b, 'URL', Order.NONE) || "''"}));\n`;

  javascriptGenerator.forBlock['codock_toast'] = (b, g) =>
    `codock.toast(String(${g.valueToCode(b, 'MSG', Order.NONE) || "'알림'"}), ${JSON.stringify(b.getFieldValue('LEVEL') || 'info')});\n`;
  javascriptGenerator.forBlock['codock_alert'] = (b, g) =>
    `codock.alert(String(${g.valueToCode(b, 'MSG', Order.NONE) || "'안내'"}));\n`;
  javascriptGenerator.forBlock['codock_kv_set'] = (b, g) =>
    `await codock.kv.set(${JSON.stringify(b.getFieldValue('KEY') || 'key')}, String(${g.valueToCode(b, 'VAL', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_kv_get'] = (b) => [
    `((await codock.kv.get(${JSON.stringify(b.getFieldValue('KEY') || 'key')})) ?? '')`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_kv_remove'] = (b) =>
    `await codock.kv.remove(${JSON.stringify(b.getFieldValue('KEY') || 'key')});\n`;
  javascriptGenerator.forBlock['codock_clipboard_set'] = (b, g) =>
    `await codock.os.clipboardSet(String(${g.valueToCode(b, 'TEXT', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_clipboard_get'] = () => [
    `(await codock.os.clipboardGet())`,
    Order.AWAIT,
  ];
  javascriptGenerator.forBlock['codock_open_url'] = (b, g) =>
    `codock.os.openUrl(String(${g.valueToCode(b, 'URL', Order.NONE) || "'https://github.com'"}));\n`;
  javascriptGenerator.forBlock['codock_now'] = (b) => [
    `codock.now(${JSON.stringify(b.getFieldValue('FMT') || 'datetime')})`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_delay'] = (b) =>
    `await codock.delay(${Number(b.getFieldValue('MS') || 1000)});\n`;
  javascriptGenerator.forBlock['codock_console_log'] = (b, g) =>
    `console.log(${g.valueToCode(b, 'MSG', Order.NONE) || "''"});\n`;

  javascriptGenerator.forBlock['codock_net_fetch'] = (b, g) => [
    `(await codock.net.fetchText(String(${g.valueToCode(b, 'URL', Order.NONE) || "''"})))`,
    Order.AWAIT,
  ];
  javascriptGenerator.forBlock['codock_net_json'] = (b, g) => [
    `JSON.stringify(await codock.net.fetchJson(String(${g.valueToCode(b, 'URL', Order.NONE) || "''"})))`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_json_pick'] = (b, g) => [
    `codock.net.jsonPick(${g.valueToCode(b, 'JSON', Order.NONE) || "'{}'"}, ${JSON.stringify(b.getFieldValue('KEY') || 'title')})`,
    Order.FUNCTION_CALL,
  ];

  javascriptGenerator.forBlock['codock_open_module'] = (b) =>
    `codock.module.open(${JSON.stringify(b.getFieldValue('MOD_ID') || 'meals')});\n`;
  javascriptGenerator.forBlock['codock_emit_event'] = (b, g) =>
    `codock.event.emit(${JSON.stringify(b.getFieldValue('TOPIC') || 'event')}, String(${g.valueToCode(b, 'PAYLOAD', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_on_event'] = (b, g) =>
    `codock.event.on(${JSON.stringify(b.getFieldValue('TOPIC') || 'event')}, async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}});\n`;
  javascriptGenerator.forBlock['codock_neis_meals'] = () => [
    `(await codock.neis.getTodayMeals()).join(', ')`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_neis_timetable'] = () => [
    `(await codock.timetable.getToday()).periods.map((p) => p.subject).join(', ')`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_bodock_school_profile'] = () => [
    `(await codock.school.getProfile())`,
    Order.AWAIT,
  ];
  javascriptGenerator.forBlock['codock_bodock_meal_offset'] = (block) => {
    const offset = Number(block.getFieldValue('OFFSET') || '0');
    return [`(await codock.neis.getMeal({ offsetDays: ${offset} }))`, Order.AWAIT];
  };
  javascriptGenerator.forBlock['codock_bodock_schedule'] = () => [
    `(await codock.neis.getSchedule()).events`,
    Order.MEMBER,
  ];
  javascriptGenerator.forBlock['codock_bodock_theme_mode'] = () => [
    `(await codock.theme.get()).mode`,
    Order.MEMBER,
  ];
  javascriptGenerator.forBlock['codock_bodock_widget_size'] = () => [
    `codock.widget.getSize().sizeClass`,
    Order.MEMBER,
  ];
  javascriptGenerator.forBlock['codock_bodock_widget_open_app'] = () =>
    `await codock.widget.openApp();\n`;
  javascriptGenerator.forBlock['codock_bodock_widget_refresh'] = () =>
    `await codock.widget.requestRefresh();\n`;

  javascriptGenerator.forBlock['codock_node_read_file'] = (block, gen) => {
    const p = gen.valueToCode(block, 'PATH', Order.NONE) || `'./data.txt'`;
    return [`(await codock.node.readFile(String(${p})))`, Order.AWAIT];
  };
  javascriptGenerator.forBlock['codock_node_write_file'] = (block, gen) => {
    const p = gen.valueToCode(block, 'PATH', Order.NONE) || `'./data.txt'`;
    const c = gen.valueToCode(block, 'CONTENT', Order.NONE) || `''`;
    return `await codock.node.writeFile(String(${p}), String(${c}));\n`;
  };
  javascriptGenerator.forBlock['codock_node_exec'] = (block, gen) => {
    const cmd = gen.valueToCode(block, 'CMD', Order.NONE) || `'echo hello'`;
    return [`(await codock.node.exec(String(${cmd}))).stdout`, Order.MEMBER];
  };
  javascriptGenerator.forBlock['codock_node_platform'] = () => [
    `codock.node.platform()`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_npm_import'] = (block) => {
    const pkg = String(block.getFieldValue('PKG') || 'dayjs').trim();
    const ver = String(block.getFieldValue('VER') || 'latest').trim();
    const alias = String(block.getFieldValue('ALIAS') || 'mod').trim();
    return `// @codock-npm: ${pkg}@${ver}\n// Electron 빌드 시 dependencies에 자동 포함됩니다: ${alias}\n`;
  };
  javascriptGenerator.forBlock['codock_ui_set_style'] = (block, gen) => {
    const id = block.getFieldValue('COMP_ID') || 'card_main';
    const prop = block.getFieldValue('PROP') || 'background-color';
    const val = gen.valueToCode(block, 'VALUE', Order.NONE) || `''`;
    return `codock.ui.setStyle(${JSON.stringify(id)}, ${JSON.stringify(prop)}, String(${val}));\n`;
  };
  javascriptGenerator.forBlock['codock_try_catch'] = (block, gen) => {
    const tryBody = gen.statementToCode(block, 'TRY');
    const catchBody = gen.statementToCode(block, 'CATCH');
    return `try {\n${tryBody}} catch (err) {\n${catchBody}}\n`;
  };

  // Upgrade every COMP_ID text field into a dynamic dropdown synced with Craft.js canvas
  for (const blockType of COMP_ID_BLOCK_TYPES) {
    const def = Blockly.Blocks[blockType];
    if (!def || typeof def.init !== 'function') continue;
    const origInit = def.init;
    def.init = function (this: Blockly.Block) {
      origInit.call(this);
      const field = this.getField('COMP_ID');
      if (!field) return;
      const defaultVal = String(field.getValue() || 'comp_1');
      for (const input of this.inputList) {
        const idx = input.fieldRow.indexOf(field);
        if (idx >= 0) {
          input.removeField('COMP_ID');
          const dropdown = new Blockly.FieldDropdown(() =>
            getDynamicCompIdMenu(defaultVal)
          );
          input.insertFieldAt(idx, dropdown, 'COMP_ID');
          break;
        }
      }
    };
  }
}

export function getCodockToolbox(projectKind: ProjectKind = 'electron-app') {
  const isBodock = projectKind === 'bodock-web' || projectKind === 'bodock-flutter';

  return {
    kind: 'categoryToolbox',
    contents: [
      {
        kind: 'category',
        name: 'UI 이벤트',
        colour: '#3B82F6',
        contents: [
          { kind: 'block', type: 'codock_on_start' },
          { kind: 'block', type: 'codock_on_click' },
          { kind: 'block', type: 'codock_on_change' },
          { kind: 'block', type: 'codock_interval' },
        ],
      },
      {
        kind: 'category',
        name: 'UI 조작',
        colour: '#06B6D4',
        contents: [
          { kind: 'block', type: 'codock_set_text' },
          { kind: 'block', type: 'codock_get_text' },
          { kind: 'block', type: 'codock_get_value' },
          { kind: 'block', type: 'codock_set_value' },
          { kind: 'block', type: 'codock_set_visible' },
          { kind: 'block', type: 'codock_set_progress' },
          { kind: 'block', type: 'codock_set_bg' },
          { kind: 'block', type: 'codock_set_image' },
        ],
      },
      {
        kind: 'category',
        name: '앱 기본 · 저장소 · OS',
        colour: '#10B981',
        contents: [
          { kind: 'block', type: 'codock_toast' },
          { kind: 'block', type: 'codock_alert' },
          { kind: 'block', type: 'codock_kv_set' },
          { kind: 'block', type: 'codock_kv_get' },
          { kind: 'block', type: 'codock_kv_remove' },
          { kind: 'block', type: 'codock_clipboard_set' },
          { kind: 'block', type: 'codock_clipboard_get' },
          { kind: 'block', type: 'codock_open_url' },
          { kind: 'block', type: 'codock_now' },
          { kind: 'block', type: 'codock_delay' },
          { kind: 'block', type: 'codock_console_log' },
        ],
      },
      {
        kind: 'category',
        name: '네트워크 · JSON',
        colour: '#F59E0B',
        contents: [
          { kind: 'block', type: 'codock_net_fetch' },
          { kind: 'block', type: 'codock_net_json' },
          { kind: 'block', type: 'codock_json_pick' },
        ],
      },
      ...(isBodock
        ? [
            {
              kind: 'category',
              name: 'Bo-dock SDK v2.0',
              colour: '#8B5CF6',
              contents: [
                { kind: 'block', type: 'codock_bodock_school_profile' },
                { kind: 'block', type: 'codock_bodock_meal_offset' },
                { kind: 'block', type: 'codock_neis_meals' },
                { kind: 'block', type: 'codock_neis_timetable' },
                { kind: 'block', type: 'codock_bodock_schedule' },
                { kind: 'block', type: 'codock_bodock_theme_mode' },
                { kind: 'block', type: 'codock_bodock_widget_size' },
                { kind: 'block', type: 'codock_bodock_widget_open_app' },
                { kind: 'block', type: 'codock_bodock_widget_refresh' },
                { kind: 'block', type: 'codock_open_module' },
                { kind: 'block', type: 'codock_emit_event' },
                { kind: 'block', type: 'codock_on_event' },
              ],
            },
          ]
        : [
            {
              kind: 'category',
              name: 'Node.js · NPM (Electron)',
              colour: '#0EA5E9',
              contents: [
                { kind: 'block', type: 'codock_node_read_file' },
                { kind: 'block', type: 'codock_node_write_file' },
                { kind: 'block', type: 'codock_node_exec' },
                { kind: 'block', type: 'codock_node_platform' },
                { kind: 'block', type: 'codock_npm_import' },
              ],
            },
          ]),
      {
        kind: 'category',
        name: '제어 · 반복 · 예외',
        colour: '#6366F1',
        contents: [
          { kind: 'block', type: 'controls_if' },
          { kind: 'block', type: 'controls_repeat_ext' },
          { kind: 'block', type: 'controls_whileUntil' },
          { kind: 'block', type: 'controls_for' },
          { kind: 'block', type: 'codock_try_catch' },
          { kind: 'block', type: 'codock_ui_set_style' },
        ],
      },
      {
        kind: 'category',
        name: '논리 · 수학',
        colour: '#64748B',
        contents: [
          { kind: 'block', type: 'logic_compare' },
          { kind: 'block', type: 'logic_operation' },
          { kind: 'block', type: 'logic_negate' },
          { kind: 'block', type: 'logic_boolean' },
          { kind: 'block', type: 'math_number' },
          { kind: 'block', type: 'math_arithmetic' },
          { kind: 'block', type: 'math_random_int' },
        ],
      },
      {
        kind: 'category',
        name: '텍스트 · 리스트',
        colour: '#14B8A6',
        contents: [
          { kind: 'block', type: 'text' },
          { kind: 'block', type: 'text_join' },
          { kind: 'block', type: 'text_length' },
          { kind: 'block', type: 'text_changeCase' },
          { kind: 'block', type: 'lists_create_with' },
          { kind: 'block', type: 'lists_length' },
          { kind: 'block', type: 'lists_getIndex' },
        ],
      },
      { kind: 'category', name: '변수', custom: 'VARIABLE', colour: '#EC4899' },
      { kind: 'category', name: '함수', custom: 'PROCEDURE', colour: '#A855F7' },
    ],
  };
}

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

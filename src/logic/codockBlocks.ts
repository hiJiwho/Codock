import * as Blockly from 'blockly';
import { javascriptGenerator, Order } from 'blockly/javascript';
import type { InstalledCodockSdkExtension, ProjectKind } from '../types/project';
import type { StudioMode } from '../../sdk/studio-mode';
import type { CodockSdkBlockDef } from '../../sdk/codock-sdk-extension';

let registered = false;

// CDK-R99-02 (Track 79): Blockly's stock procedure generator always emits `function name(...)`,
// but Codock API blocks (codock_bodock_kv_set/get, codock_delay, codock_net_*, …) emit `await`.
// A void procedure that used one produced `await` inside a non-async function → the exported
// .web.BDM failed with "SyntaxError: await is only valid in async functions" while the Flutter
// export (which auto-detects await in functions) already emitted `Future<dynamic> name(...) async`.
// Capture the stock generators at module load (before registerCodockBlocks overrides them) so a
// void procedure containing `await` is promoted to `async function`.
const STOCK_PROCEDURES_DEFNORETURN = javascriptGenerator.forBlock['procedures_defnoreturn'];
// CDK-R100-01 (Track 83): value-returning procedures (procedures_defreturn) had the same gap — an
// `await` in STACK or in the RETURN expression was emitted inside a plain `function` — and a call
// to such a procedure (procedures_callreturn) must then be awaited at the call site. Captured at
// module load, before registerCodockBlocks overrides them.
const STOCK_PROCEDURES_DEFRETURN = javascriptGenerator.forBlock['procedures_defreturn'];
const STOCK_PROCEDURES_CALLRETURN = javascriptGenerator.forBlock['procedures_callreturn'];
const STOCK_PROCEDURES_CALLNORETURN = javascriptGenerator.forBlock['procedures_callnoreturn'];

/**
 * Tooltip label and block types that emit privileged APIs triggering
 * BODOCK_FORBIDDEN_PERMISSIONS (fs, net, os) in Bo-dock Store PR validation.
 * Hidden from Blockly toolbox in bodock-web / bodock-flutter projects and
 * exposed only in Electron standalone projects.
 */
export const BODOCK_FORBIDDEN_BLOCK_TOOLTIP = 'Bo-dock 스토어 제출 불가 API';

export const BODOCK_STORE_FORBIDDEN_BLOCK_TYPES: readonly string[] = [
  'codock_clipboard_set',
  'codock_clipboard_get',
  'codock_open_url',
  'codock_net_fetch',
  'codock_net_json',
  'codock_json_pick',
  'codock_node_read_file',
  'codock_node_write_file',
  'codock_node_exec',
  'codock_node_platform',
];

const BODOCK_FORBIDDEN_BLOCK_SET = new Set<string>(BODOCK_STORE_FORBIDDEN_BLOCK_TYPES);

/**
 * Default starter block stack pre-placed into an empty Blockly workspace
 * so first-time users immediately see a working "On Start -> Toast '안녕하세요'" flow.
 */
export const STARTER_BLOCKS_XML = `<xml xmlns="https://developers.google.com/blockly/xml"><block type="codock_on_start" x="32" y="32"><statement name="DO"><block type="codock_toast"><field name="LEVEL">info</field><value name="MSG"><shadow type="text"><field name="TEXT">안녕하세요</field></shadow></value></block></statement></block></xml>`;

export function resolveInitialBlocksXml(blocksXml: string | undefined | null): string {
  return blocksXml && blocksXml.trim() ? blocksXml : STARTER_BLOCKS_XML;
}

/**
 * Entry / Scratch-inspired category palette shared by toolbox indicators and blocks.
 */
export const CODOCK_ENTRY_PALETTE = {
  events: { primary: '#FFAB19', secondary: '#EC9C13', tertiary: '#CF8B17' },
  ui: { primary: '#4C97FF', secondary: '#4280D7', tertiary: '#3373CC' },
  actions: { primary: '#9966FF', secondary: '#855CD6', tertiary: '#774DCB' },
  network: { primary: '#4CBFE6', secondary: '#36A9D1', tertiary: '#288EB3' },
  system: { primary: '#0FBD8C', secondary: '#0DA57A', tertiary: '#0B8E69' },
  control: { primary: '#FF8C1A', secondary: '#EB7A0C', tertiary: '#CF6A08' },
  operators: { primary: '#59C059', secondary: '#46B946', tertiary: '#389438' },
  textlist: { primary: '#5B67E8', secondary: '#4B56D6', tertiary: '#3B45BA' },
  variables: { primary: '#FF6680', secondary: '#FF4D6A', tertiary: '#E63956' },
  procedures: { primary: '#CF63CF', secondary: '#BD42BD', tertiary: '#A334A3' },
} as const;

type EntryCategoryKey = keyof typeof CODOCK_ENTRY_PALETTE;

function makeCategoryCssConfig(key: EntryCategoryKey) {
  return {
    container: 'codock-entry-cat-container',
    row: `blocklyToolboxCategory codock-entry-cat-row codock-entry-cat--${key}`,
    rowcontentcontainer: 'codock-entry-cat-content',
    icon: `codock-entry-cat-dot codock-entry-cat-dot--${key}`,
    label: 'blocklyToolboxCategoryLabel codock-entry-cat-label',
    selected: 'blocklyToolboxSelected codock-entry-cat-selected',
  };
}

const DEFAULT_COMP_ID_OPTIONS: Array<[string, string]> = [
  ['btn_save', 'btn_save'],
  ['btn_copy', 'btn_copy'],
  ['input_notice', 'input_notice'],
  ['txt_result', 'txt_result'],
  ['stat_count', 'stat_count'],
  ['stat_time', 'stat_time'],
  ['card_main', 'card_main'],
];

export interface CodockCompIdOptionInput {
  compId: string;
  label?: string;
  type?: string;
}

let dynamicCompIdOptions: Array<[string, string]> = [...DEFAULT_COMP_ID_OPTIONS];
let projectCompIdEntries: Array<{ compId: string; type: string; label: string }> = [];

/**
 * CDK-R70-06: semantic hint per COMP_ID block type so a freshly added block starts on the
 * project's *actual* component (e.g. 모둠 편성기's `btn_make_groups`) instead of the starter
 * example IDs (`btn_save`, `input_notice`) that do not exist in that project.
 */
const BLOCK_COMP_ID_TYPE_HINTS: Record<string, readonly string[]> = {
  codock_on_click: ['button'],
  codock_on_change: ['input', 'textarea', 'select', 'switch', 'toggle', 'checkbox'],
  codock_get_value: ['input', 'textarea', 'select', 'switch', 'toggle'],
  codock_set_value: ['input', 'textarea', 'select'],
  codock_set_text: ['text', 'stat', 'badge', 'alert'],
  codock_get_text: ['text', 'stat', 'badge', 'alert'],
  codock_set_visible: ['card', 'box', 'container', 'row', 'column', 'page'],
  codock_set_bg: ['card', 'box', 'container', 'row', 'column', 'page'],
  codock_set_progress: ['progress'],
  codock_set_image: ['image'],
  codock_ui_set_style: ['card', 'box', 'container', 'row', 'column', 'page', 'text', 'button'],
};

/** Picks the best real project compId for a block type (type-hint match, else the first entry). */
export function pickPreferredCompId(
  blockType: string,
  entries: ReadonlyArray<{ compId: string; type?: string; label?: string }>,
): string {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const valid = entries.filter((e) => typeof e?.compId === 'string' && e.compId.trim());
  if (valid.length === 0) return '';
  const hints = BLOCK_COMP_ID_TYPE_HINTS[blockType] || [];
  for (const hint of hints) {
    const match = valid.find((e) => String(e.type ?? '').toLowerCase().includes(hint));
    if (match) return match.compId.trim();
  }
  return valid[0].compId.trim();
}

export function setCodockCompIdOptions(
  entries: CodockCompIdOptionInput[]
): void {
  if (!Array.isArray(entries)) {
    dynamicCompIdOptions = [...DEFAULT_COMP_ID_OPTIONS];
    projectCompIdEntries = [];
    return;
  }
  const next: Array<[string, string]> = [];
  const nextEntries: Array<{ compId: string; type: string; label: string }> = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const id = typeof e?.compId === 'string' ? e.compId.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const display = e.label && e.label !== id ? `${id} (${e.label})` : id;
    next.push([display, id]);
    nextEntries.push({
      compId: id,
      type: typeof e.type === 'string' ? e.type : '',
      label: typeof e.label === 'string' ? e.label : id,
    });
  }
  projectCompIdEntries = nextEntries;
  dynamicCompIdOptions = next.length > 0 ? next : [...DEFAULT_COMP_ID_OPTIONS];
}

/** Entries as received from the project's UI tree (empty when the project has no compIds yet). */
export function getProjectCompIdEntries(): Array<{ compId: string; type: string; label: string }> {
  return projectCompIdEntries.map((e) => ({ ...e }));
}

function getDynamicCompIdMenu(currentVal?: string): Array<[string, string]> {
  const list = [...dynamicCompIdOptions];
  if (currentVal && !list.some(([, v]) => v === currentVal)) {
    // Keep a block's existing (possibly stale) reference selectable — flagged so the user can fix it.
    list.unshift([`${currentVal} · 없는 UI ID`, currentVal]);
  }
  return list.length > 0 ? list : [['comp_1', 'comp_1']];
}

function escapeToolboxXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Builds the flyout block XML with the project's real compId pre-selected (CDK-R70-06).
 * Falls back to a plain `<block type>` when the project has no UI components yet.
 */
export function buildToolboxBlockXml(blockType: string): string {
  const safeType = String(blockType || '').replace(/[^A-Za-z0-9_]/g, '');
  const preferred = pickPreferredCompId(blockType, projectCompIdEntries);
  if (!preferred) return `<block type="${safeType}"></block>`;
  return `<block type="${safeType}"><field name="COMP_ID">${escapeToolboxXmlText(preferred)}</field></block>`;
}

/**
 * CDK-R103-01 (Track 96, resolves U1 from R90/R102): flyout shadow defaults for seven registered
 * stock Blockly blocks that were missing from the Codock toolbox palette. A dragged block gets
 * ready-to-run inputs in both target runtimes (Web TS + Flutter Dart):
 *   - math_modulo: 10 and 3 so the default is never `0 % 0` (NaN in JS, division-by-zero in Dart)
 *   - lists_sort / lists_setIndex: a 3-item number list (non-empty, so Dart `<dynamic>[][0] = ...` cannot RangeError)
 *   - text_indexOf (1-based, 0 = not found), text_getSubstring, text_trim, math_round: typed shadows
 * The XML is static (no COMP_ID); Blockly's flyout inflater creates the block via domToBlock(xml).
 */
const CODOCK_TOOLBOX_LIST_SHADOW_XML =
  '<shadow type="lists_create_with"><mutation items="3"></mutation>' +
  '<value name="ADD0"><shadow type="math_number"><field name="NUM">0</field></shadow></value>' +
  '<value name="ADD1"><shadow type="math_number"><field name="NUM">0</field></shadow></value>' +
  '<value name="ADD2"><shadow type="math_number"><field name="NUM">0</field></shadow></value>' +
  '</shadow>';

export const CODOCK_TOOLBOX_SHADOW_BLOCKXML: Readonly<Record<string, string>> = {
  math_modulo:
    '<block type="math_modulo">' +
    '<value name="DIVIDEND"><shadow type="math_number"><field name="NUM">10</field></shadow></value>' +
    '<value name="DIVISOR"><shadow type="math_number"><field name="NUM">3</field></shadow></value>' +
    '</block>',
  math_round:
    '<block type="math_round">' +
    '<value name="NUM"><shadow type="math_number"><field name="NUM">0</field></shadow></value>' +
    '</block>',
  text_indexOf:
    '<block type="text_indexOf">' +
    '<value name="VALUE"><shadow type="text"><field name="TEXT"></field></shadow></value>' +
    '<value name="FIND"><shadow type="text"><field name="TEXT"></field></shadow></value>' +
    '</block>',
  text_getSubstring:
    '<block type="text_getSubstring">' +
    '<value name="STRING"><shadow type="text"><field name="TEXT"></field></shadow></value>' +
    '<value name="AT1"><shadow type="math_number"><field name="NUM">1</field></shadow></value>' +
    '<value name="AT2"><shadow type="math_number"><field name="NUM">1</field></shadow></value>' +
    '</block>',
  text_trim:
    '<block type="text_trim">' +
    '<value name="TEXT"><shadow type="text"><field name="TEXT"></field></shadow></value>' +
    '</block>',
  lists_sort:
    '<block type="lists_sort">' +
    `<value name="LIST">${CODOCK_TOOLBOX_LIST_SHADOW_XML}</value>` +
    '</block>',
  lists_setIndex:
    '<block type="lists_setIndex">' +
    `<value name="LIST">${CODOCK_TOOLBOX_LIST_SHADOW_XML}</value>` +
    '<value name="AT"><shadow type="math_number"><field name="NUM">1</field></shadow></value>' +
    '<value name="TO"><shadow type="text"><field name="TEXT"></field></shadow></value>' +
    '</block>',
};

function toolboxBlockItem(blockType: string): { kind: 'block'; type: string; blockxml?: string } {
  if (Object.prototype.hasOwnProperty.call(CODOCK_TOOLBOX_SHADOW_BLOCKXML, blockType)) {
    return { kind: 'block', type: blockType, blockxml: CODOCK_TOOLBOX_SHADOW_BLOCKXML[blockType] };
  }
  if (!BLOCK_COMP_ID_TYPE_HINTS[blockType]) return { kind: 'block', type: blockType };
  const preferred = pickPreferredCompId(blockType, projectCompIdEntries);
  if (!preferred) return { kind: 'block', type: blockType };
  return { kind: 'block', type: blockType, blockxml: buildToolboxBlockXml(blockType) };
}

const MAX_COMP_ID_FIELD_LENGTH = 64;

/**
 * CDK-R70-06: a COMP_ID dropdown must still accept an existing block's id even when that id is
 * no longer in the project UI list (loading older blocks XML must never be silently rewritten);
 * the menu shows such a value flagged as `없는 UI ID` so the user can fix it.
 */
function allowAnyCompIdValue(dropdown: Blockly.FieldDropdown): void {
  (dropdown as unknown as { doClassValidation_: (value: unknown) => string | null }).doClassValidation_ =
    function (this: Blockly.FieldDropdown, value: unknown): string | null {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      if (!trimmed || trimmed.length > MAX_COMP_ID_FIELD_LENGTH) return null;
      return trimmed;
    };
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

/**
 * CDK-R71-02: narrow fingerprint of the compId defaults that the flyout blocks actually render
 * (one `pickPreferredCompId` result per COMP_ID block type, R70-06). Adding/removing a component
 * that does not change any flyout default keeps this identical → `ws.updateToolbox` is skipped and
 * an open flyout / in-progress drag is not closed.
 */
export function buildToolboxCompIdSignature(
  entries: ReadonlyArray<{ compId: string; type?: string; label?: string }>,
): string {
  const list = Array.isArray(entries) ? entries : [];
  return COMP_ID_BLOCK_TYPES.map((blockType) => `${blockType}=${pickPreferredCompId(blockType, list)}`).join('|');
}

export function registerCodockBlocks(): void {
  if (registered) return;
  registered = true;

  Blockly.defineBlocksWithJsonArray([
    /* --- 1. UI 이벤트 & 타이머 --- */
    {
      type: 'codock_on_start',
      message0: '앱이 시작되었을 때 %1 %2',
      args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'DO' }],
      colour: CODOCK_ENTRY_PALETTE.events.primary,
      tooltip: '앱 화면이 처음 열릴 때 안쪽 블록을 자동으로 실행합니다.',
    },
    {
      type: 'codock_on_click',
      message0: '버튼 %1 클릭했을 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'btn_save' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: CODOCK_ENTRY_PALETTE.events.primary,
      tooltip: '지정한 버튼 UI를 클릭할 때마다 안쪽 블록을 실행합니다.',
    },
    {
      type: 'codock_on_change',
      message0: '입력/토글 %1 값이 바뀔 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'COMP_ID', text: 'input_notice' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: CODOCK_ENTRY_PALETTE.events.primary,
      tooltip: '입력창이나 토글 스위치가 변경될 때 안쪽 블록을 실행합니다. 바뀐 값은 "입력/선택 … 의 값 가져오기" 블록으로 읽을 수 있습니다.',
    },
    {
      type: 'codock_interval',
      message0: '%1 밀리초마다 반복 실행 %2 %3',
      args0: [
        { type: 'field_number', name: 'MS', value: 1000, min: 100 },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: CODOCK_ENTRY_PALETTE.events.primary,
      tooltip: '설정한 시간(밀리초) 간격으로 안쪽 블록을 주기적으로 반복 실행합니다.',
    },
    {
      type: 'codock_set_interval',
      message0: '타이머 변수 %1 에 %2 밀리초마다 반복 실행 저장 %3 %4',
      args0: [
        { type: 'field_variable', name: 'VAR', variable: 'timerId' },
        { type: 'field_number', name: 'MS', value: 1000, min: 100 },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.events.primary,
      tooltip: '설정한 시간(밀리초) 간격으로 반복 실행하는 타이머를 시작하고, 타이머 ID를 선택한 변수에 저장합니다. "타이머 정지" 블록으로 멈출 수 있습니다.',
    },
    {
      type: 'codock_clear_interval',
      message0: '타이머 변수 %1 정지',
      args0: [{ type: 'field_variable', name: 'VAR', variable: 'timerId' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.events.primary,
      tooltip: '"타이머 저장" 블록이 변수에 넣어 둔 타이머를 정지합니다. 타이머 변수는 비워집니다.',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '지정한 UI 컴포넌트에 표시되는 텍스트나 수치를 바꿉니다.',
    },
    {
      type: 'codock_get_text',
      message0: 'UI %1 의 텍스트 가져오기',
      args0: [{ type: 'field_input', name: 'COMP_ID', text: 'txt_result' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '지정한 UI 컴포넌트에 현재 표시된 텍스트를 읽어옵니다.',
    },
    {
      type: 'codock_get_value',
      message0: '입력/선택 %1 의 값 가져오기',
      args0: [{ type: 'field_input', name: 'COMP_ID', text: 'input_notice' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '입력창, 드롭다운, 토글 등 사용자 입력 값을 가져옵니다.',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '지정한 입력창의 값을 새 텍스트로 채웁니다.',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '지정한 UI 컴포넌트를 화면에 보이거나 숨깁니다.',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '진행률 바(Progress)의 퍼센트(0~100) 값을 업데이트합니다.',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '지정한 UI 컴포넌트의 배경 색상을 변경합니다 (예: #EFF6FF).',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '이미지 컴포넌트가 보여줄 이미지 URL을 변경합니다.',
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
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '화면 하단에 짧은 토스트 알림 메시지를 표시합니다.',
    },
    {
      type: 'codock_alert',
      message0: '팝업 경고창 띄우기 %1',
      args0: [{ type: 'input_value', name: 'MSG' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '확인 버튼이 있는 안내 팝업 창을 띄웁니다.',
    },
    {
      type: 'codock_navigate_screen',
      message0: '화면 이동하기 %1',
      args0: [{ type: 'field_input', name: 'SCREEN_ID', text: 'screen_2' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '멀티 화면 앱에서 지정한 화면 ID(예: main, screen_2)로 이동합니다.',
    },
    {
      type: 'codock_kv_set',
      message0: '기기 저장(저장소) 키 %1 에 값 %2 저장',
      args0: [
        { type: 'field_input', name: 'KEY', text: 'latest_notice' },
        { type: 'input_value', name: 'VAL' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '안전 권한(storage)을 사용해 기기 저장소에 값을 저장합니다.',
    },
    {
      type: 'codock_kv_get',
      message0: '기기 저장(저장소) 키 %1 불러오기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'latest_notice' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '안전 권한(storage)을 사용해 기기 저장소에 저장된 값을 불러옵니다.',
    },
    {
      type: 'codock_kv_remove',
      message0: '기기 저장(저장소) 키 %1 삭제하기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'latest_notice' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '안전 권한(storage)을 사용해 기기 저장소에서 지정한 키를 삭제합니다.',
    },
    {
      type: 'codock_clipboard_set',
      message0: '클립보드에 복사하기 %1',
      args0: [{ type: 'input_value', name: 'TEXT' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 지정한 텍스트를 시스템 클립보드에 복사합니다.`,
    },
    {
      type: 'codock_clipboard_get',
      message0: '클립보드 텍스트 읽어오기',
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 시스템 클립보드에 들어 있는 텍스트를 가져옵니다.`,
    },
    {
      type: 'codock_open_url',
      message0: '외부 브라우저로 URL 열기 %1',
      args0: [{ type: 'input_value', name: 'URL' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 기본 웹 브라우저로 지정한 링크(URL)를 엽니다.`,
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
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '현재 날짜 또는 시간을 읽기 쉬운 문자열로 가져옵니다.',
    },
    {
      type: 'codock_delay',
      message0: '%1 밀리초(ms) 기다리기',
      args0: [{ type: 'field_number', name: 'MS', value: 1000, min: 0 }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '지정한 시간(밀리초)만큼 기다린 뒤 다음 블록을 실행합니다.',
    },
    {
      type: 'codock_console_log',
      message0: '콘솔에 로그 출력 %1',
      args0: [{ type: 'input_value', name: 'MSG' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.actions.primary,
      tooltip: '개발자 콘솔에 디버깅용 로그 메시지를 출력합니다.',
    },

    /* --- 4. 네트워크 & JSON --- */
    {
      type: 'codock_net_fetch',
      message0: 'HTTP GET 요청 URL %1 응답 텍스트',
      args0: [{ type: 'input_value', name: 'URL' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.network.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 지정한 URL에 HTTP GET 요청을 보내고 응답 본문을 텍스트로 받습니다.`,
    },
    {
      type: 'codock_net_json',
      message0: 'HTTP GET JSON 요청 URL %1',
      args0: [{ type: 'input_value', name: 'URL' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.network.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 지정한 URL에서 JSON 데이터를 가져와 문자열로 반환합니다.`,
    },
    {
      type: 'codock_json_pick',
      message0: 'JSON %1 에서 키 %2 값 꺼내기',
      args0: [
        { type: 'input_value', name: 'JSON' },
        { type: 'field_input', name: 'KEY', text: 'title' },
      ],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.network.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — JSON 문자열에서 지정한 키(경로)의 값을 추출합니다.`,
    },

    /* --- 5. Bo-dock 전용 SDK (Bo-dock 웹/플러터 모드 전용) --- */
    {
      type: 'codock_open_module',
      message0: '[Bo-dock] 다른 모듈 실행 ID %1',
      args0: [{ type: 'field_input', name: 'MOD_ID', text: 'meals' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'Bo-dock 런처에서 다른 모듈을 ID로 실행합니다.',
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
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '다른 Bo-dock 모듈에 토픽과 데이터를 이벤트 버스로 전송합니다.',
    },
    {
      type: 'codock_on_event',
      message0: '[Bo-dock] 이벤트 %1 수신했을 때 %2 %3',
      args0: [
        { type: 'field_input', name: 'TOPIC', text: 'notice.updated' },
        { type: 'input_dummy' },
        { type: 'input_statement', name: 'DO' },
      ],
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '지정한 토픽의 Bo-dock 이벤트가 도착했을 때 안쪽 블록을 실행합니다.',
    },
    {
      type: 'codock_neis_meals',
      message0: '[Bo-dock NEIS] 오늘의 급식 메뉴 가져오기',
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'NEIS API로 오늘의 학교 급식 메뉴 목록을 가져옵니다.',
    },
    {
      type: 'codock_neis_timetable',
      message0: '[Bo-dock NEIS] 오늘의 시간표 가져오기',
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'NEIS API로 오늘의 학급 시간표를 가져옵니다.',
    },
    /* --- 6. Bo-dock SDK v2.0 확장 --- */
    {
      type: 'codock_bodock_school_profile',
      message0: '[Bo-dock] 학교/학급 프로필 가져오기',
      output: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '현재 설정된 학교명, 학년, 반 프로필 정보를 가져옵니다.',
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
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '오늘, 내일 또는 어제 기준의 급식 데이터를 조회합니다.',
    },
    {
      type: 'codock_bodock_schedule',
      message0: '[Bo-dock NEIS] 이번 달 학사일정 가져오기',
      output: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '이번 달의 학교 학사일정 목록을 가져옵니다.',
    },
    {
      type: 'codock_bodock_theme_mode',
      message0: '[Bo-dock] 현재 테마 모드 (dark/light)',
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'Bo-dock 호스트의 현재 테마 모드(dark 또는 light)를 반환합니다.',
    },
    {
      type: 'codock_bodock_widget_size',
      message0: '[Bo-dock 위젯] 현재 크기 클래스 (micro~large)',
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '대시보드 위젯의 현재 크기 클래스(micro~large)를 가져옵니다.',
    },
    {
      type: 'codock_bodock_widget_open_app',
      message0: '[Bo-dock 위젯] 메인 앱 열기',
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '위젯에서 전체 Bo-dock 모듈 화면을 엽니다.',
    },
    {
      type: 'codock_bodock_widget_refresh',
      message0: '[Bo-dock 위젯] 새로고침 요청',
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: '위젯 데이터를 다시 불러오도록 새로고침을 요청합니다.',
    },
    {
      type: 'codock_bodock_kv_set',
      message0: '[보독 KV] 키 %1 에 값 %2 저장',
      args0: [
        { type: 'field_input', name: 'KEY', text: 'shared_key' },
        { type: 'input_value', name: 'VAL' },
      ],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'Bo-dock 공개 API 권한(kv)을 사용해 샌드박스 KV 저장소에 값을 저장합니다.',
    },
    {
      type: 'codock_bodock_kv_get',
      message0: '[보독 KV] 키 %1 불러오기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'shared_key' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'Bo-dock 공개 API 권한(kv)을 사용해 샌드박스 KV 저장소에서 값을 불러옵니다.',
    },
    {
      type: 'codock_bodock_kv_remove',
      message0: '[보독 KV] 키 %1 삭제하기',
      args0: [{ type: 'field_input', name: 'KEY', text: 'shared_key' }],
      previousStatement: null,
      nextStatement: null,
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'Bo-dock 공개 API 권한(kv)을 사용해 샌드박스 KV 저장소에서 키를 삭제합니다.',
    },
    /* --- 7. Electron 전용 Node.js & NPM 모듈 --- */
    {
      type: 'codock_node_read_file',
      message0: '[Node.js] 로컬 파일 읽기 경로 %1',
      args0: [{ type: 'input_value', name: 'PATH' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — Electron 앱에서 로컬 파일의 내용을 문자열로 읽어옵니다.`,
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
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — Electron 앱에서 지정한 경로에 텍스트 파일을 저장합니다.`,
    },
    {
      type: 'codock_node_exec',
      message0: '[Node.js] 쉘 명령 실행 %1',
      args0: [{ type: 'input_value', name: 'CMD' }],
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 시스템 쉘 명령을 실행하고 표준 출력(stdout)을 반환합니다.`,
    },
    {
      type: 'codock_node_platform',
      message0: '[Node.js] 현재 OS 플랫폼 (win32/darwin/linux)',
      output: 'String',
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: `${BODOCK_FORBIDDEN_BLOCK_TOOLTIP} — 현재 실행 중인 운영체제 플랫폼 이름을 가져옵니다.`,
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
      colour: CODOCK_ENTRY_PALETTE.system.primary,
      tooltip: 'Electron 빌드 시 사용할 NPM 패키지를 dependencies에 선언합니다.',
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
      colour: CODOCK_ENTRY_PALETTE.ui.primary,
      tooltip: '지정한 UI 컴포넌트에 원하는 CSS 스타일 속성을 직접 적용합니다.',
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
      colour: CODOCK_ENTRY_PALETTE.control.primary,
      tooltip: '실행 중 오류가 발생해도 앱이 멈추지 않도록 예외를 잡아 처리합니다.',
    },
  ]);

  // Match Entry/Scratch Control hue (#FF8C1A) on built-in controls_if block
  const controlsIfDef = Blockly.Blocks['controls_if'];
  if (controlsIfDef && typeof controlsIfDef.init === 'function') {
    const origControlsIfInit = controlsIfDef.init;
    controlsIfDef.init = function (this: Blockly.Block) {
      origControlsIfInit.call(this);
      this.setStyle('loop_blocks');
    };
  }

  /* Code Generators */
  javascriptGenerator.forBlock['codock_on_start'] = (b, g) =>
    `(async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}})();\n`;
  javascriptGenerator.forBlock['codock_on_click'] = (b, g) =>
    `codock.ui.onClick(${JSON.stringify(b.getFieldValue('COMP_ID') || 'btn_1')}, async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}});\n`;
  // F9 (Track 34 / Round 84): codock.ui.onChange runtime passes the changed value to the handler, but
  // Blockly blocks read it back with the codock_get_value block (see the codock_on_change tooltip).
  // The generated callback stays zero-arg on purpose so user variables named `value` are never shadowed.
  javascriptGenerator.forBlock['codock_on_change'] = (b, g) =>
    `codock.ui.onChange(${JSON.stringify(b.getFieldValue('COMP_ID') || 'input_1')}, async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}});\n`;
  javascriptGenerator.forBlock['codock_interval'] = (b, g) => {
    const rawMs = Number(b.getFieldValue('MS'));
    const ms = Number.isFinite(rawMs) ? Math.max(100, Math.round(rawMs)) : 1000;
    return `setInterval(async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}}, ${ms});\n`;
  };
  // CDK-R99-01 (Track 79): timer-handle blocks so an interval can be stopped (pause / reset / phase end)
  // instead of leaking a fresh timer on every click. `codock_set_interval` stores the id in a Blockly
  // variable; `codock_clear_interval` clears it and resets the variable to null (safe to call when idle).
  const timerVarName = (b: Blockly.Block, g: typeof javascriptGenerator): string => {
    const id = b.getFieldValue('VAR');
    const gen = g as unknown as { nameDB_?: unknown; getVariableName?: (v: string) => string };
    if (gen && gen.nameDB_ && typeof gen.getVariableName === 'function') {
      return gen.getVariableName(id);
    }
    // Toolbox/audit harnesses call generators outside workspaceToCode (no nameDB_ yet):
    // read the variable name from the field directly so the generator never throws.
    const field = typeof b.getField === 'function' ? b.getField('VAR') : null;
    const variable = field && typeof (field as unknown as { getVariable?: () => { name?: string } }).getVariable === 'function'
      ? (field as unknown as { getVariable: () => { name?: string } }).getVariable()
      : null;
    const name = variable && typeof variable.name === 'string' ? variable.name : '';
    return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : 'timerId';
  };
  javascriptGenerator.forBlock['codock_set_interval'] = (b, g) => {
    const rawMs = Number(b.getFieldValue('MS'));
    const ms = Number.isFinite(rawMs) ? Math.max(100, Math.round(rawMs)) : 1000;
    const varName = timerVarName(b, g);
    return `${varName} = setInterval(async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}}, ${ms});\n`;
  };
  javascriptGenerator.forBlock['codock_clear_interval'] = (b, g) => {
    const varName = timerVarName(b, g);
    return `clearInterval(${varName});\n${varName} = null;\n`;
  };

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
  javascriptGenerator.forBlock['codock_navigate_screen'] = (b) =>
    `codock.navigateScreen?.(${JSON.stringify(b.getFieldValue('SCREEN_ID') || 'main')});\n`;
  javascriptGenerator.forBlock['codock_kv_set'] = (b, g) =>
    `await codock.storage.set(${JSON.stringify(b.getFieldValue('KEY') || 'key')}, String(${g.valueToCode(b, 'VAL', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_kv_get'] = (b) => [
    `((await codock.storage.get(${JSON.stringify(b.getFieldValue('KEY') || 'key')})) ?? '')`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_kv_remove'] = (b) =>
    `await codock.storage.remove(${JSON.stringify(b.getFieldValue('KEY') || 'key')});\n`;
  javascriptGenerator.forBlock['codock_bodock_kv_set'] = (b, g) =>
    `await codock.kv.set(${JSON.stringify(b.getFieldValue('KEY') || 'key')}, String(${g.valueToCode(b, 'VAL', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_bodock_kv_get'] = (b) => [
    `((await codock.kv.get(${JSON.stringify(b.getFieldValue('KEY') || 'key')})) ?? '')`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_bodock_kv_remove'] = (b) =>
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
  javascriptGenerator.forBlock['codock_delay'] = (b) => {
    const rawVal = b.getFieldValue('MS');
    const rawMs = rawVal === '' || rawVal === null || rawVal === undefined ? Number.NaN : Number(rawVal);
    const ms = Number.isFinite(rawMs) ? Math.max(0, Math.round(rawMs)) : 1000;
    return `await codock.delay(${ms});\n`;
  };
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
    `await codock.dual({ feature: '모듈 열기', bdm: () => codock.module.open(${JSON.stringify(b.getFieldValue('MOD_ID') || 'meals')}), standalone: () => codock.showUnsupportedPopup('모듈 열기') });\n`;
  javascriptGenerator.forBlock['codock_emit_event'] = (b, g) =>
    `codock.event.emit(${JSON.stringify(b.getFieldValue('TOPIC') || 'event')}, String(${g.valueToCode(b, 'PAYLOAD', Order.NONE) || "''"}));\n`;
  javascriptGenerator.forBlock['codock_on_event'] = (b, g) =>
    `codock.event.on(${JSON.stringify(b.getFieldValue('TOPIC') || 'event')}, async (): Promise<void> => {\n${g.statementToCode(b, 'DO')}});\n`;
  javascriptGenerator.forBlock['codock_neis_meals'] = () => [
    `(((await codock.dual({ feature: '오늘 급식', bdm: () => codock.neis.getTodayMeals(), standalone: () => { codock.showUnsupportedPopup('오늘 급식'); return []; } })) ?? []).join(', '))`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_neis_timetable'] = () => [
    `((((await codock.dual({ feature: '오늘 시간표', bdm: () => codock.timetable.getToday(), standalone: () => { codock.showUnsupportedPopup('오늘 시간표'); return { periods: [] }; } }))?.periods ?? [])).map((p) => p.subject).join(', '))`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_bodock_school_profile'] = () => [
    `(await codock.dual({ feature: '학교 정보', bdm: () => codock.school.getProfile(), standalone: () => { codock.showUnsupportedPopup('학교 정보'); return null; } }))`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_bodock_meal_offset'] = (block) => {
    const rawOffset = Number(block.getFieldValue('OFFSET') ?? '0');
    const offset = Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0;
    return [
      `(await codock.dual({ feature: '급식 조회', bdm: () => codock.neis.getMeal({ offsetDays: ${offset} }), standalone: () => { codock.showUnsupportedPopup('급식 조회'); return null; } }))`,
      Order.ATOMIC,
    ];
  };
  javascriptGenerator.forBlock['codock_bodock_schedule'] = () => [
    `(((await codock.dual({ feature: '학사 일정', bdm: () => codock.neis.getSchedule(), standalone: () => { codock.showUnsupportedPopup('학사 일정'); return { events: [] }; } }))?.events ?? []))`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_bodock_theme_mode'] = () => [
    `((await codock.theme.get()).mode)`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_bodock_widget_size'] = () => [
    `(() => { if (codock.env.isBdm) { return codock.widget.getSize().sizeClass; } else { return 'standalone'; } })()`,
    Order.ATOMIC,
  ];
  javascriptGenerator.forBlock['codock_bodock_widget_open_app'] = () =>
    `await codock.dual({ feature: '위젯 앱 열기', bdm: () => codock.widget.openApp(), standalone: () => codock.showUnsupportedPopup('위젯 앱 열기') });\n`;
  javascriptGenerator.forBlock['codock_bodock_widget_refresh'] = () =>
    `await codock.dual({ feature: '위젯 새로고침', bdm: () => codock.widget.requestRefresh(), standalone: () => codock.showUnsupportedPopup('위젯 새로고침') });\n`;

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
    return [`((await codock.node.exec(String(${cmd}))).stdout)`, Order.ATOMIC];
  };
  javascriptGenerator.forBlock['codock_node_platform'] = () => [
    `codock.node.platform()`,
    Order.FUNCTION_CALL,
  ];
  javascriptGenerator.forBlock['codock_npm_import'] = (block) => {
    const sanitizeComment = (v: unknown, fb: string) =>
      String(v || fb).replace(/[\r\n]+/g, ' ').trim() || fb;
    const rawPkg = sanitizeComment(block.getFieldValue('PKG'), 'dayjs').replace(/[^@a-zA-Z0-9._/-]/g, '');
    const pkg = !rawPkg || rawPkg.includes('..') || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(rawPkg) ? 'dayjs' : rawPkg;
    const ver = sanitizeComment(block.getFieldValue('VER'), 'latest').replace(/[^a-zA-Z0-9._^~+-]/g, '');
    const alias = sanitizeComment(block.getFieldValue('ALIAS'), 'mod').replace(/[^a-zA-Z0-9_$]/g, '');
    return `// @codock-npm: ${pkg}@${ver || 'latest'}\n// Electron 빌드 시 dependencies에 자동 포함됩니다: ${alias || 'mod'}\n`;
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

  // CDK-R99-02 (Track 79): promote a void procedure whose generated body contains `await` to
  // `async function` so the Web export is valid JavaScript (pairs with flutter-logic-codegen's
  // existing `Future<dynamic>` auto-async). Procedures without await stay byte-identical.
  // Blockly's stock generator writes the function source into `gen.definitions_['%<name>']` and
  // returns null, so the promotion edits that definition entry in place.
  //
  // CDK-R100-01 (Track 83): value-returning procedures (procedures_defreturn) get the very same
  // promotion, so an `await` in STACK or in the RETURN expression (`codock_bodock_kv_get`, …) no
  // longer breaks the .web.BDM with a SyntaxError. Because an async function returns a Promise
  // instead of its value, a call site (procedures_callreturn) whose target procedure was promoted
  // is emitted as `(await name(args))` — otherwise callers read a Promise (`[object Promise]` on
  // Web / `Instance of 'Future<dynamic>'` on Flutter). Procedures and calls without `await` stay
  // byte-identical to the stock generator output.
  type CodockProcGen = typeof javascriptGenerator & {
    definitions_?: Record<string, string>;
    nameDB_?: unknown;
    getProcedureName?: (name: string) => string;
  };
  const rawProcedureName = (block: Blockly.Block): string => {
    const callable = block as unknown as { getProcedureCall?: () => string };
    if (typeof callable.getProcedureCall === 'function') return String(callable.getProcedureCall() ?? '');
    return String(block.getFieldValue('NAME') ?? '');
  };
  const emittedProcedureName = (raw: string, gen: typeof javascriptGenerator): string => {
    const g = gen as CodockProcGen;
    if (g.nameDB_ && typeof g.getProcedureName === 'function') return String(g.getProcedureName(raw) ?? '');
    // Toolbox/audit harnesses call generators outside workspaceToCode (no nameDB_ yet): the raw
    // procedure name is the definitions_ key there, and the generator never throws.
    return raw;
  };
  const promoteAsyncDefinition = (block: Blockly.Block, gen: typeof javascriptGenerator): void => {
    const g = gen as CodockProcGen;
    const procName = emittedProcedureName(rawProcedureName(block), gen);
    const key = procName ? `%${procName}` : '';
    const defs = g.definitions_;
    const fn = defs && key ? defs[key] : undefined;
    if (defs && key && typeof fn === 'string' && /\bawait\b/.test(fn) && !/^async\s+function\b/.test(fn.trimStart())) {
      defs[key] = fn.replace(/^function\b/, 'async function');
    }
  };
  // Shared recursion guard while a value-returning procedure body is previewed from inside a
  // procedures_callreturn generator (call-before-definition order).
  let procAwaitSeen: Set<string> | null = null;
  const procedureDefNeedsAsync = (defBlock: Blockly.Block, gen: typeof javascriptGenerator, seen: Set<string>): boolean => {
    const procName = emittedProcedureName(rawProcedureName(defBlock), gen);
    if (!procName || seen.has(procName)) return false;
    const g = gen as CodockProcGen;
    const emitted = g.definitions_ ? g.definitions_[`%${procName}`] : undefined;
    if (typeof emitted === 'string') return /^async\s+function\b/.test(emitted.trimStart());
    const prevSeen = procAwaitSeen;
    procAwaitSeen = seen;
    seen.add(procName);
    try {
      const stack = defBlock.getInput('STACK') ? gen.statementToCode(defBlock, 'STACK') : '';
      const ret = defBlock.getInput('RETURN') ? gen.valueToCode(defBlock, 'RETURN', Order.NONE) : '';
      return /\bawait\b/.test(`${stack}\n${ret}`);
    } finally {
      seen.delete(procName);
      procAwaitSeen = prevSeen;
    }
  };
  if (typeof STOCK_PROCEDURES_DEFNORETURN === 'function') {
    javascriptGenerator.forBlock['procedures_defnoreturn'] = (block, gen) => {
      const result = STOCK_PROCEDURES_DEFNORETURN(block, gen);
      promoteAsyncDefinition(block, gen);
      return result;
    };
  }
  if (typeof STOCK_PROCEDURES_DEFRETURN === 'function') {
    javascriptGenerator.forBlock['procedures_defreturn'] = (block, gen) => {
      const result = STOCK_PROCEDURES_DEFRETURN(block, gen);
      promoteAsyncDefinition(block, gen);
      return result;
    };
  }
  if (typeof STOCK_PROCEDURES_CALLRETURN === 'function' && typeof STOCK_PROCEDURES_CALLNORETURN === 'function') {
    // Stock procedures_callnoreturn delegates to `forBlock.procedures_callreturn(...)[0] + ";\n"`,
    // which would make every fire-and-forget void-procedure call `(await …)` and cascade async
    // through the whole app (changing every existing app's TS). Void-procedure calls keep the
    // stock fire-and-forget form byte-for-byte; only value-returning call sites are awaited.
    javascriptGenerator.forBlock['procedures_callnoreturn'] = (block, gen) => {
      const result = STOCK_PROCEDURES_CALLRETURN(block, gen);
      if (Array.isArray(result)) return `${String(result[0] ?? '')};\n`;
      return typeof result === 'string' ? `${result};\n` : '';
    };
    javascriptGenerator.forBlock['procedures_callreturn'] = (block, gen) => {
      const result = STOCK_PROCEDURES_CALLRETURN(block, gen);
      if (!Array.isArray(result)) return result;
      const callCode = String(result[0] ?? '');
      if (!callCode || /\bawait\b/.test(callCode)) return result;
      const rawName = rawProcedureName(block);
      const workspace = block.workspace;
      const defBlock = rawName && workspace ? Blockly.Procedures.getDefinition(rawName, workspace) : null;
      if (!defBlock) return result;
      const seen = procAwaitSeen ?? new Set<string>();
      if (!procedureDefNeedsAsync(defBlock, gen, seen)) return result;
      return [`(await ${callCode})`, Order.AWAIT];
    };
  }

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
          const dropdown = new Blockly.FieldDropdown(function (this: Blockly.FieldDropdown) {
            const currentVal = typeof this?.getValue === 'function' ? String(this.getValue() || '') : '';
            return getDynamicCompIdMenu(currentVal || defaultVal);
          });
          allowAnyCompIdValue(dropdown);
          input.insertFieldAt(idx, dropdown, 'COMP_ID');
          break;
        }
      }
    };
  }
}

const registeredDynamicSdkBlocks = new Map<string, string>(); // blockType -> extId

function buildBlocklyJsonFromSdkDef(def: CodockSdkBlockDef): Record<string, unknown> {
  const args0 = def.args.map((arg) => {
    switch (arg.type) {
      case 'number':
        return {
          type: 'field_number',
          name: arg.name,
          value: typeof arg.default === 'number' ? arg.default : 0,
          ...(typeof arg.min === 'number' ? { min: arg.min } : {}),
          ...(typeof arg.max === 'number' ? { max: arg.max } : {}),
        };
      case 'boolean':
        return {
          type: 'field_checkbox',
          name: arg.name,
          checked: Boolean(arg.default),
        };
      case 'dropdown':
        return {
          type: 'field_dropdown',
          name: arg.name,
          options: arg.options && arg.options.length > 0 ? arg.options : [['기본값', 'default']],
        };
      case 'value':
        return {
          type: 'input_value',
          name: arg.name,
          ...(arg.valueCheck ? { check: arg.valueCheck } : {}),
        };
      case 'statement':
        return {
          type: 'input_statement',
          name: arg.name,
        };
      case 'comp_id':
      case 'string':
      default:
        return {
          type: 'field_input',
          name: arg.name,
          text: typeof arg.default === 'string' ? arg.default : arg.type === 'comp_id' ? 'comp_1' : '',
        };
    }
  });

  const blockJson: Record<string, unknown> = {
    type: def.type,
    message0: def.label,
    args0,
    colour: def.color,
    tooltip: def.tooltip ?? def.label,
    inputsInline: true,
  };
  if (def.shape === 'statement') {
    blockJson.previousStatement = null;
    blockJson.nextStatement = null;
  } else if (def.shape === 'value') {
    blockJson.output = def.output ?? null;
  }
  return blockJson;
}

const DYNAMIC_BLOCK_FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
]);

function escapeJsStringLiteral(value: string): string {
  // CDK-R67-03: escape Bidi/zero-width/BOM/DEL/C1 in generated JS string literals
  return JSON.stringify(String(value ?? ''))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(
      /[\x7f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
}

export function registerDynamicSdkExtension(ext: InstalledCodockSdkExtension): void {
  const extId = ext.manifest.id;
  const expectedPrefix = `ext_${extId.replace(/-/g, '_')}_`;
  for (const def of ext.manifest.blocks) {
    if (
      typeof def.type !== 'string' ||
      !def.type.startsWith(expectedPrefix) ||
      DYNAMIC_BLOCK_FORBIDDEN_KEYS.has(def.type)
    ) {
      continue;
    }
    const existingOwner = registeredDynamicSdkBlocks.get(def.type);
    if (Object.prototype.hasOwnProperty.call(Blockly.Blocks, def.type) && existingOwner !== extId) {
      // Protect built-in Blockly/Codock blocks and other extensions from collision
      continue;
    }
    Blockly.defineBlocksWithJsonArray([buildBlocklyJsonFromSdkDef(def)]);
    registeredDynamicSdkBlocks.set(def.type, extId);

    // Upgrade comp_id fields to live Craft.js component dropdowns
    const compIdArgs = def.args.filter((a) => a.type === 'comp_id');
    if (compIdArgs.length > 0) {
      const blockDef = Blockly.Blocks[def.type];
      if (blockDef && typeof blockDef.init === 'function') {
        const origInit = blockDef.init;
        blockDef.init = function (this: Blockly.Block) {
          origInit.call(this);
          for (const arg of compIdArgs) {
            const field = this.getField(arg.name);
            if (!field) continue;
            const defaultVal = String(field.getValue() || 'comp_1');
            for (const input of this.inputList) {
              const idx = input.fieldRow.indexOf(field);
              if (idx >= 0) {
                input.removeField(arg.name);
                const dropdown = new Blockly.FieldDropdown(function (this: Blockly.FieldDropdown) {
                  const currentVal = typeof this?.getValue === 'function' ? String(this.getValue() || '') : '';
                  return getDynamicCompIdMenu(currentVal || defaultVal);
                });
                allowAnyCompIdValue(dropdown);
                input.insertFieldAt(idx, dropdown, arg.name);
                break;
              }
            }
          }
        };
      }
    }

    // Pure declarative template interpolation — zero eval/Function
    javascriptGenerator.forBlock[def.type] = (block, gen) => {
      const template = def.codeTemplate;
      if (!template) {
        const comment = `// @codock-sdk ${extId}.${def.type}\n`;
        return def.shape === 'value' ? ['undefined', Order.ATOMIC] : comment;
      }
      const argMap = new Map(def.args.map((a) => [a.name, a]));
      const rendered = template.replace(/\{\{([A-Z][A-Z0-9_]{0,31})\}\}/g, (_m, argName: string) => {
        const spec = argMap.get(argName);
        if (!spec) return 'undefined';
        switch (spec.type) {
          case 'number': {
            const n = Number(block.getFieldValue(argName));
            return Number.isFinite(n) ? String(n) : '0';
          }
          case 'boolean':
            return String(block.getFieldValue(argName)) === 'TRUE' ? 'true' : 'false';
          case 'value': {
            const valCode = gen.valueToCode(block, argName, Order.NONE);
            return valCode ? `(${valCode})` : "''";
          }
          case 'statement':
            return gen.statementToCode(block, argName);
          case 'string':
          case 'dropdown':
          case 'comp_id':
          default:
            return escapeJsStringLiteral(String(block.getFieldValue(argName) ?? ''));
        }
      });
      if (def.shape === 'value') {
        return [rendered, Order.NONE];
      }
      return rendered.endsWith('\n') ? rendered : `${rendered}\n`;
    };
  }
}

export function unregisterDynamicSdkExtension(extId: string): void {
  for (const [blockType, ownerId] of Array.from(registeredDynamicSdkBlocks.entries())) {
    if (ownerId !== extId) continue;
    delete Blockly.Blocks[blockType];
    delete javascriptGenerator.forBlock[blockType];
    registeredDynamicSdkBlocks.delete(blockType);
  }
}

export function syncDynamicSdkExtensions(extensions: InstalledCodockSdkExtension[] = []): void {
  const activeIds = new Set(extensions.map((e) => e.manifest.id));
  for (const ownerId of new Set(registeredDynamicSdkBlocks.values())) {
    if (!activeIds.has(ownerId)) {
      unregisterDynamicSdkExtension(ownerId);
    }
  }
  for (const ext of extensions) {
    registerDynamicSdkExtension(ext);
  }
}

/**
 * CDK-R80-03: built-in block types that only exist in the Web/Electron studio.
 * Must stay in sync with `BUILTIN_STUDIO_BLOCK_PLATFORMS` in `sdk/studio-mode.ts`
 * (round 81 test `CDK-R81-04c` asserts both lists are identical).
 * Kept local (no runtime import of sdk/studio-mode) so Node-based test loaders that
 * transpile this file in isolation keep working.
 */
export const CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS: readonly string[] = [
  'codock_node_read_file',
  'codock_node_write_file',
  'codock_node_exec',
  'codock_node_platform',
  'codock_npm_import',
  'codock_net_fetch',
  'codock_net_json',
  'codock_json_pick',
];

const CODOCK_STUDIO_WEB_ONLY_BUILTIN_SET = new Set<string>(CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS);

/**
 * Returns whether a built-in block type is offered in the given studio mode.
 * Web-only built-ins are hidden in `flutter`; everything else is shared (`common`).
 */
export function isBuiltinBlockAvailableInStudio(blockType: unknown, studioMode?: StudioMode): boolean {
  if (studioMode === undefined) return true;
  const key = typeof blockType === 'string' ? blockType.trim() : '';
  if (!key || !CODOCK_STUDIO_WEB_ONLY_BUILTIN_SET.has(key)) return true;
  return studioMode !== 'flutter';
}

export function getCodockToolbox(
  projectKind: ProjectKind = 'electron-app',
  sdkExtensions: InstalledCodockSdkExtension[] = [],
  studioMode?: StudioMode,
) {
  const isBodock = projectKind === 'bodock-web' || projectKind === 'bodock-flutter';

  const rawContents = [
      {
        kind: 'category',
        name: 'UI 이벤트',
        colour: CODOCK_ENTRY_PALETTE.events.primary,
        cssconfig: makeCategoryCssConfig('events'),
        contents: [
          { kind: 'block', type: 'codock_on_start' },
          { kind: 'block', type: 'codock_on_click' },
          { kind: 'block', type: 'codock_on_change' },
          { kind: 'block', type: 'codock_interval' },
          { kind: 'block', type: 'codock_set_interval' },
          { kind: 'block', type: 'codock_clear_interval' },
        ],
      },
      {
        kind: 'category',
        name: 'UI 조작',
        colour: CODOCK_ENTRY_PALETTE.ui.primary,
        cssconfig: makeCategoryCssConfig('ui'),
        contents: [
          { kind: 'block', type: 'codock_set_text' },
          { kind: 'block', type: 'codock_get_text' },
          { kind: 'block', type: 'codock_get_value' },
          { kind: 'block', type: 'codock_set_value' },
          { kind: 'block', type: 'codock_set_visible' },
          { kind: 'block', type: 'codock_set_progress' },
          { kind: 'block', type: 'codock_set_bg' },
          { kind: 'block', type: 'codock_set_image' },
          { kind: 'block', type: 'codock_ui_set_style' },
        ],
      },
      {
        kind: 'category',
        name: '앱 기본 · 저장소 · OS',
        colour: CODOCK_ENTRY_PALETTE.actions.primary,
        cssconfig: makeCategoryCssConfig('actions'),
        contents: [
          { kind: 'block', type: 'codock_toast' },
          { kind: 'block', type: 'codock_alert' },
          { kind: 'block', type: 'codock_navigate_screen' },
          { kind: 'block', type: 'codock_kv_set' },
          { kind: 'block', type: 'codock_kv_get' },
          { kind: 'block', type: 'codock_kv_remove' },
          { kind: 'block', type: 'codock_clipboard_set' },
          { kind: 'block', type: 'codock_clipboard_get' },
          { kind: 'block', type: 'codock_open_url' },
          { kind: 'block', type: 'codock_now' },
          { kind: 'block', type: 'codock_delay' },
          { kind: 'block', type: 'codock_console_log' },
        ].filter((item) => !isBodock || !BODOCK_FORBIDDEN_BLOCK_SET.has(item.type)),
      },
      ...(!isBodock
        ? [
            {
              kind: 'category',
              name: '네트워크 · JSON',
              colour: CODOCK_ENTRY_PALETTE.network.primary,
              cssconfig: makeCategoryCssConfig('network'),
              contents: [
                { kind: 'block', type: 'codock_net_fetch' },
                { kind: 'block', type: 'codock_net_json' },
                { kind: 'block', type: 'codock_json_pick' },
              ],
            },
          ]
        : []),
      ...(isBodock
        ? [
            {
              kind: 'category',
              name: 'Bo-dock SDK v2.0',
              colour: CODOCK_ENTRY_PALETTE.system.primary,
              cssconfig: makeCategoryCssConfig('system'),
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
                { kind: 'block', type: 'codock_bodock_kv_set' },
                { kind: 'block', type: 'codock_bodock_kv_get' },
                { kind: 'block', type: 'codock_bodock_kv_remove' },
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
              colour: CODOCK_ENTRY_PALETTE.system.primary,
              cssconfig: makeCategoryCssConfig('system'),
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
        colour: CODOCK_ENTRY_PALETTE.control.primary,
        cssconfig: makeCategoryCssConfig('control'),
        contents: [
          { kind: 'block', type: 'controls_if' },
          { kind: 'block', type: 'controls_repeat_ext' },
          { kind: 'block', type: 'controls_whileUntil' },
          { kind: 'block', type: 'controls_for' },
          { kind: 'block', type: 'codock_try_catch' },
        ],
      },
      {
        kind: 'category',
        name: '논리 · 수학',
        colour: CODOCK_ENTRY_PALETTE.operators.primary,
        cssconfig: makeCategoryCssConfig('operators'),
        contents: [
          { kind: 'block', type: 'logic_compare' },
          { kind: 'block', type: 'logic_operation' },
          { kind: 'block', type: 'logic_negate' },
          { kind: 'block', type: 'logic_boolean' },
          { kind: 'block', type: 'math_number' },
          { kind: 'block', type: 'math_arithmetic' },
          { kind: 'block', type: 'math_modulo' },
          { kind: 'block', type: 'math_round' },
          { kind: 'block', type: 'math_random_int' },
        ],
      },
      {
        kind: 'category',
        name: '텍스트 · 리스트',
        colour: CODOCK_ENTRY_PALETTE.textlist.primary,
        cssconfig: makeCategoryCssConfig('textlist'),
        contents: [
          { kind: 'block', type: 'text' },
          { kind: 'block', type: 'text_join' },
          { kind: 'block', type: 'text_length' },
          { kind: 'block', type: 'text_changeCase' },
          { kind: 'block', type: 'text_indexOf' },
          { kind: 'block', type: 'text_getSubstring' },
          { kind: 'block', type: 'text_trim' },
          { kind: 'block', type: 'lists_create_with' },
          { kind: 'block', type: 'lists_length' },
          { kind: 'block', type: 'lists_getIndex' },
          { kind: 'block', type: 'lists_setIndex' },
          { kind: 'block', type: 'lists_sort' },
        ],
      },
      {
        kind: 'category',
        name: '변수',
        custom: 'VARIABLE',
        colour: CODOCK_ENTRY_PALETTE.variables.primary,
        cssconfig: makeCategoryCssConfig('variables'),
      },
      {
        kind: 'category',
        name: '함수',
        custom: 'PROCEDURE',
        colour: CODOCK_ENTRY_PALETTE.procedures.primary,
        cssconfig: makeCategoryCssConfig('procedures'),
      },
      ...sdkExtensions.map((ext) => ({
        kind: 'category',
        name: ext.manifest.name,
        colour: ext.manifest.color || '#6366F1',
        cssconfig: makeCategoryCssConfig('system'),
        contents: ext.manifest.blocks.map((blk) => ({
          kind: 'block',
          type: blk.type,
        })),
      })),
    ];

  // CDK-R80-03: built-in categories also follow the active studio mode.
  // Flutter studio hides the Web/Electron-only built-ins (Node.js · NPM, 네트워크 · JSON);
  // legacy callers that omit `studioMode` keep the exact previous toolbox (Web default).
  const studioFilteredRawContents: typeof rawContents =
    studioMode === undefined
      ? rawContents
      : ((rawContents as unknown as Array<Record<string, unknown>>)
          .map((cat) => {
            const catContents = (cat as { contents?: unknown }).contents;
            if (!Array.isArray(catContents)) return cat;
            const filtered = catContents.filter((item) => {
              const type = (item as { type?: unknown }).type;
              return typeof type !== 'string' || isBuiltinBlockAvailableInStudio(type, studioMode);
            });
            return { ...cat, contents: filtered };
          })
          .filter((cat) => {
            const catContents = (cat as { contents?: unknown }).contents;
            return !Array.isArray(catContents) || catContents.length > 0;
          }) as unknown as typeof rawContents);

  // CDK-R70-06: flyout blocks for COMP_ID blocks carry the project's real compId via blockxml.
  const contents = studioFilteredRawContents.map((cat) => {
    const catContents = (cat as { contents?: unknown }).contents;
    if (!Array.isArray(catContents)) return cat;
    return {
      ...cat,
      contents: catContents.map((item) => {
        const blockItem = item as { kind?: string; type?: unknown; blockxml?: string };
        if (blockItem && blockItem.kind === 'block' && typeof blockItem.type === 'string') {
          return toolboxBlockItem(blockItem.type);
        }
        return item;
      }),
    };
  });
  return {
    kind: 'categoryToolbox',
    contents,
  };
}

export const CODOCK_BLOCKLY_THEME = Blockly.Theme.defineTheme('codock_entry', {
  name: 'codock_entry',
  base: Blockly.Themes.Zelos,
  startHats: true,
  fontStyle: {
    family: "'Pretendard', 'Noto Sans KR', 'Inter', system-ui, -apple-system, sans-serif",
    weight: '600',
    size: 12,
  },
  blockStyles: {
    hat_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.events.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.events.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.events.tertiary,
      hat: 'cap',
    },
    loop_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.control.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.control.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.control.tertiary,
    },
    logic_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.operators.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.operators.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.operators.tertiary,
    },
    math_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.operators.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.operators.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.operators.tertiary,
    },
    text_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.textlist.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.textlist.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.textlist.tertiary,
    },
    list_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.textlist.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.textlist.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.textlist.tertiary,
    },
    variable_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.variables.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.variables.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.variables.tertiary,
    },
    variable_dynamic_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.variables.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.variables.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.variables.tertiary,
    },
    procedure_blocks: {
      colourPrimary: CODOCK_ENTRY_PALETTE.procedures.primary,
      colourSecondary: CODOCK_ENTRY_PALETTE.procedures.secondary,
      colourTertiary: CODOCK_ENTRY_PALETTE.procedures.tertiary,
    },
  },
  categoryStyles: {
    logic_category: { colour: CODOCK_ENTRY_PALETTE.operators.primary },
    loop_category: { colour: CODOCK_ENTRY_PALETTE.control.primary },
    math_category: { colour: CODOCK_ENTRY_PALETTE.operators.primary },
    text_category: { colour: CODOCK_ENTRY_PALETTE.textlist.primary },
    list_category: { colour: CODOCK_ENTRY_PALETTE.textlist.primary },
    variable_category: { colour: CODOCK_ENTRY_PALETTE.variables.primary },
    variable_dynamic_category: { colour: CODOCK_ENTRY_PALETTE.variables.primary },
    procedure_category: { colour: CODOCK_ENTRY_PALETTE.procedures.primary },
  },
  componentStyles: {
    workspaceBackgroundColour: '#F8FAFC',
    toolboxBackgroundColour: '#FFFFFF',
    toolboxForegroundColour: '#1E293B',
    flyoutBackgroundColour: '#F8FAFC',
    flyoutForegroundColour: '#1E293B',
    flyoutOpacity: 0.98,
    scrollbarColour: '#CBD5E1',
    scrollbarOpacity: 0.75,
    insertionMarkerColour: '#2563EB',
    insertionMarkerOpacity: 0.3,
    cursorColour: '#2563EB',
  },
});

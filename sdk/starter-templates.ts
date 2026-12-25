export interface StarterProjectInput {
  meta: {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    category: string;
    useNodeJs?: boolean;
    widgetEnabled: boolean;
    defaultSpanX: number;
    defaultSpanY: number;
  };
  uiJson: string;
  widgetUiJson: string;
  tsCode: string;
  dartCode: string;
  customHtml: string;
  customCss: string;
}

export interface StarterPresetDefinition {
  id: string;
  name: string;
  badge: string;
  desc: string;
  kind: 'bodock-web' | 'bodock-flutter' | 'electron-app';
  coding: 'typescript' | 'blocks';
  iconKey: 'users' | 'clipboard-check' | 'zap' | 'clock';
  meta: {
    description: string;
    category: string;
    useNodeJs?: boolean;
    widgetEnabled: boolean;
    defaultSpanX: number;
    defaultSpanY: number;
  };
  uiJson: string;
  widgetUiJson: string;
  tsCode: string;
  dartCode: string;
}

export const MEAL_NOTIFIER_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['meal_header', 'meal_card'],
    linkedNodes: {},
  },
  meal_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['meal_badge', 'meal_title'],
    linkedNodes: {},
  },
  meal_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_meal', text: 'NEIS 급식', color: '#22D3EE' },
    displayName: '배지',
    custom: {},
    parent: 'meal_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  meal_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_title', text: '오늘의 급식 알리미', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'meal_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  meal_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_meal', title: '학교 급식 조회', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['meal_input', 'meal_btn', 'meal_result'],
    linkedNodes: {},
  },
  meal_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_school', placeholder: '학교명을 입력하세요 (예: 서울고)', inputType: 'text', defaultValue: '서울고등학교' },
    displayName: '입력창',
    custom: {},
    parent: 'meal_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  meal_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_load_meal', label: '오늘 급식 불러오기', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'meal_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  meal_result: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_meal_result', text: '버튼을 눌러 오늘의 급식 메뉴를 확인하세요.', fontSize: 14, bold: false, color: '#CBD5E1', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'meal_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const MEAL_NOTIFIER_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '오늘의 급식 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_meal_card'],
    linkedNodes: {},
  },
  w_meal_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_meal_card', title: '오늘의 급식', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_meal_txt', 'w_meal_btn'],
    linkedNodes: {},
  },
  w_meal_txt: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_meal_menu', text: '급식 메뉴를 불러오는 중...', fontSize: 13, bold: false, color: '#E2E8F0' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_meal_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_meal_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_refresh_meal', label: '새로고침', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_meal_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const MEAL_NOTIFIER_TS = `// 오늘의 급식 알리미 (Bo-dock Web 모듈 + 홈 위젯)
async function loadTodayMeal(): Promise<void> {
  try {
    // 라이브 BodockSDK v2.0.0 시그니처: { offsetDays?: number, ymd?: string } (BDM / Standalone 2갈래 분기)
    const meal = await codock.dual({
      feature: 'NEIS 급식 조회',
      bdm: () => codock.neis.getMeal({ offsetDays: 0 }),
      standalone: () => {
        codock.showUnsupportedPopup('NEIS 급식 조회');
        return {
          schoolName: codock.ui.getValue('input_school').trim() || '독립 실행 모드',
          dishes: ['Bo-dock BDM 환경에서만 실시간 급식이 조회됩니다.'],
        };
      },
    });
    const school = meal?.schoolName || codock.ui.getValue('input_school').trim() || '우리 학교';
    const summary = meal?.dishes?.join(', ') || '등록된 급식 정보가 없습니다.';
    codock.ui.setText('txt_meal_result', '[' + school + '] ' + summary);
    codock.ui.setText('widget_meal_menu', summary);
    codock.toast('급식 정보를 불러왔습니다.', 'success');
  } catch (err) {
    codock.ui.setText('txt_meal_result', '급식 조회 실패: ' + String(err));
    codock.toast('급식 조회 중 오류가 발생했습니다.', 'warn');
  }
}

codock.ui.onClick('btn_load_meal', loadTodayMeal);
codock.ui.onClick('widget_refresh_meal', loadTodayMeal);

void loadTodayMeal();
`;

export function createMealNotifierProject(): StarterProjectInput {
  return {
    meta: {
      id: 'meal-notifier',
      name: '오늘의 급식 알리미',
      version: '0.3.0.0',
      author: 'hiJiwho',
      description: 'NEIS 급식 API와 홈 위젯을 사용하는 Bo-dock 웹 모듈',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: MEAL_NOTIFIER_UI_JSON,
    widgetUiJson: MEAL_NOTIFIER_WIDGET_JSON,
    tsCode: MEAL_NOTIFIER_TS,
    dartCode: '',
    customHtml: '',
    customCss: '',
  };
}

// ---------------------------------------------------------------------------
// Backlog #16: 교실 시나리오 스타터 프리셋 확장 (안전 권한 중심 + SDK v2.0.0)
// ---------------------------------------------------------------------------

export const GROUP_MAKER_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['gm_header', 'gm_card'],
    linkedNodes: {},
  },
  gm_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_gm_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['gm_badge', 'gm_title'],
    linkedNodes: {},
  },
  gm_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_gm', text: '교실 활동', color: '#8B5CF6' },
    displayName: '배지',
    custom: {},
    parent: 'gm_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_gm_title', text: '모둠 편성기', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'gm_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_gm', title: '학생 명단 & 모둠 수 설정', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['gm_students', 'gm_count', 'gm_actions', 'gm_result'],
    linkedNodes: {},
  },
  gm_students: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: {
      compId: 'input_students',
      placeholder: '학생 이름을 쉼표로 구분해 입력하세요',
      inputType: 'text',
      defaultValue: '민준, 서연, 도윤, 하윤, 시우, 지우, 주원, 서현, 예준, 지민, 현우, 수빈',
    },
    displayName: '입력창',
    custom: {},
    parent: 'gm_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_count: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_group_count', placeholder: '모둠 수 (예: 4)', inputType: 'number', defaultValue: '4' },
    displayName: '입력창',
    custom: {},
    parent: 'gm_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_actions: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_gm_actions', gap: 8, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'gm_card',
    hidden: false,
    nodes: ['gm_btn_make', 'gm_btn_shuffle', 'gm_btn_reset'],
    linkedNodes: {},
  },
  gm_btn_make: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_make_groups', label: '모둠 편성하기', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'gm_actions',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_btn_shuffle: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_shuffle_again', label: '다시 섞기', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'gm_actions',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_btn_reset: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_reset_groups', label: '초기화', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'gm_actions',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  gm_result: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_group_result', text: '버튼을 눌러 모둠을 편성해 보세요.', fontSize: 14, bold: false, color: '#CBD5E1', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'gm_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const GROUP_MAKER_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '모둠 편성 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_gm_card'],
    linkedNodes: {},
  },
  w_gm_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_gm_card', title: '우리 반 모둠', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_gm_summary', 'w_gm_btn'],
    linkedNodes: {},
  },
  w_gm_summary: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_group_summary', text: '아직 편성된 모둠이 없습니다.', fontSize: 13, bold: false, color: '#E2E8F0', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_gm_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_gm_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_reshuffle_btn', label: '모둠 다시 섞기', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_gm_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const GROUP_MAKER_TS = `// 모둠 편성기 (Bo-dock Web 모듈 + 홈 위젯 · 안전 권한 storage/toast)
const GROUP_STORAGE_KEY = 'classroom_group_maker_v1';
const DEFAULT_ROSTER = '민준, 서연, 도윤, 하윤, 시우, 지우, 주원, 서현, 예준, 지민, 현우, 수빈';

interface SavedGroupState {
  roster: string;
  groupCount: number;
  groups: string[][];
}

function parseStudents(raw: string): string[] {
  return raw
    .split(/[,\\n]+/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

function shuffleList(items: string[]): string[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function renderGroups(groups: string[][]): void {
  if (groups.length === 0) {
    codock.ui.setText('txt_group_result', '버튼을 눌러 모둠을 편성해 보세요.');
    codock.ui.setText('widget_group_summary', '아직 편성된 모둠이 없습니다.');
    return;
  }
  const lines = groups.map((members, idx) => (idx + 1) + '모둠: ' + members.join(', '));
  codock.ui.setText('txt_group_result', lines.join('\\n'));
  const compact = groups.map((members, idx) => (idx + 1) + '모둠(' + members.length + '명)').join(' · ');
  codock.ui.setText('widget_group_summary', compact);
}

async function generateGroups(): Promise<void> {
  let saved: SavedGroupState | null = null;
  try {
    saved = await codock.storage.get<SavedGroupState>(GROUP_STORAGE_KEY);
  } catch {
    saved = null;
  }
  const inputRoster = codock.ui.getValue('input_students').trim();
  const rawRoster = inputRoster || saved?.roster?.trim() || DEFAULT_ROSTER;
  const students = parseStudents(rawRoster);
  if (students.length < 2) {
    codock.toast('학생 이름을 2명 이상 입력해 주세요.', 'warn');
    return;
  }
  const rawCount = codock.ui.getValue('input_group_count').trim();
  const parsedCount = rawCount ? Number.parseInt(rawCount, 10) : (saved?.groupCount ?? 4);
  const groupCount = Math.max(2, Math.min(students.length, Number.isFinite(parsedCount) ? parsedCount : 4));
  const shuffled = shuffleList(students);
  const groups: string[][] = Array.from({ length: groupCount }, () => []);
  shuffled.forEach((student, idx) => {
    groups[idx % groupCount].push(student);
  });

  const payload: SavedGroupState = { roster: rawRoster, groupCount, groups };
  try {
    await codock.storage.set(GROUP_STORAGE_KEY, payload);
  } catch {
    codock.toast('모둠 편성 결과를 저장하지 못했습니다.', 'warn');
  }
  renderGroups(groups);
  codock.toast(groupCount + '개 모둠으로 ' + students.length + '명을 편성했습니다.', 'success');
}

async function restoreGroups(): Promise<void> {
  let saved: SavedGroupState | null = null;
  try {
    saved = await codock.storage.get<SavedGroupState>(GROUP_STORAGE_KEY);
  } catch {
    saved = null;
  }
  if (!saved || !Array.isArray(saved.groups) || saved.groups.length === 0) return;
  const safeGroups = saved.groups
    .filter((g): g is string[] => Array.isArray(g))
    .map((g) => g.filter((m): m is string => typeof m === 'string' && m.trim().length > 0))
    .filter((g) => g.length > 0);
  if (safeGroups.length === 0) return;
  if (typeof saved.roster === 'string' && saved.roster.trim()) {
    codock.ui.setValue('input_students', saved.roster);
  }
  if (typeof saved.groupCount === 'number' && Number.isFinite(saved.groupCount) && saved.groupCount >= 2) {
    codock.ui.setValue('input_group_count', String(Math.floor(saved.groupCount)));
  }
  renderGroups(safeGroups);
}

codock.ui.onClick('btn_make_groups', generateGroups);
codock.ui.onClick('btn_shuffle_again', generateGroups);
codock.ui.onClick('widget_reshuffle_btn', generateGroups);
codock.ui.onClick('btn_reset_groups', async () => {
  try {
    await codock.storage.remove(GROUP_STORAGE_KEY);
  } catch {
    codock.toast('저장된 모둠 편성 결과를 삭제하지 못했습니다.', 'warn');
  }
  renderGroups([]);
  codock.toast('모둠 편성 결과를 초기화했습니다.', 'info');
});

void restoreGroups();
`;

export const SUPPLIES_CHECK_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['sc_header', 'sc_card'],
    linkedNodes: {},
  },
  sc_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_sc_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['sc_badge', 'sc_title'],
    linkedNodes: {},
  },
  sc_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_sc', text: '준비물 체크', color: '#10B981' },
    displayName: '배지',
    custom: {},
    parent: 'sc_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_sc_title', text: '오늘의 준비물 체크리스트', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'sc_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_sc', title: '수업 준비물 점검', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['sc_progress', 'sc_input', 'sc_actions', 'sc_list'],
    linkedNodes: {},
  },
  sc_progress: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_supplies_progress', text: '준비 완료: 0 / 4 (0%)', fontSize: 15, bold: true, color: '#34D399', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'sc_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_supply_item', placeholder: '추가할 준비물 입력 (예: 색연필, 체육복)', inputType: 'text', defaultValue: '' },
    displayName: '입력창',
    custom: {},
    parent: 'sc_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_actions: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_sc_actions', gap: 8, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'sc_card',
    hidden: false,
    nodes: ['sc_btn_add', 'sc_btn_check', 'sc_btn_reset'],
    linkedNodes: {},
  },
  sc_btn_add: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_add_supply', label: '준비물 추가', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'sc_actions',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_btn_check: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_toggle_next', label: '다음 항목 체크', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'sc_actions',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_btn_reset: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_reset_supplies', label: '체크 초기화', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'sc_actions',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  sc_list: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_supplies_list', text: '준비물 목록을 불러오는 중...', fontSize: 14, bold: false, color: '#E2E8F0', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'sc_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const SUPPLIES_CHECK_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '준비물 체크 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_sc_card'],
    linkedNodes: {},
  },
  w_sc_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_sc_card', title: '오늘의 준비물', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_sc_progress', 'w_sc_list', 'w_sc_btn'],
    linkedNodes: {},
  },
  w_sc_progress: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_supplies_progress', text: '0 / 4 완료', fontSize: 13, bold: true, color: '#34D399', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_sc_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_sc_list: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_supplies_list', text: '교과서 · 필기도구 · 알림장 · 물통', fontSize: 12, bold: false, color: '#CBD5E1', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_sc_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_sc_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_btn_check_next', label: '다음 준비물 체크', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_sc_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const SUPPLIES_CHECK_TS = `// 준비물 체크리스트 (Bo-dock Web 모듈 + 홈 위젯 · 안전 권한 storage/toast)
const SUPPLIES_STORAGE_KEY = 'classroom_supplies_check_v1';

interface SupplyItem {
  name: string;
  done: boolean;
}

const DEFAULT_SUPPLIES: SupplyItem[] = [
  { name: '교과서', done: false },
  { name: '필기도구', done: false },
  { name: '알림장', done: false },
  { name: '물통', done: false },
];

let supplyItems: SupplyItem[] = DEFAULT_SUPPLIES.map((item) => ({ ...item }));

function renderSupplies(): void {
  const total = supplyItems.length;
  const doneCount = supplyItems.filter((item) => item.done).length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
  const progressText = '준비 완료: ' + doneCount + ' / ' + total + ' (' + pct + '%)';
  const listText = supplyItems
    .map((item) => (item.done ? '[완료] ' : '[미완] ') + item.name)
    .join('\\n');
  const remaining = supplyItems.filter((item) => !item.done).map((item) => item.name);

  codock.ui.setText('txt_supplies_progress', progressText);
  codock.ui.setText('txt_supplies_list', listText || '등록된 준비물이 없습니다.');
  codock.ui.setText('widget_supplies_progress', doneCount + ' / ' + total + ' 완료 (' + pct + '%)');
  codock.ui.setText(
    'widget_supplies_list',
    remaining.length > 0 ? '남은 준비물: ' + remaining.slice(0, 3).join(', ') : '모든 준비물을 챙겼습니다!'
  );
}

async function saveSupplies(): Promise<void> {
  try {
    await codock.storage.set(SUPPLIES_STORAGE_KEY, supplyItems);
  } catch {
    codock.toast('준비물 목록을 저장하지 못했습니다.', 'warn');
  }
  renderSupplies();
}

async function checkNextSupply(): Promise<void> {
  const next = supplyItems.find((item) => !item.done);
  if (!next) {
    codock.toast('모든 준비물 체크가 완료되었습니다!', 'success');
    return;
  }
  next.done = true;
  await saveSupplies();
  codock.toast("'" + next.name + "' 준비 완료!", 'success');
}

async function initSupplies(): Promise<void> {
  try {
    const saved = await codock.storage.get<SupplyItem[]>(SUPPLIES_STORAGE_KEY);
    if (Array.isArray(saved) && saved.length > 0) {
      const valid = saved
        .filter((item): item is SupplyItem => Boolean(item) && typeof item.name === 'string' && item.name.trim().length > 0)
        .map((item) => ({ name: item.name.trim(), done: Boolean(item.done) }));
      if (valid.length > 0) {
        supplyItems = valid;
      }
    }
  } catch {
    // Keep default supplies when storage is unavailable
  }
  renderSupplies();
}

codock.ui.onClick('btn_add_supply', async () => {
  const name = codock.ui.getValue('input_supply_item').trim();
  if (!name) {
    codock.toast('준비물 이름을 입력해 주세요.', 'warn');
    return;
  }
  supplyItems.push({ name, done: false });
  codock.ui.setValue('input_supply_item', '');
  await saveSupplies();
  codock.toast("'" + name + "' 항목을 추가했습니다.", 'info');
});

codock.ui.onClick('btn_toggle_next', checkNextSupply);
codock.ui.onClick('widget_btn_check_next', checkNextSupply);

codock.ui.onClick('btn_reset_supplies', async () => {
  supplyItems = supplyItems.map((item) => ({ name: item.name, done: false }));
  await saveSupplies();
  codock.toast('준비물 체크 상태를 초기화했습니다.', 'info');
});

void initSupplies();
`;

export const QUIZ_BUZZER_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['qb_header', 'qb_card'],
    linkedNodes: {},
  },
  qb_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_qb_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['qb_badge', 'qb_title'],
    linkedNodes: {},
  },
  qb_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_qb', text: '교실 퀴즈', color: '#F97316' },
    displayName: '배지',
    custom: {},
    parent: 'qb_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_qb_title', text: '퀴즈 벌저 · 점수판', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'qb_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_qb', title: '팀 벌저 & 실시간 스코어', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['qb_status', 'qb_score', 'qb_buzz_row', 'qb_score_row', 'qb_ctrl_row'],
    linkedNodes: {},
  },
  qb_status: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_buzzer_status', text: '대기 중 — 먼저 버튼을 누른 팀이 발언권을 얻습니다.', fontSize: 16, bold: true, color: '#FBBF24', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'qb_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_score: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_quiz_score', text: 'A팀 0점  :  B팀 0점', fontSize: 20, bold: true, color: '#38BDF8', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'qb_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_buzz_row: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_qb_buzz', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'qb_card',
    hidden: false,
    nodes: ['qb_btn_buzz_a', 'qb_btn_buzz_b'],
    linkedNodes: {},
  },
  qb_btn_buzz_a: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_buzz_a', label: 'A팀 벌저!', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'qb_buzz_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_btn_buzz_b: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_buzz_b', label: 'B팀 벌저!', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'qb_buzz_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_score_row: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_qb_score', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'qb_card',
    hidden: false,
    nodes: ['qb_btn_score_a', 'qb_btn_score_b'],
    linkedNodes: {},
  },
  qb_btn_score_a: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_score_a', label: 'A팀 +1점', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'qb_score_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_btn_score_b: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_score_b', label: 'B팀 +1점', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'qb_score_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_ctrl_row: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_qb_ctrl', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'qb_card',
    hidden: false,
    nodes: ['qb_btn_next', 'qb_btn_reset'],
    linkedNodes: {},
  },
  qb_btn_next: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_next_round', label: '다음 문제 (잠금 해제)', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'qb_ctrl_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  qb_btn_reset: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_reset_quiz', label: '점수 초기화', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'qb_ctrl_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const QUIZ_BUZZER_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '퀴즈 벌저 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_qb_card'],
    linkedNodes: {},
  },
  w_qb_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_qb_card', title: '퀴즈 점수판', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_qb_status', 'w_qb_score', 'w_qb_btn'],
    linkedNodes: {},
  },
  w_qb_status: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_quiz_status', text: '벌저 대기 중', fontSize: 12, bold: true, color: '#FBBF24', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_qb_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_qb_score: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_quiz_score', text: 'A팀 0 : B팀 0', fontSize: 15, bold: true, color: '#38BDF8', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_qb_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_qb_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_btn_next_round', label: '다음 문제', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_qb_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const QUIZ_BUZZER_TS = `// 퀴즈 벌저 · 점수판 (Bo-dock Web 모듈 + 홈 위젯 · 안전 권한 storage/toast)
const QUIZ_STORAGE_KEY = 'classroom_quiz_buzzer_v1';

interface QuizState {
  scoreA: number;
  scoreB: number;
  winner: 'A' | 'B' | null;
  buzzedAt: string;
}

let quizState: QuizState = {
  scoreA: 0,
  scoreB: 0,
  winner: null,
  buzzedAt: '',
};

function renderQuiz(): void {
  const statusText = quizState.winner
    ? quizState.winner + '팀 선착순! (' + quizState.buzzedAt + ')'
    : '대기 중 — 먼저 버튼을 누른 팀이 발언권을 얻습니다.';
  const scoreText = 'A팀 ' + quizState.scoreA + '점  :  B팀 ' + quizState.scoreB + '점';

  codock.ui.setText('txt_buzzer_status', statusText);
  codock.ui.setText('txt_quiz_score', scoreText);
  codock.ui.setText('widget_quiz_status', quizState.winner ? quizState.winner + '팀 발언권!' : '벌저 대기 중');
  codock.ui.setText('widget_quiz_score', 'A팀 ' + quizState.scoreA + ' : B팀 ' + quizState.scoreB);
}

async function saveQuiz(): Promise<void> {
  try {
    await codock.storage.set(QUIZ_STORAGE_KEY, quizState);
  } catch {
    codock.toast('퀴즈 점수를 저장하지 못했습니다.', 'warn');
  }
  renderQuiz();
}

async function triggerBuzz(team: 'A' | 'B'): Promise<void> {
  if (quizState.winner) {
    codock.toast('이미 ' + quizState.winner + '팀이 벌저를 눌렀습니다.', 'warn');
    return;
  }
  quizState.winner = team;
  quizState.buzzedAt = codock.now('time');
  await saveQuiz();
  codock.toast(team + '팀 벌저 입력!', 'success');
}

async function unlockNextRound(): Promise<void> {
  quizState.winner = null;
  quizState.buzzedAt = '';
  await saveQuiz();
  codock.toast('다음 문제 벌저가 열렸습니다!', 'info');
}

async function initQuiz(): Promise<void> {
  try {
    const saved = await codock.storage.get<QuizState>(QUIZ_STORAGE_KEY);
    if (
      saved &&
      typeof saved.scoreA === 'number' &&
      Number.isFinite(saved.scoreA) &&
      typeof saved.scoreB === 'number' &&
      Number.isFinite(saved.scoreB)
    ) {
      quizState = {
        scoreA: Math.max(0, saved.scoreA),
        scoreB: Math.max(0, saved.scoreB),
        winner: saved.winner === 'A' || saved.winner === 'B' ? saved.winner : null,
        buzzedAt: typeof saved.buzzedAt === 'string' ? saved.buzzedAt : '',
      };
    }
  } catch {
    // Keep default quiz state when storage is unavailable
  }
  renderQuiz();
}

codock.ui.onClick('btn_buzz_a', () => triggerBuzz('A'));
codock.ui.onClick('btn_buzz_b', () => triggerBuzz('B'));
codock.ui.onClick('btn_score_a', async () => {
  quizState.scoreA += 1;
  await saveQuiz();
  codock.toast('A팀 +1점! (현재 ' + quizState.scoreA + '점)', 'success');
});
codock.ui.onClick('btn_score_b', async () => {
  quizState.scoreB += 1;
  await saveQuiz();
  codock.toast('B팀 +1점! (현재 ' + quizState.scoreB + '점)', 'success');
});
codock.ui.onClick('btn_next_round', unlockNextRound);
codock.ui.onClick('widget_btn_next_round', unlockNextRound);
codock.ui.onClick('btn_reset_quiz', async () => {
  quizState = { scoreA: 0, scoreB: 0, winner: null, buzzedAt: '' };
  await saveQuiz();
  codock.toast('퀴즈 점수와 벌저를 초기화했습니다.', 'info');
});

void initQuiz();
`;

export const CLASS_TIMETABLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['tt_header', 'tt_card'],
    linkedNodes: {},
  },
  tt_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_tt_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['tt_badge', 'tt_title'],
    linkedNodes: {},
  },
  tt_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_tt', text: '시간표 API', color: '#06B6D4' },
    displayName: '배지',
    custom: {},
    parent: 'tt_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  tt_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_tt_title', text: '오늘의 시간표 · 다음 교시', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'tt_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  tt_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_tt', title: '우리 반 오늘 수업', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['tt_school', 'tt_next', 'tt_btn', 'tt_list'],
    linkedNodes: {},
  },
  tt_school: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_tt_school', text: '학교 프로필을 불러오는 중...', fontSize: 13, bold: false, color: '#94A3B8', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  tt_next: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_tt_next', text: '다음 교시 확인 중...', fontSize: 16, bold: true, color: '#22D3EE', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  tt_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_refresh_tt', label: '시간표 새로고침', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  tt_list: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_tt_list', text: '오늘의 시간표를 조회하고 있습니다.', fontSize: 14, bold: false, color: '#E2E8F0', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const CLASS_TIMETABLE_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '오늘의 시간표 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_tt_card'],
    linkedNodes: {},
  },
  w_tt_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_tt_card', title: '오늘의 시간표', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_tt_next', 'w_tt_summary', 'w_tt_btn'],
    linkedNodes: {},
  },
  w_tt_next: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_tt_next', text: '시간표 조회 중...', fontSize: 13, bold: true, color: '#22D3EE', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_tt_summary: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_tt_summary', text: '1교시부터 순서대로 표시됩니다.', fontSize: 12, bold: false, color: '#CBD5E1', align: 'left' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_tt_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_btn_refresh_tt', label: '새로고침', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_tt_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const CLASS_TIMETABLE_TS = `// 오늘의 시간표 · 다음 교시 (Bo-dock Web 모듈 + 홈 위젯 · BodockSDK v2.0.0)
async function loadTodayTimetable(): Promise<void> {
  try {
    const [profile, tt, theme] = await Promise.all([
      codock.dual({
        feature: '학교 프로필',
        bdm: () => codock.school.getProfile(),
        standalone: () => ({ schoolName: '독립 실행 모드', grade: 1, classNo: 1 }),
      }),
      codock.dual({
        feature: '오늘의 시간표',
        bdm: () => codock.timetable.getToday(),
        standalone: () => {
          codock.showUnsupportedPopup('오늘의 시간표');
          return { grade: 1, classNo: 1, weekday: 1, schoolName: '독립 실행 모드', isWeekend: false, periods: [] };
        },
      }),
      codock.theme.get(),
    ]);

    const schoolLabel =
      (profile?.schoolName || tt?.schoolName || '우리 학교') +
      ' ' +
      (profile?.grade || tt?.grade || 1) +
      '학년 ' +
      (profile?.classNo || tt?.classNo || 1) +
      '반 (' +
      (theme?.mode === 'light' ? '라이트' : '다크') +
      ' 테마)';
    codock.ui.setText('txt_tt_school', schoolLabel);

    if (tt?.isWeekend) {
      codock.ui.setText('txt_tt_next', '오늘은 주말입니다.');
      codock.ui.setText('txt_tt_list', '월요일에 다시 시간표를 확인해 주세요.');
      codock.ui.setText('widget_tt_next', '주말 휴무');
      codock.ui.setText('widget_tt_summary', '정규 수업이 없습니다.');
      return;
    }

    const periods = Array.isArray(tt?.periods) ? tt.periods : [];
    if (periods.length === 0) {
      codock.ui.setText('txt_tt_next', '등록된 시간표가 없습니다.');
      codock.ui.setText('txt_tt_list', '학교 설정에서 학년·반 정보를 확인해 주세요.');
      codock.ui.setText('widget_tt_next', '시간표 없음');
      codock.ui.setText('widget_tt_summary', '학교 설정 확인 필요');
      return;
    }

    const hour = new Date().getHours();
    const estIdx = Math.max(0, Math.min(periods.length - 1, hour - 8));
    const current = periods[estIdx];
    const nextLabel = current.period + '교시 · ' + current.subject + (current.room ? ' (' + current.room + ')' : '');

    const lines = periods.map((p) => {
      const changedTag = p.changed ? ' [변경]' : '';
      const teacherTag = p.teacher ? ' · ' + p.teacher : '';
      return p.period + '교시: ' + p.subject + teacherTag + changedTag;
    });

    codock.ui.setText('txt_tt_next', '안내 교시: ' + nextLabel);
    codock.ui.setText('txt_tt_list', lines.join('\\n'));
    codock.ui.setText('widget_tt_next', nextLabel);
    codock.ui.setText(
      'widget_tt_summary',
      periods.map((p) => p.period + '.' + p.subject).join(' · ')
    );
    codock.toast('오늘 시간표(' + periods.length + '교시)를 불러왔습니다.', 'success');
  } catch (err) {
    codock.ui.setText('txt_tt_next', '시간표 조회 실패');
    codock.ui.setText('txt_tt_list', '시간표 조회 실패: ' + String(err));
    codock.ui.setText('widget_tt_next', '조회 실패');
    codock.ui.setText('widget_tt_summary', '잠시 후 다시 시도해 주세요.');
    codock.toast('시간표 조회 중 오류가 발생했습니다.', 'warn');
  }
}

codock.ui.onClick('btn_refresh_tt', loadTodayTimetable);
codock.ui.onClick('widget_btn_refresh_tt', loadTodayTimetable);

void loadTodayTimetable();
`;

export const CLASSROOM_EXTRA_PRESETS: StarterPresetDefinition[] = [
  {
    id: 'group-maker',
    name: '모둠 편성기',
    badge: 'Bo-dock 교실 · 모둠 + 위젯',
    desc: '학생 명단을 원하는 모둠 수로 균등 랜덤 편성하고 결과를 저장·위젯에 표시합니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    iconKey: 'users',
    meta: {
      description: '학생 명단을 균등 랜덤 모둠으로 편성하고 홈 위젯에 표시하는 Bo-dock 웹 모듈',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: GROUP_MAKER_UI_JSON,
    widgetUiJson: GROUP_MAKER_WIDGET_JSON,
    tsCode: GROUP_MAKER_TS,
    dartCode: '',
  },
  {
    id: 'supplies-check',
    name: '준비물 체크리스트',
    badge: 'Bo-dock 교실 · 준비물 + 위젯',
    desc: '수업 준비물을 추가·체크하고 완료율을 홈 위젯과 실시간 동기화합니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    iconKey: 'clipboard-check',
    meta: {
      description: '오늘의 수업 준비물을 점검하고 완료율을 홈 위젯에 표시하는 Bo-dock 웹 모듈',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: SUPPLIES_CHECK_UI_JSON,
    widgetUiJson: SUPPLIES_CHECK_WIDGET_JSON,
    tsCode: SUPPLIES_CHECK_TS,
    dartCode: '',
  },
  {
    id: 'quiz-buzzer',
    name: '퀴즈 벌저 · 점수판',
    badge: 'Bo-dock 교실 · 퀴즈 + 위젯',
    desc: 'A/B팀 선착순 벌저 잠금, 실시간 점수판, 다음 문제 잠금 해제를 지원합니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    iconKey: 'zap',
    meta: {
      description: '교실 퀴즈용 A/B팀 선착순 벌저와 점수판을 제공하는 Bo-dock 웹 모듈',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 3,
      defaultSpanY: 2,
    },
    uiJson: QUIZ_BUZZER_UI_JSON,
    widgetUiJson: QUIZ_BUZZER_WIDGET_JSON,
    tsCode: QUIZ_BUZZER_TS,
    dartCode: '',
  },
  {
    id: 'class-timetable',
    name: '오늘의 시간표 · 다음 교시',
    badge: 'Bo-dock 교실 · 시간표 + 위젯',
    desc: 'codock.timetable.getToday와 학교 프로필로 오늘 수업과 다음 교시를 안내합니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    iconKey: 'clock',
    meta: {
      description: 'BodockSDK v2.0.0 시간표·학교 프로필 API로 오늘 수업을 안내하는 Bo-dock 웹 모듈',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: CLASS_TIMETABLE_UI_JSON,
    widgetUiJson: CLASS_TIMETABLE_WIDGET_JSON,
    tsCode: CLASS_TIMETABLE_TS,
    dartCode: '',
  },
];

export function toStarterProjectInput(preset: StarterPresetDefinition): StarterProjectInput {
  return {
    meta: {
      id: preset.id,
      name: preset.name,
      version: '0.3.0.0',
      author: 'hiJiwho',
      description: preset.meta.description,
      category: preset.meta.category,
      widgetEnabled: preset.meta.widgetEnabled,
      defaultSpanX: preset.meta.defaultSpanX,
      defaultSpanY: preset.meta.defaultSpanY,
      ...(preset.meta.useNodeJs !== undefined ? { useNodeJs: preset.meta.useNodeJs } : {}),
    },
    uiJson: preset.uiJson,
    widgetUiJson: preset.widgetUiJson,
    tsCode: preset.tsCode,
    dartCode: preset.dartCode,
    customHtml: '',
    customCss: '',
  };
}

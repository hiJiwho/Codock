export interface StarterProjectInput {
  meta: {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    category: string;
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
    // 라이브 BodockSDK v2.0.0 시그니처: { offsetDays?: number, ymd?: string }
    const meal = await codock.neis.getMeal({ offsetDays: 0 });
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
      category: 'classroom',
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

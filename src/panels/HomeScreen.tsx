import React, { useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Blocks,
  CalendarDays,
  Code2,
  FileText,
  FolderOpen,
  Globe,
  Layers,
  Monitor,
  Plus,
  Sparkles,
  Timer,
  UtensilsCrossed,
} from 'lucide-react';
import {
  resolveProjectBranch,
  type CodockProjectMeta,
  type CodingPreference,
  type DistributionMode,
  type ProjectKind,
  type RuntimeEngine,
} from '../types/project';

export interface StarterTemplate {
  id: string;
  name: string;
  badge: string;
  desc: string;
  kind: ProjectKind;
  coding: CodingPreference;
  meta: Partial<CodockProjectMeta>;
  uiJson: string;
  widgetUiJson: string;
  tsCode: string;
  dartCode: string;
  npmDependencies?: Record<string, string>;
}

interface HomeScreenProps {
  onCreateProject: (opts: {
    name: string;
    id: string;
    kind: ProjectKind;
    coding: CodingPreference;
  }) => void;
  onSelectTemplate: (template: StarterTemplate) => void;
  onOpenFolder: () => void;
}

const MEAL_NOTIFIER_UI_JSON = JSON.stringify({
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

const MEAL_NOTIFIER_WIDGET_JSON = JSON.stringify({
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

const MEAL_NOTIFIER_TS = `// 오늘의 급식 알리미 (Bo-dock Web 모듈 + 홈 위젯)
async function loadTodayMeal(): Promise<void> {
  const school = codock.ui.getValue('input_school').trim() || '서울고등학교';
  const today = codock.now('date').replace(/-/g, '');
  try {
    const meal = await codock.neis.getMeal({ schoolName: school, date: today });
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

const CLASS_TIMER_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['timer_header', 'timer_stat', 'timer_card'],
    linkedNodes: {},
  },
  timer_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_timer_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['timer_badge', 'timer_title'],
    linkedNodes: {},
  },
  timer_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_timer', text: 'FLUTTER BDM', color: '#3B82F6' },
    displayName: '배지',
    custom: {},
    parent: 'timer_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  timer_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_timer_title', text: '학급 타이머 위젯', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'timer_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  timer_stat: {
    type: { resolvedName: 'CodockStat' },
    isCanvas: false,
    props: { compId: 'stat_timer', label: '남은 시간', value: '05:00', color: '#22D3EE' },
    displayName: 'KPI 수치',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  timer_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_timer', title: '타이머 제어', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['timer_btn_row'],
    linkedNodes: {},
  },
  timer_btn_row: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_timer_btns', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'timer_card',
    hidden: false,
    nodes: ['timer_btn_start', 'timer_btn_pause', 'timer_btn_reset'],
    linkedNodes: {},
  },
  timer_btn_start: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_start', label: '시작', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'timer_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  timer_btn_pause: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_pause', label: '일시정지', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'timer_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  timer_btn_reset: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_reset', label: '초기화', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'timer_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

const CLASS_TIMER_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '학급 타이머 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_timer_card'],
    linkedNodes: {},
  },
  w_timer_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_timer_card', title: '학급 타이머', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_timer_txt', 'w_timer_btn'],
    linkedNodes: {},
  },
  w_timer_txt: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_timer_display', text: '05:00 · 대기 중', fontSize: 16, bold: true, color: '#22D3EE' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_timer_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_timer_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_timer_toggle', label: '시작 / 일시정지', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_timer_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

const CLASS_TIMER_TS = `// 학급 타이머 위젯 (Bo-dock Flutter 모듈)
let remainingSec = 300;
let timerHandle: number | null = null;

function formatTime(sec: number): string {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return m + ':' + s;
}

function renderTimer(): void {
  const label = formatTime(remainingSec);
  codock.ui.setText('stat_timer', label);
  codock.ui.setText('widget_timer_display', label + (timerHandle ? ' · 진행 중' : ' · 대기 중'));
}

function startTimer(): void {
  if (timerHandle !== null) return;
  timerHandle = window.setInterval(() => {
    if (remainingSec <= 0) {
      pauseTimer();
      codock.toast('타이머가 종료되었습니다!', 'success');
      return;
    }
    remainingSec -= 1;
    renderTimer();
  }, 1000);
  renderTimer();
}

function pauseTimer(): void {
  if (timerHandle !== null) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
  renderTimer();
}

codock.ui.onClick('btn_start', startTimer);
codock.ui.onClick('btn_pause', pauseTimer);
codock.ui.onClick('btn_reset', () => {
  pauseTimer();
  remainingSec = 300;
  renderTimer();
});
codock.ui.onClick('widget_timer_toggle', () => {
  if (timerHandle !== null) pauseTimer();
  else startTimer();
});

renderTimer();
`;

const CLASS_TIMER_DART = `import 'dart:async';
import 'package:flutter/material.dart';

class ClassTimerModule extends StatefulWidget {
  const ClassTimerModule({super.key});

  @override
  State<ClassTimerModule> createState() => _ClassTimerModuleState();
}

class _ClassTimerModuleState extends State<ClassTimerModule> {
  int _remainingSec = 300;
  Timer? _timer;

  String get _formatted {
    final m = (_remainingSec ~/ 60).toString().padLeft(2, '0');
    final s = (_remainingSec % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  void _toggle() {
    if (_timer != null) {
      _timer?.cancel();
      setState(() => _timer = null);
      return;
    }
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (_remainingSec <= 0) {
        _timer?.cancel();
        setState(() => _timer = null);
      } else {
        setState(() => _remainingSec--);
      }
    });
    setState(() {});
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Text(_formatted, style: const TextStyle(fontSize: 36, fontWeight: FontWeight.bold)),
        const SizedBox(height: 12),
        ElevatedButton(
          onPressed: _toggle,
          child: Text(_timer == null ? '시작' : '일시정지'),
        ),
      ],
    );
  }
}
`;

const LOCAL_MEMO_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['memo_header', 'memo_card'],
    linkedNodes: {},
  },
  memo_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_memo_header', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['memo_badge', 'memo_title'],
    linkedNodes: {},
  },
  memo_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_memo', text: 'ELECTRON APP', color: '#10B981' },
    displayName: '배지',
    custom: {},
    parent: 'memo_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  memo_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_memo_title', text: '로컬 파일 메모장', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'memo_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  memo_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_memo', title: '로컬 메모 파일 편집', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['memo_file_input', 'memo_body_input', 'memo_btn_row', 'memo_status'],
    linkedNodes: {},
  },
  memo_file_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_filename', placeholder: '파일 경로 (예: memo.txt)', inputType: 'text', defaultValue: 'memo.txt' },
    displayName: '입력창',
    custom: {},
    parent: 'memo_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  memo_body_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_content', placeholder: '저장할 메모 내용을 입력하세요...', inputType: 'text', defaultValue: '' },
    displayName: '입력창',
    custom: {},
    parent: 'memo_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  memo_btn_row: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_memo_btns', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'memo_card',
    hidden: false,
    nodes: ['memo_btn_read', 'memo_btn_write'],
    linkedNodes: {},
  },
  memo_btn_read: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_read_file', label: '파일 불러오기', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'memo_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  memo_btn_write: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_write_file', label: '로컬 파일 저장', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'memo_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  memo_status: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_file_status', text: '파일을 불러오거나 새 메모를 저장해보세요.', fontSize: 13.5, bold: false, color: '#94A3B8', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'memo_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

const LOCAL_MEMO_TS = `// @codock-npm: dayjs@^1.11.0
// 로컬 파일 메모장 (Electron 독립 데스크톱 앱)

codock.ui.onClick('btn_read_file', async (): Promise<void> => {
  const filePath = codock.ui.getValue('input_filename').trim() || 'memo.txt';
  try {
    const content = await codock.node.readFile(filePath);
    codock.ui.setValue('input_content', content);
    codock.ui.setText('txt_file_status', filePath + ' 불러오기 완료 (' + codock.now('time') + ')');
    codock.toast('파일을 불러왔습니다.', 'info');
  } catch (err) {
    codock.ui.setText('txt_file_status', '읽기 실패: ' + String(err));
    codock.toast('파일을 찾을 수 없습니다.', 'warn');
  }
});

codock.ui.onClick('btn_write_file', async (): Promise<void> => {
  const filePath = codock.ui.getValue('input_filename').trim() || 'memo.txt';
  const content = codock.ui.getValue('input_content');
  try {
    await codock.node.writeFile(filePath, content);
    codock.ui.setText('txt_file_status', filePath + ' 저장 완료 (' + codock.now('time') + ')');
    codock.toast('로컬 파일에 저장했습니다!', 'success');
  } catch (err) {
    codock.ui.setText('txt_file_status', '저장 실패: ' + String(err));
    codock.toast('파일 저장 중 오류가 발생했습니다.', 'warn');
  }
});
`;

const MONTHLY_MEAL_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '월간 급식 & 알레르기 19종', padding: 20, gap: 12, background: '#0F172A' },
    displayName: 'PageContainer',
    nodes: ['node_mm_card'],
    linkedNodes: {},
  },
  node_mm_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_monthly_meal', title: 'Boardest 급식 · 법정 알레르기 19종 필터', padding: 16, radius: 14 },
    displayName: 'CardBox',
    parent: 'ROOT',
    nodes: ['node_mm_title', 'node_mm_allergy', 'node_mm_btn', 'node_mm_result'],
    linkedNodes: {},
  },
  node_mm_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_mm_title', text: '월간 급식 & 알레르기 알리미', fontSize: 20, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_mm_card',
    nodes: [],
    linkedNodes: {},
  },
  node_mm_allergy: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_allergy_tags', text: '알레르기 19종: 1.난류 2.우유 3.메밀 4.땅콩 5.대두 6.밀 7.고등어 8.게 9.새우 10.돼지고기 11.복숭아 12.토마토 13.아황산류 14.호두 15.닭고기 16.쇠고기 17.오징어 18.조개류 19.잣', fontSize: 12, bold: false, color: '#94A3B8', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_mm_card',
    nodes: [],
    linkedNodes: {},
  },
  node_mm_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_load_month_meal', label: '오늘·내일 급식 & 알레르기 확인', variant: 'primary' },
    displayName: 'ButtonNode',
    parent: 'node_mm_card',
    nodes: [],
    linkedNodes: {},
  },
  node_mm_result: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_mm_result', text: '버튼을 눌러 급식 식단과 알레르기 번호를 확인하세요.', fontSize: 14, bold: false, color: '#CBD5E1', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_mm_card',
    nodes: [],
    linkedNodes: {},
  },
});

const MONTHLY_MEAL_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '급식 알레르기 위젯', padding: 12, gap: 6, background: '#0F172A' },
    displayName: 'PageContainer',
    nodes: ['node_mm_wcard'],
    linkedNodes: {},
  },
  node_mm_wcard: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_mm_card', title: '오늘의 급식 · 알레르기', padding: 12, radius: 14 },
    displayName: 'CardBox',
    parent: 'ROOT',
    nodes: ['node_mm_wtext'],
    linkedNodes: {},
  },
  node_mm_wtext: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_mm_result', text: '식단 불러오는 중...', fontSize: 13, bold: false, color: '#E2E8F0', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_mm_wcard',
    nodes: [],
    linkedNodes: {},
  },
});

const MONTHLY_MEAL_TS = `// Boardest 스타일 월간 급식 & 법정 알레르기 19종 알리미 (Bo-dock Web 모듈 + 홈 위젯)
const ALLERGY_19: Record<number, string> = {
  1: '난류', 2: '우유', 3: '메밀', 4: '땅콩', 5: '대두', 6: '밀',
  7: '고등어', 8: '게', 9: '새우', 10: '돼지고기', 11: '복숭아', 12: '토마토',
  13: '아황산류', 14: '호두', 15: '닭고기', 16: '쇠고기', 17: '오징어', 18: '조개류', 19: '잣',
};

function formatYmd(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return \`\${y}\${m}\${day}\`;
}

function parseAllergySummary(dishes: string[]): string {
  const found = new Set<string>();
  for (const dish of dishes) {
    const matches = dish.match(/\\d+/g) || [];
    for (const numStr of matches) {
      const n = Number(numStr);
      if (ALLERGY_19[n]) found.add(\`\${n}.\${ALLERGY_19[n]}\`);
    }
  }
  return found.size > 0 ? Array.from(found).join(', ') : '표시된 알레르기 없음';
}

async function loadMealsWithAllergy(): Promise<void> {
  codock.ui.setText('txt_mm_result', 'NEIS 급식 정보를 불러오는 중...');
  try {
    const today = await codock.neis.getMeal(formatYmd(0));
    const dishes = today?.dishes ?? [];
    if (dishes.length === 0) {
      codock.ui.setText('txt_mm_result', '오늘 등록된 급식 정보가 없습니다.');
      return;
    }
    const allergyLine = parseAllergySummary(dishes);
    codock.ui.setText(
      'txt_mm_result',
      \`[오늘 급식]\\n\${dishes.join(' · ')}\\n\\n[포함 알레르기]\\n\${allergyLine}\`
    );
    codock.toast('급식 및 알레르기 19종 분석 완료', 'info');
  } catch (err) {
    codock.ui.setText('txt_mm_result', '조회 실패: ' + String(err));
  }
}

codock.ui.onClick('btn_load_month_meal', () => {
  void loadMealsWithAllergy();
});

void loadMealsWithAllergy();
`;

const CLASS_NOTICE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '교실 알림 & 급식 호출 보드', padding: 20, gap: 12, background: '#0F172A' },
    displayName: 'PageContainer',
    nodes: ['node_cn_card'],
    linkedNodes: {},
  },
  node_cn_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_class_notice', title: 'Boardest 교실 알림 · 급식 호출 보드', padding: 16, radius: 14 },
    displayName: 'CardBox',
    parent: 'ROOT',
    nodes: ['node_cn_title', 'node_cn_input', 'node_cn_btn_save', 'node_cn_btn_mealcall', 'node_cn_banner'],
    linkedNodes: {},
  },
  node_cn_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_cn_title', text: '학급 공지 & 급식 호출', fontSize: 20, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_cn_card',
    nodes: [],
    linkedNodes: {},
  },
  node_cn_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_notice_msg', placeholder: '교실 칠판에 띄울 공지나 알림을 입력하세요...', value: '' },
    displayName: 'InputNode',
    parent: 'node_cn_card',
    nodes: [],
    linkedNodes: {},
  },
  node_cn_btn_save: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_post_notice', label: '공지 게시 & 위젯 반영', variant: 'primary' },
    displayName: 'ButtonNode',
    parent: 'node_cn_card',
    nodes: [],
    linkedNodes: {},
  },
  node_cn_btn_mealcall: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_meal_call', label: '급식 이동 호출 알림 띄우기', variant: 'secondary' },
    displayName: 'ButtonNode',
    parent: 'node_cn_card',
    nodes: [],
    linkedNodes: {},
  },
  node_cn_banner: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_notice_banner', text: '현재 등록된 학급 공지가 없습니다.', fontSize: 15, bold: true, color: '#38BDF8', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_cn_card',
    nodes: [],
    linkedNodes: {},
  },
});

const CLASS_NOTICE_WIDGET_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '학급 공지 위젯', padding: 12, gap: 6, background: '#0F172A' },
    displayName: 'PageContainer',
    nodes: ['node_cn_wcard'],
    linkedNodes: {},
  },
  node_cn_wcard: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_notice_card', title: '우리 반 알림', padding: 12, radius: 14 },
    displayName: 'CardBox',
    parent: 'ROOT',
    nodes: ['node_cn_wtext'],
    linkedNodes: {},
  },
  node_cn_wtext: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_notice_banner', text: '등록된 공지가 없습니다.', fontSize: 14, bold: true, color: '#38BDF8', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_cn_wcard',
    nodes: [],
    linkedNodes: {},
  },
});

const CLASS_NOTICE_TS = `// Boardest 스타일 교실 알림 & 급식 호출 보드 (Bo-dock Web 모듈 + 홈 위젯)
const STORAGE_KEY = 'boardest_class_notice_v1';

async function restoreNotice(): Promise<void> {
  const saved = await codock.storage.get(STORAGE_KEY);
  if (saved) {
    codock.ui.setText('txt_notice_banner', String(saved));
  }
}

codock.ui.onClick('btn_post_notice', async () => {
  const msg = (codock.ui.getValue('input_notice_msg') || '').trim();
  if (!msg) {
    codock.toast('공지 내용을 입력해 주세요.', 'warn');
    return;
  }
  const stamped = \`[공지] \${msg}\`;
  await codock.storage.set(STORAGE_KEY, stamped);
  codock.ui.setText('txt_notice_banner', stamped);
  codock.toast('학급 공지가 게시되었습니다.', 'info');
});

codock.ui.onClick('btn_meal_call', async () => {
  const callText = '🍱 급식 시간입니다! 손을 씻고 질서 있게 이동해 주세요.';
  await codock.storage.set(STORAGE_KEY, callText);
  codock.ui.setText('txt_notice_banner', callText);
  codock.toast('급식 호출 알림을 발송했습니다!', 'info');
});

void restoreNotice();
`;

export const STARTER_TEMPLATES: Array<StarterTemplate & { icon: React.ReactNode }> = [
  {
    id: 'meal-notifier',
    name: '오늘의 급식 알리미',
    badge: 'Bo-dock 웹 · NEIS + 위젯',
    desc: 'codock.neis.getMeal로 오늘 급식을 조회하고 홈 위젯에 표시합니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    icon: <UtensilsCrossed size={20} color="#22D3EE" />,
    meta: {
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
  },
  {
    id: 'class-timer',
    name: '학급 타이머 위젯',
    badge: 'Bo-dock 플러터 · Dart + 위젯',
    desc: '5분 카운트다운 위젯과 Flutter/dart_eval 스타터 코드를 포함합니다.',
    kind: 'bodock-flutter',
    coding: 'typescript',
    icon: <Timer size={20} color="#3B82F6" />,
    meta: {
      description: '수업 집중 타이머와 홈 위젯을 제공하는 Bo-dock 플러터 모듈',
      category: 'classroom',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: CLASS_TIMER_UI_JSON,
    widgetUiJson: CLASS_TIMER_WIDGET_JSON,
    tsCode: CLASS_TIMER_TS,
    dartCode: CLASS_TIMER_DART,
  },
  {
    id: 'local-memo',
    name: '로컬 파일 메모장',
    badge: 'Electron 앱 · Node FS + dayjs',
    desc: 'codock.node.readFile/writeFile과 dayjs 패키지로 로컬 메모를 관리합니다.',
    kind: 'electron-app',
    coding: 'typescript',
    icon: <FileText size={20} color="#10B981" />,
    meta: {
      description: 'Node.js 파일 시스템과 dayjs를 사용하는 Electron 데스크톱 메모장',
      category: 'productivity',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: LOCAL_MEMO_UI_JSON,
    widgetUiJson: MEAL_NOTIFIER_WIDGET_JSON,
    tsCode: LOCAL_MEMO_TS,
    dartCode: '',
    npmDependencies: { dayjs: '^1.11.0' },
  },
  {
    id: 'monthly-meal-allergy',
    name: '월간 급식 · 알레르기 19종',
    badge: 'Bo-dock 프리셋 · NEIS + 위젯',
    desc: '법정 알레르기 19종 자동 분석과 홈 위젯 프리셋을 포함한 급식 알리미입니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    icon: <CalendarDays size={20} color="#F59E0B" />,
    meta: {
      description: 'NEIS 급식 식단과 법정 알레르기 19종을 자동 분석하는 Bo-dock 웹 모듈',
      category: 'classroom',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: MONTHLY_MEAL_UI_JSON,
    widgetUiJson: MONTHLY_MEAL_WIDGET_JSON,
    tsCode: MONTHLY_MEAL_TS,
    dartCode: '',
  },
  {
    id: 'class-notice-board',
    name: '교실 알림 · 급식 호출 보드',
    badge: 'Bo-dock 프리셋 · 공지 + 위젯',
    desc: '교실 칠판 공지 게시, 급식 이동 호출 알림, 홈 위젯 동기화를 지원합니다.',
    kind: 'bodock-web',
    coding: 'typescript',
    icon: <BellRing size={20} color="#EC4899" />,
    meta: {
      description: '학급 공지 게시와 급식 이동 호출 알림을 제공하는 Bo-dock 웹 모듈',
      category: 'classroom',
      widgetEnabled: true,
      defaultSpanX: 3,
      defaultSpanY: 2,
    },
    uiJson: CLASS_NOTICE_UI_JSON,
    widgetUiJson: CLASS_NOTICE_WIDGET_JSON,
    tsCode: CLASS_NOTICE_TS,
    dartCode: '',
  },
];

const TARGET_CARDS: Array<{
  kind: ProjectKind;
  title: string;
  badge: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    kind: 'electron-app',
    title: '그냥 앱 (독립 데스크톱 앱)',
    badge: 'Windows / macOS / Linux',
    desc: 'Electron 기반으로 윈도우 ZIP, 맥, 리눅스 실행 앱을 바로 만듭니다.',
    icon: <Monitor size={22} color="#10B981" />,
  },
  {
    kind: 'bodock-flutter',
    title: 'Bo-dock 플러터 모듈',
    badge: '*.flutter.BDM · tier: second',
    desc: 'Craft.js UI를 dart_eval / flutter_eval 네이티브 모듈로 변환합니다.',
    icon: <Layers size={22} color="#3B82F6" />,
  },
  {
    kind: 'bodock-web',
    title: 'Bo-dock 웹 모듈',
    badge: '*.web.BDM · tier: third',
    desc: 'Bo-dock WebView 호스트와 대시보드 위젯에서 바로 실행되는 웹 모듈입니다.',
    icon: <Globe size={22} color="#22D3EE" />,
  },
];

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onCreateProject,
  onSelectTemplate,
  onOpenFolder,
}) => {
  const [engine, setEngine] = useState<RuntimeEngine>('web');
  const [distribution, setDistribution] = useState<DistributionMode>('bodock-bdm');
  const [coding, setCoding] = useState<CodingPreference>('blocks');
  const [name, setName] = useState('새 학급 앱');

  const resolvedBranch = resolveProjectBranch(engine, distribution);
  const selectedKind = resolvedBranch.projectKind;

  const safeId =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'codock-app';

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateProject({
      name: name.trim() || '새 Codock 앱',
      id: safeId,
      kind: selectedKind,
      coding,
    });
  };

  return (
    <div
      style={{
        height: '100vh',
        width: '100vw',
        background:
          'radial-gradient(circle at 18% 12%, rgba(59,130,246,0.14), transparent 45%), radial-gradient(circle at 82% 85%, rgba(16,185,129,0.12), transparent 40%), #F1F5F9',
        color: '#0F172A',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        overflowY: 'auto',
      }}
    >
      <form
        onSubmit={handleStart}
        style={{
          width: '100%',
          maxWidth: 920,
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: 22,
          padding: 32,
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
          boxShadow: '0 24px 64px rgba(15,23,42,0.12)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="brand-badge" style={{ fontSize: 13, padding: '3px 9px' }}>
                CODOCK
              </span>
              <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>
                Codock Studio
              </h1>
            </div>
            <p style={{ color: 'var(--text-secondary)', marginTop: 6, fontSize: 13.5 }}>
              프로젝트 종류를 고르고 <strong>UI 설계 → 블록 또는 TypeScript 코딩 → 팝업 실행</strong>까지 한 번에 끝내세요.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <a
              className="btn"
              href="https://login.bodock.753210.xyz/?redirect=https://edit.codock.753210.xyz"
              style={{
                background: '#EFF6FF',
                color: '#1D4ED8',
                border: '1px solid #BFDBFE',
                textDecoration: 'none',
                fontWeight: 700,
              }}
            >
              ☁️ Google Drive 로그인
            </a>
            <button type="button" className="btn" onClick={onOpenFolder} style={{ background: '#F8FAFC', color: '#0F172A', border: '1px solid #CBD5E1' }}>
              <FolderOpen size={15} /> 기존 폴더 열기
            </button>
          </div>
        </div>

        {/* Quick Start 1-Click Templates */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            className="panel-heading"
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Sparkles size={14} color="#22D3EE" /> 빠른 시작 템플릿 (1-Click Templates)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {STARTER_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onSelectTemplate(tpl)}
                style={{
                  textAlign: 'left',
                  padding: 16,
                  borderRadius: 14,
                  background: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                  transition: 'all 0.15s',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  {tpl.icon}
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: '#080B12',
                      color: 'var(--cyan)',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tpl.badge}
                  </span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{tpl.name}</div>
                <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                  {tpl.desc}
                </div>
                <div
                  style={{
                    marginTop: 'auto',
                    paddingTop: 4,
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: '#60A5FA',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  바로 시작하기 <ArrowRight size={12} />
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Step 1: 2-Step Big Card Picker (Web vs Flutter -> Standalone App vs Bo-dock BDM) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel-heading">1단계. 무엇으로 만들까요? (엔진 선택)</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {[
              {
                id: 'web' as RuntimeEngine,
                title: '🌐 웹 (HTML / JS)',
                badge: 'HTML · CSS · TS/JS',
                desc: '브라우저·전자칠판에서 가장 빠르게 열리는 웹 UI로 만듭니다.',
              },
              {
                id: 'flutter' as RuntimeEngine,
                title: '📱 앱 (Flutter / Dart)',
                badge: 'Flutter · dart_eval',
                desc: '네이티브 성능과 부드러운 애니메이션의 Flutter 앱/모듈로 만듭니다.',
              },
            ].map((item) => {
              const active = engine === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setEngine(item.id)}
                  style={{
                    textAlign: 'left',
                    padding: 18,
                    borderRadius: 14,
                    background: active ? 'rgba(59,130,246,0.12)' : '#F8FAFC',
                    border: active ? '2px solid #2563EB' : '1px solid #CBD5E1',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    transition: 'all 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 16, fontWeight: 800, color: '#0F172A' }}>{item.title}</span>
                    <span style={{ fontSize: 10.5, padding: '2px 8px', borderRadius: 999, background: '#EFF6FF', color: '#1D4ED8', fontWeight: 700 }}>
                      {item.badge}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.45 }}>{item.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="panel-heading" style={{ marginTop: 4 }}>2단계. 어디에 배포할까요? (권한 분리)</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {[
              {
                id: 'standalone-app' as DistributionMode,
                title: '💻 독립 배포 앱',
                badge: '전체 권한 · standalone-full',
                desc: 'Windows/macOS/Linux 독립 실행 앱으로 배포하며 파일시스템·sysApi를 자유롭게 사용합니다.',
              },
              {
                id: 'bodock-bdm' as DistributionMode,
                title: '🧩 보독 모듈 (.BDM)',
                badge: engine === 'flutter' ? '*.flutter.BDM · 샌드박스' : '*.web.BDM · 샌드박스',
                desc: '보독 런처·홈 위젯·스토어에 안전하게 설치되는 샌드박스 모듈로 배포합니다.',
              },
            ].map((item) => {
              const active = distribution === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDistribution(item.id)}
                  style={{
                    textAlign: 'left',
                    padding: 18,
                    borderRadius: 14,
                    background: active ? 'rgba(16,185,129,0.12)' : '#F8FAFC',
                    border: active ? '2px solid #059669' : '1px solid #CBD5E1',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    transition: 'all 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 16, fontWeight: 800, color: '#0F172A' }}>{item.title}</span>
                    <span style={{ fontSize: 10.5, padding: '2px 8px', borderRadius: 999, background: '#ECFDF5', color: '#047857', fontWeight: 700 }}>
                      {item.badge}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.45 }}>{item.desc}</div>
                </button>
              );
            })}
          </div>

          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: '#FFFBEB',
              border: '1px solid #FCD34D',
              color: '#92400E',
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            ⚠️ <strong>분기 고정 안내:</strong> 프로젝트를 생성하면 선택한 엔진(<strong>{engine === 'web' ? '웹' : 'Flutter'}</strong>)과 배포 형식(<strong>{distribution === 'standalone-app' ? '독립 앱 · 전체 권한' : '보독 모듈 · 샌드박스'}</strong>)이 고정됩니다. 중도 변경 시 기존 코드가 손실될 수 있습니다.
          </div>
        </div>

        {/* Step 2: Name + Coding Mode */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div className="field-group">
            <span className="panel-heading">2. 프로젝트 이름</span>
            <input
              type="text"
              className="field-input"
              style={{
                padding: '10px 12px',
                fontSize: 14,
                marginTop: 4,
                background: '#F8FAFC',
                color: '#0F172A',
                border: '1px solid #CBD5E1',
                borderRadius: 10,
              }}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 학급 알림장"
            />
          </div>

          <div className="field-group">
            <span className="panel-heading">3. UI 설계 후 코딩 방식 (언제든 전환 가능)</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className={`btn ${coding === 'blocks' ? 'btn-primary' : ''}`}
                style={{ padding: '10px 12px' }}
                onClick={() => setCoding('blocks')}
              >
                <Blocks size={15} /> 블록 코딩 (SDK)
              </button>
              <button
                type="button"
                className={`btn ${coding === 'typescript' ? 'btn-primary' : ''}`}
                style={{ padding: '10px 12px' }}
                onClick={() => setCoding('typescript')}
              >
                <Code2 size={15} /> TypeScript 코딩
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ padding: '11px 22px', fontSize: 14, borderRadius: 10 }}
          >
            <Plus size={16} /> UI 설계 시작하기 <ArrowRight size={15} />
          </button>
        </div>
      </form>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Blocks,
  CalendarDays,
  ClipboardCheck,
  Clock,
  Cloud,
  Code2,
  Download,
  FileText,
  FolderOpen,
  Globe,
  Layers,
  LogOut,
  Monitor,
  Puzzle,
  RefreshCw,
  Rocket,
  Smartphone,
  Sparkles,
  Timer,
  Users,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import {
  resolveProjectBranch,
  type CodockProjectMeta,
  type CodingPreference,
  type DistributionMode,
  type PackagingMode,
  type PermissionScope,
  type ProjectKind,
  type RuntimeEngine,
} from '../types/project';
import type { DriveProjectFile, GoogleAuthSession } from '../utils/googleDriveSync';
import type { LocalProjectLibraryEntry } from '../../sdk/local-project-library';
import { getFlutterBdmAvailability } from '../../sdk/conversion-rules';
import { isElectronOnlyCode, normalizeProjectId } from '../../sdk/bdm-manifest';
import {
  CLASSROOM_EXTRA_PRESETS,
  MEAL_NOTIFIER_TS,
  MEAL_NOTIFIER_UI_JSON,
  MEAL_NOTIFIER_WIDGET_JSON,
  type StarterPresetDefinition,
} from '../../sdk/starter-templates';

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

export interface CreateProjectOptions {
  name: string;
  id: string;
  kind: ProjectKind;
  coding: CodingPreference;
  runtimeEngine: RuntimeEngine;
  distributionMode: DistributionMode;
  packagingMode: PackagingMode;
  permissionScope: PermissionScope;
  useNodeJs?: boolean;
}

export interface LocalDraftSummary {
  name: string;
  kindLabel: string;
  savedAt?: number | null;
}

interface HomeScreenProps {
  onCreateProject: (opts: CreateProjectOptions) => void;
  onSelectTemplate: (template: StarterTemplate) => void;
  onOpenFolder: () => void;
  localDraft?: LocalDraftSummary | null;
  onResumeDraft?: () => void;
  onDiscardDraft?: () => void;
  googleAuth: GoogleAuthSession | null;
  driveFiles: DriveProjectFile[];
  driveBusy: boolean;
  onGoogleLogin: () => void;
  onGoogleLogout: () => void;
  onRefreshDrive: () => void;
  onOpenDriveProject: (file: DriveProjectFile) => void;
  /** CDK-R70-02: saved local copies list + actions */
  localProjects?: LocalProjectLibraryEntry[];
  onOpenLocalProject?: (entry: LocalProjectLibraryEntry) => void;
  onDuplicateLocalProject?: (entry: LocalProjectLibraryEntry) => void;
  onDeleteLocalProject?: (entry: LocalProjectLibraryEntry) => void;
  onDuplicateCurrentProject?: () => void;
  /** CDK-R70-04: true inside the CLI tunnel shell iframe (no Drive login / onboarding) */
  tunnelMode?: boolean;
  /** CDK-R71-01: guidance/status banner for the PC workspace sync (tunnel embed only) */
  tunnelSyncNotice?: string | null;
}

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

  void _reset() {
    _timer?.cancel();
    setState(() {
      _timer = null;
      _remainingSec = 300;
    });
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
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            ElevatedButton(
              onPressed: _toggle,
              child: Text(_timer == null ? '시작' : '일시정지'),
            ),
            const SizedBox(width: 8),
            OutlinedButton(
              onPressed: _reset,
              child: const Text('초기화'),
            ),
          ],
        ),
      ],
    );
  }
}

Widget buildRoot() => const ClassTimerModule();
Widget buildWidget() => const ClassTimerModule();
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
    props: { compId: 'txt_file_status', text: '파일을 불러오거나 새 메모를 저장해 보세요.', fontSize: 13.5, bold: false, color: '#94A3B8', align: 'left' },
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
    const content = await codock.dual({
      feature: '로컬 파일 읽기',
      bdm: async () => (await codock.kv.get('memo_' + filePath)) ?? '',
      standalone: () => codock.node.readFile(filePath),
    });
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
    await codock.dual({
      feature: '로컬 파일 저장',
      bdm: () => codock.kv.set('memo_' + filePath, content),
      standalone: () => codock.node.writeFile(filePath, content),
    });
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
    props: { compId: 'widget_mm_result', text: '식단 불러오는 중...', fontSize: 13, bold: false, color: '#E2E8F0', align: 'left' },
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

function parseAllergySummary(dishes: string[], extraAllergies?: string[]): string {
  const found = new Set<string>();
  for (const item of extraAllergies ?? []) {
    const num = Number(String(item).replace(/[^\\d]/g, ''));
    if (ALLERGY_19[num]) found.add(\`\${num}.\${ALLERGY_19[num]}\`);
  }
  for (const dish of dishes) {
    const parenMatches = dish.match(/\\(([\\d.\\s,]+)\\)/g) || [];
    const trailingMatches = dish.match(/(?:^|\\s)(?:\\d+\\.){1,}\\d*/g) || [];
    for (const token of [...parenMatches, ...trailingMatches]) {
      const nums = token.match(/\\d+/g) || [];
      for (const numStr of nums) {
        const n = Number(numStr);
        if (ALLERGY_19[n]) found.add(\`\${n}.\${ALLERGY_19[n]}\`);
      }
    }
  }
  return found.size > 0 ? Array.from(found).join(', ') : '표시된 알레르기 없음';
}

async function loadMealsWithAllergy(): Promise<void> {
  codock.ui.setText('txt_mm_result', 'NEIS 급식 정보를 불러오는 중...');
  codock.ui.setText('widget_mm_result', '식단 불러오는 중...');
  try {
    const today = await codock.dual({
      feature: 'NEIS 급식·알레르기 조회',
      bdm: () => codock.neis.getMeal({ offsetDays: 0, ymd: formatYmd(0) }),
      standalone: () => {
        codock.showUnsupportedPopup('NEIS 급식·알레르기 조회');
        return { date: formatYmd(0), schoolName: '독립 실행 모드', dishes: [], allergies: [] };
      },
    });
    const dishes = today?.dishes ?? [];
    if (dishes.length === 0) {
      codock.ui.setText('txt_mm_result', '오늘 등록된 급식 정보가 없습니다.');
      codock.ui.setText('widget_mm_result', '오늘 등록된 급식이 없습니다.');
      return;
    }
    const allergyLine = parseAllergySummary(dishes, today?.allergies);
    const fullText = \`[오늘 급식]\\n\${dishes.join(' · ')}\\n\\n[포함 알레르기]\\n\${allergyLine}\`;
    codock.ui.setText('txt_mm_result', fullText);
    codock.ui.setText('widget_mm_result', \`\${dishes.slice(0, 3).join(' · ')}\\n알레르기: \${allergyLine}\`);
    codock.toast('급식 및 알레르기 19종 분석 완료', 'info');
  } catch (err) {
    codock.ui.setText('txt_mm_result', '조회 실패: ' + String(err));
    codock.ui.setText('widget_mm_result', '급식 조회 실패');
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
    props: { compId: 'input_notice_msg', placeholder: '교실 칠판에 띄울 공지나 알림을 입력하세요...', inputType: 'text', defaultValue: '' },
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
    props: { compId: 'widget_notice_banner', text: '등록된 공지가 없습니다.', fontSize: 14, bold: true, color: '#38BDF8', align: 'left' },
    displayName: 'CodockText',
    parent: 'node_cn_wcard',
    nodes: [],
    linkedNodes: {},
  },
});

const CLASS_NOTICE_TS = `// Boardest 스타일 교실 알림 & 급식 호출 보드 (Bo-dock Web 모듈 + 홈 위젯)
const STORAGE_KEY = 'boardest_class_notice_v1';

function renderNotice(text: string): void {
  codock.ui.setText('txt_notice_banner', text);
  codock.ui.setText('widget_notice_banner', text);
}

async function restoreNotice(): Promise<void> {
  try {
    const saved = await codock.storage.get(STORAGE_KEY);
    if (saved) {
      renderNotice(String(saved));
    }
  } catch {
    // ignore storage restore errors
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
  renderNotice(stamped);
  codock.toast('학급 공지가 게시되었습니다.', 'info');
});

codock.ui.onClick('btn_meal_call', async () => {
  const callText = '🍱 급식 시간입니다! 손을 씻고 질서 있게 이동해 주세요.';
  await codock.storage.set(STORAGE_KEY, callText);
  renderNotice(callText);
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
    icon: <UtensilsCrossed size={20} color="#0284C7" />,
    meta: {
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
      category: 'education',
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
      useNodeJs: true,
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: LOCAL_MEMO_UI_JSON,
    widgetUiJson: '',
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
      category: 'education',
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
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 3,
      defaultSpanY: 2,
    },
    uiJson: CLASS_NOTICE_UI_JSON,
    widgetUiJson: CLASS_NOTICE_WIDGET_JSON,
    tsCode: CLASS_NOTICE_TS,
    dartCode: '',
  },
  ...CLASSROOM_EXTRA_PRESETS.map((preset) => {
    const iconMap: Record<StarterPresetDefinition['iconKey'], React.ReactNode> = {
      users: <Users size={20} color="#8B5CF6" />,
      'clipboard-check': <ClipboardCheck size={20} color="#10B981" />,
      zap: <Zap size={20} color="#F97316" />,
      clock: <Clock size={20} color="#06B6D4" />,
    };
    return {
      id: preset.id,
      name: preset.name,
      badge: preset.badge,
      desc: preset.desc,
      kind: preset.kind,
      coding: preset.coding,
      icon: iconMap[preset.iconKey],
      meta: preset.meta,
      uiJson: preset.uiJson,
      widgetUiJson: preset.widgetUiJson,
      tsCode: preset.tsCode,
      dartCode: preset.dartCode,
    };
  }),
];

interface BranchCardSpec {
  id: string;
  runtimeEngine: RuntimeEngine;
  distributionMode: DistributionMode;
  packagingMode: PackagingMode;
  emoji: string;
  title: string;
  subtitle: string;
  badge: string;
  desc: string;
  cta: string;
  bg: string;
  border: string;
  badgeBg: string;
  badgeColor: string;
  iconBg: string;
  icon: React.ReactNode;
}

const BRANCH_CARDS: BranchCardSpec[] = [
  {
    id: 'web-app',
    runtimeEngine: 'web',
    distributionMode: 'standalone-app',
    packagingMode: 'app',
    emoji: '🌐',
    title: 'Web 독립 앱',
    subtitle: '웹 브라우저·배포용',
    badge: 'WEB · APP',
    desc: '인터넷 브라우저나 내 컴퓨터에서 바로 켜서 쓰는 나만의 웹 앱을 만들어요!',
    cta: 'Web 독립 앱 만들기',
    bg: 'linear-gradient(145deg, #EFF6FF 0%, #FFFFFF 100%)',
    border: '#93C5FD',
    badgeBg: '#DBEAFE',
    badgeColor: '#1D4ED8',
    iconBg: 'linear-gradient(135deg, #3B82F6, #2563EB)',
    icon: <Monitor size={26} color="#FFFFFF" />,
  },
  {
    id: 'web-bdm',
    runtimeEngine: 'web',
    distributionMode: 'bodock-bdm',
    packagingMode: 'bdm',
    emoji: '🧩',
    title: 'Web 보독 모듈 (.web.BDM)',
    subtitle: '서드파티 웹 BDM',
    badge: 'WEB · .web.BDM',
    desc: '보독 교실 화면과 홈 위젯에 쏙 끼워 쓰는 안전한 웹 블록을 만들어요!',
    cta: 'Web 보독 모듈 만들기',
    bg: 'linear-gradient(145deg, #ECFEFF 0%, #FFFFFF 100%)',
    border: '#67E8F9',
    badgeBg: '#CFFAFE',
    badgeColor: '#0E7490',
    iconBg: 'linear-gradient(135deg, #06B6D4, #0284C7)',
    icon: <Puzzle size={26} color="#FFFFFF" />,
  },
  {
    id: 'flutter-app',
    runtimeEngine: 'flutter',
    distributionMode: 'standalone-app',
    packagingMode: 'app',
    emoji: '📱',
    title: 'Flutter 독립 앱',
    subtitle: '데스크톱/모바일 앱 · 웹에선 Dart 소스 내보내기',
    badge: 'FLUTTER · APP',
    desc: '안드로이드·맥·윈도우용 Flutter 앱을 만들어요! 웹에선 Dart 소스(ZIP)로 내보내고, 데스크톱 앱에서 직접 빌드할 수 있어요.',
    cta: 'Flutter 독립 앱 만들기',
    bg: 'linear-gradient(145deg, #F5F3FF 0%, #FFFFFF 100%)',
    border: '#C4B5FD',
    badgeBg: '#EDE9FE',
    badgeColor: '#6D28D9',
    iconBg: 'linear-gradient(135deg, #8B5CF6, #6366F1)',
    icon: <Smartphone size={26} color="#FFFFFF" />,
  },
  {
    id: 'flutter-bdm',
    runtimeEngine: 'flutter',
    distributionMode: 'bodock-bdm',
    packagingMode: 'bdm',
    emoji: '🚀',
    title: 'Flutter 보독 모듈 (.flutter.BDM)',
    subtitle: '세컨드/퍼스트 BDM',
    badge: 'FLUTTER · .flutter.BDM',
    desc: '보독 안에서 번개처럼 빠르게 움직이는 네이티브 보독 모듈을 만들어요!',
    cta: 'Flutter 보독 모듈 만들기',
    bg: 'linear-gradient(145deg, #ECFDF5 0%, #FFFFFF 100%)',
    border: '#6EE7B7',
    badgeBg: '#D1FAE5',
    badgeColor: '#047857',
    iconBg: 'linear-gradient(135deg, #10B981, #059669)',
    icon: <Rocket size={26} color="#FFFFFF" />,
  },
];

export function sanitizeHomeProjectId(rawName: string): string {
  return normalizeProjectId(rawName, { fallback: 'class-app' });
}

function formatSafeKoDateTime(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleString('ko-KR');
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onCreateProject,
  onSelectTemplate,
  onOpenFolder,
  localDraft,
  onResumeDraft,
  onDiscardDraft,
  googleAuth,
  driveFiles,
  driveBusy,
  onGoogleLogin,
  onGoogleLogout,
  onRefreshDrive,
  onOpenDriveProject,
  localProjects,
  onOpenLocalProject,
  onDuplicateLocalProject,
  onDeleteLocalProject,
  onDuplicateCurrentProject,
  tunnelMode = false,
  tunnelSyncNotice = null,
}) => {
  const [coding, setCoding] = useState<CodingPreference>('blocks');
  const [name, setName] = useState('새 학급 앱');
  const [useNodeJs, setUseNodeJs] = useState(false);
  const isElectronEnv = typeof window !== 'undefined' && Boolean(window.codockElectron);
  const [evcCompilerConfigured, setEvcCompilerConfigured] = useState<boolean>(false);
  const [evcCompilerReason, setEvcCompilerReason] = useState<string | undefined>(undefined);

  useEffect(() => {
    const getCaps = window.codockElectron?.export?.getCapabilities;
    if (!getCaps) return;
    let active = true;
    void getCaps()
      .then((caps) => {
        if (active) {
          setEvcCompilerConfigured(Boolean(caps?.evcCompilerConfigured));
          setEvcCompilerReason(caps?.evcCompilerReason);
        }
      })
      .catch(() => {
        if (active) {
          setEvcCompilerConfigured(false);
          setEvcCompilerReason(undefined);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const flutterBdmAvailability = useMemo(
    () =>
      getFlutterBdmAvailability({
        projectKind: 'bodock-flutter',
        isElectronEnv,
        evcCompilerConfigured,
        evcCompilerReason,
      }),
    [evcCompilerConfigured, evcCompilerReason, isElectronEnv],
  );

  const safeId = useMemo(() => sanitizeHomeProjectId(name), [name]);

  const electronOnlyTemplateIds = useMemo(
    () =>
      new Set(
        STARTER_TEMPLATES.filter(
          (tpl) => tpl.kind === 'electron-app' || Boolean(tpl.meta.useNodeJs) || isElectronOnlyCode(tpl.tsCode),
        ).map((tpl) => tpl.id),
      ),
    [],
  );

  const handleBranchPick = (card: BranchCardSpec) => {
    if (card.id === 'flutter-bdm' && !flutterBdmAvailability.available) {
      return;
    }
    if (card.id === 'web-bdm' && useNodeJs) {
      return;
    }
    const effectiveNodeJs = card.runtimeEngine === 'web' && useNodeJs;
    const resolved = resolveProjectBranch(card.runtimeEngine, card.distributionMode, effectiveNodeJs);
    onCreateProject({
      name: name.trim() || card.title,
      id: safeId,
      kind: resolved.projectKind,
      coding,
      runtimeEngine: resolved.runtimeEngine,
      distributionMode: resolved.distributionMode,
      packagingMode: resolved.packagingMode,
      permissionScope: resolved.permissionScope,
      useNodeJs: resolved.useNodeJs,
    });
  };

  return (
    <div
      className="home-screen-shell"
      style={{
        flex: 1,
        minHeight: 0,
        width: '100%',
        background:
          'radial-gradient(circle at 10% 0%, rgba(59,130,246,0.14), transparent 38%), radial-gradient(circle at 92% 10%, rgba(16,185,129,0.11), transparent 34%), #F3F6FB',
        color: '#0F172A',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '28px 20px',
        overflowY: 'auto',
      }}
    >
      <div
        className="home-card home-card--redesign"
        style={{
          width: '100%',
          maxWidth: 1180,
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: 26,
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
          boxShadow: '0 22px 60px rgba(15, 23, 42, 0.08)',
        }}
      >
        {/* Brand and account actions stay visible without crowding the main launch area. */}
        <div className="home-topbar">
          <div className="home-brand-lockup">
            <span className="brand-badge home-brand-badge">CODOCK</span>
            <span className="home-brand-caption">STUDIO <span aria-hidden="true">/</span> VISUAL APP BUILDER</span>
          </div>
          <div className="home-account-actions">
            {googleAuth ? (
              <>
                <span className="drive-status-pill synced" title={googleAuth.email}>
                  <Cloud size={14} /> {googleAuth.email}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={driveBusy}
                  aria-busy={driveBusy}
                  onClick={onRefreshDrive}
                  title="Google Drive 프로젝트 새로고침"
                  aria-label="Google Drive 프로젝트 새로고침"
                >
                  <RefreshCw size={13} aria-hidden="true" /> {driveBusy ? '동기화 중...' : 'Drive 새로고침'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onGoogleLogout}
                  title="Google 계정 로그아웃"
                  aria-label="Google 계정 로그아웃"
                >
                  <LogOut size={13} /> 로그아웃
                </button>
              </>
            ) : tunnelMode ? (
              <span
                data-testid="codock-tunnel-mode-badge"
                className="drive-status-pill synced"
                title="내 PC 터널 세션 · 로그인 없이 이 브라우저에 자동 저장됩니다"
              >
                <Globe size={14} aria-hidden="true" /> 내 PC 터널 · 로그인 불필요
              </span>
            ) : (
              <button
                type="button"
                className="btn"
                disabled={driveBusy}
                aria-busy={driveBusy}
                onClick={onGoogleLogin}
                title="Google Drive 로그인"
                aria-label="Google Drive 로그인"
                style={{
                  background: '#EFF6FF',
                  color: '#1D4ED8',
                  border: '1px solid #BFDBFE',
                  fontWeight: 800,
                }}
              >
                <Cloud size={15} /> Google Drive 로그인
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={onOpenFolder}
              title="기존 로컬 프로젝트 폴더 열기"
              aria-label="기존 폴더 열기"
              style={{ background: '#F8FAFC', color: '#0F172A', border: '1px solid #CBD5E1' }}
            >
              <FolderOpen size={15} /> 기존 폴더 열기
            </button>
          </div>
        </div>

        <section className="home-hero" aria-labelledby="codock-home-hero-title">
          <div className="home-hero-copy">
            <div className="home-hero-kicker"><Sparkles size={14} aria-hidden="true" /> 아이디어를 작동하는 앱으로</div>
            <h1 id="codock-home-hero-title" className="home-hero-title">무엇을 만들어 볼까요?</h1>
            <p className="home-hero-description">
              아래 4개 시작 카드에서 고르면 <strong>화면 꾸미기 → 블록/코드 → 실행</strong>까지 한 흐름으로 이어집니다.
            </p>
            <div className="home-hero-flow" aria-hidden="true">
              <span><b>01</b> 화면 설계</span>
              <ArrowRight size={14} />
              <span><b>02</b> 로직 연결</span>
              <ArrowRight size={14} />
              <span><b>03</b> 실행 · 내보내기</span>
            </div>
          </div>

          <div className="home-hero-preview" data-testid="codock-home-hero-preview" aria-hidden="true">
            <div className="home-preview-toolbar">
              <span className="home-preview-dots"><i /><i /><i /></span>
              <span className="home-preview-file"><Blocks size={12} /> my-first-app</span>
              <span className="home-preview-live"><span /> LIVE</span>
            </div>
            <div className="home-preview-workspace">
              <div className="home-preview-rail"><span className="is-active"><Blocks size={15} /></span><span><Layers size={15} /></span><span><Code2 size={15} /></span></div>
              <div className="home-preview-canvas">
                <div className="home-preview-phone">
                  <span className="home-preview-phone-notch" />
                  <span className="home-preview-label">MY FIRST APP</span>
                  <span className="home-preview-title">반가워요!</span>
                  <span className="home-preview-line" />
                  <span className="home-preview-line home-preview-line--short" />
                  <span className="home-preview-button">시작하기</span>
                </div>
                <div className="home-preview-code">
                  <span className="home-preview-code-tag"><Code2 size={11} /> ACTION</span>
                  <code><b>onClick</b>(<em>"btn_start"</em>)</code>
                  <code>&nbsp;&nbsp;→ <strong>toast</strong>(<em>"시작!"</em>)</code>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* CDK-R71-01: tunnel embed status / guidance banner (PC workspace sync) */}
        {tunnelMode && tunnelSyncNotice && (
          <div
            role="status"
            data-testid="codock-tunnel-sync-banner"
            style={{
              margin: '0 0 14px',
              padding: '12px 16px',
              borderRadius: 14,
              background: '#EFF6FF',
              border: '1px solid #BFDBFE',
              color: '#1E3A8A',
              fontSize: 13.5,
              fontWeight: 700,
              lineHeight: 1.55,
            }}
          >
            <Globe size={15} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />
            {tunnelSyncNotice}
          </div>
        )}

        {/* Restorable Local Browser Draft Resume Card (CDX-1 follow-up) */}
        {localDraft && onResumeDraft && (
          <div
            className="home-draft-card"
            data-testid="codock-local-draft-card"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 14,
              padding: '16px 20px',
              borderRadius: 18,
              background: 'linear-gradient(135deg, #EFF6FF 0%, #F0FDF4 100%)',
              border: '2px solid #3B82F6',
              boxShadow: '0 8px 24px rgba(59, 130, 246, 0.12)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 800,
                    padding: '3px 9px',
                    borderRadius: 999,
                    background: '#DBEAFE',
                    color: '#1D4ED8',
                  }}
                >
                  로컬 드래프트 복원 가능
                </span>
                <span style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                  {localDraft.kindLabel}
                  {(() => {
                    const formatted = formatSafeKoDateTime(localDraft.savedAt);
                    if (!formatted || typeof localDraft.savedAt !== 'number' || !Number.isFinite(localDraft.savedAt)) {
                      return ' · 이 브라우저에 자동 저장됨';
                    }
                    const ageMs = Date.now() - localDraft.savedAt;
                    return ageMs >= 0 && ageMs < 60_000
                      ? ' · 방금 자동 저장됨'
                      : ` · ${formatted} 저장됨`;
                  })()}
                </span>
              </div>
              <div style={{ fontSize: 17, fontWeight: 900, color: '#0F172A' }}>
                이어서 작업하기 — {localDraft.name || '새 프로젝트'}
              </div>
              <div style={{ fontSize: 12.5, color: '#475569' }}>
                새로고침 전 작업하던 초안이 안전하게 보관되어 있습니다. 클릭하면 에디터에서 바로 이어서 편집합니다.
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                data-testid="codock-resume-draft-btn"
                className="btn btn-primary"
                style={{ padding: '10px 16px', fontWeight: 800 }}
                onClick={onResumeDraft}
                aria-label={`이어서 작업하기 — ${localDraft.name || '새 프로젝트'}`}
              >
                이어서 작업하기 — {localDraft.name || '새 프로젝트'} <ArrowRight size={14} />
              </button>
              {onDiscardDraft && (
                <button
                  type="button"
                  data-testid="codock-discard-draft-btn"
                  className="btn"
                  aria-label="저장된 작업 지우고 새로 시작"
                  style={{
                    padding: '10px 14px',
                    background: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1',
                    fontWeight: 700,
                  }}
                  onClick={onDiscardDraft}
                >
                  새로 시작
                </button>
              )}
            </div>
          </div>
        )}

        {/* CDK-R70-02: Local project copies ("내 프로젝트 (로컬 사본)") */}
        {(onDuplicateCurrentProject || (localProjects && localProjects.length > 0)) && (
          <div
            className="home-data-panel home-local-projects"
            data-testid="codock-local-projects-section"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: 16,
              borderRadius: 18,
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
            }}
          >
            <div className="panel-heading" style={{ color: '#334155' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Layers size={14} aria-hidden="true" /> 내 프로젝트 (로컬 사본)
              </span>
              <span>{localProjects ? localProjects.length : 0}개</span>
            </div>
            <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.55 }}>
              스튜디오 상단 「사본」 버튼으로 현재 프로젝트를 다른 이름·ID 의 사본으로 이 브라우저에 보관합니다. 사본을 열면 작업 드래프트와 별도로 이어서 편집할 수 있습니다.
            </div>
            {localProjects && localProjects.length > 0 ? (
              <div className="home-card-grid-3" style={{ gap: 10 }}>
                {localProjects.map((entry) => (
                  <div
                    key={entry.slotId}
                    data-testid={`codock-local-project-card-${entry.slotId}`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      background: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: 14,
                      padding: '12px 12px',
                    }}
                  >
                    <div style={{ fontSize: 13.5, fontWeight: 800, color: '#0F172A', wordBreak: 'break-word' }}>
                      {entry.name}
                    </div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>
                      {formatSafeKoDateTime(entry.savedAt) ?? '이 브라우저에 보관됨'}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 'auto' }}>
                      {onOpenLocalProject && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          data-testid={`codock-local-project-open-${entry.slotId}`}
                          onClick={() => onOpenLocalProject(entry)}
                          aria-label={`사본 열기: ${entry.name}`}
                        >
                          열기
                        </button>
                      )}
                      {onDuplicateLocalProject && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid={`codock-local-project-duplicate-${entry.slotId}`}
                          onClick={() => onDuplicateLocalProject(entry)}
                          aria-label={`사본 다시 복사: ${entry.name}`}
                        >
                          복사
                        </button>
                      )}
                      {onDeleteLocalProject && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid={`codock-local-project-delete-${entry.slotId}`}
                          onClick={() => onDeleteLocalProject(entry)}
                          aria-label={`사본 삭제: ${entry.name}`}
                        >
                          삭제
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: '#64748B' }}>
                아직 저장된 사본이 없습니다. 스튜디오에서 「사본」 버튼을 누르면 여기에 표시됩니다.
              </div>
            )}
          </div>
        )}

        {/* Project Name + Coding Preference Bar */}
        <div
          className="home-meta-grid"
          style={{
            gap: 14,
            padding: 16,
            borderRadius: 18,
            background: '#F8FAFC',
            border: '1px solid #E2E8F0',
          }}
        >
          <div className="field-group">
            <label htmlFor="codock-project-name" className="panel-heading">✏️ 프로젝트 이름</label>
            <input
              id="codock-project-name"
              name="projectName"
              type="text"
              className="field-input"
              style={{
                padding: '9px 12px',
                fontSize: 14,
                fontWeight: 700,
                marginTop: 4,
                background: '#FFFFFF',
                color: '#0F172A',
                border: '1px solid #CBD5E1',
                borderRadius: 11,
              }}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 우리 반 알림장"
            />
          </div>

          <div className="field-group">
            <span className="panel-heading">🎮 코딩 방법 (AI 없이도 독립 동작 · 언제든 전환 가능)</span>
            <div className="home-coding-mode-grid" role="group" aria-label="코딩 방법 선택">
              <button
                type="button"
                className={`btn home-coding-mode-btn ${coding === 'blocks' ? 'btn-primary' : ''}`}
                onClick={() => setCoding('blocks')}
                aria-pressed={coding === 'blocks'}
                title="AI 없이 블록 코딩만으로 시작"
                aria-label="블록 코딩 방식으로 시작"
                data-testid="codock-home-coding-blocks"
              >
                <Blocks size={15} aria-hidden="true" />
                <span className="home-coding-mode-label">블록 코딩</span>
              </button>
              <button
                type="button"
                className={`btn home-coding-mode-btn ${coding === 'typescript' ? 'btn-primary' : ''}`}
                onClick={() => setCoding('typescript')}
                aria-pressed={coding === 'typescript'}
                title="AI 없이 직접 타이핑 코드만으로 시작"
                aria-label="TypeScript 코드 방식으로 시작"
                data-testid="codock-home-coding-typescript"
              >
                <Code2 size={15} aria-hidden="true" />
                <span className="home-coding-mode-label">직접 코드</span>
              </button>
              <button
                type="button"
                className={`btn home-coding-mode-btn ${coding === 'ai' ? 'btn-primary' : ''}`}
                onClick={() => setCoding('ai')}
                aria-pressed={coding === 'ai'}
                title="AI 바이브 코딩 패널과 함께 시작 (선택)"
                aria-label="AI 바이브 코딩 방식으로 시작"
                data-testid="codock-home-coding-ai"
              >
                <Sparkles size={15} aria-hidden="true" />
                <span className="home-coding-mode-label">바이브 코딩(AI)</span>
              </button>
            </div>
          </div>

          <div
            className="field-group"
            style={{
              gridColumn: '1 / -1',
              padding: '10px 12px',
              borderRadius: 10,
              background: useNodeJs ? '#EEF2FF' : '#F8FAFC',
              border: `1px solid ${useNodeJs ? '#818CF8' : '#E2E8F0'}`,
            }}
          >
            <label
              htmlFor="codock-home-nodejs-toggle"
              style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#0F172A' }}
            >
              <input
                id="codock-home-nodejs-toggle"
                type="checkbox"
                data-testid="codock-home-nodejs-toggle"
                checked={useNodeJs}
                onChange={(e) => setUseNodeJs(e.target.checked)}
              />
              <span>JS/TS: Node.js 사용 (Electron 전용)</span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: useNodeJs ? '#4F46E5' : '#E2E8F0',
                  color: useNodeJs ? '#FFFFFF' : '#475569',
                }}
              >
                {useNodeJs ? 'Electron 전용' : '웹 · 모듈 · Electron 모두 가능'}
              </span>
            </label>
            <div
              data-testid="codock-home-nodejs-hint"
              style={{ fontSize: 11.5, color: '#475569', marginTop: 4, lineHeight: 1.45 }}
            >
              {useNodeJs
                ? 'Node.js API 사용이 켜져 있어 Electron 독립 앱 전용으로 생성됩니다. 웹/모듈(.web.BDM) 타깃은 비활성화됩니다. (Flutter는 코드 생성이 동일하며 내보내기 단계에서 모듈 vs 앱 빌드를 선택합니다.)'
                : 'OFF 상태에서는 웹 배포 · 보독 모듈(.web.BDM) · Electron 독립 앱으로 모두 내보낼 수 있습니다. (Flutter는 내보내기 단계에서 모듈(.BDM/소스) vs 앱 빌드로 분기합니다.)'}
            </div>
          </div>
        </div>

        {/* 2x2 Playful Branching Cards (Web/Flutter x App/BDM) */}
        <div className="home-section home-create-section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="panel-heading home-section-heading" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Globe size={14} color="#2563EB" /> 1-클릭 시작 · Web / Flutter × 독립 앱 / 보독 모듈 (2×2)
          </div>

          <div className="home-branch-grid" style={{ gap: 14 }}>
            {BRANCH_CARDS.map((card) => {
              const isFlutterBdmUnavailable = card.id === 'flutter-bdm' && !flutterBdmAvailability.available;
              const isNodeJsWebBdmDisabled = card.id === 'web-bdm' && useNodeJs;
              const isFlutterBdmDisabled = isFlutterBdmUnavailable || isNodeJsWebBdmDisabled;
              const disabledReason = isFlutterBdmUnavailable
                ? flutterBdmAvailability.reason
                : isNodeJsWebBdmDisabled
                  ? 'Node.js 사용(Electron 전용)이 켜져 있어 보독 웹 모듈(.web.BDM)은 비활성화됩니다.'
                  : undefined;
              return (
                <button
                  key={card.id}
                  type="button"
                  data-testid={`codock-home-branch-${card.id}`}
                  className="home-branch-card"
                  disabled={isFlutterBdmDisabled}
                  aria-disabled={isFlutterBdmDisabled}
                  aria-label={isFlutterBdmDisabled ? (isNodeJsWebBdmDisabled ? `${card.title} (Node.js Electron 전용으로 비활성화됨)` : `${card.title} (준비 중)`) : `${card.title} 시작하기`}
                  aria-describedby={disabledReason ? `codock-home-branch-${card.id}-notice` : undefined}
                  title={disabledReason}
                  onClick={() => handleBranchPick(card)}
                  style={{
                    background: isFlutterBdmDisabled ? '#F8FAFC' : card.bg,
                    border: `2px solid ${isFlutterBdmDisabled ? '#CBD5E1' : card.border}`,
                    opacity: isFlutterBdmDisabled ? 0.72 : 1,
                    cursor: isFlutterBdmDisabled ? 'not-allowed' : 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div
                      style={{
                        width: 50,
                        height: 50,
                        borderRadius: 16,
                        background: isFlutterBdmDisabled ? '#94A3B8' : card.iconBg,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 8px 18px rgba(15, 23, 42, 0.14)',
                        flexShrink: 0,
                      }}
                    >
                      {card.icon}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {isFlutterBdmUnavailable && flutterBdmAvailability.badgeLabel && (
                        <span
                          data-testid="codock-home-branch-flutter-bdm-badge"
                          style={{
                            fontSize: 11,
                            padding: '4px 9px',
                            borderRadius: 999,
                            background: 'rgba(245, 158, 11, 0.16)',
                            color: '#B45309',
                            border: '1px solid rgba(245, 158, 11, 0.45)',
                            fontWeight: 800,
                          }}
                        >
                          {flutterBdmAvailability.badgeLabel}
                        </span>
                      )}
                      <span
                        style={{
                          fontSize: 11,
                          padding: '4px 10px',
                          borderRadius: 999,
                          background: isFlutterBdmDisabled ? '#E2E8F0' : card.badgeBg,
                          color: isFlutterBdmDisabled ? '#475569' : card.badgeColor,
                          fontWeight: 800,
                          letterSpacing: '0.02em',
                        }}
                      >
                        {card.badge}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 18, fontWeight: 900, color: '#0F172A', lineHeight: 1.25 }}>
                      {card.emoji} {card.title}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: isFlutterBdmDisabled ? '#64748B' : card.badgeColor,
                        marginTop: 3,
                      }}
                    >
                      {card.subtitle}
                    </div>
                  </div>

                  <div style={{ fontSize: 13, color: '#334155', lineHeight: 1.5 }}>
                    {card.desc}
                  </div>

                  {card.id === 'flutter-app' && !isElectronEnv && (
                    <div
                      data-testid="codock-home-branch-flutter-app-web-hint"
                      style={{
                        fontSize: 11.5,
                        color: '#5B21B6',
                        background: 'rgba(237, 233, 254, 0.7)',
                        border: '1px solid rgba(167, 139, 250, 0.45)',
                        borderRadius: 10,
                        padding: '6px 9px',
                        lineHeight: 1.45,
                        fontWeight: 600,
                        textAlign: 'left',
                      }}
                    >
                      ℹ 웹에선 Dart 소스 내보내기 · 데스크톱에서 빌드
                    </div>
                  )}

                  {disabledReason && card.id === 'flutter-bdm' && (
                    <div
                      id="codock-home-branch-flutter-bdm-notice"
                      data-testid="codock-home-branch-flutter-bdm-notice"
                      style={{
                        fontSize: 11.5,
                        color: '#B45309',
                        background: 'rgba(254, 243, 199, 0.7)',
                        border: '1px solid rgba(245, 158, 11, 0.35)',
                        borderRadius: 10,
                        padding: '6px 9px',
                        lineHeight: 1.45,
                        fontWeight: 600,
                        textAlign: 'left',
                      }}
                    >
                      ℹ {disabledReason}
                    </div>
                  )}
                  {disabledReason && card.id !== 'flutter-bdm' && (
                    <div
                      id={`codock-home-branch-${card.id}-notice`}
                      data-testid={`codock-home-branch-${card.id}-notice`}
                      style={{
                        fontSize: 11.5,
                        color: '#B45309',
                        background: 'rgba(254, 243, 199, 0.7)',
                        border: '1px solid rgba(245, 158, 11, 0.35)',
                        borderRadius: 10,
                        padding: '6px 9px',
                        lineHeight: 1.45,
                        fontWeight: 600,
                        textAlign: 'left',
                      }}
                    >
                      ℹ {disabledReason}
                    </div>
                  )}

                  <div
                    style={{
                      marginTop: 'auto',
                      paddingTop: 6,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 13,
                      fontWeight: 800,
                      color: isFlutterBdmDisabled ? '#94A3B8' : card.badgeColor,
                    }}
                  >
                    {isNodeJsWebBdmDisabled ? 'Electron 전용 (비활성)' : isFlutterBdmDisabled ? (!isElectronEnv ? '데스크톱 앱 전용 (.flutter.BDM)' : '준비 중 (컴파일러 미설정)') : card.cta}
                    {!isFlutterBdmDisabled && <ArrowRight size={14} />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Saved Google Drive appDataFolder Projects (visible when signed in) */}
        {googleAuth && !tunnelMode && (
          <div
            className="home-data-panel home-drive-panel"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: 16,
              borderRadius: 18,
              background: '#F0F9FF',
              border: '1px solid #BAE6FD',
            }}
          >
            <div className="panel-heading" style={{ color: '#0369A1' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Cloud size={14} /> Google Drive 저장 프로젝트 (appDataFolder · .codock.json)
              </span>
              <span>{driveFiles.length}개</span>
            </div>
            {driveFiles.length === 0 ? (
              <div style={{ fontSize: 12.5, color: '#475569' }}>
                아직 Google Drive에 저장된 <code>.codock.json</code> 프로젝트가 없습니다. 스튜디오에서 저장하면 여기에 자동으로 나타납니다.
              </div>
            ) : (
              <div className="home-card-grid-3" style={{ gap: 10 }}>
                {driveFiles.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    className="home-template-card"
                    disabled={driveBusy}
                    aria-busy={driveBusy}
                    style={{
                      background: '#FFFFFF',
                      borderColor: '#BAE6FD',
                      opacity: driveBusy ? 0.65 : 1,
                      cursor: driveBusy ? 'wait' : 'pointer',
                    }}
                    onClick={() => onOpenDriveProject(file)}
                    aria-label={`Drive 프로젝트 열기: ${file.name.replace(/\.codock\.json$/i, '')}`}
                  >
                    <div style={{ fontSize: 13.5, fontWeight: 800, color: '#0F172A' }}>
                      ☁️ {file.name.replace(/\.codock\.json$/i, '')}
                    </div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>
                      {formatSafeKoDateTime(file.modifiedTime) ?? file.name}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Quick Start 1-Click Templates */}
        <div className="home-section home-template-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="panel-heading home-section-heading" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={14} color="#0284C7" /> 바로 열어보는 인기 템플릿 (1-Click Templates)
          </div>
          <div className="home-card-grid-3" style={{ gap: 12 }}>
            {STARTER_TEMPLATES.map((tpl) => {
              const isElectronOnly = electronOnlyTemplateIds.has(tpl.id);
              const showWebOnlyWarning = isElectronOnly && !isElectronEnv;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`codock-home-template-${tpl.id}`}
                  className={`home-template-card${showWebOnlyWarning ? ' home-template-card--electron-only' : ''}`}
                  onClick={() => onSelectTemplate(tpl)}
                  aria-label={`템플릿으로 시작: ${tpl.name}`}
                  aria-describedby={showWebOnlyWarning ? `codock-home-template-${tpl.id}-web-notice` : undefined}
                  title={isElectronOnly ? `${tpl.name} (Electron 데스크톱 전용)` : undefined}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    {tpl.icon}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {isElectronOnly && (
                        <span
                          data-testid={`codock-home-template-${tpl.id}-electron-badge`}
                          className="home-template-badge home-template-badge--electron-only"
                        >
                          Electron 데스크톱 전용
                        </span>
                      )}
                      <span className="home-template-badge">
                        {tpl.badge}
                      </span>
                    </div>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{tpl.name}</div>
                  <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                    {tpl.desc}
                  </div>
                  {showWebOnlyWarning && (
                    <div
                      id={`codock-home-template-${tpl.id}-web-notice`}
                      data-testid={`codock-home-template-${tpl.id}-web-notice`}
                      className="home-template-notice"
                    >
                      웹(.web.BDM) 변환·배포 불가 — Codock Electron 데스크톱 앱에서 실행·빌드하세요.
                    </div>
                  )}
                  <div
                    style={{
                      marginTop: 'auto',
                      paddingTop: 4,
                      fontSize: 12,
                      fontWeight: 700,
                      color: showWebOnlyWarning ? '#B45309' : '#2563EB',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    {showWebOnlyWarning ? '코드 미리보기 (데스크톱 전용)' : '바로 시작하기'} <ArrowRight size={12} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* CDK-R45-16: Codock Desktop Download & Web Editor Section */}
        <section
          className="home-download-section"
          data-testid="codock-home-download-section"
          aria-label="Codock 데스크톱 다운로드 및 웹 에디터"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            padding: 18,
            borderRadius: 18,
            background: 'linear-gradient(145deg, #F8FAFC 0%, #EFF6FF 100%)',
            border: '1px solid #CBD5E1',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div className="panel-heading" style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#0F172A' }}>
              <Download size={15} color="#2563EB" /> Codock 다운로드 &amp; 바로가기
            </div>
            <span style={{ fontSize: 11.5, color: '#475569', fontWeight: 600 }}>
              데스크톱 앱에서 .flutter.BDM · Electron 로컬 빌드 지원
            </span>
          </div>
          <div className="home-card-grid-3" style={{ gap: 12 }}>
            <a
              href="https://github.com/hiJiwho/Codock/releases/latest"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="codock-download-windows"
              className="home-template-card"
              style={{
                textDecoration: 'none',
                background: '#FFFFFF',
                borderColor: '#BFDBFE',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Monitor size={20} color="#2563EB" />
                <span className="home-template-badge" style={{ background: '#DBEAFE', color: '#1D4ED8' }}>
                  Windows · .exe
                </span>
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>Windows 데스크톱 앱</div>
              <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                GitHub Releases 최신 버전(.exe 설치 파일)을 내려받아 오프라인·네이티브 빌드를 사용하세요.
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 4, fontSize: 12, fontWeight: 700, color: '#2563EB', display: 'flex', alignItems: 'center', gap: 4 }}>
                Windows .exe 다운로드 <ArrowRight size={12} />
              </div>
            </a>

            <a
              href="https://github.com/hiJiwho/Codock/releases/latest"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="codock-download-linux"
              className="home-template-card"
              style={{
                textDecoration: 'none',
                background: '#FFFFFF',
                borderColor: '#A7F3D0',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Layers size={20} color="#059669" />
                <span className="home-template-badge" style={{ background: '#D1FAE5', color: '#047857' }}>
                  Linux · .AppImage / .tar.gz
                </span>
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>Linux 데스크톱 앱</div>
              <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                범용 리눅스(.AppImage) 및 압축 배포본(.tar.gz) 최신 릴리스를 GitHub Releases에서 받으세요.
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 4, fontSize: 12, fontWeight: 700, color: '#047857', display: 'flex', alignItems: 'center', gap: 4 }}>
                Linux .AppImage / .tar.gz 다운로드 <ArrowRight size={12} />
              </div>
            </a>

            <a
              href="https://edit.codock.753210.xyz/"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="codock-download-web-editor"
              className="home-template-card"
              style={{
                textDecoration: 'none',
                background: '#FFFFFF',
                borderColor: '#DDD6FE',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Globe size={20} color="#7C3AED" />
                <span className="home-template-badge" style={{ background: '#EDE9FE', color: '#6D28D9' }}>
                  WEB · 설치 불필요
                </span>
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>웹 에디터 바로가기</div>
              <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                설치 없이 브라우저에서 바로 UI·블록 코딩과 .web.BDM·Dart 소스 내보내기를 시작하세요.
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 4, fontSize: 12, fontWeight: 700, color: '#6D28D9', display: 'flex', alignItems: 'center', gap: 4 }}>
                웹 에디터 열기 <ArrowRight size={12} />
              </div>
            </a>
          </div>
        </section>
      </div>
    </div>
  );
};

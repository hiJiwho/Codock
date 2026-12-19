/**
 * Mock runtime scenarios for Codock Live Preview & Docked Split Preview (CDX-9).
 * 100% browser- and Node-safe.
 */

export type PreviewScenarioId =
  | 'meal-ok'
  | 'meal-empty'
  | 'meal-error'
  | 'no-school-profile'
  | 'timetable-empty';

export interface PreviewScenarioMeta {
  id: PreviewScenarioId;
  label: string;
  shortLabel: string;
  description: string;
}

export const PREVIEW_SCENARIOS: PreviewScenarioMeta[] = [
  {
    id: 'meal-ok',
    label: '급식 있음 (기본)',
    shortLabel: '급식 있음',
    description: '정상 학교 프로필·급식·시간표 모의 데이터를 반환합니다.',
  },
  {
    id: 'meal-empty',
    label: '급식 없음',
    shortLabel: '급식 없음',
    description: '오늘 급식 메뉴가 비어 있는(미등록/휴일) 상황을 시뮬레이션합니다.',
  },
  {
    id: 'meal-error',
    label: '급식 오류',
    shortLabel: '급식 오류',
    description: 'neis.getMeal / getTodayMeals 호출 시 오류가 발생하는 상황을 시뮬레이션합니다.',
  },
  {
    id: 'no-school-profile',
    label: '학교 프로필 없음',
    shortLabel: '프로필 없음',
    description: 'school.getProfile()이 null을 반환하고 시간표가 비어 있는 미설정 상태입니다.',
  },
  {
    id: 'timetable-empty',
    label: '시간표 없음',
    shortLabel: '시간표 없음',
    description: '학교 프로필은 있으나 오늘 시간표가 비어 있는 상태를 시뮬레이션합니다.',
  },
];

export function getPreviewScenarioById(id?: string): PreviewScenarioMeta {
  return PREVIEW_SCENARIOS.find((s) => s.id === id) ?? PREVIEW_SCENARIOS[0];
}

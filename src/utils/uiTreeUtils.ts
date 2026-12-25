export interface UiComponentEntry {
  compId: string;
  type: string;
  label: string;
}

/**
 * Extracts all component IDs (`compId`) from a serialized Craft.js JSON string.
 */
const MAX_UI_JSON_CHARS = 5 * 1024 * 1024;
const MAX_UI_TREE_ENTRIES = 2000;
const MAX_UI_TREE_SCAN_NODES = 10_000;

export function extractCompIdsFromUiJson(uiJson: string): UiComponentEntry[] {
  if (!uiJson || typeof uiJson !== 'string' || uiJson.length > MAX_UI_JSON_CHARS) return [];
  try {
    const parsed = JSON.parse(uiJson) as Record<
      string,
      {
        type?: { resolvedName?: string } | string;
        displayName?: string;
        props?: Record<string, unknown>;
      }
    >;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: UiComponentEntry[] = [];
    let scanned = 0;
    for (const key in parsed) {
      if (!Object.prototype.hasOwnProperty.call(parsed, key)) continue;
      if (++scanned > MAX_UI_TREE_SCAN_NODES || list.length >= MAX_UI_TREE_ENTRIES) break;
      const node = parsed[key];
      if (!node || typeof node !== 'object') continue;
      const compId = typeof node.props?.compId === 'string' ? node.props.compId.trim() : '';
      if (!compId || seen.has(compId)) continue;
      seen.add(compId);
      const rawResolved =
        typeof node.type === 'string'
          ? node.type
          : typeof node.type === 'object' && node.type !== null && typeof node.type.resolvedName === 'string'
            ? node.type.resolvedName
            : '';
      const typeName = (
        rawResolved.trim() ||
        (typeof node.displayName === 'string' ? node.displayName.trim() : '') ||
        'Component'
      ).slice(0, 64);
      const rawLabel =
        [node.props?.label, node.props?.title, node.props?.text]
          .map((v) => (typeof v === 'string' ? v.trim() : ''))
          .find((v) => v.length > 0) || compId;
      const label = rawLabel.slice(0, 24);
      list.push({ compId, type: typeName, label });
    }
    return list;
  } catch {
    return [];
  }
}

export const STARTER_WIDGET_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: '홈 위젯', padding: 12, gap: 8, background: '#0F172A' },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['w_card_1'],
    linkedNodes: {},
  },
  w_card_1: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'widget_card', title: '오늘의 요약 위젯', padding: 12, radius: 14 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['w_txt_1', 'w_btn_1'],
    linkedNodes: {},
  },
  w_txt_1: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'widget_status', text: '저장된 상태가 없습니다. 앱을 열어 시작해 보세요.', fontSize: 13, bold: false, color: '#E2E8F0' },
    displayName: 'CodockText',
    custom: {},
    parent: 'w_card_1',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  w_btn_1: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'widget_open_btn', label: '앱 열기', variant: 'primary', fullWidth: true },
    displayName: 'CodockButton',
    custom: {},
    parent: 'w_card_1',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

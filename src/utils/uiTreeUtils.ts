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

// ── CDK-R80-02: Figma layout Auto Layout panel — root PageContainer props ────

export interface RootContainerLayout {
  padding: number;
  gap: number;
  background: string;
}

export const ROOT_CONTAINER_DEFAULT_LAYOUT: Readonly<RootContainerLayout> = {
  padding: 24,
  gap: 14,
  background: '#0A0D14',
};

export const ROOT_CONTAINER_LAYOUT_MIN = 0;
export const ROOT_CONTAINER_LAYOUT_MAX = 96;
const ROOT_BACKGROUND_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function normalizeRootNumber(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(ROOT_CONTAINER_LAYOUT_MIN, Math.min(ROOT_CONTAINER_LAYOUT_MAX, Math.round(n)));
}

function parseRootUiJson(uiJson: unknown): Record<string, unknown> | null {
  if (typeof uiJson !== 'string' || !uiJson.trim() || uiJson.length > MAX_UI_JSON_CHARS) return null;
  try {
    const parsed = JSON.parse(uiJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const root = record.ROOT;
    if (!root || typeof root !== 'object' || Array.isArray(root)) return null;
    return record;
  } catch {
    return null;
  }
}

/**
 * Reads the Auto Layout props (padding / gap / background) of the root PageContainer
 * from a serialized Craft.js JSON string. Never throws — returns `null` on invalid input.
 */
export function readRootContainerLayout(uiJson: unknown): RootContainerLayout | null {
  const record = parseRootUiJson(uiJson);
  if (!record) return null;
  const root = record.ROOT as { props?: unknown };
  const props = root.props && typeof root.props === 'object' && !Array.isArray(root.props)
    ? (root.props as Record<string, unknown>)
    : {};
  return {
    padding: normalizeRootNumber(props.padding, ROOT_CONTAINER_DEFAULT_LAYOUT.padding),
    gap: normalizeRootNumber(props.gap, ROOT_CONTAINER_DEFAULT_LAYOUT.gap),
    background:
      typeof props.background === 'string' && ROOT_BACKGROUND_RE.test(props.background.trim())
        ? props.background.trim()
        : ROOT_CONTAINER_DEFAULT_LAYOUT.background,
  };
}

/**
 * Applies a partial Auto Layout patch to the root PageContainer and returns the new JSON
 * string. Invalid patch fields are ignored; returns `null` when no valid field was applied
 * or the project JSON is unreadable (caller keeps the previous value).
 */
export function updateRootContainerLayout(
  uiJson: unknown,
  patch: { padding?: unknown; gap?: unknown; background?: unknown },
): string | null {
  const record = parseRootUiJson(uiJson);
  if (!record || !patch || typeof patch !== 'object') return null;
  const root = record.ROOT as { props?: unknown };
  const props =
    root.props && typeof root.props === 'object' && !Array.isArray(root.props)
      ? { ...(root.props as Record<string, unknown>) }
      : {};
  let applied = false;
  if (patch.padding !== undefined) {
    const raw = typeof patch.padding === 'number' ? patch.padding : Number(patch.padding);
    if (Number.isFinite(raw)) {
      props.padding = Math.max(ROOT_CONTAINER_LAYOUT_MIN, Math.min(ROOT_CONTAINER_LAYOUT_MAX, Math.round(raw)));
      applied = true;
    }
  }
  if (patch.gap !== undefined) {
    const raw = typeof patch.gap === 'number' ? patch.gap : Number(patch.gap);
    if (Number.isFinite(raw)) {
      props.gap = Math.max(ROOT_CONTAINER_LAYOUT_MIN, Math.min(ROOT_CONTAINER_LAYOUT_MAX, Math.round(raw)));
      applied = true;
    }
  }
  if (patch.background !== undefined) {
    const bg = typeof patch.background === 'string' ? patch.background.trim() : '';
    if (ROOT_BACKGROUND_RE.test(bg)) {
      props.background = bg;
      applied = true;
    }
  }
  if (!applied) return null;
  const next = { ...record, ROOT: { ...root, props } };
  try {
    return JSON.stringify(next);
  } catch {
    return null;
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

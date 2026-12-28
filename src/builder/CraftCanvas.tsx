import { isValidCraftUiJson } from '../../sdk/ir-core';
import { resolveCanvasSurface } from '../../sdk/surfaces';
import { createInspectorHistoryGrouper, isInspectorTextEntryValue } from '../../sdk/inspector-history-grouping';
import { isInspectorEditableTarget } from '../../sdk/inspector-history-grouping';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Editor, Frame, Element, useEditor } from '@craftjs/core';
import {
  AlertCircle,
  AlignCenter,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignHorizontalSpaceBetween,
  AlignLeft,
  AlignRight,
  AppWindow,
  BarChart3,
  Box,
  ChevronDown,
  ChevronDownSquare,
  ChevronRight,
  Columns,
  Component,
  Copy,
  Eraser,
  Frame as FrameIcon,
  Gauge,
  Grid3x3,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  LayoutPanelTop,
  Maximize2,
  Minus,
  Monitor,
  MousePointerClick,
  Redo2,
  Search,
  SlidersHorizontal,
  Smartphone,
  Space,
  Tablet,
  Tag,
  TextCursorInput,
  ToggleRight,
  Trash2,
  Type,
  Undo2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CodockAsset, ProjectKind } from '../types/project';
import { makeAssetRef } from '../../sdk/asset-utils';
import { AssetStudioPanel, CODOCK_ASSET_DRAG_MIME } from '../panels/AssetStudioPanel';
import { STARTER_WIDGET_UI_JSON } from '../utils/uiTreeUtils';
import '../styles/figma-builder.css';
import {
  CODOCK_CRAFT_RESOLVER,
  CodockAssetsContext,
  EMPTY_CANVAS_JSON,
  PageContainer,
  CardBox,
  RowBox,
  ColumnBox,
  DividerBox,
  SpacerBox,
  CodockText,
  CodockButton,
  CodockBadge,
  CodockAlert,
  CodockImage,
  CodockInput,
  CodockTextarea,
  CodockSwitch,
  CodockSelect,
  CodockStat,
  CodockProgress,
  FreeCanvas,
  FreeItem,
} from './components';

// CDK-R70-05: one debounce grouper for inspector text edits (reset on undo/redo & selection change).
const inspectorHistoryGrouper = createInspectorHistoryGrouper();
const CodockScreensContext = React.createContext<ReadonlyArray<{ id: string; name: string }>>([]);

interface CraftCanvasProps {
  projectId?: string;
  uiJson: string;
  widgetUiJson?: string;
  projectKind?: ProjectKind;
  compact?: boolean;
  assets?: CodockAsset[];
  onChangeAssets?: (assets: CodockAsset[]) => void;
  onNotify?: (msg: string) => void;
  requestedLeftTab?: 'layers' | 'palette' | 'assets' | null;
  onLeftTabRequestHandled?: () => void;
  onChangeUiJson: (json: string) => void;
  onChangeWidgetUiJson?: (json: string) => void;
  onJumpToCode?: (compId: string, eventType: 'click' | 'change') => void;
  /** CDK-R80-02 — Figma layout: portal the real layer/palette panel into the App-level left pane. */
  leftPanelPortalTarget?: HTMLElement | null;
  /** CDK-R80-02 — Figma layout: portal the real property Inspector into the App-level right pane. */
  inspectorPortalTarget?: HTMLElement | null;
  /** CDK-R80-02 — Figma layout layer list selection (compId → canvas selection). */
  externalSelectCompId?: string | null;
  /** Codock v2 W2/W3 — active surface id ('main' | 'widget' | screenId) for isolated history & editing */
  activeSurfaceId?: string;
  /** Codock v2 QA-2 — single-source-of-truth surface change callback synced with App & ScreenManagerPanel */
  onSurfaceChange?: (surfaceId: string) => void;
  /** Codock v2 W3 — available navigable screens for Inspector target selection */
  availableScreens?: ReadonlyArray<{ id: string; name: string }>;
}

const PROP_LABELS: Record<string, string> = {
  compId: '컴포넌트 ID',
  text: '텍스트 내용',
  label: '라벨 / 버튼 이름',
  title: '카드 제목',
  placeholder: '입력 안내 문구',
  defaultValue: '기본값',
  inputType: '입력 타입',
  options: '선택 옵션 (쉼표 구분)',
  src: '이미지 URL',
  alt: '대체 텍스트',
  value: '값 / 수치',
  rows: '줄 수',
  checked: '기본 켜짐 상태',
  fullWidth: '가로 꽉 채우기',
  fontSize: '글자 크기',
  bold: '굵게 (Bold)',
  fontWeight: '글자 굵기',
  color: '글자 / 포인트 색',
  background: '배경 색상',
  backgroundImage: '배경 이미지 (에셋/URL)',
  padding: '안쪽 여백',
  margin: '바깥 여백',
  gap: '요소 간격',
  radius: '모서리 둥글기',
  borderWidth: '테두리 두께',
  borderColor: '테두리 색상',
  height: '높이',
  width: '너비',
  x: 'X 좌표',
  y: 'Y 좌표',
  zIndex: '레이어 순서 (Z)',
  kind: '요소 타입',
  align: '정렬',
  justify: '가로 배치',
  variant: '버튼 스타일',
  tone: '알림 종류',
  navigateScreen: '클릭 시 이동할 화면',
};

const COLOR_PRESETS = [
  '#0D99FF',
  '#2563EB',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#8B5CF6',
  '#FFFFFF',
  '#F5F5F5',
  '#1E293B',
  '#0F172A',
];

function makeUniqueCompId(
  prefix: string,
  existingNodes: Record<string, { data: { props: Record<string, unknown> } }>
): string {
  const used = new Set(Object.values(existingNodes).map((n) => String(n.data?.props?.compId || '')));
  let i = 1;
  while (used.has(`${prefix}_${i}`)) i++;
  return `${prefix}_${i}`;
}

type PaletteCategory = '레이아웃' | '텍스트 / 입력' | '버튼 / 액션' | '카드 / 미디어';

interface PaletteDef {
  key: string;
  category: PaletteCategory;
  label: string;
  prefix: string;
  icon: React.ReactNode;
  buildElement: (compId: string) => React.ReactElement;
}

const PALETTE_DEFS: PaletteDef[] = [
  // 레이아웃
  { key: 'free_canvas', category: '레이아웃', label: '자유 배치 보드', prefix: 'board', icon: <Grid3x3 size={14} />, buildElement: (c) => <Element is={FreeCanvas} canvas compId={c} /> },
  { key: 'free_item', category: '레이아웃', label: '자유 배치 요소', prefix: 'item', icon: <MousePointerClick size={14} />, buildElement: (c) => <FreeItem compId={c} /> },
  { key: 'card', category: '레이아웃', label: '카드', prefix: 'card', icon: <LayoutGrid size={14} />, buildElement: (c) => <Element is={CardBox} canvas compId={c} title="새 카드" /> },
  { key: 'row', category: '레이아웃', label: '가로 행', prefix: 'row', icon: <Columns size={14} />, buildElement: (c) => <Element is={RowBox} canvas compId={c} /> },
  { key: 'col', category: '레이아웃', label: '세로 열', prefix: 'col', icon: <Box size={14} />, buildElement: (c) => <Element is={ColumnBox} canvas compId={c} /> },
  { key: 'divider', category: '레이아웃', label: '구분선', prefix: 'div', icon: <Minus size={14} />, buildElement: (c) => <DividerBox compId={c} /> },
  { key: 'spacer', category: '레이아웃', label: '여백', prefix: 'space', icon: <Space size={14} />, buildElement: (c) => <SpacerBox compId={c} /> },
  // 텍스트 / 입력
  { key: 'text', category: '텍스트 / 입력', label: '텍스트', prefix: 'txt', icon: <Type size={14} />, buildElement: (c) => <CodockText compId={c} text="새 텍스트" /> },
  { key: 'input', category: '텍스트 / 입력', label: '입력창', prefix: 'input', icon: <TextCursorInput size={14} />, buildElement: (c) => <CodockInput compId={c} /> },
  { key: 'textarea', category: '텍스트 / 입력', label: '메모장', prefix: 'memo', icon: <AlignLeft size={14} />, buildElement: (c) => <CodockTextarea compId={c} /> },
  { key: 'switch', category: '텍스트 / 입력', label: '토글', prefix: 'switch', icon: <ToggleRight size={14} />, buildElement: (c) => <CodockSwitch compId={c} /> },
  { key: 'select', category: '텍스트 / 입력', label: '드롭다운', prefix: 'select', icon: <ChevronDownSquare size={14} />, buildElement: (c) => <CodockSelect compId={c} /> },
  // 버튼 / 액션
  { key: 'button', category: '버튼 / 액션', label: '버튼', prefix: 'btn', icon: <MousePointerClick size={14} />, buildElement: (c) => <CodockButton compId={c} label="실행 버튼" /> },
  { key: 'badge', category: '버튼 / 액션', label: '배지', prefix: 'badge', icon: <Tag size={14} />, buildElement: (c) => <CodockBadge compId={c} text="NEW" /> },
  { key: 'alert', category: '버튼 / 액션', label: '알림 배너', prefix: 'alert', icon: <AlertCircle size={14} />, buildElement: (c) => <CodockAlert compId={c} /> },
  // 카드 / 미디어
  { key: 'image', category: '카드 / 미디어', label: '이미지', prefix: 'img', icon: <ImageIcon size={14} />, buildElement: (c) => <CodockImage compId={c} /> },
  { key: 'stat', category: '카드 / 미디어', label: 'KPI 수치', prefix: 'stat', icon: <BarChart3 size={14} />, buildElement: (c) => <CodockStat compId={c} /> },
  { key: 'progress', category: '카드 / 미디어', label: '진행률 바', prefix: 'prog', icon: <Gauge size={14} />, buildElement: (c) => <CodockProgress compId={c} /> },
];

const CATEGORIES: PaletteCategory[] = ['레이아웃', '텍스트 / 입력', '버튼 / 액션', '카드 / 미디어'];

function getComponentIcon(name: string): React.ReactNode {
  switch (name) {
    case 'PageContainer':
    case '페이지 (Root)':
      return <FrameIcon size={13} />;
    case 'FreeCanvas':
    case '자유 배치 보드':
      return <Grid3x3 size={13} />;
    case 'FreeItem':
    case '자유 배치 요소':
      return <MousePointerClick size={13} />;
    case 'CardBox':
    case '카드':
      return <LayoutGrid size={13} />;
    case 'RowBox':
    case '가로 행':
      return <Columns size={13} />;
    case 'ColumnBox':
    case '세로 열':
      return <Box size={13} />;
    case 'DividerBox':
    case '구분선':
      return <Minus size={13} />;
    case 'SpacerBox':
    case '여백':
      return <Space size={13} />;
    case 'CodockText':
    case '텍스트':
      return <Type size={13} />;
    case 'CodockButton':
    case '버튼':
      return <MousePointerClick size={13} />;
    case 'CodockBadge':
    case '배지':
      return <Tag size={13} />;
    case 'CodockAlert':
    case '알림 배너':
      return <AlertCircle size={13} />;
    case 'CodockImage':
    case '이미지':
      return <ImageIcon size={13} />;
    case 'CodockInput':
    case '입력창':
      return <TextCursorInput size={13} />;
    case 'CodockTextarea':
    case '메모장':
      return <AlignLeft size={13} />;
    case 'CodockSwitch':
    case '토글 스위치':
      return <ToggleRight size={13} />;
    case 'CodockSelect':
    case '드롭다운':
      return <ChevronDownSquare size={13} />;
    case 'CodockStat':
    case 'KPI 수치':
      return <BarChart3 size={13} />;
    case 'CodockProgress':
    case '진행률 바':
      return <Gauge size={13} />;
    default:
      return <Box size={13} />;
  }
}

type ViewportPreset = 'desktop' | 'tablet' | 'mobile' | 'fit';
type WidgetPreset = 'micro' | 'small' | 'medium' | 'large';

const WIDGET_PRESET_WIDTHS: Record<WidgetPreset, number> = {
  micro: 190,
  small: 290,
  medium: 360,
  large: 560,
};

const ZOOM_PRESETS = [0.75, 1, 1.25] as const;

/* ==========================================================================
   Top 40px Figma Canvas Toolbar
   ========================================================================== */
const StageToolbar: React.FC<{
  viewport: ViewportPreset;
  onViewport: (v: ViewportPreset) => void;
  surface: 'main' | 'widget';
  onSurface: (s: 'main' | 'widget') => void;
  showWidgetTab: boolean;
  widgetPreset: WidgetPreset;
  onWidgetPreset: (p: WidgetPreset) => void;
  zoom: number;
  onZoom: (z: number) => void;
  showGrid: boolean;
  onToggleGrid: () => void;
}> = ({
  viewport,
  onViewport,
  surface,
  onSurface,
  showWidgetTab,
  widgetPreset,
  onWidgetPreset,
  zoom,
  onZoom,
  showGrid,
  onToggleGrid,
}) => {
  const { actions, query, canUndo, canRedo, selectedId } = useEditor((state, q) => ({
    canUndo: q.history.canUndo(),
    canRedo: q.history.canRedo(),
    selectedId: state.events.selected.values().next().value as string | undefined,
  }));

  const isSelectedDeletable = (() => {
    if (!selectedId) return false;
    try {
      return query.node(selectedId).isDeletable();
    } catch {
      return false;
    }
  })();

  return (
    <div className="fb-toolbar" role="toolbar" aria-label="캔버스 도구 모음">
      {/* Left: Surface Switch + History + Delete/Clear */}
      <div className="fb-toolbar-group">
        {showWidgetTab && (
          <>
            <div className="fb-segmented">
              <button
                type="button"
                className={`fb-seg-btn ${surface === 'main' ? 'active' : ''}`}
                aria-pressed={surface === 'main'}
                onClick={() => onSurface('main')}
                title="메인 앱 화면 설계"
              >
                <AppWindow size={12} /> 메인 화면
              </button>
              <button
                type="button"
                className={`fb-seg-btn ${surface === 'widget' ? 'active' : ''}`}
                aria-pressed={surface === 'widget'}
                onClick={() => onSurface('widget')}
                title="Bo-dock 홈 위젯 별도 설계"
              >
                <LayoutPanelTop size={12} /> 홈 위젯
              </button>
            </div>
            <div className="fb-toolbar-divider" />
          </>
        )}

        <button
          type="button"
          className="fb-icon-btn"
          disabled={!canUndo}
          onClick={() => {
            inspectorHistoryGrouper.reset();
            actions.history.undo();
          }}
          title="실행 취소 (Undo)"
          aria-label="실행 취소 (Undo)"
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="fb-icon-btn"
          disabled={!canRedo}
          onClick={() => {
            inspectorHistoryGrouper.reset();
            actions.history.redo();
          }}
          title="다시 실행 (Redo)"
          aria-label="다시 실행 (Redo)"
        >
          <Redo2 size={14} />
        </button>

        <div className="fb-toolbar-divider" />

        <button
          type="button"
          className="fb-icon-btn danger"
          disabled={!isSelectedDeletable}
          onClick={() => selectedId && actions.delete(selectedId)}
          title="선택 요소 삭제 (Delete)"
          aria-label="선택 요소 삭제 (Delete)"
        >
          <Trash2 size={14} />
        </button>
        <button
          type="button"
          className="fb-icon-btn"
          onClick={() => actions.deserialize(EMPTY_CANVAS_JSON)}
          title="캔버스 비우기"
          aria-label="캔버스 비우기"
        >
          <Eraser size={14} />
        </button>
      </div>

      {/* Center: Device / Viewport Presets */}
      <div className="fb-toolbar-group">
        {surface === 'widget' ? (
          <div className="fb-segmented">
            {(['micro', 'small', 'medium', 'large'] as WidgetPreset[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`fb-seg-btn ${widgetPreset === p ? 'active' : ''}`}
                onClick={() => onWidgetPreset(p)}
              >
                {p}
              </button>
            ))}
          </div>
        ) : (
          <div className="fb-segmented">
            <button
              type="button"
              className={`fb-seg-btn ${viewport === 'desktop' ? 'active' : ''}`}
              onClick={() => onViewport('desktop')}
              title="데스크톱 (880px)"
            >
              <Monitor size={13} /> 데스크톱
            </button>
            <button
              type="button"
              className={`fb-seg-btn ${viewport === 'tablet' ? 'active' : ''}`}
              onClick={() => onViewport('tablet')}
              title="태블릿 (680px)"
            >
              <Tablet size={13} /> 태블릿
            </button>
            <button
              type="button"
              className={`fb-seg-btn ${viewport === 'mobile' ? 'active' : ''}`}
              onClick={() => onViewport('mobile')}
              title="모바일 (390px)"
            >
              <Smartphone size={13} /> 모바일
            </button>
            <button
              type="button"
              className={`fb-seg-btn ${viewport === 'fit' ? 'active' : ''}`}
              onClick={() => onViewport('fit')}
              title="100% 너비 맞춤"
            >
              <Maximize2 size={12} /> 100%
            </button>
          </div>
        )}
      </div>

      {/* Right: Zoom Presets + Steppers + Grid/Snap Toggle */}
      <div className="fb-toolbar-group">
        <div className="fb-segmented">
          {ZOOM_PRESETS.map((z) => (
            <button
              key={z}
              type="button"
              className={`fb-seg-btn fb-zoom-pill ${Math.abs(zoom - z) < 0.01 ? 'active' : ''}`}
              onClick={() => onZoom(z)}
              title={`${Math.round(z * 100)}% 확대/축소`}
            >
              {Math.round(z * 100)}%
            </button>
          ))}
        </div>
        <button
          type="button"
          className="fb-icon-btn"
          onClick={() => onZoom(Math.max(0.5, Number((zoom - 0.1).toFixed(2))))}
          title="축소"
          aria-label="캔버스 축소"
        >
          <ZoomOut size={13} />
        </button>
        <button
          type="button"
          className="fb-icon-btn"
          onClick={() => onZoom(Math.min(1.5, Number((zoom + 0.1).toFixed(2))))}
          title="확대"
          aria-label="캔버스 확대"
        >
          <ZoomIn size={13} />
        </button>

        <div className="fb-toolbar-divider" />

        <span
          className="fb-shortcut-hint"
          data-testid="codock-builder-shortcut-hint"
          title="단축키 안내: Ctrl/Cmd+Z 실행취소 · Shift+Z 다시실행 · Delete 삭제"
        >
          ⌘Z · ⇧⌘Z
        </span>
        <button
          type="button"
          className={`fb-icon-btn ${showGrid ? 'active' : ''}`}
          onClick={onToggleGrid}
          title="8px 도트 그리드 및 스냅 가이드 토글"
          aria-label="8px 도트 그리드 토글"
        >
          <Grid3x3 size={13} />
          <span>그리드</span>
        </button>
      </div>
    </div>
  );
};

/* ==========================================================================
   Left Panel: Hierarchical Layers + Categorized Figma Assets
   ========================================================================== */
interface LayerTreeEntry {
  id: string;
  name: string;
  typeName: string;
  compId: string;
  depth: number;
  hasChildren: boolean;
  isDeletable: boolean;
}

const PaletteAndLayers: React.FC<{
  projectId?: string;
  assets: CodockAsset[];
  onChangeAssets?: (next: CodockAsset[]) => void;
  onNotify?: (msg: string) => void;
  requestedTab?: 'layers' | 'palette' | 'assets' | null;
  onTabRequestHandled?: () => void;
}> = ({ projectId, assets, onChangeAssets, onNotify, requestedTab, onTabRequestHandled }) => {
  const [tab, setTab] = useState<'layers' | 'palette' | 'assets'>('layers');
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab);
      onTabRequestHandled?.();
    }
  }, [requestedTab, onTabRequestHandled]);

  const { connectors, actions, query, selectedId, nodesSnapshot } = useEditor((state) => {
    const [sel] = state.events.selected;
    return {
      selectedId: sel || null,
      nodesSnapshot: state.nodes,
    };
  });

  const layerTree = useMemo<LayerTreeEntry[]>(() => {
    const visited = new Set<string>();
    const result: LayerTreeEntry[] = [];

    const hasOwn = (obj: unknown, key: string): boolean =>
      Boolean(obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key));

    const walk = (id: string, depth: number) => {
      if (!hasOwn(nodesSnapshot, id) || visited.has(id)) return;
      const node = nodesSnapshot[id];
      if (!node || !node.data || typeof node.data !== 'object') return;
      visited.add(id);

      const rawNodes = Array.isArray(node.data.nodes) ? node.data.nodes : [];
      const rawLinked =
        node.data.linkedNodes && typeof node.data.linkedNodes === 'object'
          ? Object.values(node.data.linkedNodes)
          : [];
      const childIds = [...rawNodes, ...rawLinked].filter(
        (cid): cid is string => typeof cid === 'string' && hasOwn(nodesSnapshot, cid)
      );

      const displayName = node.data.displayName || node.data.name || id;
      const typeName = node.data.name || displayName;
      const compId = String(node.data.props?.compId || (id === 'ROOT' ? 'root' : id));
      let deletable = false;
      try {
        deletable = id !== 'ROOT' && query.node(id).isDeletable();
      } catch {
        deletable = false;
      }

      result.push({
        id,
        name: displayName,
        typeName,
        compId,
        depth,
        hasChildren: childIds.length > 0,
        isDeletable: deletable,
      });

      if (!Object.prototype.hasOwnProperty.call(collapsedIds, id) || !collapsedIds[id]) {
        for (const cid of childIds) {
          walk(cid, depth + 1);
        }
      }
    };

    if (nodesSnapshot.ROOT) {
      walk('ROOT', 0);
    }
    // Include any detached nodes if present
    for (const id of Object.keys(nodesSnapshot)) {
      if (!visited.has(id)) {
        walk(id, 0);
      }
    }
    return result;
  }, [nodesSnapshot, collapsedIds, query]);

  const totalNodeCount = Object.keys(nodesSnapshot).length;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredDefs = normalizedQuery
    ? PALETTE_DEFS.filter(
        (d) =>
          d.label.toLowerCase().includes(normalizedQuery) ||
          d.category.toLowerCase().includes(normalizedQuery) ||
          d.key.toLowerCase().includes(normalizedQuery)
      )
    : PALETTE_DEFS;

  const quickAdd = (def: PaletteDef) => {
    const nodes = query.getNodes();
    const nextId = makeUniqueCompId(def.prefix, nodes);
    const tree = query.parseReactElement(def.buildElement(nextId)).toNodeTree();
    const targetParent = selectedId && nodes[selectedId]?.data?.isCanvas ? selectedId : 'ROOT';
    actions.addNodeTree(tree, targetParent);
  };

  const LEFT_PANEL_TABS = ['layers', 'palette', 'assets'] as const;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const layerRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const rovingLayerId =
    selectedId && layerTree.some((item) => item.id === selectedId)
      ? selectedId
      : (layerTree[0]?.id ?? null);
  const focusLayerAt = (targetIdx: number) => {
    const target = layerTree[targetIdx];
    if (!target) return;
    actions.selectNode(target.id);
    layerRowRefs.current[target.id]?.focus();
  };

  const handleTabListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const currentIndex = LEFT_PANEL_TABS.indexOf(tab);
    let nextIndex = -1;
    if (e.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % LEFT_PANEL_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + LEFT_PANEL_TABS.length) % LEFT_PANEL_TABS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = LEFT_PANEL_TABS.length - 1;
    }
    if (nextIndex >= 0) {
      e.preventDefault();
      const nextTab = LEFT_PANEL_TABS[nextIndex];
      setTab(nextTab);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  const toggleCollapse = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleApplyAsset = (
    asset: CodockAsset,
    target: 'image' | 'button-bg' | 'page-bg' | 'new-image' = 'image'
  ) => {
    const ref = makeAssetRef(asset.id);
    const nodes = query.getNodes();
    const selNode = selectedId ? nodes[selectedId] : null;
    const selName = selNode?.data?.name || '';

    if (target === 'page-bg') {
      if (nodes.ROOT) {
        actions.setProp('ROOT', (p: Record<string, unknown>) => {
          p.backgroundImage = ref;
        });
        onNotify?.(`페이지 배경에 '${asset.name}'을(를) 적용했습니다.`);
      }
      return;
    }

    if (target === 'button-bg') {
      if (selectedId && (selName === 'CodockButton' || selName === 'CardBox' || selName === 'PageContainer')) {
        actions.setProp(selectedId, (p: Record<string, unknown>) => {
          p.backgroundImage = ref;
        });
        onNotify?.(`'${selNode?.data?.displayName || selName}' 배경에 '${asset.name}'을(를) 적용했습니다.`);
      } else {
        onNotify?.('배경을 적용할 버튼(또는 카드)을 먼저 선택하거나 해당 요소로 드래그하세요.');
      }
      return;
    }

    if (target === 'image' && selectedId && selName === 'CodockImage') {
      actions.setProp(selectedId, (p: Record<string, unknown>) => {
        p.src = ref;
        p.alt = asset.name;
      });
      onNotify?.(`선택한 이미지에 '${asset.name}'을(를) 적용했습니다.`);
      return;
    }

    const nextId = makeUniqueCompId('img', nodes);
    const tree = query
      .parseReactElement(<CodockImage compId={nextId} src={ref} alt={asset.name} />)
      .toNodeTree();
    const targetParent = selectedId && nodes[selectedId]?.data?.isCanvas ? selectedId : 'ROOT';
    actions.addNodeTree(tree, targetParent);
    onNotify?.(`새 이미지 컴포넌트(${nextId})로 '${asset.name}'을(를) 추가했습니다.`);
  };

  return (
    <aside className="fb-left-panel">
      <div
        className="fb-panel-tabs"
        role="tablist"
        aria-label="좌측 빌더 패널"
        onKeyDown={handleTabListKeyDown}
      >
        <button
          ref={(el) => {
            tabRefs.current[0] = el;
          }}
          id="fb-left-tab-layers"
          type="button"
          role="tab"
          aria-selected={tab === 'layers'}
          aria-controls="fb-left-tabpanel"
          tabIndex={tab === 'layers' ? 0 : -1}
          className={`fb-panel-tab ${tab === 'layers' ? 'active' : ''}`}
          onClick={() => setTab('layers')}
        >
          <Layers size={13} />
          <span>레이어</span>
          <span className="fb-tab-count">{totalNodeCount}</span>
        </button>
        <button
          ref={(el) => {
            tabRefs.current[1] = el;
          }}
          id="fb-left-tab-palette"
          type="button"
          role="tab"
          aria-selected={tab === 'palette'}
          aria-controls="fb-left-tabpanel"
          tabIndex={tab === 'palette' ? 0 : -1}
          className={`fb-panel-tab ${tab === 'palette' ? 'active' : ''}`}
          onClick={() => setTab('palette')}
        >
          <Component size={13} />
          <span>컴포넌트</span>
          <span className="fb-tab-count">{PALETTE_DEFS.length}</span>
        </button>
        <button
          ref={(el) => {
            tabRefs.current[2] = el;
          }}
          id="fb-left-tab-assets"
          type="button"
          role="tab"
          aria-selected={tab === 'assets'}
          aria-controls="fb-left-tabpanel"
          tabIndex={tab === 'assets' ? 0 : -1}
          className={`fb-panel-tab ${tab === 'assets' ? 'active' : ''}`}
          data-testid="codock-assets-tab"
          onClick={() => setTab('assets')}
        >
          <ImageIcon size={13} />
          <span>에셋</span>
          <span className="fb-tab-count">{assets.length}</span>
        </button>
      </div>

      <div
        id="fb-left-tabpanel"
        className="fb-panel-scroll"
        role="tabpanel"
        aria-labelledby={`fb-left-tab-${tab}`}
      >
        {tab === 'assets' ? (
          <AssetStudioPanel
            projectId={projectId}
            assets={assets}
            onChangeAssets={(next) => onChangeAssets?.(next)}
            onApplyAsset={handleApplyAsset}
            onNotify={onNotify}
            compact
          />
        ) : tab === 'layers' ? (
          <div className="fb-layer-tree" role="tree" aria-label="레이어 트리">
            {layerTree.map((layer, layerIdx) => {
              const isSelected = selectedId === layer.id;
              const isCollapsed = Object.prototype.hasOwnProperty.call(collapsedIds, layer.id) && Boolean(collapsedIds[layer.id]);
              const isRovingFocusTarget = layer.id === rovingLayerId;
              return (
                <div
                  key={layer.id}
                  ref={(el) => {
                    if (el) layerRowRefs.current[layer.id] = el;
                    else delete layerRowRefs.current[layer.id];
                  }}
                  role="treeitem"
                  tabIndex={isRovingFocusTarget ? 0 : -1}
                  aria-selected={isSelected}
                  aria-expanded={layer.hasChildren ? !isCollapsed : undefined}
                  className={`fb-layer-row ${isSelected ? 'selected' : ''}`}
                  style={{ paddingLeft: `${8 + layer.depth * 14}px` }}
                  onClick={() => actions.selectNode(layer.id)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      actions.selectNode(layer.id);
                    } else if (e.key === 'ArrowRight' && layer.hasChildren && isCollapsed) {
                      e.preventDefault();
                      setCollapsedIds((prev) => ({ ...prev, [layer.id]: false }));
                    } else if (e.key === 'ArrowLeft' && layer.hasChildren && !isCollapsed) {
                      e.preventDefault();
                      setCollapsedIds((prev) => ({ ...prev, [layer.id]: true }));
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      if (layerIdx + 1 < layerTree.length) focusLayerAt(layerIdx + 1);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      if (layerIdx > 0) focusLayerAt(layerIdx - 1);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      focusLayerAt(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      focusLayerAt(layerTree.length - 1);
                    }
                  }}
                >
                  <button
                    type="button"
                    className={`fb-layer-toggle ${layer.hasChildren ? '' : 'fb-layer-toggle--leaf'}`}
                    onClick={(e) => toggleCollapse(e, layer.id)}
                    tabIndex={-1}
                    title={isCollapsed ? '펼치기' : '접기'}
                    aria-label={isCollapsed ? '레이어 펼치기' : '레이어 접기'}
                  >
                    {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  </button>
                  <span className="fb-layer-icon">{getComponentIcon(layer.typeName)}</span>
                  <span className="fb-layer-name">{layer.name}</span>
                  <span className="fb-layer-id">{layer.compId}</span>
                  {layer.isDeletable && (
                    <button
                      type="button"
                      className="fb-layer-del"
                      title={`${layer.name} 레이어 삭제`}
                      aria-label="레이어 삭제"
                      onClick={(e) => {
                        e.stopPropagation();
                        actions.delete(layer.id);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <div className="fb-search-box">
              <Search size={13} style={{ color: '#6B7280', flexShrink: 0 }} />
              <input
                id="fb-component-search"
                name="componentSearch"
                type="text"
                className="fb-search-input"
                placeholder="컴포넌트 검색..."
                aria-label="컴포넌트 검색"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="fb-search-clear"
                  onClick={() => setSearchQuery('')}
                  title="검색어 지우기"
                  aria-label="검색어 지우기"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {filteredDefs.length === 0 ? (
              <div style={{ color: '#6B7280', fontSize: 12, textAlign: 'center', padding: '24px 8px' }}>
                일치하는 컴포넌트가 없습니다.
              </div>
            ) : (
              CATEGORIES.map((cat) => {
                const items = filteredDefs.filter((d) => d.category === cat);
                if (items.length === 0) return null;
                return (
                  <div key={cat} className="fb-asset-section">
                    <div className="fb-section-title">
                      <span>{cat}</span>
                      <span style={{ fontSize: 10, color: '#9CA3AF' }}>{items.length}</span>
                    </div>
                    <div className="fb-asset-grid">
                      {items.map((def) => (
                        <div
                          key={def.key}
                          role="button"
                          tabIndex={0}
                          aria-label={`${def.label} 컴포넌트 추가`}
                          className="fb-asset-card"
                          onClick={() => quickAdd(def)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              quickAdd(def);
                            }
                          }}
                          title="클릭하거나 Enter/Space로 추가, 또는 캔버스로 드래그하세요"
                          ref={(ref) => {
                            if (ref) {
                              connectors.create(ref, () =>
                                def.buildElement(makeUniqueCompId(def.prefix, query.getNodes()))
                              );
                            }
                          }}
                        >
                          <span className="fb-asset-icon">{def.icon}</span>
                          <span className="fb-asset-label">{def.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </aside>
  );
};

/* ==========================================================================
   Center Canvas Selection Overlay (Figma Corner Handles + Tag Pill + Guides)
   ========================================================================== */
interface OverlayBox {
  top: number;
  left: number;
  width: number;
  height: number;
  label: string;
  parentBox: { top: number; left: number; width: number; height: number } | null;
}

const CanvasSelectionOverlay: React.FC<{
  frameRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  showGuides: boolean;
}> = ({ frameRef, zoom, showGuides }) => {
  const { selectedId, selectedNode, parentId, nodesVersion } = useEditor((state) => {
    const [sel] = state.events.selected;
    const node = sel ? state.nodes[sel] : null;
    return {
      selectedId: sel || null,
      selectedNode: node || null,
      parentId: node?.data?.parent || null,
      nodesVersion: state.nodes,
    };
  });

  const [box, setBox] = useState<OverlayBox | null>(null);

  useEffect(() => {
    const isSameOverlayBox = (a: OverlayBox | null, b: OverlayBox | null): boolean => {
      if (a === b) return true;
      if (!a || !b) return false;
      if (
        a.top !== b.top ||
        a.left !== b.left ||
        a.width !== b.width ||
        a.height !== b.height ||
        a.label !== b.label
      ) {
        return false;
      }
      if (a.parentBox === b.parentBox) return true;
      if (!a.parentBox || !b.parentBox) return false;
      return (
        a.parentBox.top === b.parentBox.top &&
        a.parentBox.left === b.parentBox.left &&
        a.parentBox.width === b.parentBox.width &&
        a.parentBox.height === b.parentBox.height
      );
    };

    const clearBox = () => setBox((prev) => (prev === null ? prev : null));

    const compute = () => {
      const container = frameRef.current;
      if (!container || !selectedId || !selectedNode) {
        clearBox();
        return;
      }
      // FreeItem renders its own interactive Figma drag/resize handles
      const isFreeItem =
        selectedNode.data.type === FreeItem || selectedNode.data.name === 'FreeItem';
      if (isFreeItem || selectedId === 'ROOT') {
        clearBox();
        return;
      }

      const dom = selectedNode.dom;
      if (!dom) {
        clearBox();
        return;
      }

      const cRect = container.getBoundingClientRect();
      const dRect = dom.getBoundingClientRect();
      if (dRect.width === 0 && dRect.height === 0) {
        clearBox();
        return;
      }

      const scale = zoom || 1;
      const top = (dRect.top - cRect.top) / scale;
      const left = (dRect.left - cRect.left) / scale;
      const width = dRect.width / scale;
      const height = dRect.height / scale;

      let parentBox: OverlayBox['parentBox'] = null;
      if (showGuides && parentId && nodesVersion[parentId]?.dom) {
        const pRect = nodesVersion[parentId].dom!.getBoundingClientRect();
        parentBox = {
          top: (pRect.top - cRect.top) / scale,
          left: (pRect.left - cRect.left) / scale,
          width: pRect.width / scale,
          height: pRect.height / scale,
        };
      }

      const compId = String(selectedNode.data.props?.compId || '').trim();
      const displayName = selectedNode.data.displayName || selectedNode.data.name || selectedId;
      const label = compId ? `${displayName} · ${compId}` : displayName;

      const nextBox: OverlayBox = { top, left, width, height, label, parentBox };
      setBox((prev) => (isSameOverlayBox(prev, nextBox) ? prev : nextBox));
    };

    let rafId = 0;
    const scheduleCompute = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        compute();
      });
    };

    scheduleCompute();
    window.addEventListener('resize', scheduleCompute);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', scheduleCompute);
    };
  }, [frameRef, selectedId, selectedNode, parentId, nodesVersion, zoom, showGuides]);

  if (!box) return null;

  const topDist = box.parentBox ? Math.round(box.top - box.parentBox.top) : 0;
  const leftDist = box.parentBox ? Math.round(box.left - box.parentBox.left) : 0;
  const rightDist = box.parentBox
    ? Math.round(box.parentBox.left + box.parentBox.width - (box.left + box.width))
    : 0;

  return (
    <>
      {/* Subtle Figma-style margin/snap guides to parent edges */}
      {showGuides && box.parentBox && topDist >= 4 && (
        <div
          className="fb-guide-line fb-guide-line--v"
          style={{
            left: `${box.left + box.width / 2}px`,
            top: `${box.parentBox.top}px`,
            height: `${topDist}px`,
          }}
        >
          <span className="fb-guide-badge">{topDist}</span>
        </div>
      )}
      {showGuides && box.parentBox && leftDist >= 4 && (
        <div
          className="fb-guide-line fb-guide-line--h"
          style={{
            top: `${box.top + box.height / 2}px`,
            left: `${box.parentBox.left}px`,
            width: `${leftDist}px`,
          }}
        >
          <span className="fb-guide-badge">{leftDist}</span>
        </div>
      )}
      {showGuides && box.parentBox && rightDist >= 4 && (
        <div
          className="fb-guide-line fb-guide-line--h"
          style={{
            top: `${box.top + box.height / 2}px`,
            left: `${box.left + box.width}px`,
            width: `${rightDist}px`,
          }}
        >
          <span className="fb-guide-badge">{rightDist}</span>
        </div>
      )}

      {/* Selection bounding box + corner handles + node tag pill */}
      <div
        className="fb-selection-overlay"
        style={{
          top: `${box.top}px`,
          left: `${box.left}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
        }}
      >
        <div className="fb-selection-pill">
          <span>{box.label}</span>
          <span className="fb-selection-pill-dims">
            {Math.round(box.width)}×{Math.round(box.height)}
          </span>
        </div>
        <span className="fb-corner-handle fb-corner-handle--tl" />
        <span className="fb-corner-handle fb-corner-handle--tr" />
        <span className="fb-corner-handle fb-corner-handle--bl" />
        <span className="fb-corner-handle fb-corner-handle--br" />
      </div>
    </>
  );
};

/* ==========================================================================
   Artboard Header (Displays Frame Name & Dimensions, Figma-style)
   ========================================================================== */
const ArtboardHeader: React.FC<{
  title: string;
  dims: string;
}> = ({ title, dims }) => {
  const { isRootSelected, actions } = useEditor((state) => ({
    isRootSelected: state.events.selected.has('ROOT'),
  }));

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={isRootSelected}
      aria-label={`${title} 루트 페이지 선택`}
      className={`fb-artboard-header ${isRootSelected ? 'fb-artboard-header--selected' : ''}`}
      onClick={() => actions.selectNode('ROOT')}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          actions.selectNode('ROOT');
        }
      }}
      style={{ cursor: 'pointer' }}
      title="클릭하거나 Enter/Space로 루트 페이지 선택"
    >
      <span>{title}</span>
      <span className="fb-artboard-dims">{dims}</span>
    </div>
  );
};

/* ==========================================================================
   Reusable Figma Inspector Controls
   ========================================================================== */
const NumInput: React.FC<{
  prefix: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  title?: string;
}> = ({ prefix, value, min = 0, max = 2000, step = 1, onChange, title }) => (
  <label className="fb-num-box" title={title}>
    <span className="fb-num-prefix">{prefix}</span>
    <input
      name={`fb-num-${prefix}`}
      type="number"
      className="fb-num-input"
      value={Number.isFinite(value) ? value : 0}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const parsed = Number(e.target.value);
        if (Number.isFinite(parsed)) onChange(Math.max(min, Math.min(max, parsed)));
      }}
    />
  </label>
);

const ColorField: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
}> = ({ label, value, onChange }) => {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#0D99FF';
  return (
    <div className="fb-field">
      <span className="fb-field-label">{label}</span>
      <div className="fb-color-control">
        <input
          name={`fb-color-swatch-${label}`}
          type="color"
          className="fb-color-swatch"
          value={safeHex}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          name={`fb-color-hex-${label}`}
          type="text"
          className="fb-color-hex"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <div className="fb-preset-row">
        {COLOR_PRESETS.map((c) => (
          <button
            key={c}
            type="button"
            className={`fb-preset-chip ${value.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
            style={{ background: c }}
            onClick={() => onChange(c)}
            title={c}
            aria-label={`색상 ${c} 선택`}
          />
        ))}
      </div>
    </div>
  );
};

/* ==========================================================================
   Right Inspector Panel (Figma-style Property Sections)
   ========================================================================== */
const LAYOUT_TYPES = new Set(['PageContainer', 'CardBox', 'RowBox', 'ColumnBox']);
const BORDER_TYPES = new Set([
  'CardBox',
  'FreeCanvas',
  'FreeItem',
  'RowBox',
  'ColumnBox',
  'CodockButton',
  'CodockImage',
  'CodockInput',
  'CodockTextarea',
  'CodockSelect',
  'CodockStat',
]);
const TYPOGRAPHY_TYPES = new Set(['CodockText', 'FreeItem', 'CodockButton', 'CodockBadge']);
const HANDLED_STYLE_KEYS = new Set([
  'children',
  'compId',
  'x',
  'y',
  'width',
  'height',
  'zIndex',
  'padding',
  'margin',
  'gap',
  'align',
  'justify',
  'background',
  'backgroundImage',
  'color',
  'fontSize',
  'bold',
  'fontWeight',
  'radius',
  'borderWidth',
  'borderColor',
]);

const Inspector: React.FC<{
  assets?: CodockAsset[];
  onJumpToCode?: (compId: string, eventType: 'click' | 'change') => void;
}> = ({ assets = [], onJumpToCode }) => {
  const availableScreens = React.useContext(CodockScreensContext);
  const { selected, actions } = useEditor((state, query) => {
    const [currentNodeId] = state.events.selected;
    if (!currentNodeId || !state.nodes[currentNodeId]) return { selected: null };
    const node = state.nodes[currentNodeId];
    return {
      selected: {
        id: currentNodeId,
        name: node.data.displayName || node.data.name,
        typeName: node.data.name,
        props: node.data.props as Record<string, unknown>,
        isDeletable: query.node(currentNodeId).isDeletable(),
      },
    };
  });

  // CDK-R70-05: selecting another node always ends the current typing undo group.
  const selectedNodeId = selected ? selected.id : '';
  useEffect(() => {
    inspectorHistoryGrouper.reset();
  }, [selectedNodeId]);

  if (!selected) {
    return (
      <aside className="fb-inspector">
        <div className="fb-inspector-header">
          <span className="fb-inspector-title">
            <SlidersHorizontal size={13} className="fb-inspector-title-icon" />
            속성 인스펙터
          </span>
        </div>
        <div className="fb-inspector-empty">
          <span className="fb-inspector-empty-icon">
            <MousePointerClick size={16} />
          </span>
          <strong style={{ fontSize: 12, color: '#111827' }}>선택된 레이어 없음</strong>
          <p style={{ fontSize: 11.5, lineHeight: 1.5 }}>
            캔버스나 레이어 트리에서 요소를 선택하면 위치, 간격, 색상, 타이포그래피, 이벤트를 편집할 수 있습니다.
          </p>
        </div>
      </aside>
    );
  }

  const props = selected.props;
  const typeName = selected.typeName;
  const isRoot = selected.id === 'ROOT';

  const INSPECTOR_HISTORY_THROTTLE_MS = 400;
  const UNSAFE_PROP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const updateProp = (key: string, value: unknown) => {
    if (UNSAFE_PROP_KEYS.has(key)) return;
    // CDK-R70-05: consecutive text edits on the same field are debounce-grouped into ONE undo entry
    // (first keystroke → new entry, following keystrokes within the window → merge into it).
    if (isInspectorTextEntryValue(value)) {
      const apply = inspectorHistoryGrouper.decide(selected.id, key) === 'merge'
        ? actions.history.merge()
        : actions;
      apply.setProp(selected.id, (p: Record<string, unknown>) => {
        p[key] = value;
      });
      return;
    }
    inspectorHistoryGrouper.reset();
    actions.history.throttle(INSPECTOR_HISTORY_THROTTLE_MS).setProp(selected.id, (p: Record<string, unknown>) => {
      p[key] = value;
    });
  };

  const hasCompId = 'compId' in props;
  const compIdStr = String(props.compId ?? '').trim();

  const hasPositionOrSize =
    typeof props.x === 'number' ||
    typeof props.y === 'number' ||
    typeof props.width === 'number' ||
    typeof props.height === 'number' ||
    typeof props.zIndex === 'number';

  const isLayoutContainer = LAYOUT_TYPES.has(typeName);
  const hasAlignOrJustify = typeName === 'RowBox' || 'justify' in props;
  const showSpacingSection = isLayoutContainer || !isRoot;

  const showFillSection =
    'background' in props || 'color' in props || typeName === 'RowBox' || typeName === 'ColumnBox' || typeName === 'CodockStat';

  const showTypographySection =
    TYPOGRAPHY_TYPES.has(typeName) || 'fontSize' in props || 'bold' in props;

  const showBorderSection =
    BORDER_TYPES.has(typeName) || 'radius' in props || 'borderWidth' in props || 'borderColor' in props;

  const showBgImageAssetPicker =
    typeName === 'CodockButton' || typeName === 'CardBox' || typeName === 'PageContainer';
  const showImageSrcAssetPicker = typeName === 'CodockImage';
  const visualAssets = assets.filter((a) => a.kind === 'image' || a.kind === 'background');

  const extraPropEntries = Object.entries(props).filter(([k]) => !HANDLED_STYLE_KEYS.has(k) && !UNSAFE_PROP_KEYS.has(k));

  // CDK-R71-03: leaving an editable field (blur/focusout) closes the undo typing group, so typing
  // again in the same field within 800ms starts a NEW undo entry instead of merging with the old one.
  const handleInspectorBlurCapture = (e: React.FocusEvent<HTMLDivElement>) => {
    if (isInspectorEditableTarget(e.target as unknown as { tagName?: string; type?: string })) {
      inspectorHistoryGrouper.reset();
    }
  };

  return (
    <aside className="fb-inspector" onBlurCapture={handleInspectorBlurCapture}>
      {/* Header */}
      <div className="fb-inspector-header">
        <span className="fb-inspector-title">
          <span className="fb-inspector-title-icon">{getComponentIcon(typeName)}</span>
          <span>{selected.name}</span>
        </span>
        {selected.isDeletable && (
          <button
            type="button"
            className="fb-icon-btn danger"
            onClick={() => actions.delete(selected.id)}
            title="선택 컴포넌트 삭제"
            aria-label="선택 컴포넌트 삭제"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      <div className="fb-inspector-body fb-panel-scroll">
        {/* 0. Component ID & Event Jump-to-Code */}
        {hasCompId && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>컴포넌트 ID & 이벤트</span>
            </div>
            <div className="fb-row">
              <input
                id="fb-inspector-comp-id"
                name="compId"
                type="text"
                className="fb-input"
                style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' }}
                value={String(props.compId ?? '')}
                onChange={(e) => updateProp('compId', e.target.value)}
                placeholder="comp_id"
              />
              <button
                type="button"
                className="fb-icon-btn"
                disabled={!compIdStr}
                onClick={() => {
                  if (!compIdStr || !navigator.clipboard?.writeText) return;
                  void navigator.clipboard.writeText(compIdStr).catch(() => {});
                }}
                title="컴포넌트 ID 복사"
                aria-label="컴포넌트 ID 복사"
              >
                <Copy size={13} />
              </button>
            </div>
            {selected.name === 'CodockButton' && availableScreens && availableScreens.length > 0 && (
              <div className="fb-field" style={{ marginTop: 8 }}>
                <label className="fb-field-label" htmlFor="fb-inspector-navigate-screen">
                  클릭 시 이동할 화면
                </label>
                <select
                  id="fb-inspector-navigate-screen"
                  name="navigateScreen"
                  data-testid="codock-inspector-navigate-screen"
                  className="fb-select"
                  value={String(props.navigateScreen || '')}
                  onChange={(e) => updateProp('navigateScreen', e.target.value)}
                >
                  <option value="">(이동 안 함)</option>
                  {availableScreens.map((scr) => (
                    <option key={scr.id} value={scr.id}>
                      {scr.name} ({scr.id})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {compIdStr && onJumpToCode && (
              <div className="fb-row">
                <button
                  type="button"
                  className="fb-btn fb-btn--ghost-blue fb-btn--full"
                  onClick={() => onJumpToCode(compIdStr, 'click')}
                  title="이 컴포넌트의 클릭 이벤트 핸들러 생성 후 코드로 이동"
                >
                  <Zap size={12} /> onClick 코딩
                </button>
                <button
                  type="button"
                  className="fb-btn fb-btn--full"
                  onClick={() => onJumpToCode(compIdStr, 'change')}
                  title="이 컴포넌트의 값 변경 이벤트 핸들러 생성 후 코드로 이동"
                >
                  onChange 코딩
                </button>
              </div>
            )}
          </section>
        )}

        {/* 1. 위치 및 크기 (Position & Size) */}
        {hasPositionOrSize && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>위치 및 크기</span>
            </div>
            <div className="fb-grid-2">
              {typeof props.x === 'number' && (
                <NumInput prefix="X" value={props.x} max={2000} onChange={(v) => updateProp('x', v)} title="X 좌표 (px)" />
              )}
              {typeof props.y === 'number' && (
                <NumInput prefix="Y" value={props.y} max={2000} onChange={(v) => updateProp('y', v)} title="Y 좌표 (px)" />
              )}
              {typeof props.width === 'number' && (
                <NumInput prefix="W" value={props.width} min={24} max={1600} onChange={(v) => updateProp('width', v)} title="너비 (px)" />
              )}
              {typeof props.height === 'number' && (
                <NumInput prefix="H" value={props.height} min={4} max={1600} onChange={(v) => updateProp('height', v)} title="높이 (px)" />
              )}
              {typeof props.zIndex === 'number' && (
                <NumInput prefix="Z" value={props.zIndex} min={0} max={100} onChange={(v) => updateProp('zIndex', v)} title="레이어 순서 (z-index)" />
              )}
            </div>
            {typeof props.x === 'number' && typeof props.y === 'number' && (
              <div className="fb-segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
                <button
                  type="button"
                  className="fb-seg-btn"
                  style={{ flex: 1 }}
                  onClick={() => updateProp('x', 0)}
                  title="좌측 정렬 (X=0)"
                >
                  좌측
                </button>
                <button
                  type="button"
                  className="fb-seg-btn"
                  style={{ flex: 1 }}
                  onClick={() =>
                    (() => { const w = Number(props.width); const safeW = Number.isFinite(w) && w > 0 ? w : 180; updateProp('x', Math.max(0, Math.round((720 - safeW) / 2 / 8) * 8)); })()
                  }
                  title="가로 중앙 정렬"
                >
                  가로중앙
                </button>
                <button
                  type="button"
                  className="fb-seg-btn"
                  style={{ flex: 1 }}
                  onClick={() => updateProp('y', 0)}
                  title="상단 정렬 (Y=0)"
                >
                  상단
                </button>
                <button
                  type="button"
                  className="fb-seg-btn"
                  style={{ flex: 1 }}
                  onClick={() =>
                    (() => { const h = Number(props.height); const safeH = Number.isFinite(h) && h > 0 ? h : 56; updateProp('y', Math.max(0, Math.round((360 - safeH) / 2 / 8) * 8)); })()
                  }
                  title="세로 중앙 정렬"
                >
                  세로중앙
                </button>
              </div>
            )}
          </section>
        )}

        {/* 2. 정렬 및 간격 (Alignment & Spacing) */}
        {showSpacingSection && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>정렬 및 간격</span>
            </div>

            {hasAlignOrJustify && (
              <div className="fb-grid-2">
                <div className="fb-field">
                  <span className="fb-field-label">가로 배치</span>
                  <div className="fb-segmented" style={{ width: '100%' }}>
                    {[
                      { val: 'flex-start', icon: <AlignHorizontalJustifyStart size={12} />, title: '왼쪽 정렬' },
                      { val: 'center', icon: <AlignHorizontalJustifyCenter size={12} />, title: '가운데 정렬' },
                      { val: 'flex-end', icon: <AlignHorizontalJustifyEnd size={12} />, title: '오른쪽 정렬' },
                      { val: 'space-between', icon: <AlignHorizontalSpaceBetween size={12} />, title: '양끝 정렬' },
                      { val: 'space-evenly', icon: <Space size={12} />, title: '균등 분배' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        className={`fb-seg-btn ${String(props.justify || 'flex-start') === opt.val ? 'active' : ''}`}
                        style={{ flex: 1, padding: 0 }}
                        onClick={() => updateProp('justify', opt.val)}
                        title={opt.title}
                        aria-label={opt.title}
                      >
                        {opt.icon}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="fb-field">
                  <span className="fb-field-label">세로 정렬</span>
                  <select
                    id="fb-inspector-align"
                    name="align"
                    className="fb-select"
                    value={String(props.align || 'center')}
                    onChange={(e) => updateProp('align', e.target.value)}
                  >
                    <option value="flex-start">상단 (Start)</option>
                    <option value="center">가운데 (Center)</option>
                    <option value="flex-end">하단 (End)</option>
                    <option value="stretch">채우기 (Stretch)</option>
                  </select>
                </div>
              </div>
            )}

            <div className={isLayoutContainer ? 'fb-grid-3' : 'fb-grid-2'}>
              {(isLayoutContainer || 'padding' in props || typeName === 'CodockStat') && (
                <NumInput
                  prefix="P"
                  value={Number(props.padding ?? (typeName === 'PageContainer' ? 24 : typeName === 'CardBox' ? 18 : 4))}
                  min={0}
                  max={120}
                  onChange={(v) => updateProp('padding', v)}
                  title="안쪽 여백 (Padding, px)"
                />
              )}
              {!isRoot && typeName !== 'FreeItem' && (
                <NumInput
                  prefix="M"
                  value={Number(props.margin ?? 0)}
                  min={0}
                  max={120}
                  onChange={(v) => updateProp('margin', v)}
                  title="바깥 여백 (Margin, px)"
                />
              )}
              {(isLayoutContainer || 'gap' in props) && (
                <NumInput
                  prefix="G"
                  value={Number(props.gap ?? 10)}
                  min={0}
                  max={96}
                  onChange={(v) => updateProp('gap', v)}
                  title="요소 간격 (Gap, px)"
                />
              )}
            </div>
          </section>
        )}

        {/* 3. 채우기 및 색상 (Fill & Color) */}
        {showFillSection && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>채우기 및 색상</span>
            </div>
            {('background' in props || typeName === 'RowBox' || typeName === 'ColumnBox' || typeName === 'CodockStat') && (
              <ColorField
                label="배경 색상"
                value={String(props.background ?? (typeName === 'CodockStat' ? '#0F172A' : ''))}
                onChange={(v) => updateProp('background', v)}
              />
            )}
            {'color' in props && (
              <ColorField
                label="글자 / 포인트 색상"
                value={String(props.color ?? '#F1F5F9')}
                onChange={(v) => updateProp('color', v)}
              />
            )}
          </section>
        )}

        {/* 4. 타이포그래피 (Typography) */}
        {showTypographySection && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>타이포그래피</span>
            </div>
            <div className="fb-grid-2">
              <div className="fb-field">
                <span className="fb-field-label">크기 (px)</span>
                <NumInput
                  prefix="T"
                  value={Number(props.fontSize ?? (typeName === 'CodockBadge' ? 12 : 14))}
                  min={10}
                  max={72}
                  onChange={(v) => updateProp('fontSize', v)}
                  title="글자 크기 (px)"
                />
              </div>
              <div className="fb-field">
                <span className="fb-field-label">굵기</span>
                <select
                  id="fb-inspector-font-weight"
                  name="fontWeight"
                  className="fb-select"
                  value={String(
                    props.fontWeight ??
                      (props.bold ? 700 : typeName === 'CodockButton' ? 600 : 400)
                  )}
                  onChange={(e) => {
                    const weight = Number(e.target.value);
                    updateProp('fontWeight', weight);
                    if ('bold' in props) updateProp('bold', weight >= 600);
                  }}
                >
                  <option value="400">Regular (400)</option>
                  <option value="500">Medium (500)</option>
                  <option value="600">SemiBold (600)</option>
                  <option value="700">Bold (700)</option>
                </select>
              </div>
            </div>

            {(typeName === 'CodockText' || typeName === 'FreeItem') && (
              <div className="fb-field">
                <span className="fb-field-label">텍스트 정렬</span>
                <div className="fb-segmented" style={{ width: '100%' }}>
                  {[
                    { val: 'left', icon: <AlignLeft size={13} />, title: '왼쪽 정렬' },
                    { val: 'center', icon: <AlignCenter size={13} />, title: '가운데 정렬' },
                    { val: 'right', icon: <AlignRight size={13} />, title: '오른쪽 정렬' },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      className={`fb-seg-btn ${String(props.align || 'left') === opt.val ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => updateProp('align', opt.val)}
                      title={opt.title}
                      aria-label={opt.title}
                    >
                      {opt.icon}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* 5. 테두리 및 모서리 (Border & Corner Radius) */}
        {showBorderSection && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>테두리 및 모서리</span>
            </div>
            <div className="fb-grid-2">
              <div className="fb-field">
                <span className="fb-field-label">모서리 (px)</span>
                <NumInput
                  prefix="R"
                  value={Number(props.radius ?? 8)}
                  min={0}
                  max={999}
                  onChange={(v) => updateProp('radius', v)}
                  title="모서리 둥글기 (px)"
                />
              </div>
              <div className="fb-field">
                <span className="fb-field-label">테두리 두께</span>
                <NumInput
                  prefix="B"
                  value={Number(props.borderWidth ?? (typeName === 'RowBox' || typeName === 'ColumnBox' ? 0 : 1))}
                  min={0}
                  max={12}
                  onChange={(v) => updateProp('borderWidth', v)}
                  title="테두리 두께 (px)"
                />
              </div>
            </div>
            <ColorField
              label="테두리 색상"
              value={String(props.borderColor ?? '#334155')}
              onChange={(v) => updateProp('borderColor', v)}
            />
          </section>
        )}

        {/* 5.5 에셋 이미지 / 배경 이미지 연결 */}
        {(showImageSrcAssetPicker || showBgImageAssetPicker) && visualAssets.length > 0 && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>{showImageSrcAssetPicker ? '이미지 에셋 연결' : '배경 이미지 (에셋)'}</span>
            </div>
            <div className="fb-field">
              <select
                id="fb-inspector-asset-picker"
                name="assetPicker"
                className="fb-select"
                value={String(showImageSrcAssetPicker ? (props.src ?? '') : (props.backgroundImage ?? ''))}
                onChange={(e) =>
                  updateProp(showImageSrcAssetPicker ? 'src' : 'backgroundImage', e.target.value)
                }
              >
                <option value="">{showImageSrcAssetPicker ? 'URL 직접 입력 사용' : '없음 (단색 배경)'}</option>
                {visualAssets.map((a) => (
                  <option key={a.id} value={makeAssetRef(a.id)}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </section>
        )}

        {/* 6. 컴포넌트 고유 속성 (Component-Specific Props) */}
        {extraPropEntries.length > 0 && (
          <section className="fb-section">
            <div className="fb-section-header">
              <span>컴포넌트 속성</span>
            </div>
            {extraPropEntries.map(([key, val]) => {
              const label = PROP_LABELS[key] || key;

              if (typeof val === 'boolean') {
                return (
                  <label key={key} className="fb-toggle-row">
                    <span>{label}</span>
                    <input
                      name={`fb-prop-${key}`}
                      type="checkbox"
                      checked={val}
                      onChange={(e) => updateProp(key, e.target.checked)}
                    />
                  </label>
                );
              }

              if (key === 'kind') {
                return (
                  <div key={key} className="fb-field">
                    <span className="fb-field-label">{label}</span>
                    <select
                      name={`fb-prop-${key}`}
                      className="fb-select"
                      value={String(val)}
                      onChange={(e) => updateProp(key, e.target.value)}
                    >
                      <option value="box">박스 (Box)</option>
                      <option value="text">텍스트 (Text)</option>
                      <option value="button">버튼 (Button)</option>
                    </select>
                  </div>
                );
              }

              if (key === 'variant') {
                return (
                  <div key={key} className="fb-field">
                    <span className="fb-field-label">{label}</span>
                    <select
                      name={`fb-prop-${key}`}
                      className="fb-select"
                      value={String(val)}
                      onChange={(e) => updateProp(key, e.target.value)}
                    >
                      <option value="primary">Primary (Blue)</option>
                      <option value="success">Success (Green)</option>
                      <option value="secondary">Secondary (Dark)</option>
                      <option value="danger">Danger (Red)</option>
                    </select>
                  </div>
                );
              }

              if (key === 'tone') {
                return (
                  <div key={key} className="fb-field">
                    <span className="fb-field-label">{label}</span>
                    <select
                      name={`fb-prop-${key}`}
                      className="fb-select"
                      value={String(val)}
                      onChange={(e) => updateProp(key, e.target.value)}
                    >
                      <option value="info">정보 (Blue)</option>
                      <option value="success">성공 (Green)</option>
                      <option value="warn">경고 (Amber)</option>
                      <option value="danger">위험 (Red)</option>
                    </select>
                  </div>
                );
              }

              if (typeof val === 'number') {
                return (
                  <div key={key} className="fb-field">
                    <span className="fb-field-label">{label}</span>
                    <NumInput
                      prefix="#"
                      value={val}
                      min={0}
                      max={key === 'value' ? 100 : 1000}
                      onChange={(v) => updateProp(key, v)}
                    />
                  </div>
                );
              }

              return (
                <div key={key} className="fb-field">
                  <span className="fb-field-label">{label}</span>
                  <input
                    name={`fb-prop-${key}`}
                    type="text"
                    className="fb-input"
                    value={String(val ?? '')}
                    onChange={(e) => updateProp(key, e.target.value)}
                  />
                </div>
              );
            })}
          </section>
        )}
      </div>
    </aside>
  );
};

/* ==========================================================================
   Keyboard Shortcuts & External JSON Sync Bridges
   ========================================================================== */
const KeyboardShortcutsBridge: React.FC = () => {
  const { actions, query, selectedId } = useEditor((state) => ({
    selectedId: state.events.selected.values().next().value as string | undefined,
  }));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest?.('.monaco-editor, .blocklyWorkspace, [role="dialog"]')) ||
          Boolean(target.closest?.('.codock-blockly-shell')) ||
          Boolean(target.closest?.('[role="alertdialog"]')))
      ) {
        return;
      }
      // CDK-R60-05: walk ancestors so display:none on a parent container does not trigger false modal blocks
      if (
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[aria-modal="true"]')) &&
        Array.from(document.querySelectorAll('[aria-modal="true"]')).some((el) => {
          if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return true;
          let cur: Element | null = el;
          while (cur) {
            if (cur.hasAttribute('inert') || cur.getAttribute('aria-hidden') === 'true') return false;
            const style = window.getComputedStyle(cur);
            if (!(style.display !== 'none' && style.visibility !== 'hidden')) return false;
            cur = cur.parentElement;
          }
          return true;
        })
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
        if (!selectedId) return;
        try {
          const nodes = query.getNodes();
          const node = nodes[selectedId];
          if (!node) return;
          const isFreeItem = node.data.type === FreeItem || node.data.name === 'FreeItem';
          const parentId = node.data.parent;
          const parentNode = parentId ? nodes[parentId] : null;
          const isInFreeCanvas =
            !!parentId &&
            !!parentNode &&
            (parentNode.data.type === FreeCanvas || parentNode.data.name === 'FreeCanvas');

          if (isFreeItem && isInFreeCanvas) {
            e.preventDefault();
            const srcProps = (node.data.props || {}) as Record<string, unknown>;
            const nextCompId = makeUniqueCompId('item', nodes);
            const nextProps = {
              ...srcProps,
              compId: nextCompId,
              x: Math.max(0, (Number.isFinite(Number(srcProps.x)) ? Number(srcProps.x) : 24) + 16),
              y: Math.max(0, (Number.isFinite(Number(srcProps.y)) ? Number(srcProps.y) : 24) + 16),
            };
            const tree = query.parseReactElement(<FreeItem {...nextProps} />).toNodeTree();
            actions.addNodeTree(tree, parentId);
            actions.selectNode(tree.rootNodeId);
          }
        } catch {
          // node may no longer exist
        }
        return;
      }

      if (e.key === 'Escape' && selectedId) {
        e.preventDefault();
        e.stopPropagation();
        try {
          actions.selectNode(undefined);
        } catch {
          // ignore deselect failure
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        try {
          if (e.shiftKey) {
            if (query.history.canRedo()) {
              e.preventDefault();
              inspectorHistoryGrouper.reset();
              actions.history.redo();
            }
          } else if (query.history.canUndo()) {
            e.preventDefault();
            inspectorHistoryGrouper.reset();
            actions.history.undo();
          }
        } catch {
          // ignore history failure
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'y') {
        try {
          if (query.history.canRedo()) {
            e.preventDefault();
            inspectorHistoryGrouper.reset();
            actions.history.redo();
          }
        } catch {
          // ignore history failure
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (!selectedId) return;
      try {
        if (query.node(selectedId).isDeletable()) {
          e.preventDefault();
          actions.delete(selectedId);
        }
      } catch {
        // node may no longer exist
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, actions, query]);

  return null;
};

export const MAX_CRAFT_UI_JSON_BYTES = 2 * 1024 * 1024;

/** CDK-R80-02 — Figma layout layer list: selects the canvas node whose compId matches. */
const ExternalSelectionBridge: React.FC<{ compId?: string | null }> = ({ compId }) => {
  const { actions, query } = useEditor();
  // CDK-R81-audit: `useEditor()` returns a fresh `actions` object on every render, so this
  // effect re-runs on unrelated re-renders of the canvas. Apply each compId only once —
  // otherwise every re-render would re-select the last layer-list pick and fight the
  // user's own canvas selection.
  const lastAppliedCompIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!compId) {
      lastAppliedCompIdRef.current = null;
      return;
    }
    if (lastAppliedCompIdRef.current === compId) return;
    try {
      const nodes = query.getNodes() as Record<string, { data?: { props?: Record<string, unknown> } }>;
      const match = Object.keys(nodes).find(
        (id) => String(nodes[id]?.data?.props?.compId ?? '') === compId,
      );
      lastAppliedCompIdRef.current = compId;
      if (match) actions.selectNode(match);
    } catch {
      // stale / unknown compId (layer was deleted) — keep the current selection
    }
  }, [compId, actions, query]);
  return null;
};

const ExternalSyncBridge: React.FC<{
  uiJson: string;
  lastEmittedRef: React.MutableRefObject<string>;
}> = ({ uiJson, lastEmittedRef }) => {
  const { actions } = useEditor();

  useEffect(() => {
    if (uiJson && uiJson !== lastEmittedRef.current) {
      if (typeof TextEncoder !== 'undefined' && new TextEncoder().encode(uiJson).byteLength > MAX_CRAFT_UI_JSON_BYTES) {
        return;
      }
      if (uiJson.length > MAX_CRAFT_UI_JSON_BYTES || !isValidCraftUiJson(uiJson)) {
        return;
      }
      try {
        actions.deserialize(uiJson);
        lastEmittedRef.current = uiJson;
        actions.history.clear();
      } catch {
        // ignore malformed external Craft.js tree
      }
    }
  }, [uiJson, actions, lastEmittedRef]);

  return null;
};

const StageAssetDropWrapper: React.FC<{
  className: string;
  children: React.ReactNode;
}> = ({ className, children }) => {
  const { actions, query } = useEditor();
  return (
    <div
      className={className}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(CODOCK_ASSET_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData(CODOCK_ASSET_DRAG_MIME);
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw) as { id?: unknown; kind?: unknown; name?: unknown };
          const assetId = typeof parsed?.id === 'string' ? parsed.id.trim() : '';
          if (!assetId || parsed.kind === 'audio') return;
          const altText =
            typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'asset';
          e.preventDefault();
          const nodes = query.getNodes();
          const nextId = makeUniqueCompId('img', nodes);
          const tree = query
            .parseReactElement(
              <CodockImage compId={nextId} src={makeAssetRef(assetId)} alt={altText} />
            )
            .toNodeTree();
          actions.addNodeTree(tree, 'ROOT');
        } catch {
          // ignore invalid drop payload
        }
      }}
    >
      {children}
    </div>
  );
};

/* ==========================================================================
   Main CraftCanvas Component
   ========================================================================== */
export const CraftCanvas: React.FC<CraftCanvasProps> = React.memo(({
  projectId,
  uiJson,
  widgetUiJson,
  projectKind = 'electron-app',
  compact = false,
  assets = [],
  onChangeAssets,
  onNotify,
  requestedLeftTab = null,
  onLeftTabRequestHandled,
  onChangeUiJson,
  onChangeWidgetUiJson,
  onJumpToCode,
  leftPanelPortalTarget = null,
  inspectorPortalTarget = null,
  externalSelectCompId = null,
  activeSurfaceId = 'main',
  onSurfaceChange,
  availableScreens,
}) => {
  const showWidgetTab = projectKind === 'bodock-web' || projectKind === 'bodock-flutter';
  const [surface, setSurface] = useState<'main' | 'widget'>(() =>
    activeSurfaceId === 'widget' ? 'widget' : 'main',
  );
  const [widgetPreset, setWidgetPreset] = useState<WidgetPreset>('medium');
  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [zoom, setZoom] = useState<number>(1);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const artboardFrameRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSurface(activeSurfaceId === 'widget' ? 'widget' : 'main');
  }, [activeSurfaceId]);

  const handleSurfaceSelect = useCallback(
    (next: 'main' | 'widget') => {
      setSurface(next);
      onSurfaceChange?.(next === 'widget' ? 'widget' : 'main');
    },
    [onSurfaceChange],
  );

  const activeSurface = resolveCanvasSurface({
    activeSurfaceId,
    internalSurface: surface,
    showWidgetTab,
    controlled: typeof onSurfaceChange === 'function',
  });
  const rawActiveJson = activeSurface === 'widget' ? (widgetUiJson || STARTER_WIDGET_UI_JSON) : uiJson;
  const activeJson = useMemo(() => {
    const fallback = activeSurface === 'widget' ? STARTER_WIDGET_UI_JSON : EMPTY_CANVAS_JSON;
    if (typeof rawActiveJson !== 'string' || !rawActiveJson) return fallback;
    const rawByteLen =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(rawActiveJson).byteLength
        : rawActiveJson.length * 3;
    if (rawActiveJson.length > MAX_CRAFT_UI_JSON_BYTES || rawByteLen > MAX_CRAFT_UI_JSON_BYTES) return fallback;
    return isValidCraftUiJson(rawActiveJson) ? rawActiveJson : fallback;
  }, [activeSurface, rawActiveJson]);
  const lastEmittedRef = useRef<string>(activeJson);
  const prevSurfaceRef = useRef<'main' | 'widget'>(activeSurface);
  if (prevSurfaceRef.current !== activeSurface) {
    prevSurfaceRef.current = activeSurface;
    lastEmittedRef.current = activeJson;
  }

  const frameMaxWidth: number | string =
    activeSurface === 'widget'
      ? WIDGET_PRESET_WIDTHS[widgetPreset]
      : viewport === 'mobile'
        ? 390
        : viewport === 'tablet'
          ? 680
          : viewport === 'fit'
            ? '100%'
            : 880;

  const artboardLabel =
    activeSurface === 'widget'
      ? `홈 위젯 · ${widgetPreset}`
      : viewport === 'mobile'
        ? 'Mobile Frame'
        : viewport === 'tablet'
          ? 'Tablet Frame'
          : viewport === 'fit'
            ? 'Responsive Frame'
            : 'Desktop Frame';

  const artboardDims =
    typeof frameMaxWidth === 'number' ? `${frameMaxWidth}px` : '100% Fit';

  const wrapTransformStyle: React.CSSProperties = {
    maxWidth: frameMaxWidth,
    transform: `scale(${zoom})`,
  };

  const renderStage = () => (
    <StageAssetDropWrapper className={`fb-stage ${showGrid ? 'fb-stage--grid' : ''}`}>
      <div className="fb-artboard-wrap" style={wrapTransformStyle}>
        <ArtboardHeader title={artboardLabel} dims={artboardDims} />
        <div
          ref={artboardFrameRef}
          className={`fb-artboard-frame ${activeSurface === 'widget' ? 'fb-artboard-frame--widget' : ''}`}
        >
          <div className="fb-artboard-inner">
            <Frame data={activeJson}>
              <Element is={PageContainer} canvas />
            </Frame>
          </div>
          <CanvasSelectionOverlay
            frameRef={artboardFrameRef}
            zoom={zoom}
            showGuides={showGrid}
          />
        </div>
      </div>
    </StageAssetDropWrapper>
  );

  return (
    <CodockAssetsContext.Provider value={assets}>
      <CodockScreensContext.Provider value={availableScreens ?? []}>
      <Editor
        key={activeSurface}
        resolver={CODOCK_CRAFT_RESOLVER}
        onNodesChange={(query) => {
          const serialized = query.serialize();
          if (serialized !== lastEmittedRef.current) {
            lastEmittedRef.current = serialized;
            if (activeSurface === 'widget') {
              onChangeWidgetUiJson?.(serialized);
            } else {
              onChangeUiJson(serialized);
            }
          }
        }}
      >
        <ExternalSyncBridge uiJson={activeJson} lastEmittedRef={lastEmittedRef} />
        <ExternalSelectionBridge compId={externalSelectCompId} />
        <KeyboardShortcutsBridge />
        {compact ? (
          <div className="fb-root fb-root--compact">
            <StageToolbar
              viewport={viewport}
              onViewport={setViewport}
              surface={activeSurface}
              onSurface={handleSurfaceSelect}
              showWidgetTab={showWidgetTab}
              widgetPreset={widgetPreset}
              onWidgetPreset={setWidgetPreset}
              zoom={zoom}
              onZoom={setZoom}
              showGrid={showGrid}
              onToggleGrid={() => setShowGrid((g) => !g)}
            />
            {renderStage()}
          </div>
        ) : (
          <div className={`fb-root${leftPanelPortalTarget || inspectorPortalTarget ? ' fb-root--figma-shell' : ''}`}>
            {leftPanelPortalTarget
              ? createPortal(
                  <PaletteAndLayers
                    projectId={projectId}
                    assets={assets}
                    onChangeAssets={onChangeAssets}
                    onNotify={onNotify}
                    requestedTab={requestedLeftTab}
                    onTabRequestHandled={onLeftTabRequestHandled}
                  />,
                  leftPanelPortalTarget,
                )
              : (
                  <PaletteAndLayers
                    projectId={projectId}
                    assets={assets}
                    onChangeAssets={onChangeAssets}
                    onNotify={onNotify}
                    requestedTab={requestedLeftTab}
                    onTabRequestHandled={onLeftTabRequestHandled}
                  />
                )}
            <div className="fb-center-col">
              <StageToolbar
                viewport={viewport}
                onViewport={setViewport}
                surface={activeSurface}
                onSurface={handleSurfaceSelect}
                showWidgetTab={showWidgetTab}
                widgetPreset={widgetPreset}
                onWidgetPreset={setWidgetPreset}
                zoom={zoom}
                onZoom={setZoom}
                showGrid={showGrid}
                onToggleGrid={() => setShowGrid((g) => !g)}
              />
              {renderStage()}
            </div>
            {inspectorPortalTarget
              ? createPortal(<Inspector assets={assets} onJumpToCode={onJumpToCode} />, inspectorPortalTarget)
              : <Inspector assets={assets} onJumpToCode={onJumpToCode} />}
          </div>
        )}
      </Editor>
      </CodockScreensContext.Provider>
    </CodockAssetsContext.Provider>
  );
});

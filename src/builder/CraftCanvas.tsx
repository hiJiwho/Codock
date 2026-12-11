import React, { useEffect, useRef, useState } from 'react';
import { Editor, Frame, Element, useEditor } from '@craftjs/core';
import {
  AlertCircle,
  AlignLeft,
  AppWindow,
  BarChart3,
  Box,
  ChevronDownSquare,
  Columns,
  Copy,
  Eraser,
  Gauge,
  Grid3x3,
  Image as ImageIcon,
  LayoutGrid,
  LayoutPanelTop,
  Minus,
  Monitor,
  MousePointerClick,
  Redo2,
  Search,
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
import type { ProjectKind } from '../types/project';
import { STARTER_WIDGET_UI_JSON } from '../utils/uiTreeUtils';
import {
  CODOCK_CRAFT_RESOLVER,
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

interface CraftCanvasProps {
  uiJson: string;
  widgetUiJson?: string;
  projectKind?: ProjectKind;
  compact?: boolean;
  onChangeUiJson: (json: string) => void;
  onChangeWidgetUiJson?: (json: string) => void;
  onJumpToCode?: (compId: string, eventType: 'click' | 'change') => void;
}

const PROP_LABELS: Record<string, string> = {
  compId: '컴포넌트 ID (코드/블록 연동)',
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
  fontSize: '글자 크기 (px)',
  bold: '굵게 (Bold)',
  color: '포인트 / 글자 색',
  background: '배경 색상',
  padding: '안쪽 여백 (px)',
  gap: '요소 간격 (px)',
  radius: '모서리 둥글기 (px)',
  height: '높이 (px)',
  width: '너비 (px)',
  x: 'X 좌표 (px)',
  y: 'Y 좌표 (px)',
  zIndex: '레이어 순서 (z-index)',
  kind: '요소 타입 (box/text/button)',
  align: '정렬',
  justify: '가로 배치',
  variant: '버튼 스타일',
  tone: '알림 종류',
};

const COLOR_PRESETS = ['#3B82F6', '#22D3EE', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#F1F5F9', '#111827'];

function makeUniqueCompId(
  prefix: string,
  existingNodes: Record<string, { data: { props: Record<string, unknown> } }>
): string {
  const used = new Set(Object.values(existingNodes).map((n) => String(n.data?.props?.compId || '')));
  let i = 1;
  while (used.has(`${prefix}_${i}`)) i++;
  return `${prefix}_${i}`;
}

interface PaletteDef {
  key: string;
  category: '레이아웃' | '기본 UI' | '입력 폼' | '데이터';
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
  // 기본 UI
  { key: 'text', category: '기본 UI', label: '텍스트', prefix: 'txt', icon: <Type size={14} />, buildElement: (c) => <CodockText compId={c} text="새 텍스트" /> },
  { key: 'button', category: '기본 UI', label: '버튼', prefix: 'btn', icon: <MousePointerClick size={14} />, buildElement: (c) => <CodockButton compId={c} label="실행 버튼" /> },
  { key: 'badge', category: '기본 UI', label: '배지', prefix: 'badge', icon: <Tag size={14} />, buildElement: (c) => <CodockBadge compId={c} text="NEW" /> },
  { key: 'alert', category: '기본 UI', label: '알림 배너', prefix: 'alert', icon: <AlertCircle size={14} />, buildElement: (c) => <CodockAlert compId={c} /> },
  { key: 'image', category: '기본 UI', label: '이미지', prefix: 'img', icon: <ImageIcon size={14} />, buildElement: (c) => <CodockImage compId={c} /> },
  // 입력 폼
  { key: 'input', category: '입력 폼', label: '입력창', prefix: 'input', icon: <TextCursorInput size={14} />, buildElement: (c) => <CodockInput compId={c} /> },
  { key: 'textarea', category: '입력 폼', label: '메모장', prefix: 'memo', icon: <AlignLeft size={14} />, buildElement: (c) => <CodockTextarea compId={c} /> },
  { key: 'switch', category: '입력 폼', label: '토글', prefix: 'switch', icon: <ToggleRight size={14} />, buildElement: (c) => <CodockSwitch compId={c} /> },
  { key: 'select', category: '입력 폼', label: '드롭다운', prefix: 'select', icon: <ChevronDownSquare size={14} />, buildElement: (c) => <CodockSelect compId={c} /> },
  // 데이터
  { key: 'stat', category: '데이터', label: 'KPI 수치', prefix: 'stat', icon: <BarChart3 size={14} />, buildElement: (c) => <CodockStat compId={c} /> },
  { key: 'progress', category: '데이터', label: '진행률 바', prefix: 'prog', icon: <Gauge size={14} />, buildElement: (c) => <CodockProgress compId={c} /> },
];

const CATEGORIES: Array<PaletteDef['category']> = ['레이아웃', '기본 UI', '입력 폼', '데이터'];

type WidgetPreset = 'micro' | 'small' | 'medium' | 'large';
const WIDGET_PRESET_WIDTHS: Record<WidgetPreset, number> = {
  micro: 190,
  small: 290,
  medium: 360,
  large: 560,
};

const StageToolbar: React.FC<{
  viewport: 'desktop' | 'tablet' | 'mobile';
  onViewport: (v: 'desktop' | 'tablet' | 'mobile') => void;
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

  return (
    <div className="craft-compact-bar" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {showWidgetTab && (
          <div style={{ display: 'flex', gap: 2, marginRight: 6, background: '#0B1120', padding: 2, borderRadius: 6, border: '1px solid #1E293B' }}>
            <button
              type="button"
              className={`btn btn-sm ${surface === 'main' ? 'btn-primary' : ''}`}
              onClick={() => onSurface('main')}
              title="메인 앱 화면 설계"
            >
              <AppWindow size={12} /> 메인 화면
            </button>
            <button
              type="button"
              className={`btn btn-sm ${surface === 'widget' ? 'btn-cyan' : ''}`}
              onClick={() => onSurface('widget')}
              title="Bo-dock 홈 위젯 별도 설계"
            >
              <LayoutPanelTop size={12} /> 홈 위젯
            </button>
          </div>
        )}
        <button type="button" className="btn btn-sm" disabled={!canUndo} onClick={() => actions.history.undo()} title="실행 취소">
          <Undo2 size={12} />
        </button>
        <button type="button" className="btn btn-sm" disabled={!canRedo} onClick={() => actions.history.redo()} title="다시 실행">
          <Redo2 size={12} />
        </button>
        {selectedId && query.node(selectedId).isDeletable() && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => actions.delete(selectedId)}
            title="선택 컴포넌트 삭제"
          >
            <Trash2 size={12} /> 삭제
          </button>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {surface === 'widget' ? (
          <>
            {(['micro', 'small', 'medium', 'large'] as WidgetPreset[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`btn btn-sm ${widgetPreset === p ? 'btn-cyan' : ''}`}
                onClick={() => onWidgetPreset(p)}
              >
                {p}
              </button>
            ))}
          </>
        ) : (
          <>
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'desktop' ? 'btn-primary' : ''}`}
              onClick={() => onViewport('desktop')}
              title="데스크톱 너비"
            >
              <Monitor size={12} />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'tablet' ? 'btn-primary' : ''}`}
              onClick={() => onViewport('tablet')}
              title="태블릿 너비 (680px)"
            >
              <Tablet size={12} />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'mobile' ? 'btn-primary' : ''}`}
              onClick={() => onViewport('mobile')}
              title="모바일 너비 (390px)"
            >
              <Smartphone size={12} />
            </button>
          </>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button type="button" className="btn btn-sm" onClick={() => onZoom(Math.max(0.5, Number((zoom - 0.1).toFixed(2))))} title="축소">
          <ZoomOut size={12} />
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onZoom(1)} title="100% 초기화" style={{ minWidth: 44 }}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onZoom(Math.min(1.5, Number((zoom + 0.1).toFixed(2))))} title="확대">
          <ZoomIn size={12} />
        </button>
        <button
          type="button"
          className={`btn btn-sm ${showGrid ? 'btn-primary' : ''}`}
          onClick={onToggleGrid}
          title="Figma/PPT 도트 그리드 토글"
        >
          <Grid3x3 size={12} />
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => actions.deserialize(EMPTY_CANVAS_JSON)}
          title="캔버스 비우기"
        >
          <Eraser size={12} />
        </button>
      </div>
    </div>
  );
};

const PaletteAndLayers: React.FC = () => {
  const [tab, setTab] = useState<'palette' | 'layers'>('palette');
  const [searchQuery, setSearchQuery] = useState('');
  const { connectors, actions, query, selectedId, layers } = useEditor((state) => {
    const [sel] = state.events.selected;
    const list = Object.entries(state.nodes).map(([id, node]) => ({
      id,
      name: node.data.displayName || node.data.name,
      compId: String(node.data.props?.compId || id),
    }));
    return { selectedId: sel || null, layers: list };
  });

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

  return (
    <aside className="craft-sidebar" style={{ width: '100%' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
        <button
          type="button"
          className={`btn btn-sm ${tab === 'palette' ? 'btn-primary' : ''}`}
          onClick={() => setTab('palette')}
        >
          컴포넌트 ({PALETTE_DEFS.length})
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tab === 'layers' ? 'btn-primary' : ''}`}
          onClick={() => setTab('layers')}
        >
          레이어 ({layers.length})
        </button>
      </div>

      {tab === 'palette' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="palette-search-box">
            <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              type="text"
              className="palette-search-input"
              placeholder="컴포넌트 이름/카테고리 검색..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="palette-search-clear"
                onClick={() => setSearchQuery('')}
                title="검색어 지우기"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {filteredDefs.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12, textAlign: 'center', padding: '16px 6px' }}>
              일치하는 컴포넌트가 없습니다.
            </div>
          ) : (
            CATEGORIES.map((cat) => {
              const items = filteredDefs.filter((d) => d.category === cat);
              if (items.length === 0) return null;
              return (
                <div key={cat} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="panel-heading">{cat}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    {items.map((def) => (
                      <div
                        key={def.key}
                        className="palette-item"
                        style={{ padding: '7px 8px', fontSize: 12 }}
                        onClick={() => quickAdd(def)}
                        title="클릭하거나 드래그해서 추가"
                        ref={(ref) => {
                          if (ref) {
                            connectors.create(ref, () =>
                              def.buildElement(makeUniqueCompId(def.prefix, query.getNodes()))
                            );
                          }
                        }}
                      >
                        <span style={{ color: 'var(--cyan)', display: 'flex' }}>{def.icon}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {def.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="layer-list">
          {layers.map((layer) => (
            <button
              key={layer.id}
              type="button"
              className={`layer-item ${selectedId === layer.id ? 'active' : ''}`}
              onClick={() => actions.selectNode(layer.id)}
            >
              <span>{layer.name}</span>
              <span style={{ fontSize: 10.5, opacity: 0.7 }}>{layer.compId}</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
};

const Inspector: React.FC<{
  onJumpToCode?: (compId: string, eventType: 'click' | 'change') => void;
}> = ({ onJumpToCode }) => {
  const { selected, actions } = useEditor((state, query) => {
    const [currentNodeId] = state.events.selected;
    if (!currentNodeId || !state.nodes[currentNodeId]) return { selected: null };
    const node = state.nodes[currentNodeId];
    return {
      selected: {
        id: currentNodeId,
        name: node.data.displayName || node.data.name,
        props: node.data.props as Record<string, unknown>,
        isDeletable: query.node(currentNodeId).isDeletable(),
      },
    };
  });

  if (!selected) {
    return (
      <aside className="craft-inspector">
        <div className="panel-heading">속성 인스펙터</div>
        <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.55 }}>
          캔버스에서 요소를 클릭하면 <strong>컴포넌트 ID</strong>, 텍스트, 색상, 크기를 바로 편집할 수 있습니다.
        </p>
      </aside>
    );
  }

  const updateProp = (key: string, value: unknown) => {
    actions.setProp(selected.id, (props: Record<string, unknown>) => {
      props[key] = value;
    });
  };

  return (
    <aside className="craft-inspector">
      <div className="panel-heading">
        <span style={{ color: 'var(--cyan)' }}>{selected.name}</span>
        {selected.isDeletable && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => actions.delete(selected.id)}
          >
            <Trash2 size={12} /> 삭제
          </button>
        )}
      </div>

      {Object.entries(selected.props).map(([key, val]) => {
        if (key === 'children') return null;
        const label = PROP_LABELS[key] || key;

        if (key === 'compId') {
          const idStr = String(val ?? '').trim();
          return (
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  className="field-input"
                  value={String(val ?? '')}
                  onChange={(e) => updateProp(key, e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void navigator.clipboard.writeText(idStr)}
                  title="컴포넌트 ID 복사"
                >
                  <Copy size={12} />
                </button>
              </div>
              {idStr && onJumpToCode && (
                <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-cyan btn-sm"
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => onJumpToCode(idStr, 'click')}
                    title="이 컴포넌트의 클릭 이벤트 핸들러 생성 후 코드로 이동"
                  >
                    <Zap size={12} /> 클릭 코딩
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => onJumpToCode(idStr, 'change')}
                    title="이 컴포넌트의 값 변경 이벤트 핸들러 생성 후 코드로 이동"
                  >
                    변경 코딩
                  </button>
                </div>
              )}
              {typeof selected.props.x === 'number' && typeof selected.props.y === 'number' && (
                <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                    onClick={() => updateProp('x', 0)}
                    title="좌측 정렬 (X=0)"
                  >
                    좌측
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                    onClick={() =>
                      updateProp('x', Math.max(0, Math.round((720 - Number(selected.props.width || 180)) / 2 / 8) * 8))
                    }
                    title="가로 중앙 정렬"
                  >
                    가로중앙
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                    onClick={() => updateProp('y', 0)}
                    title="상단 정렬 (Y=0)"
                  >
                    상단
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                    onClick={() =>
                      updateProp('y', Math.max(0, Math.round((360 - Number(selected.props.height || 56)) / 2 / 8) * 8))
                    }
                    title="세로 중앙 정렬"
                  >
                    세로중앙
                  </button>
                </div>
              )}
            </div>
          );
        }

        if (typeof val === 'boolean') {
          return (
            <label key={key} className="checkbox-pill">
              <input
                type="checkbox"
                checked={val}
                onChange={(e) => updateProp(key, e.target.checked)}
              />
              <span>{label}</span>
            </label>
          );
        }

        if (key === 'kind') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <select className="field-select" value={String(val)} onChange={(e) => updateProp(key, e.target.value)}>
                <option value="box">박스 (Box)</option>
                <option value="text">텍스트 (Text)</option>
                <option value="button">버튼 (Button)</option>
              </select>
            </div>
          );
        }

        if (key === 'variant') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <select className="field-select" value={String(val)} onChange={(e) => updateProp(key, e.target.value)}>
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
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <select className="field-select" value={String(val)} onChange={(e) => updateProp(key, e.target.value)}>
                <option value="info">정보 (Blue)</option>
                <option value="success">성공 (Green)</option>
                <option value="warn">경고 (Amber)</option>
                <option value="danger">위험 (Red)</option>
              </select>
            </div>
          );
        }

        if (key === 'align' || key === 'justify') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <select className="field-select" value={String(val)} onChange={(e) => updateProp(key, e.target.value)}>
                <option value="flex-start">시작 (Left/Top)</option>
                <option value="center">가운데 (Center)</option>
                <option value="flex-end">끝 (Right/Bottom)</option>
                <option value="space-between">양끝 정렬</option>
              </select>
            </div>
          );
        }

        if (key === 'color' || key === 'background') {
          const hex = String(val || '#3B82F6');
          return (
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <div className="color-row">
                <input
                  type="color"
                  className="color-swatch"
                  value={/^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#3B82F6'}
                  onChange={(e) => updateProp(key, e.target.value)}
                />
                <input
                  type="text"
                  className="field-input"
                  value={hex}
                  onChange={(e) => updateProp(key, e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => updateProp(key, c)}
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 5,
                      background: c,
                      border: hex.toLowerCase() === c.toLowerCase() ? '2px solid #fff' : '1px solid #334155',
                      cursor: 'pointer',
                    }}
                    title={c}
                  />
                ))}
              </div>
            </div>
          );
        }

        if (typeof val === 'number') {
          const maxVal =
            key === 'value'
              ? 100
              : key === 'width' || key === 'x'
                ? 800
                : key === 'height' || key === 'y'
                  ? 600
                  : key === 'zIndex'
                    ? 50
                    : key === 'fontSize'
                      ? 44
                      : 48;
          return (
            <div key={key} className="field-group">
              <span className="field-label">
                {label}: <strong>{val}</strong>
              </span>
              <input
                type="range"
                min={0}
                max={maxVal}
                value={val}
                onChange={(e) => updateProp(key, Number(e.target.value))}
              />
            </div>
          );
        }

        return (
          <div key={key} className="field-group">
            <span className="field-label">{label}</span>
            <input
              type="text"
              className="field-input"
              value={String(val ?? '')}
              onChange={(e) => updateProp(key, e.target.value)}
            />
          </div>
        );
      })}
    </aside>
  );
};

const KeyboardShortcutsBridge: React.FC = () => {
  const { actions, query, selectedId } = useEditor((state) => ({
    selectedId: state.events.selected.values().next().value as string | undefined,
  }));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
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
              x: Number(srcProps.x ?? 24) + 16,
              y: Number(srcProps.y ?? 24) + 16,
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

const ExternalSyncBridge: React.FC<{
  uiJson: string;
  lastEmittedRef: React.MutableRefObject<string>;
}> = ({ uiJson, lastEmittedRef }) => {
  const { actions } = useEditor();

  useEffect(() => {
    if (uiJson && uiJson !== lastEmittedRef.current) {
      try {
        JSON.parse(uiJson);
        lastEmittedRef.current = uiJson;
        actions.deserialize(uiJson);
      } catch {
        // ignore
      }
    }
  }, [uiJson, actions, lastEmittedRef]);

  return null;
};

export const CraftCanvas: React.FC<CraftCanvasProps> = ({
  uiJson,
  widgetUiJson,
  projectKind = 'electron-app',
  compact = false,
  onChangeUiJson,
  onChangeWidgetUiJson,
  onJumpToCode,
}) => {
  const showWidgetTab = projectKind === 'bodock-web' || projectKind === 'bodock-flutter';
  const [surface, setSurface] = useState<'main' | 'widget'>('main');
  const [widgetPreset, setWidgetPreset] = useState<WidgetPreset>('medium');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [zoom, setZoom] = useState<number>(1);
  const [showGrid, setShowGrid] = useState<boolean>(true);

  const activeSurface = showWidgetTab ? surface : 'main';
  const activeJson = activeSurface === 'widget' ? (widgetUiJson || STARTER_WIDGET_UI_JSON) : uiJson;
  const lastEmittedRef = useRef<string>(activeJson);

  const frameMaxWidth =
    activeSurface === 'widget'
      ? WIDGET_PRESET_WIDTHS[widgetPreset]
      : viewport === 'mobile'
        ? 390
        : viewport === 'tablet'
          ? 680
          : 880;

  const stageBgStyle: React.CSSProperties = showGrid
    ? {
        flex: 1,
        backgroundImage: 'radial-gradient(rgba(148, 163, 184, 0.22) 1px, transparent 1px)',
        backgroundSize: '18px 18px',
      }
    : { flex: 1 };

  const frameTransformStyle: React.CSSProperties = {
    maxWidth: frameMaxWidth,
    transform: `scale(${zoom})`,
    transformOrigin: 'top center',
    transition: 'transform 0.12s ease, max-width 0.15s ease',
    ...(activeSurface === 'widget'
      ? { border: '2px dashed rgba(34, 211, 238, 0.55)', borderRadius: 16 }
      : {}),
  };

  return (
    <Editor
      resolver={CODOCK_CRAFT_RESOLVER}
      onNodesChange={(query) => {
        const serialized = query.serialize();
        if (serialized !== lastEmittedRef.current) {
          lastEmittedRef.current = serialized;
          if (activeSurface === 'widget' && onChangeWidgetUiJson) {
            onChangeWidgetUiJson(serialized);
          } else {
            onChangeUiJson(serialized);
          }
        }
      }}
    >
      <ExternalSyncBridge uiJson={activeJson} lastEmittedRef={lastEmittedRef} />
      <KeyboardShortcutsBridge />
      {compact ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, width: '100%' }}>
          <StageToolbar
            viewport={viewport}
            onViewport={setViewport}
            surface={activeSurface}
            onSurface={setSurface}
            showWidgetTab={showWidgetTab}
            widgetPreset={widgetPreset}
            onWidgetPreset={setWidgetPreset}
            zoom={zoom}
            onZoom={setZoom}
            showGrid={showGrid}
            onToggleGrid={() => setShowGrid((g) => !g)}
          />
          <div className="craft-stage" style={stageBgStyle}>
            <div className="craft-canvas-frame" style={frameTransformStyle}>
              <Frame data={activeJson}>
                <Element is={PageContainer} canvas />
              </Frame>
            </div>
          </div>
        </div>
      ) : (
        <div className="craft-layout" style={{ gridTemplateColumns: '250px minmax(380px, 1fr) 275px' }}>
          <PaletteAndLayers />
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
            <StageToolbar
              viewport={viewport}
              onViewport={setViewport}
              surface={activeSurface}
              onSurface={setSurface}
              showWidgetTab={showWidgetTab}
              widgetPreset={widgetPreset}
              onWidgetPreset={setWidgetPreset}
              zoom={zoom}
              onZoom={setZoom}
              showGrid={showGrid}
              onToggleGrid={() => setShowGrid((g) => !g)}
            />
            <div className="craft-stage" style={stageBgStyle}>
              <div className="craft-canvas-frame" style={frameTransformStyle}>
                <Frame data={activeJson}>
                  <Element is={PageContainer} canvas />
                </Frame>
              </div>
            </div>
          </div>
          <Inspector onJumpToCode={onJumpToCode} />
        </div>
      )}
    </Editor>
  );
};

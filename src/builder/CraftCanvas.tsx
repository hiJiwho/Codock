import React, { useEffect, useRef } from 'react';
import { Editor, Frame, Element, useEditor } from '@craftjs/core';
import {
  Box,
  Columns,
  LayoutGrid,
  MousePointerClick,
  Plus,
  Redo2,
  Tag,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import {
  CODOCK_CRAFT_RESOLVER,
  PageContainer,
  RowBox,
  ColumnBox,
  CardBox,
  CodockText,
  CodockButton,
  CodockInput,
  CodockBadge,
} from './components';

interface CraftCanvasProps {
  uiJson: string;
  compact?: boolean;
  onChangeUiJson: (json: string) => void;
}

const PROP_LABELS: Record<string, string> = {
  compId: '컴포넌트 ID (TS/블록 연동)',
  text: '텍스트 내용',
  label: '버튼 텍스트',
  title: '카드 제목',
  placeholder: '입력 안내(Placeholder)',
  defaultValue: '기본값',
  inputType: '입력 타입',
  fontSize: '글자 크기 (px)',
  bold: '굵게 (Bold)',
  color: '색상',
  background: '배경 색상',
  padding: '안쪽 여백 (px)',
  gap: '요소 간격 (px)',
  align: '세로 정렬',
  variant: '버튼 스타일',
};

function makeUniqueCompId(prefix: string, existingNodes: Record<string, { data: { props: Record<string, unknown> } }>): string {
  const used = new Set(
    Object.values(existingNodes).map((n) => String(n.data?.props?.compId || ''))
  );
  let i = 1;
  while (used.has(`${prefix}_${i}`)) i++;
  return `${prefix}_${i}`;
}

interface PaletteDef {
  key: string;
  label: string;
  prefix: string;
  icon: React.ReactNode;
  buildElement: (compId: string) => React.ReactElement;
}

const PALETTE_DEFS: PaletteDef[] = [
  {
    key: 'card',
    label: '카드',
    prefix: 'card',
    icon: <LayoutGrid size={14} />,
    buildElement: (compId) => <Element is={CardBox} canvas compId={compId} title="새 카드" />,
  },
  {
    key: 'row',
    label: '가로 행',
    prefix: 'row',
    icon: <Columns size={14} />,
    buildElement: (compId) => <Element is={RowBox} canvas compId={compId} />,
  },
  {
    key: 'col',
    label: '세로 열',
    prefix: 'col',
    icon: <Box size={14} />,
    buildElement: (compId) => <Element is={ColumnBox} canvas compId={compId} />,
  },
  {
    key: 'text',
    label: '텍스트',
    prefix: 'txt',
    icon: <Type size={14} />,
    buildElement: (compId) => <CodockText compId={compId} text="새 텍스트" />,
  },
  {
    key: 'button',
    label: '버튼',
    prefix: 'btn',
    icon: <MousePointerClick size={14} />,
    buildElement: (compId) => <CodockButton compId={compId} label="실행 버튼" />,
  },
  {
    key: 'input',
    label: '입력창',
    prefix: 'input',
    icon: <TextCursorInput size={14} />,
    buildElement: (compId) => <CodockInput compId={compId} placeholder="여기에 입력..." />,
  },
  {
    key: 'badge',
    label: '배지',
    prefix: 'badge',
    icon: <Tag size={14} />,
    buildElement: (compId) => <CodockBadge compId={compId} text="NEW" />,
  },
];

const CompactToolbar: React.FC = () => {
  const { actions, query, canUndo, canRedo } = useEditor((_, q) => ({
    canUndo: q.history.canUndo(),
    canRedo: q.history.canRedo(),
  }));

  const quickAdd = (def: PaletteDef) => {
    const nodes = query.getNodes();
    const nextId = makeUniqueCompId(def.prefix, nodes);
    const tree = query.parseReactElement(def.buildElement(nextId)).toNodeTree();
    actions.addNodeTree(tree, 'ROOT');
  };

  return (
    <div className="craft-compact-bar">
      <button
        type="button"
        className="btn btn-sm"
        disabled={!canUndo}
        onClick={() => actions.history.undo()}
        title="실행 취소"
      >
        <Undo2 size={12} />
      </button>
      <button
        type="button"
        className="btn btn-sm"
        disabled={!canRedo}
        onClick={() => actions.history.redo()}
        title="다시 실행"
      >
        <Redo2 size={12} />
      </button>
      <span style={{ color: 'var(--border-strong)' }}>|</span>
      {PALETTE_DEFS.map((def) => (
        <button
          key={def.key}
          type="button"
          className="btn btn-sm"
          onClick={() => quickAdd(def)}
          title={`${def.label} 클릭해서 바로 추가`}
        >
          <span style={{ color: 'var(--cyan)', display: 'flex' }}>{def.icon}</span>
          <span>{def.label}</span>
        </button>
      ))}
    </div>
  );
};

const PaletteAndLayers: React.FC = () => {
  const { connectors, actions, query, canUndo, canRedo, selectedId, layers } = useEditor(
    (state, q) => {
      const [sel] = state.events.selected;
      const list = Object.entries(state.nodes).map(([id, node]) => ({
        id,
        name: node.data.displayName || node.data.name,
        compId: String(node.data.props?.compId || id),
      }));
      return {
        canUndo: q.history.canUndo(),
        canRedo: q.history.canRedo(),
        selectedId: sel || null,
        layers: list,
      };
    }
  );

  const quickAdd = (def: PaletteDef) => {
    const nodes = query.getNodes();
    const nextId = makeUniqueCompId(def.prefix, nodes);
    const tree = query.parseReactElement(def.buildElement(nextId)).toNodeTree();
    const targetParent =
      selectedId && nodes[selectedId]?.data?.isCanvas ? selectedId : 'ROOT';
    actions.addNodeTree(tree, targetParent);
  };

  return (
    <aside className="craft-sidebar">
      <div className="panel-heading">
        <span>컴포넌트 추가</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!canUndo}
            onClick={() => actions.history.undo()}
            title="실행 취소"
          >
            <Undo2 size={12} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!canRedo}
            onClick={() => actions.history.redo()}
            title="다시 실행"
          >
            <Redo2 size={12} />
          </button>
        </div>
      </div>

      <p style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
        클릭하면 즉시 추가되고, 드래그해서 원하는 위치에 놓을 수도 있습니다.
      </p>

      {PALETTE_DEFS.map((def) => (
        <div
          key={def.key}
          className="palette-item"
          onClick={() => quickAdd(def)}
          ref={(ref) => {
            if (ref) {
              connectors.create(ref, () =>
                def.buildElement(makeUniqueCompId(def.prefix, query.getNodes()))
              );
            }
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: 'var(--cyan)', display: 'flex' }}>{def.icon}</span>
            <span>{def.label}</span>
          </div>
          <Plus size={13} color="#64748B" />
        </div>
      ))}

      <div className="panel-heading" style={{ marginTop: 10 }}>
        <span>레이어 트리 ({layers.length})</span>
      </div>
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
    </aside>
  );
};

const Inspector: React.FC = () => {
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
        <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.5 }}>
          캔버스나 왼쪽 레이어 트리에서 컴포넌트를 선택하면 ID·텍스트·색상·여백을 편집할 수 있습니다.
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
        <span>{selected.name}</span>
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

        if (key === 'variant') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">{label}</span>
              <select
                className="field-select"
                value={String(val)}
                onChange={(e) => updateProp(key, e.target.value)}
              >
                <option value="primary">Primary (Cobalt Blue)</option>
                <option value="secondary">Secondary (Dark Slate)</option>
                <option value="danger">Danger (Red)</option>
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
            </div>
          );
        }

        if (typeof val === 'number') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">
                {label}: <strong>{val}</strong>
              </span>
              <input
                type="range"
                min={0}
                max={key === 'fontSize' ? 42 : 48}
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
        // Ignore invalid intermediate JSON
      }
    }
  }, [uiJson, actions, lastEmittedRef]);

  return null;
};

export const CraftCanvas: React.FC<CraftCanvasProps> = ({
  uiJson,
  compact = false,
  onChangeUiJson,
}) => {
  const lastEmittedRef = useRef<string>(uiJson);

  return (
    <Editor
      resolver={CODOCK_CRAFT_RESOLVER}
      onNodesChange={(query) => {
        const serialized = query.serialize();
        if (serialized !== lastEmittedRef.current) {
          lastEmittedRef.current = serialized;
          onChangeUiJson(serialized);
        }
      }}
    >
      <ExternalSyncBridge uiJson={uiJson} lastEmittedRef={lastEmittedRef} />
      {compact ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, width: '100%' }}>
          <CompactToolbar />
          <div className="craft-stage" style={{ flex: 1 }}>
            <div className="craft-canvas-frame">
              <Frame data={uiJson}>
                <Element is={PageContainer} canvas />
              </Frame>
            </div>
          </div>
        </div>
      ) : (
        <div className="craft-layout">
          <PaletteAndLayers />
          <div className="craft-stage">
            <div className="craft-canvas-frame">
              <Frame data={uiJson}>
                <Element is={PageContainer} canvas />
              </Frame>
            </div>
          </div>
          <Inspector />
        </div>
      )}
    </Editor>
  );
};

import React, { useEffect, useRef } from 'react';
import { Editor, Frame, Element, useEditor } from '@craftjs/core';
import {
  Box,
  Columns,
  LayoutGrid,
  MousePointerClick,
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
  onChangeUiJson: (json: string) => void;
}

const Palette: React.FC = () => {
  const { connectors, actions, canUndo, canRedo } = useEditor((_, query) => ({
    canUndo: query.history.canUndo(),
    canRedo: query.history.canRedo(),
  }));

  const items: Array<{ label: string; icon: React.ReactNode; el: React.ReactElement }> = [
    { label: '카드 (Card)', icon: <LayoutGrid size={15} />, el: <Element is={CardBox} canvas /> },
    { label: '가로 행 (Row)', icon: <Columns size={15} />, el: <Element is={RowBox} canvas /> },
    { label: '세로 열 (Col)', icon: <Box size={15} />, el: <Element is={ColumnBox} canvas /> },
    { label: '텍스트 (Text)', icon: <Type size={15} />, el: <CodockText /> },
    { label: '버튼 (Button)', icon: <MousePointerClick size={15} />, el: <CodockButton /> },
    { label: '입력창 (Input)', icon: <TextCursorInput size={15} />, el: <CodockInput /> },
    { label: '배지 (Badge)', icon: <Tag size={15} />, el: <CodockBadge /> },
  ];

  return (
    <aside className="craft-sidebar">
      <div className="panel-heading">
        <span>컴포넌트 팔레트</span>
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
      <p style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
        캔버스로 드래그해서 Bo-dock / Electron 공용 UI를 조립하세요.
      </p>
      {items.map((item) => (
        <div
          key={item.label}
          className="palette-item"
          ref={(ref) => {
            if (ref) connectors.create(ref, item.el);
          }}
        >
          <span style={{ color: 'var(--cyan)', display: 'flex' }}>{item.icon}</span>
          <span>{item.label}</span>
        </div>
      ))}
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
          캔버스에서 컴포넌트를 클릭하면 ID(코드/블록 연동용)와 스타일 속성을 편집할 수 있습니다.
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

        if (typeof val === 'boolean') {
          return (
            <label key={key} className="checkbox-pill">
              <input
                type="checkbox"
                checked={val}
                onChange={(e) => updateProp(key, e.target.checked)}
              />
              <span>{key}</span>
            </label>
          );
        }

        if (key === 'variant') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">버튼 스타일</span>
              <select
                className="field-select"
                value={String(val)}
                onChange={(e) => updateProp(key, e.target.value)}
              >
                <option value="primary">Primary (Cobalt)</option>
                <option value="secondary">Secondary (Dark)</option>
                <option value="danger">Danger (Red)</option>
              </select>
            </div>
          );
        }

        if (typeof val === 'number') {
          return (
            <div key={key} className="field-group">
              <span className="field-label">{key}</span>
              <input
                type="number"
                className="field-input"
                value={val}
                onChange={(e) => updateProp(key, Number(e.target.value))}
              />
            </div>
          );
        }

        return (
          <div key={key} className="field-group">
            <span className="field-label">
              {key === 'compId' ? '컴포넌트 ID (TS/블록 연동)' : key}
            </span>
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

export const CraftCanvas: React.FC<CraftCanvasProps> = ({ uiJson, onChangeUiJson }) => {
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
      <div className="craft-layout">
        <Palette />
        <div className="craft-stage">
          <div className="craft-canvas-frame">
            <Frame data={uiJson}>
              <Element is={PageContainer} canvas />
            </Frame>
          </div>
        </div>
        <Inspector />
      </div>
    </Editor>
  );
};

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useNode } from '@craftjs/core';

const SNAP = 8;
const CENTER_SNAP_THRESHOLD = 6;
const snapVal = (v: number) => Math.round(v / SNAP) * SNAP;

interface SnapGuides {
  x: number | null;
  y: number | null;
}

interface FreeCanvasContextValue {
  canvasRef: React.RefObject<HTMLDivElement | null>;
  setGuides: (guides: SnapGuides) => void;
}

const FreeCanvasContext = createContext<FreeCanvasContextValue | null>(null);

/* Freeform Figma/PPT Canvas Container */
export const FreeCanvas: React.FC<{
  compId?: string;
  height?: number;
  background?: string;
  radius?: number;
  children?: React.ReactNode;
}> & { craft?: unknown } = ({
  height = 360,
  background = '#0B1220',
  radius = 14,
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [guides, setGuides] = useState<SnapGuides>({ x: null, y: null });

  return (
    <FreeCanvasContext.Provider value={{ canvasRef, setGuides }}>
      <div
        ref={(ref) => {
          canvasRef.current = ref;
          if (ref) connect(drag(ref));
        }}
        style={{
          position: 'relative',
          width: '100%',
          height: `${height}px`,
          background,
          backgroundImage: 'radial-gradient(rgba(148, 163, 184, 0.25) 1px, transparent 1px)',
          backgroundSize: '16px 16px',
          borderRadius: `${radius}px`,
          border: selected
            ? '2px solid #22D3EE'
            : hovered
              ? '1px dashed #38BDF8'
              : '1px solid #1E293B',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 8,
            right: 10,
            fontSize: 10,
            fontWeight: 700,
            color: '#38BDF8',
            background: 'rgba(15, 23, 42, 0.85)',
            padding: '2px 7px',
            borderRadius: 999,
            pointerEvents: 'none',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            zIndex: 20,
          }}
        >
          자유 배치 보드 (Figma / PPT · 8px 스냅)
        </div>

        {/* Visual center alignment snap guides */}
        {guides.x !== null && (
          <div
            style={{
              position: 'absolute',
              left: `${guides.x}px`,
              top: 0,
              bottom: 0,
              width: 1,
              background: '#F43F5E',
              boxShadow: '0 0 6px rgba(244, 63, 94, 0.85)',
              pointerEvents: 'none',
              zIndex: 30,
            }}
          />
        )}
        {guides.y !== null && (
          <div
            style={{
              position: 'absolute',
              top: `${guides.y}px`,
              left: 0,
              right: 0,
              height: 1,
              background: '#F43F5E',
              boxShadow: '0 0 6px rgba(244, 63, 94, 0.85)',
              pointerEvents: 'none',
              zIndex: 30,
            }}
          />
        )}

        {children}
      </div>
    </FreeCanvasContext.Provider>
  );
};

FreeCanvas.craft = {
  displayName: '자유 배치 보드',
  props: {
    compId: 'free_board_1',
    height: 360,
    background: '#0B1220',
    radius: 14,
  },
};

/* Freeform Draggable & Resizable Item inside FreeCanvas */
export const FreeItem: React.FC<{
  compId?: string;
  kind?: 'box' | 'text' | 'button';
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  background?: string;
  color?: string;
  fontSize?: number;
  radius?: number;
  zIndex?: number;
}> & { craft?: unknown } = ({
  kind = 'box',
  text = '자유 배치 요소',
  x = 24,
  y = 24,
  width = 180,
  height = 56,
  background = '#1E293B',
  color = '#F8FAFC',
  fontSize = 14,
  radius = 10,
  zIndex = 1,
}) => {
  const {
    connectors: { connect },
    selected,
    hovered,
    actions: { setProp },
  } = useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));

  const canvasCtx = useContext(FreeCanvasContext);
  const [dragging, setDragging] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const [draftText, setDraftText] = useState(text);
  const startRef = useRef({ mx: 0, my: 0, x: 0, y: 0, w: 0, h: 0 });

  useEffect(() => {
    if (!editingText) setDraftText(text);
  }, [text, editingText]);

  /* Keyboard nudging: Arrow = 8px, Shift+Arrow = 1px */
  useEffect(() => {
    if (!selected || editingText) return;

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

      if (
        e.key !== 'ArrowLeft' &&
        e.key !== 'ArrowRight' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'ArrowDown'
      ) {
        return;
      }

      e.preventDefault();
      const step = e.shiftKey ? 1 : SNAP;
      setProp((props: Record<string, unknown>) => {
        const curX = Number(props.x ?? 0);
        const curY = Number(props.y ?? 0);
        if (e.key === 'ArrowLeft') props.x = Math.max(0, curX - step);
        if (e.key === 'ArrowRight') props.x = Math.max(0, curX + step);
        if (e.key === 'ArrowUp') props.y = Math.max(0, curY - step);
        if (e.key === 'ArrowDown') props.y = Math.max(0, curY + step);
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, editingText, setProp]);

  const commitInlineText = () => {
    setEditingText(false);
    setProp((props: Record<string, unknown>) => {
      props.text = draftText;
    });
  };

  const startMove = (e: React.MouseEvent) => {
    if (editingText) {
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    setDragging(true);
    startRef.current = { mx: e.clientX, my: e.clientY, x, y, w: width, h: height };

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startRef.current.mx;
      const dy = ev.clientY - startRef.current.my;
      const rawX = Math.max(0, startRef.current.x + dx);
      const rawY = Math.max(0, startRef.current.y + dy);

      let nextX = Math.max(0, snapVal(rawX));
      let nextY = Math.max(0, snapVal(rawY));
      let guideX: number | null = null;
      let guideY: number | null = null;

      const canvasEl = canvasCtx?.canvasRef.current;
      if (canvasEl) {
        const centerX = canvasEl.clientWidth / 2;
        const centerY = canvasEl.clientHeight / 2;
        const itemCenterX = rawX + startRef.current.w / 2;
        const itemCenterY = rawY + startRef.current.h / 2;

        if (Math.abs(itemCenterX - centerX) <= CENTER_SNAP_THRESHOLD) {
          nextX = Math.max(0, Math.round(centerX - startRef.current.w / 2));
          guideX = Math.round(centerX);
        }
        if (Math.abs(itemCenterY - centerY) <= CENTER_SNAP_THRESHOLD) {
          nextY = Math.max(0, Math.round(centerY - startRef.current.h / 2));
          guideY = Math.round(centerY);
        }
      }

      canvasCtx?.setGuides({ x: guideX, y: guideY });
      setProp((props: Record<string, unknown>) => {
        props.x = nextX;
        props.y = nextY;
      });
    };

    const onUp = () => {
      setDragging(false);
      canvasCtx?.setGuides({ x: null, y: null });
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startResize = (e: React.MouseEvent, dir: 'se' | 'e' | 's') => {
    e.stopPropagation();
    e.preventDefault();
    startRef.current = { mx: e.clientX, my: e.clientY, x, y, w: width, h: height };

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startRef.current.mx;
      const dy = ev.clientY - startRef.current.my;
      const nextW = dir === 's' ? startRef.current.w : Math.max(48, snapVal(startRef.current.w + dx));
      const nextH = dir === 'e' ? startRef.current.h : Math.max(32, snapVal(startRef.current.h + dy));
      setProp((props: Record<string, unknown>) => {
        if (dir !== 's') props.width = nextW;
        if (dir !== 'e') props.height = nextH;
      });
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resolvedBg =
    kind === 'button' ? '#3B82F6' : kind === 'text' ? 'transparent' : background;

  return (
    <div
      ref={(ref) => {
        if (ref) connect(ref);
      }}
      onMouseDown={startMove}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setDraftText(text);
        setEditingText(true);
      }}
      style={{
        position: 'absolute',
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        height: `${height}px`,
        zIndex,
        background: resolvedBg,
        color,
        fontSize: `${fontSize}px`,
        fontWeight: kind === 'button' ? 700 : 500,
        borderRadius: `${radius}px`,
        border: selected
          ? '2px solid #22D3EE'
          : hovered
            ? '1px dashed #38BDF8'
            : kind === 'text'
              ? '1px dashed rgba(148,163,184,0.35)'
              : '1px solid #334155',
        display: 'flex',
        alignItems: 'center',
        justifyContent: kind === 'text' ? 'flex-start' : 'center',
        padding: '6px 12px',
        cursor: editingText ? 'text' : dragging ? 'grabbing' : 'grab',
        userSelect: editingText ? 'text' : 'none',
        boxShadow: selected ? '0 0 0 3px rgba(34, 211, 238, 0.2)' : undefined,
      }}
    >
      {editingText ? (
        <input
          type="text"
          autoFocus
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onBlur={commitInlineText}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              commitInlineText();
            } else if (e.key === 'Escape') {
              setDraftText(text);
              setEditingText(false);
            }
          }}
          style={{
            width: '100%',
            background: 'rgba(15, 23, 42, 0.65)',
            border: '1px solid #22D3EE',
            borderRadius: 4,
            color,
            fontSize: `${fontSize}px`,
            fontWeight: kind === 'button' ? 700 : 500,
            textAlign: kind === 'text' ? 'left' : 'center',
            padding: '1px 4px',
            outline: 'none',
          }}
        />
      ) : (
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {text}
        </span>
      )}

      {selected && !editingText && (
        <>
          <div
            style={{
              position: 'absolute',
              top: -22,
              left: 0,
              fontSize: 10,
              fontFamily: 'monospace',
              background: '#0F172A',
              color: '#22D3EE',
              padding: '1px 6px',
              borderRadius: 4,
              border: '1px solid #22D3EE',
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
            }}
          >
            X:{x} Y:{y} · {width}×{height}
          </div>
          {/* Right edge resize handle */}
          <div
            onMouseDown={(e) => startResize(e, 'e')}
            title="드래그하여 너비 조절"
            style={{
              position: 'absolute',
              right: -4,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 7,
              height: 18,
              background: '#22D3EE',
              border: '1.5px solid #0F172A',
              borderRadius: 3,
              cursor: 'ew-resize',
            }}
          />
          {/* Bottom edge resize handle */}
          <div
            onMouseDown={(e) => startResize(e, 's')}
            title="드래그하여 높이 조절"
            style={{
              position: 'absolute',
              bottom: -4,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 18,
              height: 7,
              background: '#22D3EE',
              border: '1.5px solid #0F172A',
              borderRadius: 3,
              cursor: 'ns-resize',
            }}
          />
          {/* Bottom-right corner resize handle */}
          <div
            onMouseDown={(e) => startResize(e, 'se')}
            title="드래그하여 크기 조절"
            style={{
              position: 'absolute',
              right: -5,
              bottom: -5,
              width: 11,
              height: 11,
              background: '#22D3EE',
              border: '2px solid #0F172A',
              borderRadius: 3,
              cursor: 'nwse-resize',
            }}
          />
        </>
      )}
    </div>
  );
};

FreeItem.craft = {
  displayName: '자유 배치 요소',
  props: {
    compId: 'free_item_1',
    kind: 'box',
    text: '자유 배치 요소',
    x: 24,
    y: 40,
    width: 180,
    height: 56,
    background: '#1E293B',
    color: '#F8FAFC',
    fontSize: 14,
    radius: 10,
    zIndex: 1,
  },
};

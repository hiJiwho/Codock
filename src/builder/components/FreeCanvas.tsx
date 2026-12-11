import React, { useRef, useState } from 'react';
import { useNode } from '@craftjs/core';

const SNAP = 8;
const snapVal = (v: number) => Math.round(v / SNAP) * SNAP;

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

  return (
    <div
      ref={(ref) => {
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
        }}
      >
        자유 배치 보드 (Figma / PPT · 8px 스냅)
      </div>
      {children}
    </div>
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

  const [dragging, setDragging] = useState(false);
  const startRef = useRef({ mx: 0, my: 0, x: 0, y: 0, w: 0, h: 0 });

  const startMove = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDragging(true);
    startRef.current = { mx: e.clientX, my: e.clientY, x, y, w: width, h: height };

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startRef.current.mx;
      const dy = ev.clientY - startRef.current.my;
      const nextX = Math.max(0, snapVal(startRef.current.x + dx));
      const nextY = Math.max(0, snapVal(startRef.current.y + dy));
      setProp((props: Record<string, unknown>) => {
        props.x = nextX;
        props.y = nextY;
      });
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startResize = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    startRef.current = { mx: e.clientX, my: e.clientY, x, y, w: width, h: height };

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startRef.current.mx;
      const dy = ev.clientY - startRef.current.my;
      const nextW = Math.max(48, snapVal(startRef.current.w + dx));
      const nextH = Math.max(32, snapVal(startRef.current.h + dy));
      setProp((props: Record<string, unknown>) => {
        props.width = nextW;
        props.height = nextH;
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
      style={{
        position: 'absolute',
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        height: `${height}px`,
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
        cursor: dragging ? 'grabbing' : 'grab',
        userSelect: 'none',
        boxShadow: selected ? '0 0 0 3px rgba(34, 211, 238, 0.2)' : undefined,
      }}
    >
      <span>{text}</span>

      {selected && (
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
          <div
            onMouseDown={startResize}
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
  },
};

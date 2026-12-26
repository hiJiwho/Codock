import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNode } from '@craftjs/core';

const SNAP = 8;
const CENTER_SNAP_THRESHOLD = 6;
const DRAG_HISTORY_THROTTLE_MS = 500;
const snapVal = (v: number) => Math.round(v / SNAP) * SNAP;
const safeFiniteNumber = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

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
  borderWidth?: number;
  borderColor?: string;
  margin?: number;
  children?: React.ReactNode;
}> & { craft?: unknown } = ({
  height = 360,
  background = '#0B1220',
  radius = 14,
  borderWidth = 1,
  borderColor = '#1E293B',
  margin = 0,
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
  const [guides, setGuidesState] = useState<SnapGuides>({ x: null, y: null });
  const setGuides = useCallback((next: SnapGuides) => {
    setGuidesState((prev) => (prev.x === next.x && prev.y === next.y ? prev : next));
  }, []);
  const contextValue = useMemo(() => ({ canvasRef, setGuides }), [setGuides]);

  const safeHeight = Math.max(0, safeFiniteNumber(height, 360));
  const safeRadius = Math.max(0, safeFiniteNumber(radius, 14));
  const safeBorderWidth = Math.max(0, safeFiniteNumber(borderWidth, 1));
  const safeMargin = Math.max(0, safeFiniteNumber(margin, 0));

  return (
    <FreeCanvasContext.Provider value={contextValue}>
      <div
        ref={(ref) => {
          canvasRef.current = ref;
          if (ref) connect(drag(ref));
        }}
        className={selected ? 'fb-node-selected' : hovered ? 'fb-node-hover' : ''}
        style={{
          position: 'relative',
          width: '100%',
          height: `${safeHeight}px`,
          margin: safeMargin ? `${safeMargin}px 0` : undefined,
          background,
          backgroundImage: 'radial-gradient(rgba(148, 163, 184, 0.22) 1px, transparent 1px)',
          backgroundSize: '8px 8px',
          borderRadius: `${safeRadius}px`,
          border: selected
            ? '1.5px solid #0D99FF'
            : hovered
              ? '1px solid rgba(13, 153, 255, 0.7)'
              : `${safeBorderWidth}px solid ${borderColor}`,
          overflow: 'hidden',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            fontSize: 10,
            fontWeight: 700,
            color: '#0D99FF',
            background: 'rgba(15, 23, 42, 0.85)',
            padding: '2px 8px',
            borderRadius: 999,
            pointerEvents: 'none',
            border: '1px solid rgba(13, 153, 255, 0.4)',
            zIndex: 20,
          }}
        >
          자유 배치 보드 · 8px 스냅
        </div>

        {/* Visual center alignment snap guides */}
        {guides.x !== null && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: `${guides.x}px`,
              top: 0,
              bottom: 0,
              width: 1,
              background: '#FF3B6B',
              boxShadow: '0 0 4px rgba(255, 59, 107, 0.65)',
              pointerEvents: 'none',
              zIndex: 30,
            }}
          />
        )}
        {guides.y !== null && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: `${guides.y}px`,
              left: 0,
              right: 0,
              height: 1,
              background: '#FF3B6B',
              boxShadow: '0 0 4px rgba(255, 59, 107, 0.65)',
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
  fontWeight?: number;
  align?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  zIndex?: number;
}> & { craft?: unknown } = ({
  compId = 'free_item_1',
  kind = 'box',
  text = '자유 배치 요소',
  x = 24,
  y = 24,
  width = 180,
  height = 56,
  background = '#1E293B',
  color = '#F8FAFC',
  fontSize = 14,
  fontWeight,
  align,
  radius = 10,
  borderWidth = 1,
  borderColor = '#334155',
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
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!editingText) setDraftText(text);
  }, [text, editingText]);

  /* Keyboard nudging: Arrow = 8px, Shift+Arrow = 1px */
  useEffect(() => {
    if (!selected || editingText) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.getAttribute?.('role') === 'separator' ||
          Boolean(target.closest?.('.monaco-editor, .blocklyWorkspace, [role="dialog"], [role="alertdialog"]')) ||
          Boolean(target.closest?.('.codock-blockly-shell')))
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

      if (e.ctrlKey || e.metaKey || e.altKey) return;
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
      const baseX = safeFiniteNumber(x, 0);
      const baseY = safeFiniteNumber(y, 0);
      const nextX =
        e.key === 'ArrowLeft' ? Math.max(0, baseX - step)
        : e.key === 'ArrowRight' ? Math.max(0, baseX + step)
        : baseX;
      const nextY =
        e.key === 'ArrowUp' ? Math.max(0, baseY - step)
        : e.key === 'ArrowDown' ? Math.max(0, baseY + step)
        : baseY;
      // CDK-R60-05: skip no-op clamped nudges so Undo history is not polluted
      if (nextX === baseX && nextY === baseY) return;
      setProp((props: Record<string, unknown>) => {
        const curX = safeFiniteNumber(props.x, 0);
        const curY = safeFiniteNumber(props.y, 0);
        if (e.key === 'ArrowLeft') props.x = Math.max(0, curX - step);
        if (e.key === 'ArrowRight') props.x = Math.max(0, curX + step);
        if (e.key === 'ArrowUp') props.y = Math.max(0, curY - step);
        if (e.key === 'ArrowDown') props.y = Math.max(0, curY + step);
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, editingText, setProp, x, y]);

  const commitInlineText = () => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      return;
    }
    setEditingText(false);
    if (draftText === text) return;
    setProp((props: Record<string, unknown>) => {
      props.text = draftText;
    });
  };

  const startMove = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (editingText) {
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    activeDragCleanupRef.current?.();
    setDragging(true);
    startRef.current = { mx: e.clientX, my: e.clientY, x: safeFiniteNumber(x, 0), y: safeFiniteNumber(y, 0), w: safeFiniteNumber(width, 180), h: safeFiniteNumber(height, 56) };
    let lastCommittedX = startRef.current.x;
    let lastCommittedY = startRef.current.y;

    const resolveScale = () => {
      const el = canvasCtx?.canvasRef.current;
      if (el && el.clientWidth > 0) {
        const rectW = el.getBoundingClientRect().width;
        if (Number.isFinite(rectW) && rectW > 0) {
          const s = rectW / el.clientWidth;
          if (Number.isFinite(s) && s > 0.05) return s;
        }
      }
      return 1;
    };

    const onMove = (ev: MouseEvent) => {
      const scale = resolveScale();
      const dx = (ev.clientX - startRef.current.mx) / scale;
      const dy = (ev.clientY - startRef.current.my) / scale;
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
      if (nextX === lastCommittedX && nextY === lastCommittedY) return;
      lastCommittedX = nextX;
      lastCommittedY = nextY;
      setProp((props: Record<string, unknown>) => {
        props.x = nextX;
        props.y = nextY;
      }, DRAG_HISTORY_THROTTLE_MS);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        if (lastCommittedX !== startRef.current.x || lastCommittedY !== startRef.current.y) {
          setProp((props: Record<string, unknown>) => {
            props.x = startRef.current.x;
            props.y = startRef.current.y;
          });
        }
        cleanup();
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) cleanup();
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
      setDragging(false);
      canvasCtx?.setGuides({ x: null, y: null });
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
  };

  const startResize = (e: React.MouseEvent, dir: 'se' | 'e' | 's') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    activeDragCleanupRef.current?.();
    startRef.current = { mx: e.clientX, my: e.clientY, x: safeFiniteNumber(x, 0), y: safeFiniteNumber(y, 0), w: safeFiniteNumber(width, 180), h: safeFiniteNumber(height, 56) };
    let lastCommittedW = startRef.current.w;
    let lastCommittedH = startRef.current.h;

    const resolveScale = () => {
      const el = canvasCtx?.canvasRef.current;
      if (el && el.clientWidth > 0) {
        const rectW = el.getBoundingClientRect().width;
        if (Number.isFinite(rectW) && rectW > 0) {
          const s = rectW / el.clientWidth;
          if (Number.isFinite(s) && s > 0.05) return s;
        }
      }
      return 1;
    };

    const onMove = (ev: MouseEvent) => {
      const scale = resolveScale();
      const dx = (ev.clientX - startRef.current.mx) / scale;
      const dy = (ev.clientY - startRef.current.my) / scale;
      const nextW = dir === 's' ? startRef.current.w : Math.max(48, snapVal(startRef.current.w + dx));
      const nextH = dir === 'e' ? startRef.current.h : Math.max(32, snapVal(startRef.current.h + dy));
      if (nextW === lastCommittedW && nextH === lastCommittedH) return;
      lastCommittedW = nextW;
      lastCommittedH = nextH;
      setProp((props: Record<string, unknown>) => {
        if (dir !== 's') props.width = nextW;
        if (dir !== 'e') props.height = nextH;
      }, DRAG_HISTORY_THROTTLE_MS);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        const widthChanged = dir !== 's' && lastCommittedW !== startRef.current.w;
        const heightChanged = dir !== 'e' && lastCommittedH !== startRef.current.h;
        if (widthChanged || heightChanged) {
          setProp((props: Record<string, unknown>) => {
            if (widthChanged) props.width = startRef.current.w;
            if (heightChanged) props.height = startRef.current.h;
          });
        }
        cleanup();
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) cleanup();
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent, dir: 'se' | 'e' | 's') => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const isHorizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    const isVertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
    if (!isHorizontal && !isVertical) return;
    if (dir === 'e' && !isHorizontal) return;
    if (dir === 's' && !isVertical) return;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopPropagation?.();
    const step = e.shiftKey ? 1 : SNAP;
    const baseW = safeFiniteNumber(width, 180);
    const baseH = safeFiniteNumber(height, 56);
    const nextW =
      dir !== 's' && e.key === 'ArrowLeft' ? Math.max(48, baseW - step)
      : dir !== 's' && e.key === 'ArrowRight' ? Math.max(48, baseW + step)
      : baseW;
    const nextH =
      dir !== 'e' && e.key === 'ArrowUp' ? Math.max(32, baseH - step)
      : dir !== 'e' && e.key === 'ArrowDown' ? Math.max(32, baseH + step)
      : baseH;
    if (nextW === baseW && nextH === baseH) return;
    setProp((props: Record<string, unknown>) => {
      if (dir !== 's') props.width = nextW;
      if (dir !== 'e') props.height = nextH;
    });
  };

  const safeX = Math.max(0, safeFiniteNumber(x, 0));
  const safeY = Math.max(0, safeFiniteNumber(y, 0));
  const safeWidth = Math.max(48, safeFiniteNumber(width, 180));
  const safeHeight = Math.max(32, safeFiniteNumber(height, 56));
  const safeFontSize = Math.max(8, safeFiniteNumber(fontSize, 14));
  const safeRadius = Math.max(0, safeFiniteNumber(radius, 10));
  const safeBorderWidth = Math.max(0, safeFiniteNumber(borderWidth, 1));
  const safeZIndex = Math.round(safeFiniteNumber(zIndex, 1));

  const resolvedBg =
    kind === 'button' ? '#0D99FF' : kind === 'text' ? 'transparent' : background;
  const resolvedWeight = fontWeight ?? (kind === 'button' ? 700 : 500);
  const resolvedJustify =
    align === 'left'
      ? 'flex-start'
      : align === 'right'
        ? 'flex-end'
        : align === 'center'
          ? 'center'
          : kind === 'text'
            ? 'flex-start'
            : 'center';

  const cornerHandleStyle: React.CSSProperties = {
    position: 'absolute',
    width: 8,
    height: 8,
    background: '#FFFFFF',
    border: '1.5px solid #0D99FF',
    borderRadius: 1.5,
    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.18)',
  };

  return (
    <div
      ref={(ref) => {
        if (ref) connect(ref);
      }}
      onMouseDown={startMove}
      onDoubleClick={(e) => {
        e.stopPropagation();
        skipBlurCommitRef.current = false;
        setDraftText(text);
        setEditingText(true);
      }}
      style={{
        position: 'absolute',
        left: `${safeX}px`,
        top: `${safeY}px`,
        width: `${safeWidth}px`,
        height: `${safeHeight}px`,
        zIndex: safeZIndex,
        background: resolvedBg,
        color,
        fontSize: `${safeFontSize}px`,
        fontWeight: resolvedWeight,
        borderRadius: `${safeRadius}px`,
        border: selected
          ? '1.5px solid #0D99FF'
          : hovered
            ? '1px solid rgba(13, 153, 255, 0.75)'
            : kind === 'text'
              ? '1px dashed rgba(148,163,184,0.35)'
              : `${safeBorderWidth}px solid ${borderColor}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: resolvedJustify,
        padding: '6px 12px',
        cursor: editingText ? 'text' : dragging ? 'grabbing' : 'grab',
        userSelect: editingText ? 'text' : 'none',
        boxShadow: selected ? '0 0 0 2px rgba(13, 153, 255, 0.18)' : undefined,
      }}
    >
      {editingText ? (
        <input
          name={`free-inline-edit-${compId}`}
          type="text"
          aria-label={`${compId} 텍스트 편집`}
          autoFocus
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onBlur={commitInlineText}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
              skipBlurCommitRef.current = true;
              setEditingText(false);
              if (draftText !== text) {
                setProp((props: Record<string, unknown>) => {
                  props.text = draftText;
                });
              }
            } else if (e.key === 'Escape') {
              skipBlurCommitRef.current = true;
              setDraftText(text);
              setEditingText(false);
            }
          }}
          style={{
            width: '100%',
            background: 'rgba(15, 23, 42, 0.65)',
            border: '1px solid #0D99FF',
            borderRadius: 4,
            color,
            fontSize: `${safeFontSize}px`,
            fontWeight: resolvedWeight,
            textAlign: (align as 'left' | 'center' | 'right') || (kind === 'text' ? 'left' : 'center'),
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
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: -22,
              left: -1,
              fontSize: 10,
              fontWeight: 700,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              background: '#0D99FF',
              color: '#FFFFFF',
              padding: '1px 6px',
              borderRadius: 3,
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
              boxShadow: '0 2px 6px rgba(13, 153, 255, 0.3)',
            }}
          >
            {compId} · {safeWidth}×{safeHeight} ({safeX},{safeY})
          </div>
          {/* Passive corner indicators (TL, TR, BL) */}
          <div aria-hidden="true" style={{ ...cornerHandleStyle, top: -4, left: -4, pointerEvents: 'none' }} />
          <div aria-hidden="true" style={{ ...cornerHandleStyle, top: -4, right: -4, pointerEvents: 'none' }} />
          <div aria-hidden="true" style={{ ...cornerHandleStyle, bottom: -4, left: -4, pointerEvents: 'none' }} />
          {/* Right edge resize handle */}
          <div
            tabIndex={0}
            onMouseDown={(e) => startResize(e, 'e')}
            onKeyDown={(e) => handleResizeKeyDown(e, 'e')}
            role="separator" aria-orientation="vertical" aria-valuemin={48} aria-valuenow={safeWidth} aria-label="너비 조절 핸들" title="드래그 또는 방향키로 너비 조절"
            style={{
              position: 'absolute',
              right: -4,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 6,
              height: 16,
              background: '#FFFFFF',
              border: '1.5px solid #0D99FF',
              borderRadius: 2,
              cursor: 'ew-resize',
            }}
          />
          {/* Bottom edge resize handle */}
          <div
            tabIndex={0}
            onMouseDown={(e) => startResize(e, 's')}
            onKeyDown={(e) => handleResizeKeyDown(e, 's')}
            role="separator" aria-orientation="horizontal" aria-valuemin={32} aria-valuenow={safeHeight} aria-label="높이 조절 핸들" title="드래그 또는 방향키로 높이 조절"
            style={{
              position: 'absolute',
              bottom: -4,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 16,
              height: 6,
              background: '#FFFFFF',
              border: '1.5px solid #0D99FF',
              borderRadius: 2,
              cursor: 'ns-resize',
            }}
          />
          {/* Bottom-right corner resize handle */}
          <div
            tabIndex={0}
            onMouseDown={(e) => startResize(e, 'se')}
            onKeyDown={(e) => handleResizeKeyDown(e, 'se')}
            role="separator" aria-valuemin={48} aria-valuenow={safeWidth} aria-valuetext={`${safeFiniteNumber(width, 180)}×${safeFiniteNumber(height, 44)}`} aria-label="크기 조절 핸들" title="드래그 또는 방향키로 크기 조절"
            style={{
              ...cornerHandleStyle,
              right: -4,
              bottom: -4,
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

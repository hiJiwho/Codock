import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, MoveVertical, Palette, SlidersHorizontal } from 'lucide-react';
import {
  ROOT_CONTAINER_LAYOUT_MAX,
  ROOT_CONTAINER_LAYOUT_MIN,
  readRootContainerLayout,
  updateRootContainerLayout,
  type UiComponentEntry,
} from '../utils/uiTreeUtils';

export const FIGMA_GAP_PRESETS = [8, 14, 24, 36] as const;
export const FIGMA_PADDING_PRESETS = [12, 24, 32, 48] as const;
export const FIGMA_BACKGROUND_PRESETS = ['#0A0D14', '#0F172A', '#FFFFFF', '#F8FAFC'] as const;

export interface FigmaLayerListProps {
  entries: UiComponentEntry[];
  activeCompId?: string | null;
  onPick?: (compId: string) => void;
}

/**
 * CDK-R86-P3-3 — pure helper for the layer tree's roving tabindex (WAI-ARIA tree pattern).
 * Returns the next row index for ArrowUp / ArrowDown (wrapping) and Home / End, or null for
 * any other key. An out-of-range current index falls back to the first row.
 */
export function getNextFigmaLayerIndex(key: string, currentIndex: number, count: number): number | null {
  if (count <= 0) return null;
  const current = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;
  if (key === 'ArrowDown') return (current + 1) % count;
  if (key === 'ArrowUp') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * CDK-R80-02 — Figma layout left pane fallback layer list.
 * Shown while the Craft canvas is not mounted (blocks / code / split / prototype preview);
 * when the canvas is mounted its real `PaletteAndLayers` (레이어 트리) is portaled into the pane.
 */
export const FigmaLayerList: React.FC<FigmaLayerListProps> = ({ entries, activeCompId, onPick }) => {
  // R86 (Track 22 P3-3): the roving tab stop lives in state. Mutating button.tabIndex directly was
  // reset to the first row on the next re-render (React re-applied tabIndex props while focus
  // stayed on the old row).
  const [rovingIndex, setRovingIndex] = useState(0);
  useEffect(() => {
    setRovingIndex((prev) => (prev >= 0 && prev < entries.length ? prev : 0));
  }, [entries.length]);
  if (!entries.length) {
    return (
      <div className="figma-layer-empty" data-testid="codock-figma-layers-empty">
        <Layers size={18} aria-hidden="true" />
        <strong>아직 레이어가 없습니다</strong>
        <p>UI 설계 모드에서 요소를 추가하면 이 레이어 트리에 표시됩니다.</p>
      </div>
    );
  }
  const activeRoving = rovingIndex >= 0 && rovingIndex < entries.length ? rovingIndex : 0;
  return (
    <ul className="figma-layer-list" role="tree" aria-label="레이어 트리 목록" data-testid="codock-figma-layer-list">
      {entries.map((entry, idx) => {
        const active = Boolean(activeCompId) && activeCompId === entry.compId;
        return (
          <li key={entry.compId} role="none">
            <button
              type="button"
              role="treeitem"
              aria-selected={active}
              aria-level={1}
              aria-setsize={entries.length}
              aria-posinset={idx + 1}
              className={`figma-layer-row${active ? ' figma-layer-row--active' : ''}`}
              data-testid={`codock-figma-layer-${entry.compId}`}
              tabIndex={idx === activeRoving ? 0 : -1}
              onClick={() => onPick?.(entry.compId)}
              onKeyDown={(e) => {
                const next = getNextFigmaLayerIndex(e.key, activeRoving, entries.length);
                if (next === null) return;
                e.preventDefault();
                setRovingIndex(next);
                const list = e.currentTarget.closest('.figma-layer-list');
                const buttons = list ? Array.from(list.querySelectorAll<HTMLButtonElement>('.figma-layer-row')) : [];
                buttons[next]?.focus();
              }}
            >
              <span className="figma-layer-type">{entry.type}</span>
              <span className="figma-layer-label">{entry.label}</span>
              <span className="figma-layer-id">{entry.compId}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

export interface FigmaAutoLayoutPanelProps {
  uiJson: string;
  onChangeUiJson: (next: string) => void;
}

export type FigmaAutoLayoutDraft = { gap?: number; padding?: number };

/**
 * CDK-R87-P3-10 — value shown for an Auto Layout range slider: the local draft while the user is
 * dragging, otherwise the committed layout value. Out-of-range or non-finite drafts fall back to
 * the committed value, and drafts are clamped to the helper range so the label never shows e.g. "500px".
 */
export function resolveFigmaAutoLayoutValue(draftValue: number | undefined, committedValue: number): number {
  if (draftValue === undefined || !Number.isFinite(draftValue)) return committedValue;
  return Math.min(ROOT_CONTAINER_LAYOUT_MAX, Math.max(ROOT_CONTAINER_LAYOUT_MIN, Math.round(draftValue)));
}

/**
 * CDK-R80-02 — Figma layout right pane: Auto Layout controls for the root PageContainer
 * (vertical stack · gap · padding · background). Every edit is a normal Craft.js JSON
 * update through `onChangeUiJson`, so undo/dirty/autosave flows stay untouched.
 */
export const FigmaAutoLayoutPanel: React.FC<FigmaAutoLayoutPanelProps> = ({ uiJson, onChangeUiJson }) => {
  // CDK-R87-P3-10: parse the (up to 2 MB) uiJson once per change instead of on every render.
  const layout = useMemo(() => readRootContainerLayout(uiJson), [uiJson]);
  // CDK-R87-P3-10: while a range slider is dragged, preview the value locally and commit ONE
  // updateRootContainerLayout(parse + stringify) when the gesture ends (pointer up / key up / blur).
  // Before, every range onChange re-serialized the whole document and re-rendered the whole studio.
  const [draft, setDraft] = useState<FigmaAutoLayoutDraft>({});
  const draftRef = useRef<FigmaAutoLayoutDraft>({});
  useEffect(() => {
    if (draftRef.current.gap === undefined && draftRef.current.padding === undefined) return;
    draftRef.current = {};
    setDraft({});
  }, [uiJson]);

  const apply = useCallback(
    (patch: { padding?: number; gap?: number; background?: string }) => {
      const next = updateRootContainerLayout(uiJson, patch);
      if (next) onChangeUiJson(next);
    },
    [uiJson, onChangeUiJson],
  );

  const stageDraft = (patch: FigmaAutoLayoutDraft) => {
    draftRef.current = { ...draftRef.current, ...patch };
    setDraft(draftRef.current);
  };

  const commitDraft = () => {
    const pending = draftRef.current;
    if (pending.gap === undefined && pending.padding === undefined) return;
    draftRef.current = {};
    setDraft({});
    apply(pending);
  };

  if (!layout) {
    return (
      <section className="figma-autolayout" aria-labelledby="codock-figma-autolayout-title">
        <div className="figma-autolayout-head">
          <h3 id="codock-figma-autolayout-title" className="figma-autolayout-title">
            <MoveVertical size={13} aria-hidden="true" /> Auto Layout
          </h3>
        </div>
        <p className="figma-autolayout-empty" data-testid="codock-figma-autolayout-empty">
          루트 컨테이너(페이지)를 읽을 수 없습니다. UI 설계 모드에서 캔버스를 초기화하면 Auto Layout을 조정할 수 있습니다.
        </p>
      </section>
    );
  }

  return (
    <section className="figma-autolayout" aria-labelledby="codock-figma-autolayout-title" data-testid="codock-figma-autolayout">
      <div className="figma-autolayout-head">
        <h3 id="codock-figma-autolayout-title" className="figma-autolayout-title">
          <MoveVertical size={13} aria-hidden="true" /> Auto Layout
        </h3>
        <span className="figma-autolayout-badge" title="루트 페이지 컨테이너는 세로 스택 Auto Layout입니다">
          세로 스택 · 루트
        </span>
      </div>

      <div className="figma-autolayout-field">
        <label className="figma-autolayout-label" htmlFor="codock-figma-gap">
          세로 간격 (gap)
        </label>
        <div className="figma-autolayout-control">
          <input
            id="codock-figma-gap"
            name="figmaAutoLayoutGap"
            type="range"
            min={ROOT_CONTAINER_LAYOUT_MIN}
            max={ROOT_CONTAINER_LAYOUT_MAX}
            step={1}
            value={resolveFigmaAutoLayoutValue(draft.gap, layout.gap)}
            aria-label="Auto Layout 세로 간격 (gap)"
            aria-valuetext={`${resolveFigmaAutoLayoutValue(draft.gap, layout.gap)}px`}
            onChange={(e) => stageDraft({ gap: Number(e.target.value) })}
            onPointerUp={commitDraft}
            onKeyUp={commitDraft}
            onBlur={commitDraft}
          />
          <span className="figma-autolayout-value" data-testid="codock-figma-gap-value">
            {resolveFigmaAutoLayoutValue(draft.gap, layout.gap)}px
          </span>
        </div>
        <div className="figma-autolayout-presets" role="group" aria-label="세로 간격 프리셋">
          {FIGMA_GAP_PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              className={`figma-autolayout-chip${layout.gap === value ? ' active' : ''}`}
              aria-pressed={layout.gap === value}
              onClick={() => apply({ gap: value })}
            >
              {value}
            </button>
          ))}
        </div>
      </div>

      <div className="figma-autolayout-field">
        <label className="figma-autolayout-label" htmlFor="codock-figma-padding">
          안쪽 여백 (padding)
        </label>
        <div className="figma-autolayout-control">
          <input
            id="codock-figma-padding"
            name="figmaAutoLayoutPadding"
            type="range"
            min={ROOT_CONTAINER_LAYOUT_MIN}
            max={ROOT_CONTAINER_LAYOUT_MAX}
            step={1}
            value={resolveFigmaAutoLayoutValue(draft.padding, layout.padding)}
            aria-label="Auto Layout 안쪽 여백 (padding)"
            aria-valuetext={`${resolveFigmaAutoLayoutValue(draft.padding, layout.padding)}px`}
            onChange={(e) => stageDraft({ padding: Number(e.target.value) })}
            onPointerUp={commitDraft}
            onKeyUp={commitDraft}
            onBlur={commitDraft}
          />
          <span className="figma-autolayout-value" data-testid="codock-figma-padding-value">
            {resolveFigmaAutoLayoutValue(draft.padding, layout.padding)}px
          </span>
        </div>
        <div className="figma-autolayout-presets" role="group" aria-label="안쪽 여백 프리셋">
          {FIGMA_PADDING_PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              className={`figma-autolayout-chip${layout.padding === value ? ' active' : ''}`}
              aria-pressed={layout.padding === value}
              onClick={() => apply({ padding: value })}
            >
              {value}
            </button>
          ))}
        </div>
      </div>

      <div className="figma-autolayout-field">
        <span className="figma-autolayout-label" id="codock-figma-bg-label">
          <Palette size={12} aria-hidden="true" /> 배경색
        </span>
        <div className="figma-autolayout-presets" role="group" aria-labelledby="codock-figma-bg-label">
          {FIGMA_BACKGROUND_PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              className={`figma-autolayout-swatch${layout.background.toLowerCase() === value.toLowerCase() ? ' active' : ''}`}
              aria-pressed={layout.background.toLowerCase() === value.toLowerCase()}
              aria-label={`배경색 ${value}`}
              title={`배경색 ${value}`}
              style={{ backgroundColor: value }}
              onClick={() => apply({ background: value })}
            />
          ))}
        </div>
      </div>
    </section>
  );
};

export interface FigmaInspectorHeadingProps {
  canvasMounted: boolean;
}

/** Heading row shown above the portaled Craft property inspector. */
export const FigmaInspectorHeading: React.FC<FigmaInspectorHeadingProps> = () => (
  <div className="figma-inspector-heading">
    <SlidersHorizontal size={13} aria-hidden="true" />
    <span>속성 인스펙터</span>
  </div>
);

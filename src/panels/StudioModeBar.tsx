import React from 'react';
import {
  EDITOR_LAYOUT_MODES,
  STUDIO_MODES,
  getEditorLayoutDescriptor,
  getStudioModeDescriptor,
  getStudioTargetPlatform,
  type EditorLayoutMode,
  type StudioMode,
} from '../../sdk/studio-mode';

export interface StudioModeBarProps {
  studioMode: StudioMode;
  onStudioModeChange: (mode: StudioMode) => void;
  editorLayout: EditorLayoutMode;
  onEditorLayoutChange: (layout: EditorLayoutMode) => void;
  prototypePreview: boolean;
  onPrototypePreviewChange: (next: boolean) => void;
  onOpenLibraryBlockify: () => void;
}

/**
 * Round 79 — studio mode (Web / Flutter) + editor layout (classic / figma) switching bar.
 * Pure presentation: all state lives in App and the pure model in sdk/studio-mode.ts.
 */
export const StudioModeBar: React.FC<StudioModeBarProps> = ({
  studioMode,
  onStudioModeChange,
  editorLayout,
  onEditorLayoutChange,
  prototypePreview,
  onPrototypePreviewChange,
  onOpenLibraryBlockify,
}) => {
  const studioDesc = getStudioModeDescriptor(studioMode);
  const layoutDesc = getEditorLayoutDescriptor(editorLayout);
  // CDK-R80-03: surface the studio mode's default Export target next to the studio chips.
  const targetPlatform = getStudioTargetPlatform(studioMode);
  const targetLabel = targetPlatform === 'flutter-bdm' ? '*.flutter.BDM' : '*.web.BDM';
  return (
    <div
      className="studio-mode-bar"
      data-testid="codock-studio-mode-bar"
      data-studio-mode={studioMode}
      data-editor-layout={editorLayout}
      role="group"
      aria-label="스튜디오 모드와 에디터 레이아웃"
    >
      <div className="studio-mode-segment" role="group" aria-label="스튜디오 모드 (Web / Flutter)">
        {STUDIO_MODES.map((mode) => {
          const desc = getStudioModeDescriptor(mode);
          const active = studioMode === mode;
          return (
            <button
              key={mode}
              type="button"
              className={`studio-mode-chip ${active ? 'active' : ''}`}
              data-testid={`codock-studio-mode-${mode}`}
              aria-pressed={active}
              onClick={() => onStudioModeChange(mode)}
              title={`${desc.label} · ${desc.runtime} · ${desc.packageManager}`}
            >
              {desc.shortLabel}
            </button>
          );
        })}
      </div>
      <div className="studio-layout-segment" role="group" aria-label="에디터 레이아웃 (클래식 / Figma)">
        {EDITOR_LAYOUT_MODES.map((layout) => {
          const desc = getEditorLayoutDescriptor(layout);
          const active = editorLayout === layout;
          return (
            <button
              key={layout}
              type="button"
              className={`studio-layout-chip ${active ? 'active' : ''}`}
              data-testid={`codock-editor-layout-${layout}`}
              aria-pressed={active}
              onClick={() => onEditorLayoutChange(layout)}
              title={`${desc.label} — ${desc.summary}`}
            >
              {desc.shortLabel}
            </button>
          );
        })}
      </div>
      <span
        className="studio-target-badge"
        data-testid="codock-studio-target-badge"
        data-target-platform={targetPlatform}
        title={`${studioDesc.label}의 기본 Export 타깃: ${targetLabel} (실제 Export 가능 여부는 프로젝트 유형 기준)`}
      >
        Export → {targetLabel}
      </span>
      {layoutDesc.hasPrototypeToggle && (
        <button
          type="button"
          className={`studio-prototype-toggle ${prototypePreview ? 'active' : ''}`}
          data-testid="codock-prototype-preview-toggle"
          aria-pressed={prototypePreview}
          onClick={() => onPrototypePreviewChange(!prototypePreview)}
          title="Figma 레이아웃의 프로토타입 미리보기 토글"
        >
          프로토타입 {prototypePreview ? 'ON' : 'OFF'}
        </button>
      )}
      <button
        type="button"
        className="studio-library-blockify-btn"
        data-testid="codock-open-library-blockify"
        onClick={onOpenLibraryBlockify}
        title={`${studioDesc.packageManager} 라이브러리를 즉석에서 코독 블록으로 만들기`}
      >
        라이브러리 → 블록
      </button>
    </div>
  );
};

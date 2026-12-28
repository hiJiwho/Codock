import React, { useState } from 'react';
import { Copy, Edit3, LayoutTemplate, Plus, Smartphone, Trash2, Check, X } from 'lucide-react';
import {
  MAIN_SURFACE_ID,
  WIDGET_SURFACE_ID,
  type CodockProjectSurfaces,
} from '../../sdk/surfaces';

export interface ScreenManagerPanelProps {
  surfaces: CodockProjectSurfaces;
  activeSurfaceId: string;
  widgetEnabled: boolean;
  onSelectSurface: (surfaceId: string) => void;
  onAddScreen: (name?: string) => void;
  onRenameScreen: (screenId: string, nextName: string) => void;
  onDuplicateScreen: (screenId: string) => void;
  onDeleteScreen: (screenId: string) => void;
}

/**
 * Codock v2 W2/W3 — Left-panel Surfaces & Multi-Screen Manager.
 * Separates Home Widget vs Main Screen vs User Sub-Screens.
 * Main screen deletion is strictly disabled.
 */
export const ScreenManagerPanel: React.FC<ScreenManagerPanelProps> = ({
  surfaces,
  activeSurfaceId,
  widgetEnabled,
  onSelectSurface,
  onAddScreen,
  onRenameScreen,
  onDuplicateScreen,
  onDeleteScreen,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const beginRename = (id: string, currentName: string) => {
    setEditingId(id);
    setDraftName(currentName);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = draftName.trim();
    if (trimmed) {
      onRenameScreen(editingId, trimmed);
    }
    setEditingId(null);
    setDraftName('');
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraftName('');
  };

  return (
    <section
      className="codock-screen-manager"
      data-testid="codock-screen-manager"
      aria-label="화면 및 위젯 목록"
    >
      <div className="codock-screen-manager-head">
        <span className="codock-screen-manager-title">화면 · 서피스</span>
        <button
          type="button"
          className="btn btn-sm codock-add-screen-btn"
          data-testid="codock-add-screen-btn"
          onClick={() => onAddScreen()}
          title="새 서브 화면 추가"
          aria-label="새 서브 화면 추가"
        >
          <Plus size={12} aria-hidden="true" /> 화면 추가
        </button>
      </div>

      <ul className="codock-screen-list" role="listbox" aria-label="서피스 선택">
        {/* Main screen (cannot be deleted) */}
        <li
          className={`codock-screen-item ${activeSurfaceId === MAIN_SURFACE_ID ? 'active' : ''}`}
          data-testid="codock-surface-item-main"
          data-surface-kind="main"
        >
          {editingId === MAIN_SURFACE_ID ? (
            <div className="codock-screen-rename-row">
              <input
                id="codock-screen-rename-main"
                name="screenRenameMain"
                type="text"
                className="codock-screen-rename-input"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') cancelRename();
                }}
                aria-label="화면 이름 수정"
                autoFocus
              />
              <button type="button" className="btn-icon-xs" onClick={commitRename} title="이름 저장" aria-label="이름 저장">
                <Check size={12} />
              </button>
              <button type="button" className="btn-icon-xs" onClick={cancelRename} title="취소" aria-label="취소">
                <X size={12} />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="codock-screen-select-btn"
                onClick={() => onSelectSurface(MAIN_SURFACE_ID)}
                aria-current={activeSurfaceId === MAIN_SURFACE_ID ? 'page' : undefined}
              >
                <Smartphone size={13} aria-hidden="true" />
                <span className="codock-screen-name">{surfaces.main.name}</span>
                <span className="codock-surface-pill">메인</span>
              </button>
              <div className="codock-screen-item-actions">
                <button
                  type="button"
                  className="btn-icon-xs"
                  onClick={() => beginRename(MAIN_SURFACE_ID, surfaces.main.name)}
                  title="메인 화면 이름 변경"
                  aria-label="메인 화면 이름 변경"
                >
                  <Edit3 size={11} />
                </button>
                <button
                  type="button"
                  className="btn-icon-xs"
                  onClick={() => onDuplicateScreen(MAIN_SURFACE_ID)}
                  title="메인 화면 복제"
                  aria-label="메인 화면 복제"
                >
                  <Copy size={11} />
                </button>
              </div>
            </>
          )}
        </li>

        {/* Widget surface (completely separated from main) */}
        {widgetEnabled && surfaces.widget && (
          <li
            className={`codock-screen-item ${activeSurfaceId === WIDGET_SURFACE_ID ? 'active' : ''}`}
            data-testid="codock-surface-item-widget"
            data-surface-kind="widget"
          >
            <button
              type="button"
              className="codock-screen-select-btn"
              onClick={() => onSelectSurface(WIDGET_SURFACE_ID)}
              aria-current={activeSurfaceId === WIDGET_SURFACE_ID ? 'page' : undefined}
              title="메인 화면과 코드/빌드가 완전히 분리된 홈 위젯"
            >
              <LayoutTemplate size={13} aria-hidden="true" />
              <span className="codock-screen-name">{surfaces.widget.name}</span>
              <span className="codock-surface-pill codock-surface-pill--widget">위젯</span>
            </button>
          </li>
        )}

        {/* Sub-screens (user CRUD) */}
        {surfaces.screens.map((scr) => (
          <li
            key={scr.id}
            className={`codock-screen-item ${activeSurfaceId === scr.id ? 'active' : ''}`}
            data-testid={`codock-surface-item-${scr.id}`}
            data-surface-kind="screen"
          >
            {editingId === scr.id ? (
              <div className="codock-screen-rename-row">
                <input
                  id={`codock-screen-rename-${scr.id}`}
                  name="screenRename"
                  type="text"
                  className="codock-screen-rename-input"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') cancelRename();
                  }}
                  aria-label={`${scr.name} 이름 수정`}
                  autoFocus
                />
                <button type="button" className="btn-icon-xs" onClick={commitRename} title="이름 저장" aria-label="이름 저장">
                  <Check size={12} />
                </button>
                <button type="button" className="btn-icon-xs" onClick={cancelRename} title="취소" aria-label="취소">
                  <X size={12} />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="codock-screen-select-btn"
                  onClick={() => onSelectSurface(scr.id)}
                  aria-current={activeSurfaceId === scr.id ? 'page' : undefined}
                  title={`화면 ID: ${scr.id}`}
                >
                  <Smartphone size={13} aria-hidden="true" />
                  <span className="codock-screen-name">{scr.name}</span>
                  <code className="codock-screen-id">{scr.id}</code>
                </button>
                <div className="codock-screen-item-actions">
                  <button
                    type="button"
                    className="btn-icon-xs"
                    onClick={() => beginRename(scr.id, scr.name)}
                    title={`${scr.name} 이름 변경`}
                    aria-label={`${scr.name} 이름 변경`}
                  >
                    <Edit3 size={11} />
                  </button>
                  <button
                    type="button"
                    className="btn-icon-xs"
                    onClick={() => onDuplicateScreen(scr.id)}
                    title={`${scr.name} 복제`}
                    aria-label={`${scr.name} 복제`}
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    type="button"
                    className="btn-icon-xs btn-icon-xs--danger"
                    onClick={() => onDeleteScreen(scr.id)}
                    title={`${scr.name} 삭제`}
                    aria-label={`${scr.name} 삭제`}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

export default ScreenManagerPanel;

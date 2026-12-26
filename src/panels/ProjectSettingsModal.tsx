import React, { useEffect, useRef, useState } from 'react';
import { useModalA11y } from '../utils/useModalA11y';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import { X } from 'lucide-react';
import { canConvertProjectKind, type ConversionProjectKind } from '../../sdk/conversion-rules';
import { BODOCK_RESERVED_ID_PREFIXES, normalizeBdmCategory, validateProjectId } from '../../sdk/bdm-manifest';
import type { CodockProjectMeta } from '../types/project';

interface ProjectSettingsModalProps {
  meta: CodockProjectMeta;
  onChange: (next: CodockProjectMeta) => void;
  onClose: () => void;
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
const clampSpan = (v: number) => (Number.isFinite(v) ? Math.max(1, Math.min(6, Math.round(v) || 1)) : 1);

const PROJECT_KIND_OPTIONS: Array<{ value: ConversionProjectKind; label: string }> = [
  { value: 'bodock-web', label: 'Bo-dock Web 모듈 (bodock-web)' },
  { value: 'electron-app', label: 'Electron 독립 앱 (electron-app)' },
  { value: 'bodock-flutter', label: 'Flutter 앱 / BDM (bodock-flutter)' },
];

export const ProjectSettingsModal: React.FC<ProjectSettingsModalProps> = ({
  meta,
  onChange,
  onClose,
}) => {
  const [conversionError, setConversionError] = useState<string | null>(null);

  useEffect(() => {
    setConversionError(null);
  }, [meta.id, meta.projectKind]);

  const patch = <K extends keyof CodockProjectMeta>(key: K, val: CodockProjectMeta[K]) => {
    onChange({ ...meta, [key]: val });
  };

  const handleProjectKindChange = (nextKind: ConversionProjectKind) => {
    const check = canConvertProjectKind(meta.projectKind, nextKind, { useNodeJs: Boolean(meta.useNodeJs) });
    if (!check.allowed) {
      setConversionError(
        check.reason ??
          '웹 프로젝트는 Flutter 프로젝트로 전환할 수 없습니다. 처음부터 Flutter 프로젝트로 생성해 주세요.',
      );
      return;
    }
    setConversionError(null);
    if (nextKind === 'electron-app') {
      onChange({
        ...meta,
        projectKind: 'electron-app',
        runtimeEngine: 'web',
        distributionMode: 'standalone-app',
        packagingMode: 'app',
        permissionScope: 'standalone-full',
        widgetEnabled: false,
      });
    } else if (nextKind === 'bodock-web') {
      onChange({
        ...meta,
        projectKind: 'bodock-web',
        runtimeEngine: 'web',
        distributionMode: 'bodock-bdm',
        packagingMode: 'bdm',
        permissionScope: 'bdm-sandbox',
        useNodeJs: false,
      });
    } else {
      patch('projectKind', nextKind);
    }
  };

  const handleUseNodeJsToggle = (enabled: boolean) => {
    if (currentProjectKind === 'bodock-flutter') return;
    setConversionError(null);
    if (enabled) {
      onChange({
        ...meta,
        useNodeJs: true,
        projectKind: 'electron-app',
        runtimeEngine: 'web',
        distributionMode: 'standalone-app',
        packagingMode: 'app',
        permissionScope: 'standalone-full',
        widgetEnabled: false,
      });
    } else {
      onChange({
        ...meta,
        useNodeJs: false,
      });
    }
  };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(dialogRef, onClose);
  const backdropProps = useBackdropDismiss(onClose);

  const trimmedId = (meta.id || '').trim();
  const idValidation = validateProjectId(trimmedId);
  const idValid = idValidation.valid;
  const idHintText =
    idValidation.reason === 'reserved_prefix'
      ? `예약 접두사(${BODOCK_RESERVED_ID_PREFIXES.join(', ')})는 사용할 수 없습니다`
      : idValidation.reason === 'codock_self'
        ? 'Codock 자체 모듈 ID(codock/co-dock)는 사용할 수 없습니다'
        : '영문 소문자·숫자·하이픈(kebab-case) 2~64자';
  const versionValid = SEMVER_RE.test((meta.version || '').trim());
  const spanX = clampSpan(meta.defaultSpanX);
  const spanY = clampSpan(meta.defaultSpanY);
  const currentProjectKind: ConversionProjectKind = meta.projectKind ?? 'bodock-web';
  const widgetAllowed = currentProjectKind !== 'electron-app' && meta.useNodeJs !== true;
  const widgetActive = widgetAllowed && Boolean(meta.widgetEnabled);

  return (
    <div className="modal-backdrop" {...backdropProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-settings-title"
        aria-describedby="project-settings-desc"
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <h2 id="project-settings-title" style={{ fontSize: 16, fontWeight: 800 }}>Bo-dock v2.0 매니페스트 & 프로젝트 설정</h2>
            <p id="project-settings-desc" style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              .web.BDM / .flutter.BDM 및 Electron 패키지 메타데이터에 그대로 반영됩니다.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            title="닫기 (Esc)"
            aria-label="프로젝트 설정 닫기"
          >
            <X size={14} />
          </button>
        </div>

        <div className="settings-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="field-group">
            <label htmlFor="settings-module-id" className="field-label">
              모듈 ID (소문자/숫자/하이픈)
            </label>
            <input
              id="settings-module-id"
              className="field-input"
              aria-invalid={!idValid}
              aria-describedby={!idValid ? 'settings-module-id-hint' : undefined}
              value={meta.id}
              onChange={(e) => patch('id', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
              placeholder="my-bodock-module"
              style={!idValid ? { borderColor: '#B45309' } : undefined}
            />
            {!idValid && (
              <div id="settings-module-id-hint" role="alert" style={{ fontSize: 11.5, color: '#B45309', fontWeight: 600, marginTop: 4 }}>
                · {idHintText}
              </div>
            )}
          </div>
          <div className="field-group">
            <label htmlFor="settings-module-version" className="field-label">
              버전 (SemVer 3~4자리)
            </label>
            <input
              id="settings-module-version"
              className="field-input"
              aria-invalid={!versionValid}
              aria-describedby={!versionValid ? 'settings-module-version-hint' : undefined}
              value={meta.version}
              onChange={(e) => patch('version', e.target.value)}
              placeholder="0.1.0.0"
              style={!versionValid ? { borderColor: '#B45309' } : undefined}
            />
            {!versionValid && (
              <div id="settings-module-version-hint" role="alert" style={{ fontSize: 11.5, color: '#B45309', fontWeight: 600, marginTop: 4 }}>
                · 예: 0.1.0 또는 0.1.0.0
              </div>
            )}
          </div>
          <div className="field-group">
            <label htmlFor="settings-module-name" className="field-label">앱 / 모듈 이름</label>
            <input
              id="settings-module-name"
              className="field-input"
              value={meta.name}
              onChange={(e) => patch('name', e.target.value)}
              placeholder="새 모듈"
            />
          </div>
          <div className="field-group">
            <label htmlFor="settings-module-author" className="field-label">작성자 (Author)</label>
            <input
              id="settings-module-author"
              className="field-input"
              value={meta.author}
              onChange={(e) => patch('author', e.target.value)}
              placeholder="Developer"
            />
          </div>
        </div>

        <div className="field-group">
          <label htmlFor="settings-project-kind" className="field-label">프로젝트 유형 (Project Kind)</label>
          <select
            id="settings-project-kind"
            className="field-select"
            aria-invalid={Boolean(conversionError)}
            aria-describedby={conversionError ? 'settings-project-kind-error' : undefined}
            value={currentProjectKind}
            onChange={(e) => handleProjectKindChange(e.target.value as ConversionProjectKind)}
          >
            {PROJECT_KIND_OPTIONS.map((opt) => {
              const check = canConvertProjectKind(meta.projectKind, opt.value, { useNodeJs: Boolean(meta.useNodeJs) });
              return (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                  {!check.allowed ? ' (전환 불가)' : ''}
                </option>
              );
            })}
          </select>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            웹 ↔ Electron 전환 가능 · 웹 → Flutter 전환 차단 (Flutter는 새 프로젝트로 생성)
          </div>
          {conversionError && (
            <div
              id="settings-project-kind-error"
              role="alert"
              style={{ fontSize: 11.5, color: '#DC2626', marginTop: 4, fontWeight: 600 }}
            >
              ✕ {conversionError}
            </div>
          )}
          {currentProjectKind !== 'bodock-flutter' && (
            <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle, #F8FAFC)', border: '1px solid var(--border-subtle, #E2E8F0)' }}>
              <label htmlFor="settings-use-nodejs" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                <input
                  id="settings-use-nodejs"
                  type="checkbox"
                  data-testid="settings-use-nodejs-toggle"
                  checked={Boolean(meta.useNodeJs)}
                  onChange={(e) => handleUseNodeJsToggle(e.target.checked)}
                />
                <span>Node.js 사용 (Electron 전용)</span>
              </label>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>
                {meta.useNodeJs
                  ? 'ON: Electron 독립 앱 전용입니다. 웹/모듈(.web.BDM) 내보내기가 비활성화됩니다.'
                  : 'OFF: 웹 배포 · 보독 모듈(.web.BDM) · Electron 독립 앱 모두 내보내기 가능합니다.'}
              </div>
            </div>
          )}
        </div>

        <div className="field-group">
          <label htmlFor="settings-module-desc" className="field-label">설명 (Description)</label>
          <textarea
            id="settings-module-desc"
            rows={2}
            className="field-input field-textarea"
            value={meta.description}
            onChange={(e) => patch('description', e.target.value)}
            placeholder="Bo-dock 스토어 및 모듈 목록에 표시될 간단한 설명을 입력하세요."
          />
        </div>

        <div className="field-group">
          <label htmlFor="settings-module-category" className="field-label">카테고리 (Bo-dock v2.0)</label>
          <select
            id="settings-module-category"
            className="field-select"
            value={normalizeBdmCategory(meta.category) || 'education'}
            onChange={(e) => patch('category', e.target.value)}
          >
            <option value="education">교육 / 수업 (education)</option>
            <option value="productivity">생산성 (productivity)</option>
            <option value="utility">유틸리티 (utility)</option>
            <option value="tool">도구 (tool)</option>
            <option value="game">게임 (game)</option>
            <option value="media">미디어 (media)</option>
            <option value="communication">소통 (communication)</option>
            <option value="reference">참고 자료 (reference)</option>
            <option value="lifestyle">생활 (lifestyle)</option>
            <option value="developer">개발자 (developer)</option>
            <option value="other">기타 (other)</option>
          </select>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label htmlFor="settings-widget-enabled" className="checkbox-pill" style={{ width: 'fit-content' }}>
              <input
                id="settings-widget-enabled"
                type="checkbox"
                checked={widgetActive}
                disabled={!widgetAllowed}
                onChange={(e) => patch('widgetEnabled', e.target.checked)}
              />
              <span>
                Bo-dock 대시보드 위젯 지원 활성화
                {!widgetAllowed && ' (Electron/Node.js 전용 프로젝트에서는 비활성)'}
              </span>
            </label>
            <span style={{ fontSize: 11.5, color: 'var(--cyan)', fontWeight: 700 }}>
              {widgetActive ? `${spanX} × ${spanY} 그리드` : '비활성'}
            </span>
          </div>

          <div className="settings-span-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 10, alignItems: 'end' }}>
            <div className="field-group">
              <label htmlFor="settings-widget-span-x" className="field-label">위젯 가로 (SpanX · 1~6)</label>
              <input
                id="settings-widget-span-x"
                type="number"
                min={1}
                max={6}
                disabled={!widgetActive}
                title={
                  !widgetAllowed
                    ? 'Electron/Node.js 전용 프로젝트에서는 위젯을 사용할 수 없습니다.'
                    : !meta.widgetEnabled
                      ? '위젯 지원을 먼저 활성화해 주세요.'
                      : undefined
                }
                className="field-input"
                value={meta.defaultSpanX}
                onChange={(e) => patch('defaultSpanX', clampSpan(Number(e.target.value)))}
              />
            </div>
            <div className="field-group">
              <label htmlFor="settings-widget-span-y" className="field-label">위젯 세로 (SpanY · 1~6)</label>
              <input
                id="settings-widget-span-y"
                type="number"
                min={1}
                max={6}
                disabled={!widgetActive}
                title={
                  !widgetAllowed
                    ? 'Electron/Node.js 전용 프로젝트에서는 위젯을 사용할 수 없습니다.'
                    : !meta.widgetEnabled
                      ? '위젯 지원을 먼저 활성화해 주세요.'
                      : undefined
                }
                className="field-input"
                value={meta.defaultSpanY}
                onChange={(e) => patch('defaultSpanY', clampSpan(Number(e.target.value)))}
              />
            </div>
            <div
              className="widget-span-preview"
              aria-hidden="true"
              title={`대시보드 위젯 크기 미리보기 (${spanX}×${spanY})`}
              style={{ opacity: widgetActive ? 1 : 0.35 }}
            >
              {Array.from({ length: 36 }).map((_, idx) => {
                const col = idx % 6;
                const row = Math.floor(idx / 6);
                const active = widgetActive && col < spanX && row < spanY;
                return <span key={idx} className={`widget-span-cell ${active ? 'active' : ''}`} />;
              })}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onClose}
            aria-label="프로젝트 설정 적용 완료"
          >
            적용 완료
          </button>
        </div>
      </div>
    </div>
  );
};

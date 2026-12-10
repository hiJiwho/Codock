import React from 'react';
import { X } from 'lucide-react';
import type { CodockProjectMeta } from '../types/project';

interface ProjectSettingsModalProps {
  meta: CodockProjectMeta;
  onChange: (next: CodockProjectMeta) => void;
  onClose: () => void;
}

export const ProjectSettingsModal: React.FC<ProjectSettingsModalProps> = ({
  meta,
  onChange,
  onClose,
}) => {
  const patch = <K extends keyof CodockProjectMeta>(key: K, val: CodockProjectMeta[K]) => {
    onChange({ ...meta, [key]: val });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 800 }}>Bo-dock 매니페스트 & 프로젝트 설정</h2>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              .web.BDM / .flutter.BDM 및 Electron 패키지 메타데이터에 그대로 반영됩니다.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="field-group">
            <span className="field-label">모듈 ID (소문자/숫자/하이픈)</span>
            <input
              className="field-input"
              value={meta.id}
              onChange={(e) => patch('id', e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '-'))}
            />
          </div>
          <div className="field-group">
            <span className="field-label">버전 (Bo-dock 4자리 SemVer)</span>
            <input
              className="field-input"
              value={meta.version}
              onChange={(e) => patch('version', e.target.value)}
              placeholder="0.1.0.0"
            />
          </div>
          <div className="field-group">
            <span className="field-label">앱 / 모듈 이름</span>
            <input
              className="field-input"
              value={meta.name}
              onChange={(e) => patch('name', e.target.value)}
            />
          </div>
          <div className="field-group">
            <span className="field-label">작성자 (Author)</span>
            <input
              className="field-input"
              value={meta.author}
              onChange={(e) => patch('author', e.target.value)}
            />
          </div>
        </div>

        <div className="field-group">
          <span className="field-label">설명 (Description)</span>
          <input
            className="field-input"
            value={meta.description}
            onChange={(e) => patch('description', e.target.value)}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, alignItems: 'end' }}>
          <div className="field-group">
            <span className="field-label">카테고리</span>
            <select
              className="field-select"
              value={meta.category}
              onChange={(e) => patch('category', e.target.value)}
            >
              <option value="classroom">classroom</option>
              <option value="tools">tools</option>
              <option value="developer">developer</option>
              <option value="utility">utility</option>
              <option value="media">media</option>
            </select>
          </div>
          <div className="field-group">
            <span className="field-label">위젯 가로(SpanX)</span>
            <input
              type="number"
              min={1}
              max={6}
              className="field-input"
              value={meta.defaultSpanX}
              onChange={(e) => patch('defaultSpanX', Number(e.target.value) || 2)}
            />
          </div>
          <div className="field-group">
            <span className="field-label">위젯 세로(SpanY)</span>
            <input
              type="number"
              min={1}
              max={6}
              className="field-input"
              value={meta.defaultSpanY}
              onChange={(e) => patch('defaultSpanY', Number(e.target.value) || 2)}
            />
          </div>
        </div>

        <label className="checkbox-pill" style={{ width: 'fit-content' }}>
          <input
            type="checkbox"
            checked={meta.widgetEnabled}
            onChange={(e) => patch('widgetEnabled', e.target.checked)}
          />
          <span>Bo-dock 대시보드 위젯 지원 활성화</span>
        </label>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            적용 완료
          </button>
        </div>
      </div>
    </div>
  );
};

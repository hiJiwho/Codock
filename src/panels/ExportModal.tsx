import React, { useState } from 'react';
import JSZip from 'jszip';
import { Download, Globe, Layers, Monitor, X } from 'lucide-react';
import type { CodockProject, ElectronPlatform, ExportResult } from '../types/project';

interface ExportModalProps {
  project: CodockProject;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const ALL_PLATFORMS: Array<{ id: ElectronPlatform; label: string }> = [
  { id: 'win32-x64', label: 'Windows (x64)' },
  { id: 'darwin-arm64', label: 'macOS (Apple Silicon)' },
  { id: 'linux-x64', label: 'Linux (x64)' },
];

export const ExportModal: React.FC<ExportModalProps> = ({ project, onClose, onNotify }) => {
  const [selectedPlatforms, setSelectedPlatforms] = useState<ElectronPlatform[]>([
    'win32-x64',
    'darwin-arm64',
    'linux-x64',
  ]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ExportResult[]>([]);

  const togglePlatform = (p: ElectronPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runWebBdm = async () => {
    setBusy(true);
    try {
      if (window.codockElectron) {
        const res = await window.codockElectron.export.webBdm(project);
        setResults([res]);
        onNotify(res.message);
      } else {
        // Browser fallback when running Codock as a web module
        const zip = new JSZip();
        zip.file(
          'manifest.json',
          JSON.stringify(
            {
              schemaVersion: 3,
              id: project.meta.id,
              name: project.meta.name,
              version: project.meta.version,
              tier: 'third',
              kind: 'web',
              entry: 'index.html',
            },
            null,
            2
          )
        );
        zip.file('ui_ir.json', project.uiJson);
        zip.file('app.ts', project.tsCode);
        const blob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(blob, `${project.meta.id}.web.BDM`);
        setResults([
          {
            ok: true,
            target: 'web-bdm',
            message: `${project.meta.id}.web.BDM 브라우저 다운로드 완료`,
          },
        ]);
      }
    } finally {
      setBusy(false);
    }
  };

  const runFlutterBdm = async () => {
    setBusy(true);
    try {
      if (window.codockElectron) {
        const res = await window.codockElectron.export.flutterBdm(project);
        setResults([res]);
        onNotify(res.message);
      } else {
        const zip = new JSZip();
        zip.file(
          'manifest.json',
          JSON.stringify(
            {
              schemaVersion: 3,
              id: project.meta.id,
              name: project.meta.name,
              version: project.meta.version,
              tier: 'second',
              kind: 'flutter',
              entry: 'module.evc',
            },
            null,
            2
          )
        );
        zip.file('ui_ir.json', project.uiJson);
        zip.file('lib/main.dart', project.dartCode || '// Electron 앱에서 빌드하면 자동 Dart 변환이 포함됩니다.');
        const blob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(blob, `${project.meta.id}.flutter.BDM`);
        setResults([
          {
            ok: true,
            target: 'flutter-bdm',
            message: `${project.meta.id}.flutter.BDM 브라우저 다운로드 완료`,
          },
        ]);
      }
    } finally {
      setBusy(false);
    }
  };

  const runElectronExport = async () => {
    if (selectedPlatforms.length === 0) return;
    setBusy(true);
    try {
      if (window.codockElectron) {
        const resList = await window.codockElectron.export.electronApp(project, selectedPlatforms);
        setResults(resList);
        onNotify(`Electron ${resList.length}개 플랫폼 빌드 완료`);
      } else {
        setResults([
          {
            ok: false,
            target: 'electron',
            message: '크로스 플랫폼 Electron 빌드는 Codock 데스크톱(Electron) 모드에서 실행할 수 있습니다.',
          },
        ]);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 800 }}>Codock 3-Target Export</h2>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              하나의 Craft.js + TS 프로젝트에서 Bo-dock 모듈과 크로스 플랫폼 앱을 즉시 빌드합니다.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} color="#22D3EE" />
              <div>
                <strong>Bo-dock Web 모듈 (*.web.BDM)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  tier: third · schemaVersion: 3 · webview.sys.BDM 호환
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={runWebBdm}>
              <Download size={13} /> 빌드
            </button>
          </div>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={16} color="#3B82F6" />
              <div>
                <strong>Bo-dock Flutter 모듈 (*.flutter.BDM)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  tier: second · dart_eval + flutter_eval Dart 소스 자동 생성
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={runFlutterBdm}>
              <Download size={13} /> 빌드
            </button>
          </div>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Monitor size={16} color="#10B981" />
              <div>
                <strong>Electron 독립 앱 (Win / Mac / Linux)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  사전 캐시 런타임 주입 또는 크로스 플랫폼 앱 번들 생성
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-cyan btn-sm"
              disabled={busy || selectedPlatforms.length === 0}
              onClick={runElectronExport}
            >
              <Download size={13} /> 멀티 OS 빌드
            </button>
          </div>

          <div className="pill-row">
            {ALL_PLATFORMS.map((p) => (
              <label key={p.id} className="checkbox-pill">
                <input
                  type="checkbox"
                  checked={selectedPlatforms.includes(p.id)}
                  onChange={() => togglePlatform(p.id)}
                />
                <span>{p.label}</span>
              </label>
            ))}
          </div>
        </div>

        {results.length > 0 && (
          <div className="mono-box" style={{ maxHeight: 160, overflowY: 'auto' }}>
            {results.map((r, i) => (
              <div key={i} style={{ marginBottom: 6 }}>
                <div style={{ color: r.ok ? '#10B981' : '#FCA5A5', fontWeight: 700 }}>
                  {r.ok ? '✓' : '✕'} {r.message}
                </div>
                {r.outputPath && <div style={{ color: '#94A3B8' }}>경로: {r.outputPath}</div>}
                {r.sha256 && <div style={{ color: '#64748B' }}>SHA-256: {r.sha256.slice(0, 24)}...</div>}
                {r.warnings?.map((w, j) => (
                  <div key={j} style={{ color: '#F59E0B' }}>
                    ⚠ {w}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

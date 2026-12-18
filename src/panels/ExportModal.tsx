import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  buildLiveFlutterDartPreview,
  buildLiveFlutterStandaloneDartPreview,
  buildWebBundleFilesAsync,
} from '../utils/liveTranspiler';
import { Copy, Download, FolderOpen, GitPullRequest, Globe, Layers, Monitor, X } from 'lucide-react';
import {
  buildBdmManifest,
  getMissingRequiredBdmMeta,
  serializeBdmManifest,
  validateBdmManifest,
  validateForStorePr,
} from '../../sdk/bdm-manifest';
import { buildBrowserWebBdmPackage } from '../../sdk/web-bdm-browser';
import { injectWebTitlebar } from '../../sdk/titlebar-spec';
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
  const [selectedPlatforms, setSelectedPlatforms] = useState<ElectronPlatform[]>(['win32-x64']);
  const [autoDownloadRuntime, setAutoDownloadRuntime] = useState(true);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ExportResult[]>([]);

  const isFlutterTarget = project.meta.projectKind === 'bodock-flutter';
  const storeValidation = useMemo(() => {
    const manifest = buildBdmManifest(project, {
      kind: isFlutterTarget ? 'flutter' : 'web',
    });
    return {
      perms: manifest.permissions,
      result: validateForStorePr(manifest),
    };
  }, [project, isFlutterTarget]);

  const copyStorePrCmd = () => {
    const ext = isFlutterTarget ? 'flutter.BDM' : 'web.BDM';
    const cmd = `gh pr create --repo hiJiwho/Bodock-store --title "feat(store): add ${project.meta.id} (${project.meta.version})" --body "Submitted via Codock Studio (${ext})"`;
    void navigator.clipboard.writeText(cmd);
    onNotify('Bo-dock Store PR 생성 명령어를 클립보드에 복사했습니다.');
  };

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

  const runStorePrFolder = async () => {
    if (!window.codockElectron) {
      onNotify('Store PR 폴더 내보내기는 데스크톱 앱에서만 가능합니다.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.codockElectron.export.webBdm(project, undefined, { storePrFolder: true });
      setResults([res]);
      onNotify(res.message);
    } finally {
      setBusy(false);
    }
  };

  const runWebBdm = async () => {
    setBusy(true);
    try {
      if (window.codockElectron) {
        const res = await window.codockElectron.export.webBdm(project);
        setResults([res]);
        onNotify(res.message);
      } else {
        const pkg = await buildBrowserWebBdmPackage(project);
        if (!pkg.ok) {
          setResults([{ ok: false, target: 'web-bdm', message: pkg.message }]);
          onNotify(pkg.message);
          return;
        }
        const blob = await pkg.zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
        downloadBlob(blob, `${pkg.manifest.id}.web.BDM`);
        const msg = `${pkg.manifest.id}.web.BDM 다운로드 완료 (${(blob.size / 1024).toFixed(1)} KB)`;
        setResults([{ ok: true, target: 'web-bdm', message: msg, warnings: pkg.warnings }]);
        onNotify(msg);
      }
    } catch (e) {
      setResults([{ ok: false, target: 'web-bdm', message: String(e) }]);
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
        const missing = getMissingRequiredBdmMeta(project.meta);
        if (missing.length > 0) {
          const msg = `BDM 필수 메타데이터 누락: ${missing.join(', ')}`;
          setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
          onNotify(msg);
          return;
        }
        const generatedDart = project.dartCode?.trim()
          ? project.dartCode
          : buildLiveFlutterDartPreview(project.meta.name, project.uiJson);
        const manifest = buildBdmManifest(project, {
          kind: 'flutter',
          extraCode: generatedDart,
          entryOverride: 'lib/main.dart',
        });
        const errors = validateBdmManifest(manifest);
        if (errors.length > 0) {
          const msg = `매니페스트 오류: ${errors.join(' / ')}`;
          setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
          onNotify(msg);
          return;
        }
        const zip = new JSZip();
        zip.file('manifest.json', serializeBdmManifest(manifest));
        zip.file('ui_ir.json', project.uiJson);
        zip.file('lib/main.dart', generatedDart);
        const blob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(blob, `${manifest.id}.flutter.BDM`);
        setResults([{ ok: true, target: 'flutter-bdm', message: `${manifest.id}.flutter.BDM 다운로드 완료` }]);
      }
    } finally {
      setBusy(false);
    }
  };

  const runFlutterStandaloneApp = async () => {
    setBusy(true);
    try {
      const dart = buildLiveFlutterStandaloneDartPreview(
        project.meta.name,
        project.uiJson,
        project.widgetUiJson,
        project.dartCode?.trim() ? project.dartCode : undefined
      );
      const zip = new JSZip();
      zip.file(
        'pubspec.yaml',
        `name: ${project.meta.id.replace(/[^a-z0-9_]/gi, '_')}\ndescription: ${project.meta.description || project.meta.name}\npublish_to: none\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n  http: any\nflutter:\n  uses-material-design: true\n`,
      );
      zip.file('lib/main.dart', dart);
      zip.file('ui_ir.json', project.uiJson);
      zip.file(
        '.github/workflows/build.yml',
        `name: Build ${project.meta.name} (Android · Windows · macOS)
on:
  push:
    branches: [main]
  workflow_dispatch:
jobs:
  build-android:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=android . && flutter pub get && flutter build apk --release
      - uses: actions/upload-artifact@v4
        with: { name: app-android, path: build/app/outputs/flutter-apk/app-release.apk }
  build-windows:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=windows .
      - run: flutter pub get
      - run: flutter build windows --release
      - shell: pwsh
        run: Compress-Archive -Path build/windows/x64/runner/Release/* -DestinationPath app-windows.zip -Force
      - uses: actions/upload-artifact@v4
        with: { name: app-windows, path: app-windows.zip }
  build-macos:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=macos . && flutter pub get && flutter build macos --release
      - run: ditto -c -k --sequesterRsrc --keepParent build/macos/Build/Products/Release/*.app app-macos.zip
      - uses: actions/upload-artifact@v4
        with: { name: app-macos, path: app-macos.zip }
`,
      );
      const blob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(blob, `${project.meta.id}-flutter-app.zip`);
      setResults([{ ok: true, target: 'flutter-app', message: `${project.meta.id}-flutter-app.zip 다운로드 완료` }]);
    } catch (e) {
      setResults([{ ok: false, target: 'flutter-app', message: String(e) }]);
    } finally {
      setBusy(false);
    }
  };

  const runWebDeployBundle = async () => {
    setBusy(true);
    try {
      const bundle = await buildWebBundleFilesAsync({
        id: project.meta.id,
        name: project.meta.name,
        projectKind: 'bodock-web',
        uiJson: project.uiJson,
        tsCode: project.tsCode,
      });
      const zip = new JSZip();
      zip.file('index.html', project.customHtml?.trim() ? injectWebTitlebar(project.customHtml, project.meta.name, { isPreview: false }) : bundle.html);
      zip.file('app.js', bundle.js);
      if (project.customCss?.trim()) zip.file('styles.css', project.customCss);
      zip.file(
        'wrangler.toml',
        `name = "${project.meta.id}"\ncompatibility_date = "2026-01-01"\n\n[assets]\ndirectory = "."\nnot_found_handling = "single-page-application"\n`,
      );
      const blob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(blob, `${project.meta.id}-web-deploy.zip`);
      setResults([{ ok: true, target: 'web-deploy', message: `${project.meta.id}-web-deploy.zip 다운로드 완료 (HTML/JS 분리)` }]);
    } catch (e) {
      setResults([{ ok: false, target: 'web-deploy', message: String(e) }]);
    } finally {
      setBusy(false);
    }
  };

  const runElectronExport = async () => {
    if (selectedPlatforms.length === 0) return;
    setBusy(true);
    try {
      if (window.codockElectron) {
        const resList = await window.codockElectron.export.electronApp(
          project,
          selectedPlatforms,
          autoDownloadRuntime
        );
        setResults(resList);
        onNotify(`Electron ${resList.length}개 플랫폼 빌드 완료`);
      } else {
        setResults([
          {
            ok: false,
            target: 'electron',
            message: '크로스 플랫폼 Electron 빌드는 Codock 데스크톱 앱에서 실행할 수 있습니다.',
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
            <h2 style={{ fontSize: 16, fontWeight: 800 }}>Codock 5-Target Export</h2>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Craft.js + TypeScript 프로젝트에서 Bo-dock 모듈 및 멀티 OS 앱을 즉시 빌드합니다.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} color="#0284C7" />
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
                  {busy ? '빌드 / 런타임 다운로드 중...' : '원하는 OS를 선택해 즉시 패키징'}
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

          <label className="checkbox-pill" style={{ width: 'fit-content' }}>
            <input
              type="checkbox"
              checked={autoDownloadRuntime}
              onChange={(e) => setAutoDownloadRuntime(e.target.checked)}
            />
            <span>Electron 런타임 자동 다운로드 (체크 시 바로 실행 가능한 앱 폴더 생성)</span>
          </label>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={16} color="#8B5CF6" />
              <div>
                <strong>Flutter 외부 독립 앱 (*-flutter-app.zip)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  pubspec.yaml + lib/main.dart · 독립 Flutter 프로젝트(Android/Windows/Web 빌드용)
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={runFlutterStandaloneApp}>
              <Download size={13} /> 패키지 빌드
            </button>
          </div>
        </div>

        <div className="export-option-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} color="#F59E0B" />
              <div>
                <strong>웹 배포 번들 (HTML / JS 분리 ZIP)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  index.html + app.js + wrangler.toml · Cloudflare Workers/Pages 즉시 배포용
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={runWebDeployBundle}>
              <Download size={13} /> 웹 번들 빌드
            </button>
          </div>
        </div>

        <div className="export-option-card" style={{ borderColor: storeValidation.result.valid ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.5)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <GitPullRequest size={16} color={storeValidation.result.valid ? '#10B981' : '#EF4444'} />
              <div>
                <strong>Bo-dock Store PR 사전 검증 (Schema v3)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  예상 심사: <strong>{storeValidation.result.reviewPolicy}</strong> · 감지 권한:{' '}
                  {storeValidation.perms.length > 0 ? storeValidation.perms.join(', ') : '없음 (안전)'}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!storeValidation.result.valid || busy}
              onClick={runStorePrFolder}
              title="store-pr/<id>/ 폴더로 내보내기"
            >
              폴더 내보내기
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!storeValidation.result.valid}
              onClick={copyStorePrCmd}
              title="hiJiwho/Bodock-store PR 생성 명령어 복사"
            >
              <Copy size={12} /> Store PR 명령어
            </button>
          </div>
          {storeValidation.result.errors.map((err, idx) => (
            <div key={idx} style={{ fontSize: 11.5, color: '#DC2626', marginTop: 4 }}>
              ✕ {err}
            </div>
          ))}
          {storeValidation.result.warnings.map((w, idx) => (
            <div key={idx} style={{ fontSize: 11.5, color: '#D97706', marginTop: 4 }}>
              ⚠ {w}
            </div>
          ))}
        </div>

        {results.length > 0 && (
          <div className="mono-box" style={{ maxHeight: 170, overflowY: 'auto' }}>
            {results.map((r, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: r.ok ? '#059669' : '#DC2626', fontWeight: 700 }}>
                    {r.ok ? '✓' : '✕'} {r.message}
                  </span>
                  {r.outputPath && window.codockElectron && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void window.codockElectron?.workspace.openPath(r.outputPath!)}
                    >
                      <FolderOpen size={12} /> 폴더 열기
                    </button>
                  )}
                </div>
                {r.outputPath && <div style={{ color: '#475569' }}>경로: {r.outputPath}</div>}
                {r.warnings?.map((w, j) => (
                  <div key={j} style={{ color: '#D97706' }}>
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

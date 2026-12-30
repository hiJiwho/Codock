import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { buildLivePreviewHtml } from '../utils/liveTranspiler';
import { injectWebTitlebar } from '../../sdk/titlebar-spec';
import {
  getPreviewScenarioById,
  PREVIEW_SCENARIOS,
  type PreviewScenarioId,
} from '../../sdk/preview-scenarios';
import {
  commitCompiledPreview,
  createInitialPreviewState,
  getIframeMountProps,
  requestRestart,
  requestScenarioSwitch,
  requestStop,
  setPreviewPaused,
  type PreviewRuntimeState,
} from './previewState';
import type { CodockProject } from '../types/project';
import { extractMainOnlyProject, extractWidgetOnlyProject, MAIN_SURFACE_ID, WIDGET_SURFACE_ID } from '../../sdk/surfaces';

export type PreviewLogKind = 'sdk' | 'toast' | 'error' | 'system';

export interface PreviewLogEntry {
  id: number;
  timestamp: number;
  kind: PreviewLogKind;
  level: 'info' | 'success' | 'warn' | 'error';
  source: string;
  msg: string;
}

interface PreviewPaneProps {
  project: CodockProject;
  docked?: boolean;
  /** Codock v2 W2/W3: currently selected surface id ('main' | 'widget' | screenId) */
  activeSurfaceId?: string;
  /** Incrementing this counter triggers a preview restart (e.g. from F5 shortcut). */
  restartSignal?: number;
  /** Incrementing this counter stops the preview (e.g. from Shift+F5 shortcut). */
  stopSignal?: number;
}

function formatLogTime(ts: number): string {
  const safeTs = Number.isFinite(ts) ? ts : Date.now();
  const d = new Date(safeTs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function normalizeLogKind(raw: unknown, level: unknown): PreviewLogKind {
  if (raw === 'sdk' || raw === 'toast' || raw === 'error' || raw === 'system') return raw;
  if (level === 'error') return 'error';
  return 'toast';
}

const LOG_KIND_LABELS: Record<PreviewLogKind, string> = {
  sdk: 'SDK',
  toast: '토스트',
  error: '에러',
  system: '시스템',
};

export const PREVIEW_BUILD_DEBOUNCE_MS = 400;

export const PreviewPane: React.FC<PreviewPaneProps> = React.memo(({
  project,
  docked = false,
  activeSurfaceId = MAIN_SURFACE_ID,
  restartSignal = 0,
  stopSignal = 0,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const logListRef = useRef<HTMLDivElement | null>(null);
  const autoScrollLogsRef = useRef(true);
  const nextLogIdRef = useRef(1);
  const activeBuildVersionRef = useRef(0);

  const [previewState, setPreviewState] = useState<PreviewRuntimeState>(() =>
    createInitialPreviewState('meal-ok')
  );
  const [logs, setLogs] = useState<PreviewLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<'all' | PreviewLogKind>('all');
  const [viewportPreset, setViewportPreset] = useState<'desktop' | 'tablet' | 'mobile' | 'widget'>('desktop');
  const clampWidgetSpan = (v: number) => (Number.isFinite(v) ? Math.max(1, Math.min(6, Math.round(v) || 1)) : 1);
  const widgetSpanX = clampWidgetSpan(project.meta.defaultSpanX);
  const widgetSpanY = clampWidgetSpan(project.meta.defaultSpanY);
  const widgetEnabled = Boolean(project.meta.widgetEnabled);
  const widgetEntryLabel =
    project.meta.projectKind === 'bodock-flutter'
      ? 'buildWidget'
      : widgetEnabled && project.widgetUiJson?.trim()
        ? 'widget.html'
        : 'index.html';
  const [buildError, setBuildError] = useState<string | null>(null);

  const { requestedScenario: scenario, stopped, paused, restartCount } = previewState;
  const { shouldMount, key: iframeKey, srcDoc } = getIframeMountProps(previewState);

  const stoppedRef = useRef(stopped);
  stoppedRef.current = stopped;

  const appendLog = useCallback(
    (entry: Omit<PreviewLogEntry, 'id'>) => {
      setLogs((prev) => [
        ...prev.slice(-199),
        { ...entry, id: nextLogIdRef.current++ },
      ]);
    },
    []
  );

  const handleRestart = useCallback(() => {
    stoppedRef.current = false;
    activeBuildVersionRef.current += 1;
    setBuildError(null);
    setLogs([
      {
        id: nextLogIdRef.current++,
        timestamp: Date.now(),
        kind: 'system',
        level: 'info',
        source: 'preview',
        msg: `프리뷰 재시작 (시나리오: ${getPreviewScenarioById(scenario).shortLabel})`,
      },
    ]);
    setPreviewState((prev) => requestRestart(prev));
  }, [scenario]);

  const handleTogglePause = useCallback(() => {
    if (stopped || !shouldMount) return;
    const next = !paused;
    setPreviewState((prev) => setPreviewPaused(prev, next));
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'codock-preview-control', action: next ? 'pause' : 'resume' },
        '*'
      );
    } catch {
      // ignore
    }
    appendLog({
      timestamp: Date.now(),
      kind: 'system',
      level: next ? 'warn' : 'info',
      source: 'control',
      msg: next ? '프리뷰 일시정지됨 (입력·이벤트 대기)' : '프리뷰 재개됨',
    });
  }, [appendLog, paused, shouldMount, stopped]);

  const handleStop = useCallback(() => {
    if (stoppedRef.current) return;
    stoppedRef.current = true;
    activeBuildVersionRef.current += 1;
    setBuildError(null);
    setPreviewState((prev) => requestStop(prev));
    appendLog({
      timestamp: Date.now(),
      kind: 'system',
      level: 'warn',
      source: 'control',
      msg: '프리뷰 정지됨 (Shift+F5)',
    });
  }, [appendLog]);

  const handleScenarioChange = useCallback(
    (nextScenario: PreviewScenarioId) => {
      stoppedRef.current = false;
      activeBuildVersionRef.current += 1;
      setBuildError(null);
      setPreviewState((prev) => requestScenarioSwitch(prev, nextScenario));
      const meta = getPreviewScenarioById(nextScenario);
      appendLog({
        timestamp: Date.now(),
        kind: 'system',
        level: 'info',
        source: 'scenario',
        msg: `시나리오 전환: ${meta.label}`,
      });
    },
    [appendLog]
  );

  // External keyboard shortcut triggers (F5 / Shift+F5)
  const prevRestartSignal = useRef(restartSignal);
  useEffect(() => {
    if (restartSignal !== prevRestartSignal.current) {
      prevRestartSignal.current = restartSignal;
      handleRestart();
    }
  }, [restartSignal, handleRestart]);

  const prevStopSignal = useRef(stopSignal);
  useEffect(() => {
    if (stopSignal !== prevStopSignal.current) {
      prevStopSignal.current = stopSignal;
      handleStop();
    }
  }, [stopSignal, handleStop]);

  // Reset stale logs and stopped/paused runtime state when switching projects
  const prevProjectIdRef = useRef(project.meta.id);
  useEffect(() => {
    if (project.meta.id !== prevProjectIdRef.current) {
      prevProjectIdRef.current = project.meta.id;
      stoppedRef.current = false;
      activeBuildVersionRef.current += 1;
      setLogs([]);
      setLogFilter('all');
      setPreviewState((prev) => createInitialPreviewState(prev.requestedScenario));
      setViewportPreset('desktop');
      setBuildError(null);
    }
  }, [project.meta.id]);

  const lastImmediateBuildKeyRef = useRef<string | null>(null);
  const useWidgetUi = (viewportPreset === 'widget' || activeSurfaceId === WIDGET_SURFACE_ID) && widgetEnabled && Boolean((project.surfaces?.widget?.uiJson || project.widgetUiJson)?.trim());
  const lastSurfaceModeRef = useRef<'widget' | 'main'>(useWidgetUi ? 'widget' : 'main');

  useEffect(() => {
    if (stopped) return;
    let active = true;
    const docVersion = ++activeBuildVersionRef.current;
    const targetScenario = scenario;
    const surfaceMode: 'widget' | 'main' = useWidgetUi ? 'widget' : 'main';
    if (lastSurfaceModeRef.current !== surfaceMode) {
      lastSurfaceModeRef.current = surfaceMode;
      setPreviewState((prev) => ({ ...prev, committed: null }));
    }
    const immediateKey = `${project.meta.id}:${targetScenario}:${restartCount}:${surfaceMode}:${activeSurfaceId}`;
    const isImmediate = lastImmediateBuildKeyRef.current !== immediateKey;
    const delayMs = isImmediate ? 0 : PREVIEW_BUILD_DEBOUNCE_MS;

    const timerId = window.setTimeout(() => {
      if (!active || activeBuildVersionRef.current !== docVersion) return;
      lastImmediateBuildKeyRef.current = immediateKey;
      setBuildError(null);
      void (async () => {
        try {
          const isolatedWidget = useWidgetUi ? extractWidgetOnlyProject(project) : null;
          const isolatedMain = useWidgetUi ? null : extractMainOnlyProject(project);
          const previewUiJson = useWidgetUi
            ? (isolatedWidget?.uiJson || project.widgetUiJson || project.uiJson)
            : (isolatedMain?.uiJson || project.uiJson);
          const previewTsCode = useWidgetUi
            ? (isolatedWidget?.tsCode ?? '')
            : (isolatedMain?.tsCode ?? project.tsCode);
          const previewScreens = useWidgetUi ? undefined : isolatedMain?.surfaces?.screens;
          let doc = await buildLivePreviewHtml(
            project.meta.id,
            project.meta.name,
            previewUiJson,
            previewTsCode,
            project.meta.projectKind,
            {
              assets: project.assets,
              previewScenario: targetScenario,
              customHtml: useWidgetUi ? (isolatedWidget?.customHtml ?? '') : (isolatedMain?.customHtml ?? project.customHtml),
              customCss: useWidgetUi ? (isolatedWidget?.customCss ?? '') : (isolatedMain?.customCss ?? project.customCss),
              screens: previewScreens,
              initialScreenId: useWidgetUi ? MAIN_SURFACE_ID : activeSurfaceId,
            }
          );
          if (!active || activeBuildVersionRef.current !== docVersion) return;
          if (!doc || !doc.trim()) {
            const emptyMsg = '프리뷰 HTML 생성 결과가 비어 있습니다.';
            setBuildError(emptyMsg);
            appendLog({
              timestamp: Date.now(),
              kind: 'error',
              level: 'error',
              source: 'preview',
              msg: emptyMsg,
            });
            return;
          }
          if (!useWidgetUi && project.customHtml?.trim() && !doc.includes('data-codock-titlebar=')) {
            doc = injectWebTitlebar(doc, project.meta.name, { isPreview: true, includeStyleTag: false });
          }
          setBuildError(null);
          setPreviewState((prev) =>
            commitCompiledPreview(
              prev,
              { scenario: targetScenario, docVersion, html: doc },
              activeBuildVersionRef.current
            )
          );
        } catch (err) {
          if (!active || activeBuildVersionRef.current !== docVersion) return;
          const detail = err instanceof Error ? err.message : String(err);
          setBuildError(detail);
          appendLog({
            timestamp: Date.now(),
            kind: 'error',
            level: 'error',
            source: 'preview',
            msg: '프리뷰 트랜스파일 오류: ' + detail,
          });
        }
      })();
    }, delayMs);

    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [
    project.meta.id,
    project.meta.name,
    project.meta.projectKind,
    project.uiJson,
    project.widgetUiJson,
    project.tsCode,
    project.customHtml,
    project.customCss,
    project.assets,
    project.surfaces,
    activeSurfaceId,
    useWidgetUi,
    scenario,
    stopped,
    restartCount,
    appendLog,
  ]);

  useEffect(() => {
    const safeText = (raw: unknown, fallback = ''): string => {
      if (typeof raw === 'string') return raw;
      if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
      return fallback;
    };
    let logWindowStart = 0;
    let logWindowCount = 0;
    const MAX_LOGS_PER_SECOND = 60;
    const onMsg = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object' || ev.data.type !== 'codock-preview-log') return;
      const cw = iframeRef.current?.contentWindow;
      if (stoppedRef.current || !cw || ev.source !== cw) {
        return;
      }
      const now = Date.now();
      if (now - logWindowStart >= 1000) {
        logWindowStart = now;
        logWindowCount = 0;
      }
      if (++logWindowCount > MAX_LOGS_PER_SECOND) {
        return;
      }
      const levelRaw = safeText(ev.data.level, 'info');
      const level: PreviewLogEntry['level'] =
        levelRaw === 'success' || levelRaw === 'warn' || levelRaw === 'error' ? levelRaw : 'info';
      const kind = normalizeLogKind(ev.data.kind, level);
      appendLog({
        timestamp: typeof ev.data.timestamp === 'number' && Number.isFinite(ev.data.timestamp) ? ev.data.timestamp : Date.now(),
        kind,
        level,
        source: safeText(ev.data.source, kind === 'toast' ? 'toast' : 'runtime').slice(0, 80),
        msg: safeText(ev.data.msg, '').slice(0, 2000),
      });
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [appendLog]);

  useEffect(() => {
    autoScrollLogsRef.current = true;
  }, [logFilter, project.meta.id]);

  useEffect(() => {
    if (logListRef.current && autoScrollLogsRef.current) {
      logListRef.current.scrollTop = logListRef.current.scrollHeight;
    }
  }, [logs, logFilter]);

  const counts = useMemo(() => {
    const c = { all: logs.length, sdk: 0, toast: 0, error: 0, system: 0 };
    for (const l of logs) c[l.kind] += 1;
    return c;
  }, [logs]);

  const filteredLogs = useMemo(
    () => (logFilter === 'all' ? logs : logs.filter((l) => l.kind === logFilter)),
    [logs, logFilter]
  );

  const activeScenarioMeta = getPreviewScenarioById(scenario);

  return (
    <div
      className={`preview-pane ${docked ? 'preview-pane--docked' : ''}`}
      data-testid="codock-preview-pane"
    >
      {/* Controls Toolbar */}
      <div className="preview-toolbar" data-testid="codock-preview-controls">
        <div className="preview-toolbar-left">
          <span className="preview-title">프리뷰</span>
          <span
            role="status"
            aria-live="polite"
            className={`preview-status-badge ${
              stopped ? 'stopped' : paused ? 'paused' : 'running'
            }`}
          >
            {stopped ? '정지됨' : paused ? '일시정지' : '실행 중'}
          </span>
        </div>

        <div className="preview-toolbar-actions">
          <button
            type="button"
            className="btn btn-sm preview-ctrl-btn"
            data-testid="codock-preview-restart"
            onClick={handleRestart}
            title="다시 시작 / 리로드 (F5)"
            aria-label="프리뷰 다시 시작 (F5)"
          >
            <RotateCcw size={12} />
            <span>재시작</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm preview-ctrl-btn ${paused ? 'active' : ''}`}
            data-testid="codock-preview-toggle-pause"
            onClick={handleTogglePause}
            disabled={stopped || !shouldMount}
            title={paused ? '프리뷰 재개' : '프리뷰 일시정지'}
            aria-label={paused ? '프리뷰 재개' : '프리뷰 일시정지'}
            aria-pressed={paused}
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
            <span>{paused ? '재개' : '일시정지'}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm preview-ctrl-btn danger"
            data-testid="codock-preview-stop"
            onClick={handleStop}
            disabled={stopped}
            title="프리뷰 정지 (Shift+F5)"
            aria-label="프리뷰 정지 (Shift+F5)"
          >
            <Square size={11} />
            <span>정지</span>
          </button>
        </div>
      </div>

      {/* Scenario Switcher */}
      <div className="preview-scenario-bar">
        <label htmlFor="codock-scenario-select" className="preview-scenario-label">
          시나리오
        </label>
        <select
          id="codock-scenario-select"
          className="preview-scenario-select"
          data-testid="codock-preview-scenario"
          value={scenario}
          onChange={(e) => handleScenarioChange(e.target.value as PreviewScenarioId)}
          title={activeScenarioMeta.description}
        >
          {PREVIEW_SCENARIOS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <div className="preview-viewport-bar" role="group" aria-label="미리보기 화면 크기">
          <button
            type="button"
            className={`preview-ctrl-btn ${viewportPreset === 'desktop' ? 'active' : ''}`}
            aria-label="데스크톱 뷰포트 (100%)"
            aria-pressed={viewportPreset === 'desktop'}
            onClick={() => setViewportPreset('desktop')}
          >
            PC
          </button>
          <button
            type="button"
            className={`preview-ctrl-btn ${viewportPreset === 'tablet' ? 'active' : ''}`}
            aria-label="태블릿 뷰포트 (768px)"
            aria-pressed={viewportPreset === 'tablet'}
            onClick={() => setViewportPreset('tablet')}
          >
            768
          </button>
          <button
            type="button"
            className={`preview-ctrl-btn ${viewportPreset === 'mobile' ? 'active' : ''}`}
            aria-label="모바일 뷰포트 (375px)"
            aria-pressed={viewportPreset === 'mobile'}
            onClick={() => setViewportPreset('mobile')}
          >
            375
          </button>
          <button
            type="button"
            data-testid="codock-preview-vp-widget"
            className={`preview-ctrl-btn ${viewportPreset === 'widget' ? 'active' : ''}`}
            aria-label={`위젯 프리뷰 프레임 (${widgetSpanX}×${widgetSpanY} 그리드 비율)`}
            aria-pressed={viewportPreset === 'widget'}
            title="보독 홈 위젯 비율 프레임 시뮬레이션 (호스트 위젯 런타임 미포함)"
            onClick={() => setViewportPreset('widget')}
          >
            위젯 {widgetSpanX}×{widgetSpanY}
          </button>
        </div>
        <span className="preview-shortcut-hint">F5 / Shift+F5</span>
      </div>

      {/* Iframe Viewport */}
      <div className="preview-stage">
        {stopped ? (
          <div className="preview-stopped-state" data-testid="codock-preview-stopped">
            <Square size={22} aria-hidden="true" />
            <strong>프리뷰가 정지되었습니다</strong>
            <span>다시 시작 버튼 또는 F5를 눌러 모의 SDK 런타임을 실행하세요.</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleRestart}
              aria-label="프리뷰 다시 시작 (F5)"
            >
              <Play size={12} aria-hidden="true" /> 다시 시작 (F5)
            </button>
          </div>
        ) : (
          <div className="preview-iframe-wrap">
            {buildError && (
              <div
                role="alert"
                className="preview-stopped-state"
                data-testid="codock-preview-build-error"
                style={{
                  flex: shouldMount ? '0 0 auto' : 1,
                  borderColor: '#DC2626',
                  color: '#FCA5A5',
                  background: 'rgba(127, 29, 29, 0.28)',
                  marginBottom: shouldMount ? 8 : 0,
                  padding: shouldMount ? '10px 12px' : 20,
                }}
              >
                <strong>프리뷰 빌드 오류</strong>
                <span style={{ wordBreak: 'break-word', maxHeight: 96, overflow: 'auto' }}>{buildError}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={handleRestart}
                  aria-label="프리뷰 다시 시도 (F5)"
                >
                  <RotateCcw size={12} aria-hidden="true" /> 다시 시도 (F5)
                </button>
              </div>
            )}
            {shouldMount && iframeKey ? (
              <div
                className={viewportPreset === 'widget' ? 'preview-widget-frame-wrap' : 'preview-frame-flat'}
                data-testid={viewportPreset === 'widget' ? 'codock-preview-widget-frame' : undefined}
                style={viewportPreset === 'widget' ? undefined : { width: '100%', height: '100%', display: 'flex', justifyContent: 'center' }}
              >
                {viewportPreset === 'widget' && (
                  <div className="preview-widget-frame-header">
                    <span className={`preview-widget-frame-badge ${widgetEnabled ? 'is-on' : 'is-off'}`}>
                      위젯 {widgetEnabled ? 'ON' : 'OFF'}
                    </span>
                    <span className="preview-widget-frame-meta">
                      {widgetSpanX}×{widgetSpanY} 그리드 · 진입: <code>{widgetEntryLabel}</code> · 갱신 300s
                    </span>
                    <span className="preview-widget-frame-notice">
                      비율 프레임 프리뷰 · 보독 호스트 위젯 런타임 미포함
                    </span>
                  </div>
                )}
                <div
                  className={viewportPreset === 'widget' ? 'preview-widget-surface' : undefined}
                  style={
                    viewportPreset === 'widget'
                      ? {
                          aspectRatio: `${widgetSpanX} / ${widgetSpanY}`,
                          maxWidth: `min(100%, ${widgetSpanX * 140}px)`,
                        }
                      : { width: '100%', height: '100%', display: 'flex', justifyContent: 'center' }
                  }
                >
                  <iframe
                    ref={iframeRef}
                    key={iframeKey}
                    title={viewportPreset === 'widget' ? 'Codock 위젯 프레임 미리보기' : 'Codock 라이브 미리보기'}
                    sandbox="allow-scripts"
                    srcDoc={srcDoc}
                    className={`preview-iframe vp-${viewportPreset}`}
                    style={{ pointerEvents: paused ? 'none' : 'auto' }}
                  />
                </div>
              </div>
            ) : !buildError ? (
              <div className="preview-stopped-state" data-testid="codock-preview-loading">
                <span>프리뷰 문서를 준비하고 있습니다...</span>
              </div>
            ) : null}
            {paused && shouldMount && (
              <div className="preview-paused-overlay" data-testid="codock-preview-paused">
                <Pause size={18} aria-hidden="true" />
                <span>일시정지됨</span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={handleTogglePause}
                  aria-label="프리뷰 재개"
                >
                  <Play size={12} aria-hidden="true" /> 재개
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Execution Log Panel */}
      <section className="preview-log-panel" data-testid="codock-execution-log">
        <div className="preview-log-header">
          <div className="preview-log-filters" role="group" aria-label="실행 로그 필터">
            {(
              [
                { id: 'all', label: `전체 ${counts.all}` },
                { id: 'sdk', label: `SDK ${counts.sdk}` },
                { id: 'toast', label: `토스트 ${counts.toast}` },
                { id: 'error', label: `에러 ${counts.error}` },
              ] as Array<{ id: 'all' | PreviewLogKind; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                data-testid={`codock-log-filter-${f.id}`}
                className={`preview-log-filter ${logFilter === f.id ? 'active' : ''} ${
                  f.id === 'error' && counts.error > 0 ? 'has-error' : ''
                }`}
                aria-pressed={logFilter === f.id}
                onClick={() => setLogFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="preview-log-clear"
            data-testid="codock-log-clear"
            onClick={() => {
              autoScrollLogsRef.current = true;
              setLogs([]);
            }}
            title="실행 로그 지우기"
            aria-label="실행 로그 지우기"
          >
            <Trash2 size={11} /> 지우기
          </button>
        </div>

        <div
          className="preview-log-list"
          ref={logListRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label="프리뷰 실행 로그"
          onScroll={(e) => {
            const el = e.currentTarget;
            autoScrollLogsRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
          }}
        >
          {filteredLogs.length === 0 ? (
            <div className="preview-log-empty">
              {logs.length === 0
                ? 'SDK 호출 · 토스트 · 에러 로그가 시간순으로 여기에 표시됩니다.'
                : '선택한 필터에 해당하는 로그가 없습니다.'}
            </div>
          ) : (
            filteredLogs.map((l) => (
              <div
                key={l.id}
                className={`preview-log-row kind-${l.kind} level-${l.level}`}
              >
                <span className="preview-log-time">{formatLogTime(l.timestamp)}</span>
                <span className={`preview-log-kind kind-${l.kind}`}>
                  {LOG_KIND_LABELS[l.kind]}
                </span>
                <span className="preview-log-source">{l.source}</span>
                <span className="preview-log-msg">{l.msg}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
});

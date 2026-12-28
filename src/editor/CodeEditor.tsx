import React, { useEffect, useMemo, useRef, useState } from 'react';
import './monacoSetup';
import { registerCodockMonacoTypes, registerMonacoTsWorkerTranspiler } from './monacoSetup';
import Editor, { loader, type Monaco, type OnMount } from '@monaco-editor/react';
import { AlertCircle, RefreshCw, RotateCcw, X } from 'lucide-react';
import {
  buildLiveFlutterDartPreview,
  buildLiveHtmlBodyFromUiJson,
  DEFAULT_CODOCK_PREVIEW_CSS,
} from '../utils/liveTranspiler';
import { CODOCK_MONACO_DTS } from './codockMonacoTypes';
import { normalizeLineEndings } from '../logic/tsDivergenceGuard';
import type { CodeLanguage, ProjectKind } from '../types/project';
import type { UiComponentEntry } from '../utils/uiTreeUtils';

export const MONACO_LOAD_TIMEOUT_MS = 18000;
const CODOCK_SDK_DTS_URI = 'ts:filename/codock-sdk.d.ts';

let codockExtraLibRegistered = false;
let monacoPreviouslyLoaded = false;

interface CodeEditorProps {
  isActive?: boolean;
  projectId?: string;
  projectSessionId?: number;
  projectKind?: ProjectKind;
  projectName: string;
  tsCode: string;
  dartCode: string;
  uiJson: string;
  customHtml?: string;
  customCss?: string;
  compIds?: UiComponentEntry[];
  onChangeTs: (val: string) => void;
  onChangeDart: (val: string) => void;
  onChangeUiJson: (val: string) => void;
  onChangeHtml?: (val: string) => void;
  onChangeCss?: (val: string) => void;
}

export function isValidUiJsonObject(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw);
    return Boolean(
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.ROOT &&
      typeof parsed.ROOT === 'object' &&
      !Array.isArray(parsed.ROOT) &&
      (parsed.ROOT.nodes === undefined || Array.isArray(parsed.ROOT.nodes))
    );
  } catch {
    return false;
  }
}

export const CodeEditor: React.FC<CodeEditorProps> = React.memo(({
  isActive = true,
  projectId,
  projectSessionId = 0,
  projectKind = 'electron-app',
  projectName,
  tsCode,
  dartCode,
  uiJson,
  customHtml = '',
  customCss = '',
  compIds = [],
  onChangeTs,
  onChangeDart,
  onChangeUiJson,
  onChangeHtml,
  onChangeCss,
}) => {
  const isFlutter = projectKind === 'bodock-flutter';
  const supportsDirectHtml = projectKind === 'electron-app' || projectKind === 'bodock-web';

  const [lang, setLang] = useState<CodeLanguage>(isFlutter ? 'dart' : 'typescript');
  const [useFallback, setUseFallback] = useState(false);
  const [monacoMounted, setMonacoMounted] = useState(monacoPreviouslyLoaded);
  const [autoFallbackNotice, setAutoFallbackNotice] = useState(false);
  const [monacoError, setMonacoError] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const [monacoRetryKey, setMonacoRetryKey] = useState(0);
  const [uiJsonDraft, setUiJsonDraft] = useState<string>(uiJson);
  const [uiJsonError, setUiJsonError] = useState<string | null>(null);
  const uiJsonErrorRef = useRef<string | null>(null);
  uiJsonErrorRef.current = uiJsonError;
  const lastUiJsonSessionRef = useRef<number | undefined>(projectSessionId);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const tabRefs = useRef<Partial<Record<CodeLanguage, HTMLButtonElement | null>>>({});

  // Relayout Monaco immediately when its host container becomes visible again
  useEffect(() => {
    if (!isActive || useFallback) return;
    const rafId = window.requestAnimationFrame(() => {
      editorRef.current?.layout();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isActive, useFallback]);

  // Dispose stale Monaco models from previous project sessions when switching projects
  useEffect(() => {
    const monacoInstance = monacoRef.current;
    if (!monacoInstance?.editor?.getModels) return;
    const currentPrefix = `codock://s${projectSessionId}/`;
    for (const model of monacoInstance.editor.getModels()) {
      const uriStr = model.uri?.toString?.() ?? '';
      if (uriStr.startsWith('codock://s') && !uriStr.startsWith(currentPrefix)) {
        try {
          model.dispose();
        } catch {
          // ignore disposal errors
        }
      }
    }
  }, [projectSessionId]);

  // CDK-R49-08: Sync local ui.json draft on project switch or clean external edit,
  // but preserve unsaved invalid draft within the same project session until user fixes or reverts it.
  useEffect(() => {
    const sessionChanged = lastUiJsonSessionRef.current !== projectSessionId;
    lastUiJsonSessionRef.current = projectSessionId;
    if (!sessionChanged && uiJsonErrorRef.current !== null) {
      return;
    }
    setUiJsonDraft(uiJson);
    setUiJsonError(null);
  }, [uiJson, projectSessionId]);

  // Automatically switch primary language when projectKind changes
  useEffect(() => {
    if (isFlutter && (lang === 'html' || lang === 'css' || lang === 'typescript')) {
      setLang('dart');
    } else if (!isFlutter && lang === 'dart') {
      setLang('typescript');
    }
  }, [isFlutter, lang]);

  // Auto-switch to Lightweight Mode if Monaco fails to mount within 18 seconds (or fails to load)
  useEffect(() => {
    if (useFallback || monacoMounted) return;
    let cancelled = false;

    const switchToLightweight = (reason?: string) => {
      if (cancelled) return;
      window.clearTimeout(timer);
      setIsRetrying(false);
      setMonacoError(
        reason ||
          `Monaco 에디터 로딩이 ${MONACO_LOAD_TIMEOUT_MS / 1000}초 이상 지연되어 경량 모드로 자동 전환했습니다.`
      );
      setUseFallback(true);
      setAutoFallbackNotice(true);
    };

    const timer = window.setTimeout(() => {
      switchToLightweight();
    }, MONACO_LOAD_TIMEOUT_MS);

    try {
      const initPromise = loader.init();
      if (initPromise && typeof initPromise.catch === 'function') {
        initPromise.catch((err: unknown) => {
          const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
          switchToLightweight(
            `Monaco 에디터 초기화에 실패하여 경량 모드로 전환했습니다.${detail}`
          );
        });
      }
    } catch (err: unknown) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      switchToLightweight(
        `Monaco 에디터 초기화 중 오류가 발생하여 경량 모드로 전환했습니다.${detail}`
      );
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [useFallback, monacoMounted, monacoRetryKey]);

  const handleRetryMonaco = () => {
    if (isRetrying) return;
    setIsRetrying(true);
    setMonacoError(null);
    setMonacoMounted(false);
    setAutoFallbackNotice(false);
    setUseFallback(false);
    setMonacoRetryKey((k) => k + 1);
  };

  const handleToggleEditorMode = () => {
    if (useFallback) {
      handleRetryMonaco();
    } else {
      setUseFallback(true);
      setAutoFallbackNotice(false);
    }
  };

  const isCustomDart = dartCode.trim().length > 0;
  const isCustomHtml = customHtml.trim().length > 0;
  const isCustomCss = customCss.trim().length > 0;

  const autoDart = useMemo(() => {
    if (!isActive || lang !== 'dart' || isCustomDart) return '';
    try {
      // F1 (Track 32 / Round 83): pass tsCode so the `main.dart (자동)` tab matches the
      // logic included in Flutter Export (ExportModal passes project.tsCode the same way).
      return buildLiveFlutterDartPreview(projectName, uiJson, undefined, undefined, tsCode);
    } catch {
      return '// UI 트리 파싱 오류로 Dart 미리보기를 생성할 수 없습니다.';
    }
  }, [isActive, lang, isCustomDart, projectName, uiJson, tsCode]);
  const autoHtml = useMemo(() => {
    if (!isActive || lang !== 'html' || isCustomHtml) return '';
    try {
      return buildLiveHtmlBodyFromUiJson(uiJson);
    } catch {
      return '<!-- UI 트리 파싱 오류로 HTML 미리보기를 생성할 수 없습니다. -->';
    }
  }, [isActive, lang, isCustomHtml, uiJson]);

  const value =
    lang === 'typescript'
      ? tsCode
      : lang === 'dart'
        ? isCustomDart
          ? dartCode
          : autoDart
        : lang === 'html'
          ? isCustomHtml
            ? customHtml
            : autoHtml
          : lang === 'css'
            ? isCustomCss
              ? customCss
              : DEFAULT_CODOCK_PREVIEW_CSS
            : uiJsonDraft;

  const handleChange = (val: string | undefined) => {
    const next = val ?? '';
    if (lang === 'typescript') {
      if (normalizeLineEndings(next) === normalizeLineEndings(tsCode)) return;
      onChangeTs(next);
    } else if (lang === 'dart') {
      if (normalizeLineEndings(next) === normalizeLineEndings(value)) return;
      onChangeDart(next);
    } else if (lang === 'html') {
      if (normalizeLineEndings(next) === normalizeLineEndings(value)) return;
      onChangeHtml?.(next);
    } else if (lang === 'css') {
      if (normalizeLineEndings(next) === normalizeLineEndings(value)) return;
      onChangeCss?.(next);
    }
    else {
      if (normalizeLineEndings(next) === normalizeLineEndings(uiJson)) {
        setUiJsonDraft(next);
        setUiJsonError(null);
        return;
      }
      setUiJsonDraft(next);
      if (isValidUiJsonObject(next)) {
        setUiJsonError(null);
        onChangeUiJson(next);
      } else {
        setUiJsonError('ui.json 문법이 유효하지 않거나 ROOT 노드가 없습니다. 올바른 Craft.js JSON 객체가 될 때까지 UI 설계 반영을 보류합니다.');
      }
    }
  };

  const monacoLanguage =
    lang === 'typescript'
      ? 'typescript'
      : lang === 'dart'
        ? 'dart'
        : lang === 'html'
          ? 'html'
          : lang === 'css'
            ? 'css'
            : 'json';

  const modelFileName =
    lang === 'typescript'
      ? 'app.ts'
      : lang === 'dart'
        ? 'main.dart'
        : lang === 'html'
          ? 'index.html'
          : lang === 'css'
            ? 'styles.css'
            : 'ui.json';

  const safeProjectKey = encodeURIComponent(projectId || 'default');
  const modelPath = `codock://s${projectSessionId}/${safeProjectKey}/${modelFileName}`;

  const availableLangs: Array<'typescript' | 'dart' | 'html' | 'css' | 'json'> = [
    ...(isFlutter ? (['dart'] as const) : (['typescript'] as const)),
    ...(supportsDirectHtml ? (['html', 'css'] as const) : []),
    'json',
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const idx = availableLangs.indexOf(lang);
    if (idx < 0) return;
    let nextLang: CodeLanguage | null = null;
    if (e.key === 'ArrowRight') {
      nextLang = availableLangs[(idx + 1) % availableLangs.length];
    } else if (e.key === 'ArrowLeft') {
      nextLang = availableLangs[(idx - 1 + availableLangs.length) % availableLangs.length];
    } else if (e.key === 'Home') {
      nextLang = availableLangs[0];
    } else if (e.key === 'End') {
      nextLang = availableLangs[availableLangs.length - 1];
    }
    if (nextLang) {
      e.preventDefault();
      setLang(nextLang);
      tabRefs.current[nextLang]?.focus();
    }
  };

  return (
    <div className="code-pane">
      <div className="code-tabs" style={{ flexWrap: 'wrap', gap: 6 }}>
        <div
          className="code-tab-group"
          role="tablist"
          aria-label="코드 파일 탭"
          onKeyDown={handleTabKeyDown}
        >
          {!isFlutter && (
            <button
              type="button"
              id="code-tab-typescript"
              ref={(el) => { tabRefs.current.typescript = el; }}
              role="tab"
              aria-selected={lang === 'typescript'}
              aria-controls="codock-code-editor-panel"
              tabIndex={lang === 'typescript' ? 0 : -1}
              className={`code-tab ${lang === 'typescript' ? 'active' : ''}`}
              onClick={() => setLang('typescript')}
            >
              app.ts
            </button>
          )}
          {isFlutter && (
            <button
              type="button"
              id="code-tab-dart"
              ref={(el) => { tabRefs.current.dart = el; }}
              role="tab"
              aria-selected={lang === 'dart'}
              aria-controls="codock-code-editor-panel"
              tabIndex={lang === 'dart' ? 0 : -1}
              className={`code-tab ${lang === 'dart' ? 'active' : ''}`}
              onClick={() => setLang('dart')}
            >
              main.dart {isCustomDart ? '(커스텀)' : '(자동)'}
            </button>
          )}
          {supportsDirectHtml && (
            <>
              <button
                type="button"
                id="code-tab-html"
                ref={(el) => { tabRefs.current.html = el; }}
                role="tab"
                aria-selected={lang === 'html'}
                aria-controls="codock-code-editor-panel"
                tabIndex={lang === 'html' ? 0 : -1}
                className={`code-tab ${lang === 'html' ? 'active' : ''}`}
                onClick={() => setLang('html')}
                title="비주얼 빌더 대신 직접 HTML로 UI 작성"
              >
                index.html {isCustomHtml ? '(직접 편집)' : '(자동)'}
              </button>
              <button
                type="button"
                id="code-tab-css"
                ref={(el) => { tabRefs.current.css = el; }}
                role="tab"
                aria-selected={lang === 'css'}
                aria-controls="codock-code-editor-panel"
                tabIndex={lang === 'css' ? 0 : -1}
                className={`code-tab ${lang === 'css' ? 'active' : ''}`}
                onClick={() => setLang('css')}
                title="직접 CSS 스타일 작성"
              >
                styles.css {isCustomCss ? '(직접 편집)' : '(자동)'}
              </button>
            </>
          )}
          <button
            type="button"
            id="code-tab-json"
            ref={(el) => { tabRefs.current.json = el; }}
            role="tab"
            aria-selected={lang === 'json'}
            aria-controls="codock-code-editor-panel"
            tabIndex={lang === 'json' ? 0 : -1}
            className={`code-tab ${lang === 'json' ? 'active' : ''}`}
            onClick={() => setLang('json')}
          >
            ui.json
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {lang === 'dart' && isCustomDart && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChangeDart('')}
              title="Craft.js 자동 생성 Dart로 되돌리기"
              aria-label="Craft.js 자동 생성 Dart로 되돌리기"
            >
              <RotateCcw size={12} aria-hidden="true" /> 자동 동기화
            </button>
          )}
          {lang === 'html' && isCustomHtml && onChangeHtml && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChangeHtml('')}
              title="비주얼 빌더 자동 HTML로 되돌리기"
              aria-label="비주얼 빌더 자동 HTML로 되돌리기"
            >
              <RotateCcw size={12} aria-hidden="true" /> 빌더 HTML 복귀
            </button>
          )}
          {lang === 'css' && isCustomCss && onChangeCss && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChangeCss('')}
              title="기본 CSS로 되돌리기"
              aria-label="기본 CSS로 되돌리기"
            >
              <RotateCcw size={12} aria-hidden="true" /> 기본 CSS 복귀
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleToggleEditorMode}
            title={useFallback ? 'Monaco 에디터로 다시 전환' : '오프라인 환경이거나 Monaco 로딩이 느릴 때 경량 에디터로 전환'}
            aria-label={useFallback ? 'Monaco 에디터로 전환' : '경량 에디터 모드로 전환'}
          >
            {useFallback ? 'Monaco' : '경량 모드'}
          </button>
        </div>
      </div>

      {lang === 'json' && uiJsonError && (
        <div className="monaco-fallback-banner" role="alert" aria-live="polite" data-testid="codock-uijson-error-banner">
          <div className="monaco-fallback-banner-text">
            <AlertCircle size={14} aria-hidden="true" />
            <span>{uiJsonError}</span>
          </div>
          <div className="monaco-fallback-banner-actions">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-uijson-revert-btn"
              onClick={() => {
                setUiJsonDraft(uiJson);
                setUiJsonError(null);
              }}
            >
              유효한 ui.json으로 되돌리기
            </button>
          </div>
        </div>
      )}

      {useFallback && autoFallbackNotice && (
        <div className="monaco-fallback-banner" role="status" aria-live="polite">
          <div className="monaco-fallback-banner-text">
            <AlertCircle size={14} aria-hidden="true" />
            <span>
              {monacoError ||
                'Monaco 에디터 로딩이 지연되어 경량 모드로 자동 전환했습니다.'}
            </span>
          </div>
          <div className="monaco-fallback-banner-actions">
            <button
              type="button"
              className="btn btn-sm monaco-retry-btn"
              onClick={handleRetryMonaco}
              disabled={isRetrying}
              aria-busy={isRetrying}
              aria-label="Monaco 에디터 다시 시도"
            >
              <RefreshCw size={12} className={isRetrying ? 'codock-spin' : undefined} />{' '}
              {isRetrying ? '다시 시도 중...' : 'Monaco 다시 시도'}
            </button>
            <button
              type="button"
              className="monaco-banner-dismiss"
              onClick={() => {
                setAutoFallbackNotice(false);
                setMonacoError(null);
              }}
              title="알림 닫기"
              aria-label="알림 닫기"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {compIds.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 10px',
            background: '#0B1120',
            borderBottom: '1px solid #1E293B',
            overflowX: 'auto',
          }}
        >
          <span style={{ fontSize: 11, color: '#94A3B8', whiteSpace: 'nowrap' }}>UI ID:</span>
          {compIds.map((c, idx) => (
            <button
              key={`${c.compId}-${idx}`}
              type="button"
              className="btn btn-sm"
              style={{ padding: '1px 6px', fontSize: 11, whiteSpace: 'nowrap' }}
              onClick={() => void navigator.clipboard?.writeText?.(c.compId)?.catch?.(() => {})}
              title={`${c.type} (${c.label}) — 클릭해서 복사`}
              aria-label={`${c.compId} ID 복사`}
            >
              #{c.compId}
            </button>
          ))}
        </div>
      )}

      <div
        id="codock-code-editor-panel"
        role="tabpanel"
        aria-labelledby={`code-tab-${lang}`}
        className="code-editor-stage"
        style={{ flex: 1, minHeight: 0, display: 'flex' }}
      >
        {useFallback ? (
          <textarea
            id="codock-code-editor-fallback"
            name="codeEditorFallback"
            aria-label="코드 에디터 (오프라인 경량 모드)"
            value={value}
            onChange={(e) => handleChange(e.target.value)}
            spellCheck={false}
            style={{
              flex: 1,
              width: '100%',
              height: '100%',
              background: '#0A0D14',
              color: '#E2E8F0',
              border: 'none',
              padding: '14px',
              fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
              fontSize: '13px',
              lineHeight: 1.55,
              resize: 'none',
              outline: 'none',
            }}
          />
        ) : (
          <Editor
            key={monacoRetryKey}
            path={modelPath}
            keepCurrentModel
            height="100%"
            theme="light"
            language={monacoLanguage}
            value={value}
            onChange={handleChange}
            beforeMount={(monaco: Monaco) => {
              if (registerCodockMonacoTypes(monaco)) {
                codockExtraLibRegistered = true;
                return;
              }
              if (codockExtraLibRegistered) return;
              try {
                monaco.languages?.typescript?.typescriptDefaults?.addExtraLib(
                  CODOCK_MONACO_DTS,
                  CODOCK_SDK_DTS_URI
                );
                codockExtraLibRegistered = true;
              } catch {
                // Ignore if TypeScript worker failed to initialize offline
              }
            }}
            onMount={(editor, monaco) => {
              editorRef.current = editor;
              monacoRef.current = monaco;
              registerMonacoTsWorkerTranspiler(monaco);
              monacoPreviouslyLoaded = true;
              setMonacoMounted(true);
              setIsRetrying(false);
              setMonacoError(null);
              setAutoFallbackNotice(false);
            }}
            loading={
              <div style={{ padding: 20, color: '#64748B', fontSize: 12 }}>
                {isRetrying
                  ? `로컬 Monaco 에디터를 다시 불러오는 중... (오류 또는 ${MONACO_LOAD_TIMEOUT_MS / 1000}초 지연 시 경량 모드로 복귀합니다)`
                  : `로컬 Monaco 에디터 초기화 중... (${MONACO_LOAD_TIMEOUT_MS / 1000}초 이상 지연 시 자동으로 경량 모드로 전환됩니다)`}
              </div>
            }
            options={{
              fontSize: 13,
              minimap: { enabled: false },
              automaticLayout: true,
              tabSize: 2,
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              accessibilitySupport: 'auto',
              ariaLabel: `${modelFileName} 코드 에디터`,
            }}
          />
        )}
      </div>
    </div>
  );
});

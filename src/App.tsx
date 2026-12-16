import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Blocks,
  CheckCircle2,
  Code2,
  Columns2,
  Command,
  Download,
  FolderOpen,
  Home,
  Layout,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Radio,
  Save,
  Search,
  Settings,
  Terminal,
} from 'lucide-react';
import { CraftCanvas } from './builder/CraftCanvas';
import { STARTER_UI_JSON } from './builder/components';
import { BlocklyWorkspace } from './logic/BlocklyWorkspace';
import { CodeEditor } from './editor/CodeEditor';
import { ExportModal } from './panels/ExportModal';
import { McpPanel } from './panels/McpPanel';
import { AntigravityPanel } from './panels/AntigravityPanel';
import { HomeScreen, type StarterTemplate } from './panels/HomeScreen';
import { ProjectSettingsModal } from './panels/ProjectSettingsModal';
import { buildLivePreviewHtml } from './utils/liveTranspiler';
import { extractCompIdsFromUiJson, STARTER_WIDGET_UI_JSON } from './utils/uiTreeUtils';
import type { CodockProject, CodingPreference, EditorMode, ProjectKind } from './types/project';

const STARTER_TS_CODE = `// Codock TypeScript — 일반 앱 / Bo-dock 공용 로직
let saveCount = 0;

async function initApp(): Promise<void> {
  const saved = await codock.kv.get('latest_notice');
  if (saved) {
    codock.ui.setText('txt_result', '최근 메모: ' + saved);
  }
}

codock.ui.onClick('btn_save', async (): Promise<void> => {
  const notice = codock.ui.getValue('input_notice').trim();
  if (!notice) {
    codock.toast('내용을 먼저 입력해주세요.', 'warn');
    return;
  }
  saveCount += 1;
  await codock.kv.set('latest_notice', notice);
  codock.ui.setText('txt_result', '저장됨: ' + notice);
  codock.ui.setText('stat_count', saveCount + '회');
  codock.ui.setText('stat_time', codock.now('time'));
  codock.toast('저장 완료!', 'success');
});

codock.ui.onClick('btn_copy', async (): Promise<void> => {
  const text = codock.ui.getText('txt_result');
  await codock.os.clipboardSet(text);
  codock.toast('클립보드에 복사했습니다!', 'info');
});

void initApp();
`;

const KIND_LABELS: Record<ProjectKind, string> = {
  'electron-app': '그냥 앱 (Electron)',
  'bodock-flutter': 'Bo-dock 플러터',
  'bodock-web': 'Bo-dock 웹',
};

const INITIAL_PROJECT: CodockProject = {
  meta: {
    id: 'class-notice',
    name: '학급 알림장',
    version: '0.3.0.0',
    author: 'hiJiwho',
    description: 'Craft.js + TS/Blockly로 만든 Codock 프로젝트',
    category: 'classroom',
    projectKind: 'electron-app',
    codingPreference: 'blocks',
    widgetEnabled: true,
    defaultSpanX: 2,
    defaultSpanY: 2,
  },
  uiJson: STARTER_UI_JSON,
  widgetUiJson: STARTER_WIDGET_UI_JSON,
  customHtml: '',
  customCss: '',
  npmDependencies: {},
  blocksXml: '',
  tsCode: STARTER_TS_CODE,
  dartCode: '',
};

export const App: React.FC = () => {
  const [screen, setScreen] = useState<'home' | 'studio'>('home');
  const [project, setProject] = useState<CodockProject>(INITIAL_PROJECT);
  const [mode, setMode] = useState<EditorMode>('visual');
  const [aiDockOpen, setAiDockOpen] = useState(false);
  const [aiTab, setAiTab] = useState<'mcp' | 'antigravity'>('mcp');
  const [showExport, setShowExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const missingMetaFields = useMemo(() => {
    const missing: string[] = [];
    if (!project.meta.id?.trim()) missing.push('id');
    if (!project.meta.name?.trim()) missing.push('name');
    if (!project.meta.version?.trim()) missing.push('version');
    if (!project.meta.description?.trim()) missing.push('description');
    if (!project.meta.author?.trim()) missing.push('author');
    if (!project.meta.category?.trim()) missing.push('category');
    return missing;
  }, [project.meta]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  // Restore browser draft (non-Electron) on mount
  useEffect(() => {
    if (window.codockElectron?.workspace) return;
    try {
      const raw = localStorage.getItem('codock_draft_project');
      if (raw) {
        const parsed = JSON.parse(raw) as CodockProject;
        if (parsed && typeof parsed === 'object' && parsed.meta) setProject({ ...INITIAL_PROJECT, ...parsed });
      }
    } catch {
      /* ignore corrupt draft */
    }
  }, []);

  // Auto-initialize writable default workspace in Electron
  useEffect(() => {
    const ws = window.codockElectron?.workspace;
    if (!ws) return;
    void ws.getDefaultDir().then((dir) => {
      setProject((prev) => (prev.workspaceDir ? prev : { ...prev, workspaceDir: dir }));
    });
  }, []);

  // Live-sync changes mutated by external AI over MCP
  useEffect(() => {
    const api = window.codockElectron?.mcp;
    if (!api) return;
    return api.onProjectMutated((updated) => {
      setProject(updated);
      notify('외부 MCP AI가 프로젝트를 업데이트했습니다.');
    });
  }, [notify]);

  // Global IDE keyboard shortcuts
  useEffect(() => {
    if (screen !== 'studio') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setPaletteQuery('');
        setShowPalette((v) => !v);
      } else if (key === '1') {
        e.preventDefault();
        setMode('visual');
      } else if (key === '2') {
        e.preventDefault();
        setMode('blocks');
      } else if (key === '3') {
        e.preventDefault();
        setMode('code');
      } else if (key === '4') {
        e.preventDefault();
        setMode('split');
      } else if (key === 'b') {
        e.preventDefault();
        setAiDockOpen((v) => !v);
      } else if (key === 'e') {
        e.preventDefault();
        setShowExport(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screen]);

  const handleCreateProject = (opts: {
    name: string;
    id: string;
    kind: ProjectKind;
    coding: CodingPreference;
  }) => {
    setProject((prev) => ({
      ...INITIAL_PROJECT,
      workspaceDir: prev.workspaceDir,
      meta: {
        ...INITIAL_PROJECT.meta,
        id: opts.id,
        name: opts.name,
        projectKind: opts.kind,
        codingPreference: opts.coding,
      },
    }));
    // Always start with Step 1: UI Design
    setMode('visual');
    setScreen('studio');
    notify(`${KIND_LABELS[opts.kind]} 프로젝트 생성 완료 — 먼저 UI를 설계한 뒤 ${opts.coding === 'blocks' ? '블록' : 'TS'}으로 코딩하세요.`);
  };

  const handleSelectTemplate = (template: StarterTemplate) => {
    setProject((prev) => ({
      ...INITIAL_PROJECT,
      workspaceDir: prev.workspaceDir,
      meta: {
        ...INITIAL_PROJECT.meta,
        ...template.meta,
        id: template.id,
        name: template.name,
        projectKind: template.kind,
        codingPreference: template.coding,
      },
      uiJson: template.uiJson,
      widgetUiJson: template.widgetUiJson,
      tsCode: template.tsCode,
      dartCode: template.dartCode,
      npmDependencies: template.npmDependencies ?? {},
    }));
    setMode('visual');
    setScreen('studio');
    notify(`'${template.name}' 템플릿으로 프로젝트를 시작했습니다.`);
  };

  const handleOpenFolder = async () => {
    const ws = window.codockElectron?.workspace;
    if (!ws) {
      notify('폴더 열기는 Electron 데스크톱 앱에서 지원됩니다.');
      return;
    }
    const dir = await ws.pickFolder();
    if (!dir) return;
    const loaded = await ws.loadProject(dir);
    if (loaded) {
      setProject(loaded);
      setScreen('studio');
      setMode('visual');
      notify(`워크스페이스 열림: ${dir}`);
    }
  };

  const handleSave = useCallback(async () => {
    const ws = window.codockElectron?.workspace;
    if (!ws) {
      localStorage.setItem('codock_draft_project', JSON.stringify(project));
      notify('브라우저 로컬 스토리지에 저장했습니다.');
      return;
    }
    const dir = project.workspaceDir || (await ws.getDefaultDir());
    const res = await ws.saveProject(dir, { ...project, workspaceDir: dir });
    setProject((prev) => ({ ...prev, workspaceDir: res.dir }));
    notify(`저장 완료: ${res.path}`);
  }, [project, notify]);

  // Run in a NEW POPUP WINDOW (Native Electron BrowserWindow or browser popup)
  const handleRunPopup = async () => {
    if (window.codockElectron?.preview) {
      await window.codockElectron.preview.open(project);
      notify(`새 팝업 창에서 '${project.meta.name}' 실행됨`);
      return;
    }
    const html = project.customHtml?.trim()
      ? `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><title>${project.meta.name}</title><style>${project.customCss || ''}</style></head><body>${project.customHtml}</body></html>`
      : buildLivePreviewHtml(
          project.meta.id,
          project.meta.name,
          project.uiJson,
          project.tsCode
        );
    const popup = window.open('', 'codock_live_popup', 'width=960,height=680,resizable=yes');
    if (popup) {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      popup.focus();
    } else {
      notify('브라우저 팝업 차단을 해제한 뒤 다시 실행해주세요.');
    }
  };

  const handleJumpToCode = useCallback(
    (compId: string, eventType: 'click' | 'change') => {
      const fnName = eventType === 'click' ? 'onClick' : 'onChange';
      const marker = `codock.ui.${fnName}('${compId}'`;
      setProject((p) => {
        if (p.tsCode.includes(marker)) return p;
        const snippet =
          eventType === 'click'
            ? `\ncodock.ui.onClick('${compId}', async (): Promise<void> => {\n  codock.toast('${compId} 클릭됨!', 'info');\n});\n`
            : `\ncodock.ui.onChange('${compId}', async (val: string): Promise<void> => {\n  console.log('${compId} 변경:', val);\n});\n`;
        return { ...p, tsCode: p.tsCode + snippet };
      });
      setMode('split');
      notify(`'${compId}'의 ${eventType === 'click' ? '클릭' : '변경'} 이벤트 핸들러로 이동했습니다.`);
    },
    [notify]
  );

  const compIds = useMemo(
    () => extractCompIdsFromUiJson(project.uiJson),
    [project.uiJson]
  );

  // Ctrl+S / Cmd+S keyboard shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (screen === 'studio') void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, screen]);

  if (screen === 'home') {
    return (
      <>
        <HomeScreen
          onCreateProject={handleCreateProject}
          onSelectTemplate={handleSelectTemplate}
          onOpenFolder={() => void handleOpenFolder()}
        />
        {toast && <div className="toast-bar">{toast}</div>}
      </>
    );
  }

  const kindLabel = KIND_LABELS[project.meta.projectKind || 'electron-app'];

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="brand-group">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setScreen('home')}
            title="홈 화면으로 돌아가기"
          >
            <Home size={14} />
          </button>
          <div className="brand-logo">
            <span className="brand-badge">CODOCK</span>
          </div>
          <input
            type="text"
            className="project-name-input"
            value={project.meta.name}
            onChange={(e) =>
              setProject((p) => ({
                ...p,
                meta: {
                  ...p.meta,
                  name: e.target.value,
                },
              }))
            }
            title="프로젝트 이름"
          />
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
              color: 'var(--cyan)',
              fontWeight: 700,
              whiteSpace: 'nowrap',
            }}
          >
            {kindLabel}
          </span>
        </div>

        <nav className="mode-tabs">
          <button
            type="button"
            className={`mode-tab ${mode === 'visual' ? 'active' : ''}`}
            onClick={() => setMode('visual')}
          >
            <Layout size={14} /> 1. UI 설계
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'blocks' ? 'active' : ''}`}
            onClick={() => setMode('blocks')}
          >
            <Blocks size={14} /> 2. 블록 코딩
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'code' ? 'active' : ''}`}
            onClick={() => setMode('code')}
          >
            <Code2 size={14} /> 2. TS 코드
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'split' ? 'active' : ''}`}
            onClick={() => setMode('split')}
          >
            <Columns2 size={14} /> 분할
          </button>
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-cyan btn-sm"
            onClick={() => void handleRunPopup()}
            title="새 팝업 창으로 앱 실행"
          >
            <Play size={14} /> 실행 (팝업)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowSettings(true)}
            title="Bo-dock 매니페스트 설정"
          >
            <Settings size={14} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void handleOpenFolder()} title="폴더 열기">
            <FolderOpen size={14} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void handleSave()} title="저장 (Ctrl+S)">
            <Save size={14} />
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowExport(true)}>
            <Download size={14} /> Export
          </button>
          <button
            type="button"
            className={`btn btn-sm ${aiDockOpen ? 'btn-cyan' : ''}`}
            onClick={() => setAiDockOpen((v) => !v)}
            title="MCP + Cloudflare 터널 / 임베드 Antigravity CLI"
          >
            {aiDockOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            <span>AI · MCP</span>
          </button>
        </div>
      </header>

      <div className="studio-body">
        <aside className="ide-activity-bar" aria-label="IDE Activity Bar">
          <div className="ide-activity-group">
            <button
              type="button"
              className={`ide-activity-btn ${mode === 'visual' ? 'active' : ''}`}
              onClick={() => setMode('visual')}
              title="UI 설계 (⌘1)"
            >
              <Layout size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${mode === 'blocks' ? 'active' : ''}`}
              onClick={() => setMode('blocks')}
              title="블록 코딩 (⌘2)"
            >
              <Blocks size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${mode === 'code' ? 'active' : ''}`}
              onClick={() => setMode('code')}
              title="코드 에디터 (⌘3)"
            >
              <Code2 size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${mode === 'split' ? 'active' : ''}`}
              onClick={() => setMode('split')}
              title="분할 뷰 (⌘4)"
            >
              <Columns2 size={18} />
            </button>
          </div>
          <div className="ide-activity-group">
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => {
                setPaletteQuery('');
                setShowPalette(true);
              }}
              title="커맨드 팔레트 (⌘K)"
            >
              <Command size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${aiDockOpen ? 'active' : ''}`}
              onClick={() => setAiDockOpen((v) => !v)}
              title="AI · MCP 패널 토글 (⌘B)"
            >
              <Terminal size={18} />
            </button>
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => setShowExport(true)}
              title="Export / BDM 패키징"
            >
              <Download size={18} />
            </button>
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => setShowSettings(true)}
              title="프로젝트 / 매니페스트 설정"
            >
              <Settings size={18} />
            </button>
          </div>
        </aside>

        <main className="studio-main">
          <div className="workspace-pane">
            {mode === 'visual' && (
              <CraftCanvas
                uiJson={project.uiJson}
                widgetUiJson={project.widgetUiJson}
                projectKind={project.meta.projectKind || 'electron-app'}
                onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
                onChangeWidgetUiJson={(widgetUiJson) => setProject((p) => ({ ...p, widgetUiJson }))}
                onJumpToCode={handleJumpToCode}
              />
            )}

            {mode === 'blocks' && (
              <BlocklyWorkspace
                projectKind={project.meta.projectKind || 'electron-app'}
                blocksXml={project.blocksXml}
                compIds={compIds}
                onSyncFromBlocks={(blocksXml, tsCode) =>
                  setProject((p) => ({ ...p, blocksXml, tsCode }))
                }
              />
            )}

            {mode === 'code' && (
              <CodeEditor
                projectKind={project.meta.projectKind || 'electron-app'}
                projectName={project.meta.name}
                tsCode={project.tsCode}
                dartCode={project.dartCode}
                uiJson={project.uiJson}
                customHtml={project.customHtml}
                customCss={project.customCss}
                compIds={compIds}
                onChangeTs={(tsCode) => setProject((p) => ({ ...p, tsCode }))}
                onChangeDart={(dartCode) => setProject((p) => ({ ...p, dartCode }))}
                onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
                onChangeHtml={(customHtml) => setProject((p) => ({ ...p, customHtml }))}
                onChangeCss={(customCss) => setProject((p) => ({ ...p, customCss }))}
              />
            )}

            {mode === 'split' && (
              <div className="split-grid">
                <div className="split-pane">
                  <CraftCanvas
                    compact
                    uiJson={project.uiJson}
                    widgetUiJson={project.widgetUiJson}
                    projectKind={project.meta.projectKind || 'electron-app'}
                    onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
                    onChangeWidgetUiJson={(widgetUiJson) => setProject((p) => ({ ...p, widgetUiJson }))}
                    onJumpToCode={handleJumpToCode}
                  />
                </div>
                <div className="split-pane" style={{ borderRight: 'none' }}>
                  <CodeEditor
                    projectKind={project.meta.projectKind || 'electron-app'}
                    projectName={project.meta.name}
                    tsCode={project.tsCode}
                    dartCode={project.dartCode}
                    uiJson={project.uiJson}
                    customHtml={project.customHtml}
                    customCss={project.customCss}
                    compIds={compIds}
                    onChangeTs={(tsCode) => setProject((p) => ({ ...p, tsCode }))}
                    onChangeDart={(dartCode) => setProject((p) => ({ ...p, dartCode }))}
                    onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
                    onChangeHtml={(customHtml) => setProject((p) => ({ ...p, customHtml }))}
                    onChangeCss={(customCss) => setProject((p) => ({ ...p, customCss }))}
                  />
                </div>
              </div>
            )}
          </div>
        </main>

        {aiDockOpen && (
          <aside className="ai-dock">
            <div className="ai-dock-tabs">
              <button
                type="button"
                className={`ai-dock-tab ${aiTab === 'mcp' ? 'active' : ''}`}
                onClick={() => setAiTab('mcp')}
              >
                <Radio size={14} /> MCP + 클플
              </button>
              <button
                type="button"
                className={`ai-dock-tab ${aiTab === 'antigravity' ? 'active' : ''}`}
                onClick={() => setAiTab('antigravity')}
              >
                <Terminal size={14} /> Antigravity CLI
              </button>
            </div>

            {aiTab === 'mcp' ? (
              <McpPanel
                project={project}
                workspaceDir={project.workspaceDir || ''}
                onNotify={notify}
              />
            ) : (
              <AntigravityPanel workspaceDir={project.workspaceDir || ''} onNotify={notify} />
            )}
          </aside>
        )}
      </div>

      {showSettings && (
        <ProjectSettingsModal
          meta={project.meta}
          onChange={(meta) => setProject((p) => ({ ...p, meta }))}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showExport && (
        <ExportModal
          project={project}
          onClose={() => setShowExport(false)}
          onNotify={notify}
        />
      )}

      {showPalette && (
        <div className="ide-palette-backdrop" onClick={() => setShowPalette(false)}>
          <div className="ide-palette-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ide-palette-input-row">
              <Search size={15} color="#64748B" />
              <input
                autoFocus
                className="ide-palette-input"
                placeholder="명령 검색... (예: 저장, 실행, Export, 코드, 블록, 설정)"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setShowPalette(false);
                }}
              />
              <kbd className="ide-kbd">ESC</kbd>
            </div>
            <div className="ide-palette-list">
              {[
                { label: 'UI 설계 모드로 전환', shortcut: '⌘1', run: () => setMode('visual') },
                { label: '블록 코딩 모드로 전환', shortcut: '⌘2', run: () => setMode('blocks') },
                { label: '코드 에디터(Monaco)로 전환', shortcut: '⌘3', run: () => setMode('code') },
                { label: 'UI + 코드 분할 뷰', shortcut: '⌘4', run: () => setMode('split') },
                { label: '프로젝트 저장', shortcut: '⌘S', run: () => void handleSave() },
                { label: '앱 실행 (라이브 팝업)', shortcut: '⌘R', run: () => void handleRunPopup() },
                { label: '5종 타겟 Export 열기 (.BDM / 앱 / 웹)', shortcut: '⌘E', run: () => setShowExport(true) },
                { label: '프로젝트 · 매니페스트 설정', shortcut: '⌘,', run: () => setShowSettings(true) },
                { label: 'AI · MCP / Antigravity 패널 토글', shortcut: '⌘B', run: () => setAiDockOpen((v) => !v) },
                { label: '홈 화면으로 이동', shortcut: '', run: () => setScreen('home') },
              ]
                .filter((cmd) =>
                  cmd.label.toLowerCase().includes(paletteQuery.trim().toLowerCase())
                )
                .map((cmd) => (
                  <button
                    key={cmd.label}
                    type="button"
                    className="ide-palette-item"
                    onClick={() => {
                      cmd.run();
                      setShowPalette(false);
                    }}
                  >
                    <span>{cmd.label}</span>
                    {cmd.shortcut && <kbd className="ide-kbd">{cmd.shortcut}</kbd>}
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      <footer className="ide-status-bar">
        <div className="ide-status-left">
          <span className="ide-status-badge">{kindLabel}</span>
          <span className="ide-status-item">
            {project.meta.id || 'no-id'}@{project.meta.version || '0.0.0'}
          </span>
          <button
            type="button"
            className={`ide-status-btn ${missingMetaFields.length > 0 ? 'warn' : 'ok'}`}
            onClick={() => setShowSettings(true)}
            title="클릭하여 매니페스트 필수 항목 편집"
          >
            {missingMetaFields.length > 0 ? (
              <>
                <AlertTriangle size={12} /> BDM 필수 누락: {missingMetaFields.join(', ')}
              </>
            ) : (
              <>
                <CheckCircle2 size={12} /> BDM 매니페스트 정상
              </>
            )}
          </button>
        </div>
        <div className="ide-status-right">
          <span className="ide-status-item">UI 컴포넌트 {compIds.length}개</span>
          <span className="ide-status-item">
            위젯 {project.meta.widgetEnabled ? `${project.meta.defaultSpanX}×${project.meta.defaultSpanY}` : 'OFF'}
          </span>
          <button
            type="button"
            className="ide-status-btn"
            onClick={() => {
              setPaletteQuery('');
              setShowPalette(true);
            }}
          >
            <Command size={11} /> K 커맨드 팔레트
          </button>
        </div>
      </footer>

      {toast && <div className="toast-bar">{toast}</div>}
    </div>
  );
};

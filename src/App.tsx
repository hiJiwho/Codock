import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Blocks,
  Code2,
  Columns2,
  Download,
  FolderOpen,
  Home,
  Layout,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Radio,
  Save,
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
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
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

      {toast && <div className="toast-bar">{toast}</div>}
    </div>
  );
};

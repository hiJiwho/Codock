import React, { useCallback, useEffect, useState } from 'react';
import {
  Blocks,
  Code2,
  Columns2,
  Download,
  FolderOpen,
  Layout,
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
import { PreviewPane } from './panels/PreviewPane';
import { ProjectSettingsModal } from './panels/ProjectSettingsModal';
import type { CodockProject, EditorMode } from './types/project';

const STARTER_TS_CODE = `// Codock TypeScript — Bo-dock Web / Electron 공용 로직
async function initApp(): Promise<void> {
  const saved = await codock.kv.get('latest_notice');
  if (saved) {
    codock.ui.setText('txt_result', '최근 공지: ' + saved);
  }
}

codock.ui.onClick('btn_save', async (): Promise<void> => {
  const notice = codock.ui.getValue('input_notice').trim();
  if (!notice) {
    codock.toast('공지 내용을 먼저 입력해주세요.', 'warn');
    return;
  }
  await codock.kv.set('latest_notice', notice);
  codock.ui.setText('txt_result', '저장됨: ' + notice);
  codock.toast('Bo-dock 저장소에 공지를 저장했습니다!', 'success');
});

void initApp();
`;

const INITIAL_PROJECT: CodockProject = {
  meta: {
    id: 'class-notice',
    name: '학급 알림장',
    version: '0.1.0.0',
    author: 'Codock User',
    description: 'Craft.js + TS로 만든 Bo-dock 공용 알림장 모듈',
    category: 'classroom',
    widgetEnabled: true,
    defaultSpanX: 2,
    defaultSpanY: 2,
  },
  uiJson: STARTER_UI_JSON,
  blocksXml: '',
  tsCode: STARTER_TS_CODE,
  dartCode: '',
};

export const App: React.FC = () => {
  const [project, setProject] = useState<CodockProject>(INITIAL_PROJECT);
  const [mode, setMode] = useState<EditorMode>('split');
  const [aiTab, setAiTab] = useState<'mcp' | 'antigravity'>('mcp');
  const [showExport, setShowExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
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
    let dir = project.workspaceDir;
    if (!dir) {
      dir = (await ws.pickFolder()) ?? undefined;
      if (!dir) return;
    }
    const res = await ws.saveProject(dir, { ...project, workspaceDir: dir });
    setProject((prev) => ({ ...prev, workspaceDir: dir }));
    notify(`저장 완료: ${res.path}`);
  }, [project, notify]);

  // Ctrl+S / Cmd+S keyboard shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="brand-group">
          <div className="brand-logo">
            <span className="brand-badge">CODOCK</span>
            <span>Studio</span>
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
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            v{project.meta.version} · {window.codockElectron ? 'Electron' : 'Web Module'}
          </span>
        </div>

        <nav className="mode-tabs">
          <button
            type="button"
            className={`mode-tab ${mode === 'visual' ? 'active' : ''}`}
            onClick={() => setMode('visual')}
          >
            <Layout size={14} /> UI 빌더
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'blocks' ? 'active' : ''}`}
            onClick={() => setMode('blocks')}
          >
            <Blocks size={14} /> 블록
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'code' ? 'active' : ''}`}
            onClick={() => setMode('code')}
          >
            <Code2 size={14} /> TS / Dart
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'split' ? 'active' : ''}`}
            onClick={() => setMode('split')}
          >
            <Columns2 size={14} /> 분할
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'preview' ? 'active' : ''}`}
            onClick={() => setMode('preview')}
          >
            <Play size={14} /> 실행
          </button>
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowSettings(true)}
            title="Bo-dock 매니페스트 설정"
          >
            <Settings size={14} /> 설정
          </button>
          <button type="button" className="btn btn-sm" onClick={handleOpenFolder}>
            <FolderOpen size={14} /> 폴더
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void handleSave()}>
            <Save size={14} /> 저장
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowExport(true)}>
            <Download size={14} /> Export
          </button>
        </div>
      </header>

      <div className="studio-body">
        <main className="studio-main">
          <div className="workspace-pane">
            {mode === 'visual' && (
              <CraftCanvas
                uiJson={project.uiJson}
                onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
              />
            )}

            {mode === 'blocks' && (
              <BlocklyWorkspace
                blocksXml={project.blocksXml}
                onSyncFromBlocks={(blocksXml, tsCode) =>
                  setProject((p) => ({ ...p, blocksXml, tsCode }))
                }
              />
            )}

            {mode === 'code' && (
              <CodeEditor
                projectName={project.meta.name}
                tsCode={project.tsCode}
                dartCode={project.dartCode}
                uiJson={project.uiJson}
                onChangeTs={(tsCode) => setProject((p) => ({ ...p, tsCode }))}
                onChangeDart={(dartCode) => setProject((p) => ({ ...p, dartCode }))}
                onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
              />
            )}

            {mode === 'split' && (
              <div className="split-grid">
                <div className="split-pane">
                  <CraftCanvas
                    uiJson={project.uiJson}
                    onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
                  />
                </div>
                <div className="split-pane" style={{ borderRight: 'none' }}>
                  <CodeEditor
                    projectName={project.meta.name}
                    tsCode={project.tsCode}
                    dartCode={project.dartCode}
                    uiJson={project.uiJson}
                    onChangeTs={(tsCode) => setProject((p) => ({ ...p, tsCode }))}
                    onChangeDart={(dartCode) => setProject((p) => ({ ...p, dartCode }))}
                    onChangeUiJson={(uiJson) => setProject((p) => ({ ...p, uiJson }))}
                  />
                </div>
              </div>
            )}

            {mode === 'preview' && <PreviewPane project={project} />}
          </div>
        </main>

        <aside className="ai-dock">
          <div className="ai-dock-tabs">
            <button
              type="button"
              className={`ai-dock-tab ${aiTab === 'mcp' ? 'active' : ''}`}
              onClick={() => setAiTab('mcp')}
            >
              <Radio size={14} /> MCP + 터널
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
            <McpPanel workspaceDir={project.workspaceDir || '.'} onNotify={notify} />
          ) : (
            <AntigravityPanel workspaceDir={project.workspaceDir || '.'} onNotify={notify} />
          )}
        </aside>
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

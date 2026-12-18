import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { buildLivePreviewHtml } from '../utils/liveTranspiler';
import { injectWebTitlebar } from '../../sdk/titlebar-spec';
import type { CodockProject } from '../types/project';

interface PreviewPaneProps {
  project: CodockProject;
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({ project }) => {
  const [reloadKey, setReloadKey] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [srcDoc, setSrcDoc] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      let doc = await buildLivePreviewHtml(
        project.meta.id,
        project.meta.name,
        project.uiJson,
        project.tsCode,
        project.meta.projectKind
      );
      if (!active) return;
      const customCss = project.customCss?.trim();
      if (customCss) {
        const safeCss = customCss.replace(/<\/style>/gi, '<\\/style>');
        doc = doc.replace('</head>', `  <style data-codock-custom-css>\n${safeCss}\n  </style>\n</head>`);
      }
      const customHtml = project.customHtml?.trim();
      if (customHtml) {
        doc = doc.replace(
          /<body>[\s\S]*?<div id="__codock_toast"><\/div>/,
          () => `<body>\n${customHtml}\n<div id="__codock_toast"></div>`
        );
        doc = injectWebTitlebar(doc, project.meta.name, { isPreview: true, includeStyleTag: false });
      }
      setSrcDoc(doc);
    })();
    return () => {
      active = false;
    };
  }, [
    project.meta.id,
    project.meta.name,
    project.meta.projectKind,
    project.uiJson,
    project.tsCode,
    project.customHtml,
    project.customCss,
    reloadKey,
  ]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'codock-preview-log') {
        setLogs((prev) => [
          ...prev.slice(-20),
          `[${String(ev.data.level || 'info').toUpperCase()}] ${String(ev.data.msg || '')}`,
        ]);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, width: '100%' }}>
      <div className="code-tabs">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 700, color: 'var(--cyan)' }}>실행 미리보기</span>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Craft.js UI + Codock TS 런타임 시뮬레이터 (버튼 클릭·KV 저장 즉시 테스트)
          </span>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setLogs([]);
            setReloadKey((k) => k + 1);
          }}
        >
          <RefreshCw size={12} /> 새로고침
        </button>
      </div>

      <div style={{ flex: 1, padding: 16, background: '#070A10', display: 'flex', justifyContent: 'center', minHeight: 0 }}>
        <iframe
          key={reloadKey}
          title="Codock Live Preview"
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          style={{
            width: '100%',
            maxWidth: 820,
            height: '100%',
            border: '1px solid var(--border-strong)',
            borderRadius: 12,
            background: '#0A0D14',
          }}
        />
      </div>

      {logs.length > 0 && (
        <div
          className="mono-box"
          style={{
            margin: '0 16px 12px',
            maxHeight: 90,
            overflowY: 'auto',
            borderColor: 'var(--border-strong)',
          }}
        >
          {logs.map((l, i) => (
            <div key={i} className="term-system">
              {l}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

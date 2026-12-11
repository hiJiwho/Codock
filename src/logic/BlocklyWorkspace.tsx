import React, { useEffect, useRef } from 'react';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';
import {
  CODOCK_BLOCKLY_THEME,
  getCodockToolbox,
  registerCodockBlocks,
  setCodockCompIdOptions,
} from './codockBlocks';
import type { ProjectKind } from '../types/project';
import type { UiComponentEntry } from '../utils/uiTreeUtils';

interface BlocklyWorkspaceProps {
  projectKind: ProjectKind;
  blocksXml: string;
  compIds?: UiComponentEntry[];
  onSyncFromBlocks: (xml: string, generatedTs: string) => void;
}

export const BlocklyWorkspace: React.FC<BlocklyWorkspaceProps> = ({
  projectKind,
  blocksXml,
  compIds = [],
  onSyncFromBlocks,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const onSyncRef = useRef(onSyncFromBlocks);
  onSyncRef.current = onSyncFromBlocks;

  useEffect(() => {
    setCodockCompIdOptions(compIds);
  }, [compIds]);

  useEffect(() => {
    registerCodockBlocks();
    if (!containerRef.current) return;

    const ws = Blockly.inject(containerRef.current, {
      toolbox: getCodockToolbox(projectKind),
      theme: CODOCK_BLOCKLY_THEME,
      grid: { spacing: 22, length: 3, colour: '#1E293B', snap: true },
      zoom: { controls: true, wheel: true, startScale: 0.92 },
      trashcan: true,
    });

    workspaceRef.current = ws;

    if (blocksXml) {
      try {
        const dom = Blockly.utils.xml.textToDom(blocksXml);
        Blockly.Xml.domToWorkspace(dom, ws);
      } catch {
        // Ignore malformed XML
      }
    }

    const listener = (ev: Blockly.Events.Abstract) => {
      if (ev.isUiEvent) return;
      const xmlDom = Blockly.Xml.workspaceToDom(ws);
      const xmlText = Blockly.Xml.domToText(xmlDom);
      const code = javascriptGenerator.workspaceToCode(ws);
      if (code.trim()) {
        onSyncRef.current(xmlText, `// Auto-generated from Codock Blocks (TypeScript)\n${code}`);
      }
    };

    ws.addChangeListener(listener);
    const resizeObs = new ResizeObserver(() => Blockly.svgResize(ws));
    resizeObs.observe(containerRef.current);

    return () => {
      resizeObs.disconnect();
      ws.removeChangeListener(listener);
      ws.dispose();
      workspaceRef.current = null;
    };
  }, [projectKind]);

  const isBodock = projectKind === 'bodock-web' || projectKind === 'bodock-flutter';

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, width: '100%' }}>
      <div className="code-tabs" style={{ padding: '5px 12px', flexWrap: 'wrap', gap: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: isBodock ? '#A78BFA' : '#38BDF8' }}>
          {isBodock
            ? 'Bo-dock 모듈 모드 — Bo-dock SDK v2.0 블록(학교 · 급식 · 시간표 · 테마 · 위젯) 활성화됨'
            : '노트북 앱(Electron) 모드 — Node.js 파일/쉘 API & NPM 모듈 추가 블록 활성화됨'}
        </span>
        {compIds.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: '#94A3B8' }}>UI ID (클릭 복사):</span>
            {compIds.slice(0, 8).map((c) => (
              <button
                key={c.compId}
                type="button"
                className="btn btn-sm"
                style={{ padding: '1px 6px', fontSize: 11 }}
                onClick={() => void navigator.clipboard.writeText(c.compId)}
                title={`${c.type} — ${c.label}`}
              >
                {c.compId}
              </button>
            ))}
          </div>
        )}
      </div>
      <div style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
      </div>
    </div>
  );
};

import React, { useEffect, useRef } from 'react';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';
import { CODOCK_BLOCKLY_THEME, getCodockToolbox, registerCodockBlocks } from './codockBlocks';
import type { ProjectKind } from '../types/project';

interface BlocklyWorkspaceProps {
  projectKind: ProjectKind;
  blocksXml: string;
  onSyncFromBlocks: (xml: string, generatedTs: string) => void;
}

export const BlocklyWorkspace: React.FC<BlocklyWorkspaceProps> = ({
  projectKind,
  blocksXml,
  onSyncFromBlocks,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const onSyncRef = useRef(onSyncFromBlocks);
  onSyncRef.current = onSyncFromBlocks;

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
      <div className="code-tabs" style={{ padding: '5px 12px' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: isBodock ? '#A78BFA' : '#10B981' }}>
          {isBodock
            ? 'Bo-dock 모듈 모드 — Bo-dock 전용 SDK 블록(모듈 실행 · 이벤트 · NEIS) 활성화됨'
            : '일반 앱 모드 — Electron 공용 API 블록만 활성화됨 (Bo-dock 전용 API 비활성화)'}
        </span>
      </div>
      <div style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
      </div>
    </div>
  );
};

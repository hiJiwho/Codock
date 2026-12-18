import React, { useEffect, useRef } from 'react';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';
import {
  CODOCK_BLOCKLY_THEME,
  getCodockToolbox,
  registerCodockBlocks,
  setCodockCompIdOptions,
} from './codockBlocks';
import {
  createClickAutoConnectController,
  type BlocklyEventLike,
} from './blocklyAutoConnect';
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

    const autoConnect = createClickAutoConnectController(ws, {
      getSelectedBlock: () => {
        const selected = Blockly.common.getSelected();
        if (selected && selected instanceof Blockly.BlockSvg) {
          return selected;
        }
        return null;
      },
      runInEventGroup: (group, fn) => {
        const prevGroup = Blockly.Events.getGroup();
        Blockly.Events.setGroup(group);
        try {
          fn();
        } finally {
          Blockly.Events.setGroup(prevGroup);
        }
      },
    });

    if (blocksXml) {
      autoConnect.setLoading(true);
      Blockly.Events.disable();
      try {
        const dom = Blockly.utils.xml.textToDom(blocksXml);
        Blockly.Xml.domToWorkspace(dom, ws);
      } catch {
        // Ignore malformed XML
      } finally {
        Blockly.Events.enable();
        autoConnect.setLoading(false);
      }
    }

    const listener = (ev: Blockly.Events.Abstract) => {
      autoConnect.handleEvent(ev as unknown as BlocklyEventLike);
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
      <div
        role="note"
        style={{
          padding: '4px 12px',
          fontSize: 11,
          color: 'var(--text-secondary, #64748B)',
          background: 'var(--bg-panel, #F8FAFC)',
          borderBottom: '1px solid var(--border, #E2E8F0)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        블록을 클릭해 추가하면 선택한 블록의 빈 칸에 자동으로 연결됩니다 (연결할 곳이 없으면 빈 영역에 배치됩니다)
      </div>
      <div style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
      </div>
    </div>
  );
};

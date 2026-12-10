import React, { useEffect, useRef } from 'react';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';
import { CODOCK_BLOCKLY_THEME, CODOCK_TOOLBOX, registerCodockBlocks } from './codockBlocks';

interface BlocklyWorkspaceProps {
  blocksXml: string;
  onSyncFromBlocks: (xml: string, generatedTs: string) => void;
}

export const BlocklyWorkspace: React.FC<BlocklyWorkspaceProps> = ({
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
      toolbox: CODOCK_TOOLBOX,
      theme: CODOCK_BLOCKLY_THEME,
      grid: { spacing: 22, length: 3, colour: '#1E293B', snap: true },
      zoom: { controls: true, wheel: true, startScale: 0.95 },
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
        onSyncRef.current(
          xmlText,
          `// Auto-generated from Codock Blocks (TypeScript)\n${code}`
        );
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
  }, []);

  return (
    <div style={{ flex: 1, position: 'relative', minHeight: 0, width: '100%' }}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
    </div>
  );
};

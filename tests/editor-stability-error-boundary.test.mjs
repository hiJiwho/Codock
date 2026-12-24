import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const panelBoundarySrc = fs.readFileSync(path.resolve('src/components/PanelErrorBoundary.tsx'), 'utf8');
const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
const craftCanvasSrc = fs.readFileSync(path.resolve('src/builder/CraftCanvas.tsx'), 'utf8');
const blocklySrc = fs.readFileSync(path.resolve('src/logic/BlocklyWorkspace.tsx'), 'utf8');

describe('Editor stability: PanelErrorBoundary & large/corrupt payload guards', () => {
  test('PanelErrorBoundary exposes role="alert", getDerivedStateFromError, and resetKey recovery', () => {
    assert.match(panelBoundarySrc, /static getDerivedStateFromError\(error:\s*Error\)/);
    assert.match(panelBoundarySrc, /componentDidUpdate\(prevProps:\s*PanelErrorBoundaryProps\)/);
    assert.match(panelBoundarySrc, /prevProps\.resetKey !== this\.props\.resetKey/);
    assert.match(panelBoundarySrc, /role="alert"/);
    assert.match(panelBoundarySrc, /handleRetry/);
  });

  test('App.tsx wraps CraftCanvas, BlocklyWorkspace, CodeEditor, and PreviewPane in PanelErrorBoundary', () => {
    assert.match(appSrc, /import \{ PanelErrorBoundary \} from '\.\/components\/PanelErrorBoundary';/);
    assert.match(appSrc, /<PanelErrorBoundary[\s\S]*?panelName="디자인 캔버스"[\s\S]*?<CraftCanvas/);
    assert.match(appSrc, /<PanelErrorBoundary[\s\S]*?panelName="블록 에디터"[\s\S]*?<BlocklyWorkspace/);
    assert.match(appSrc, /<PanelErrorBoundary[\s\S]*?panelName="코드 에디터"[\s\S]*?<CodeEditor/);
    assert.match(appSrc, /<PanelErrorBoundary[\s\S]*?panelName="미리보기"[\s\S]*?<PreviewPane/);
  });

  test('CraftCanvas ExternalSyncBridge validates isValidCraftUiJson and enforces MAX_CRAFT_UI_JSON_BYTES before deserialize', () => {
    assert.match(craftCanvasSrc, /import \{ isValidCraftUiJson \} from '\.\.\/\.\.\/sdk\/ir-core';/);
    assert.match(craftCanvasSrc, /export const MAX_CRAFT_UI_JSON_BYTES = 2 \* 1024 \* 1024;/);
    assert.match(
      craftCanvasSrc,
      /uiJson\.length > MAX_CRAFT_UI_JSON_BYTES \|\| !isValidCraftUiJson\(uiJson\)/
    );
  });

  test('BlocklyWorkspace enforces MAX_BLOCKS_XML_BYTES on both initial load and external sync', () => {
    assert.match(blocklySrc, /export const MAX_BLOCKS_XML_BYTES = 2 \* 1024 \* 1024;/);
    const matches = blocklySrc.match(/\.length > MAX_BLOCKS_XML_BYTES/g) || [];
    assert.equal(matches.length, 2, 'must guard both initial mount XML load and external sync effect');
  });
});

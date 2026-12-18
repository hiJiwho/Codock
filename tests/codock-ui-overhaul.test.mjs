import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

describe('Codock v0.9.4 UI Overhaul — Entry/Scratch Blockly & Figma Design Builder', () => {
  it('configures Entry/Scratch Blockly aesthetics (zelos, codock_entry theme, matching category palette, empty-state guidance)', () => {
    const wsSrc = fs.readFileSync(new URL('../src/logic/BlocklyWorkspace.tsx', import.meta.url), 'utf8');
    const blocksSrc = fs.readFileSync(new URL('../src/logic/codockBlocks.ts', import.meta.url), 'utf8');
    const cssSrc = fs.readFileSync(new URL('../src/styles/blockly-entry.css', import.meta.url), 'utf8');

    assert.ok(wsSrc.includes("import '../styles/blockly-entry.css'"));
    assert.ok(wsSrc.includes("renderer: 'zelos'"));
    assert.ok(wsSrc.includes('codock_entry') || blocksSrc.includes('codock_entry'));
    assert.ok(wsSrc.includes('createClickAutoConnectController'));
    assert.ok(wsSrc.includes('왼쪽 카테고리에서 블록을 클릭하거나 드래그해 시작해 보세요'));

    assert.ok(blocksSrc.includes('CODOCK_ENTRY_PALETTE'));
    assert.ok(blocksSrc.includes('#FFAB19'));
    assert.ok(blocksSrc.includes('#4C97FF'));
    assert.ok(blocksSrc.includes('#FF8C1A'));
    assert.ok(blocksSrc.includes('#0FBD8C'));

    assert.ok(cssSrc.includes('.blocklyTreeRow'));
    assert.ok(cssSrc.includes('#F8FAFC'));
  });

  it('configures Figma-inspired Design Builder (tabbed Layers/Components, 40px toolbar, 8px grid, Figma blue selection, Inspector sections)', () => {
    const craftSrc = fs.readFileSync(new URL('../src/builder/CraftCanvas.tsx', import.meta.url), 'utf8');
    const freeSrc = fs.readFileSync(new URL('../src/builder/components/FreeCanvas.tsx', import.meta.url), 'utf8');
    const compSrc = fs.readFileSync(new URL('../src/builder/components/index.tsx', import.meta.url), 'utf8');
    const figmaCss = fs.readFileSync(new URL('../src/styles/figma-builder.css', import.meta.url), 'utf8');

    assert.ok(craftSrc.includes("import '../styles/figma-builder.css'"));
    assert.ok(craftSrc.includes('레이어'));
    assert.ok(craftSrc.includes('컴포넌트'));
    assert.ok(craftSrc.includes('위치 및 크기'));
    assert.ok(craftSrc.includes('정렬 및 간격'));
    assert.ok(craftSrc.includes('채우기 및 색상'));
    assert.ok(craftSrc.includes('타이포그래피'));
    assert.ok(craftSrc.includes('테두리 및 모서리'));

    assert.ok(freeSrc.includes('#0D99FF') || figmaCss.includes('#0D99FF'));
    assert.ok(compSrc.includes('CODOCK_CRAFT_RESOLVER'));
    assert.ok(figmaCss.includes('#ECEEF2'));
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/AssetStudioPanel.tsx'), 'utf8');

describe('AssetStudioPanel stability & accessibility hardening', () => {
  it('syncs latestAssetsRef in handleAddPreset and handleDeleteAsset to avoid async upload races', () => {
    const addMatch = src.match(/const handleAddPreset =[\s\S]*?^\s{2}\};/m);
    assert.ok(addMatch, 'handleAddPreset not found');
    assert.ok(addMatch[0].includes('latestAssetsRef.current'), 'handleAddPreset must read/update latestAssetsRef.current');
    assert.ok(addMatch[0].includes('latestAssetsRef.current = nextAssets;'), 'handleAddPreset must synchronously update latestAssetsRef');

    const delMatch = src.match(/const handleDeleteAsset =[\s\S]*?^\s{2}\};/m);
    assert.ok(delMatch, 'handleDeleteAsset not found');
    assert.ok(delMatch[0].includes('latestAssetsRef.current'), 'handleDeleteAsset must read/update latestAssetsRef.current');
    assert.ok(delMatch[0].includes('latestAssetsRef.current = nextAssets;'), 'handleDeleteAsset must synchronously update latestAssetsRef');
  });

  it('awaits navigator.clipboard.writeText and reports failure instead of false-positive copy success', () => {
    const copyMatch = src.match(/const handleCopyId = async[\s\S]*?^\s{2}\};/m);
    assert.ok(copyMatch, 'handleCopyId must be async');
    assert.ok(copyMatch[0].includes('if (!navigator.clipboard?.writeText)'), 'must guard missing clipboard API');
    assert.ok(copyMatch[0].includes('await navigator.clipboard.writeText(ref)'), 'must await writeText before setting copiedId');
    assert.ok(copyMatch[0].includes('if (!isMountedRef.current) return;'), 'must check mount state after await');
    assert.ok(copyMatch[0].includes('에셋 참조 복사에 실패했습니다.'), 'must notify user on clipboard rejection');
  });

  it('guards dropzone onDragLeave against child element flicker', () => {
    assert.ok(
      src.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null))'),
      'onDragLeave must ignore transitions to descendant nodes'
    );
  });

  it('exposes progressbar, expanded preset panel, WAI-ARIA tablist/tabpanel, keyboard navigation, and audio aria-pressed', () => {
    assert.ok(src.includes('role="progressbar"'), 'capacity bar must expose role="progressbar"');
    assert.ok(src.includes('aria-valuenow={usagePercent}'), 'capacity bar must expose aria-valuenow');
    assert.ok(src.includes('aria-expanded={showPresets}'), 'preset toggle must expose aria-expanded');
    assert.ok(src.includes('aria-controls="asset-studio-presets-panel"'), 'preset toggle must reference presets panel');
    assert.ok(src.includes('role="tablist"'), 'preset tabs must expose role="tablist"');
    assert.ok(src.includes('role="tab"'), 'preset tab buttons must expose role="tab"');
    assert.ok(src.includes('aria-selected={selected}'), 'preset tab buttons must expose aria-selected');
    assert.ok(src.includes('role="tabpanel"'), 'preset grid must expose role="tabpanel"');
    assert.ok(src.includes('aria-labelledby={`asset-preset-tab-${presetTab}`}'), 'preset tabpanel must link to active tab');
    assert.ok(src.includes("e.key === 'ArrowRight'") && src.includes("e.key === 'ArrowLeft'"), 'preset tabs must support arrow-key navigation');
    assert.ok(src.includes('aria-pressed={isPlaying}'), 'audio toggle buttons must expose aria-pressed');
  });
});

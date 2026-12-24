import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const assetPanelSrc = fs.readFileSync(path.resolve('src/panels/AssetStudioPanel.tsx'), 'utf8');

test('AssetStudioPanel reads latestAssetsRef across async FileReader uploads to prevent stale overwrite races', () => {
  assert.match(
    assetPanelSrc,
    /const latestAssetsRef = useRef<CodockAsset\[\]>\(assets\);\s*latestAssetsRef\.current = assets;/,
    'AssetStudioPanel should keep latestAssetsRef synced with latest assets prop'
  );
  assert.match(
    assetPanelSrc,
    /existingAssets:\s*\[\.\.\.latestAssetsRef\.current,\s*\.\.\.addedAssets\]/,
    'validateAssetFile should check size against latestAssetsRef plus newly added batch'
  );
  assert.match(
    assetPanelSrc,
    /const merged = \[\.\.\.latestAssetsRef\.current,\s*\.\.\.addedAssets\];\s*latestAssetsRef\.current = merged;\s*onChangeAssets\(merged\);/,
    'handleFiles should merge uploaded assets onto latestAssetsRef.current'
  );
});

test('AssetStudioPanel dropzone, alerts, and filter pills expose IME guard and WAI-ARIA semantics', () => {
  assert.match(
    assetPanelSrc,
    /aria-label="에셋 파일 업로드 \(클릭 또는 드래그\)"\s*onKeyDown=\{\(e\) => \{\s*if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/,
    'upload dropzone should expose aria-label and guard IME composition'
  );
  assert.ok(
    assetPanelSrc.includes('className="asset-alert asset-alert--error" role="alert"'),
    'upload error banner should have role="alert"'
  );
  assert.ok(
    assetPanelSrc.includes('className="asset-alert asset-alert--warn" role="status" aria-live="polite"'),
    'capacity warning banner should have role="status" and aria-live="polite"'
  );
  assert.ok(
    assetPanelSrc.includes('className="asset-filter-row" role="group" aria-label="에셋 종류 필터"'),
    'filter row should have role="group" and aria-label'
  );
  assert.ok(
    assetPanelSrc.includes('aria-pressed={filter === item.id}'),
    'filter pills should expose aria-pressed state'
  );
});

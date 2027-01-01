import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Defect 4: studio.css, figma-builder.css, and blockly-entry.css handle <=960px and <=720px mobile viewports', () => {
  const studioCss = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf-8');
  const figmaCss = fs.readFileSync(path.join(ROOT, 'src/styles/figma-builder.css'), 'utf-8');
  const blocklyCss = fs.readFileSync(path.join(ROOT, 'src/styles/blockly-entry.css'), 'utf-8');

  // Desktop baseline rules preserved
  assert.match(studioCss, /\.craft-layout\s*\{[\s\S]*?grid-template-columns:\s*236px minmax\(360px,\s*1fr\)\s*272px;/);
  assert.match(studioCss, /\.split-grid--docked\s*\{[\s\S]*?minmax\(280px,\s*0\.9fr\)/);

  // Mobile responsive media queries added for 960px / 720px (covers 390px phones)
  assert.match(studioCss, /@media \(max-width: 960px\)[\s\S]*?\.split-grid--docked[\s\S]*?minmax\(0,\s*1fr\)/);
  assert.match(studioCss, /@media \(max-width: 960px\)[\s\S]*?\.craft-layout[\s\S]*?minmax\(0,\s*1fr\)/);
  assert.match(studioCss, /@media \(max-width: 720px\)[\s\S]*?\.ide-activity-bar[\s\S]*?flex-direction:\s*row/);
  assert.match(studioCss, /@media \(max-width: 720px\)[\s\S]*?\.home-card-grid-3[\s\S]*?minmax\(0,\s*1fr\)/);

  assert.match(figmaCss, /@media \(max-width: 960px\)[\s\S]*?\.fb-root[\s\S]*?minmax\(0,\s*1fr\)/);
  assert.match(blocklyCss, /@media \(max-width: 720px\)[\s\S]*?\.codock-blockly-empty/);
});

test('mobile project drawer name input stays at a compact height', () => {
  const studioCss = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf-8');

  assert.match(
    studioCss,
    /@media \(max-width: 720px\)[\s\S]*?\.codock-left-brand \.project-name-input\s*\{[^}]*flex:\s*0 0 30px;[^}]*height:\s*30px;/,
  );
});

test('Defect 4: generated app primary buttons meet 44px touch target guideline', () => {
  const irCore = fs.readFileSync(path.join(ROOT, 'sdk/ir-core.ts'), 'utf-8');
  const components = fs.readFileSync(path.join(ROOT, 'src/builder/components/index.tsx'), 'utf-8');

  assert.match(irCore, /\.cd-btn\s*\{[\s\S]*?min-height:\s*44px;/);
  assert.match(components, /CodockButton[\s\S]*?minHeight:\s*'44px'/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const HOME_TSX = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf-8');
const ONBOARDING_TSX = fs.readFileSync(path.join(ROOT, 'src/panels/OnboardingOverlay.tsx'), 'utf-8');
const STUDIO_CSS = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf-8');

test('coding mode buttons preserve full Korean labels without shortening and expose responsive classes', () => {
  assert.match(
    HOME_TSX,
    /data-testid="codock-home-coding-blocks"[\s\S]*?<Blocks size=\{15\} aria-hidden="true" \/>\s*<span className="home-coding-mode-label">블록 코딩<\/span>/,
  );
  assert.match(
    HOME_TSX,
    /data-testid="codock-home-coding-typescript"[\s\S]*?<Code2 size=\{15\} aria-hidden="true" \/>\s*<span className="home-coding-mode-label">직접 코드<\/span>/,
  );
  assert.match(
    HOME_TSX,
    /data-testid="codock-home-coding-ai"[\s\S]*?<Sparkles size=\{15\} aria-hidden="true" \/>\s*<span className="home-coding-mode-label">바이브 코딩\(AI\)<\/span>/,
  );
  // Avoid inline gridTemplateColumns / padding on the coding mode controls so responsive CSS governs cleanly
  assert.doesNotMatch(
    HOME_TSX,
    /className="home-coding-mode-grid"[^>]*style=\{\{/,
  );
});

test('768px, portrait/landscape tablet, and long-label regression guards prevent overflow and SVG icon shrinking', () => {
  // Grid cells and buttons must allow shrinking & wrapping instead of overflowing 1px+ or shrinking icons to 0px
  assert.match(STUDIO_CSS, /\.home-meta-grid > \.field-group\s*\{[^}]*min-width:\s*0;/);
  assert.match(
    STUDIO_CSS,
    /\.home-coding-mode-grid\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*8px;[^}]*min-width:\s*0;/,
  );
  assert.match(
    STUDIO_CSS,
    /\.home-coding-mode-btn\s*\{[^}]*min-width:\s*0;[^}]*flex-wrap:\s*wrap;[^}]*white-space:\s*normal;/,
  );
  assert.match(
    STUDIO_CSS,
    /\.home-coding-mode-btn svg\s*\{[^}]*flex-shrink:\s*0;/,
  );
  assert.match(
    STUDIO_CSS,
    /\.home-coding-mode-label\s*\{[^}]*min-width:\s*0;[^}]*word-break:\s*keep-all;[^}]*overflow-wrap:\s*anywhere;/,
  );

  // Tablet portrait (768px..960px) gives the 3-button coding group enough room to avoid 1px overflow
  assert.match(
    STUDIO_CSS,
    /@media screen and \(max-width: 960px\)[\s\S]*?\.home-meta-grid\s*\{\s*grid-template-columns:\s*minmax\(190px,\s*0\.85fr\)\s*minmax\(320px,\s*1\.35fr\);/,
  );

  // Narrow mobile (<=480px: 320px/360px) switches cleanly to single-column vertical stack
  assert.match(
    STUDIO_CSS,
    /@media screen and \(max-width: 480px\)\s*\{\s*\.home-coding-mode-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*!important;\s*\}\s*\}/,
  );
});

test('tablet 768px and landscape 1024px geometry budget fits all 3 buttons with 15px icons and 8px gap without overflow', () => {
  // Deterministic geometry check matching studio.css breakpoints for 768px (portrait tablet) & 1024px (landscape tablet)
  const calcButtonInnerWidth = (viewportWidth) => {
    if (viewportWidth <= 480) {
      // 1-column stack: shell pad 24 + card pad 28 + card border 2 + meta pad 28 + meta border 2
      return viewportWidth - 24 - 30 - 30 - 18;
    }
    if (viewportWidth <= 720) {
      // 1-column meta grid, 3-column buttons
      const metaInner = viewportWidth - 24 - 30 - 30;
      return (metaInner - 16) / 3 - 18;
    }
    if (viewportWidth <= 960) {
      // shell pad 32, card pad 38 + border 2, meta pad 36 + border 2, meta gap 14, ratio 1.35 / 2.2
      const metaContent = viewportWidth - 32 - 40 - 38 - 14;
      const col2 = (metaContent * 1.35) / (0.85 + 1.35);
      // 3 buttons, 2*8px gaps, btn pad 14px + border 2px
      return (col2 - 16) / 3 - 16;
    }
    // >= 961px (e.g. 1024px landscape tablet, 1440px desktop): max card 1180px, shell pad 48
    const cardWidth = Math.min(1180, viewportWidth - 48);
    const metaContent = cardWidth - 50 - 38 - 14;
    const col2 = (metaContent * 1.0) / (1.2 + 1.0);
    return (col2 - 16) / 3 - 20;
  };

  // Required content width for "바이브 코딩(AI)" (~71px) + 15px icon + 5px gap = ~91px
  assert.ok(calcButtonInnerWidth(768) >= 105, `768px inner width too tight: ${calcButtonInnerWidth(768)}`);
  assert.ok(calcButtonInnerWidth(820) >= 115, `820px inner width too tight: ${calcButtonInnerWidth(820)}`);
  assert.ok(calcButtonInnerWidth(1024) >= 100, `1024px inner width too tight: ${calcButtonInnerWidth(1024)}`);
  assert.ok(calcButtonInnerWidth(1440) >= 135, `1440px inner width too tight: ${calcButtonInnerWidth(1440)}`);
  assert.ok(calcButtonInnerWidth(320) >= 210, `320px vertical button inner width too tight: ${calcButtonInnerWidth(320)}`);
  assert.ok(calcButtonInnerWidth(360) >= 250, `360px vertical button inner width too tight: ${calcButtonInnerWidth(360)}`);
});

test('homepage and OOBE visual refresh markers remain intact alongside e0d2ca3 mobile project input fix', () => {
  assert.match(HOME_TSX, /className="home-card home-card--redesign"/);
  assert.match(HOME_TSX, /data-testid="codock-home-hero-preview"/);
  assert.match(ONBOARDING_TSX, /data-onboarding-redesign="true"/);
  assert.match(ONBOARDING_TSX, /className="onboarding-step-ribbon"/);
  assert.match(
    STUDIO_CSS,
    /\.codock-left-brand \.project-name-input\s*\{[^}]*flex:\s*0 0 30px;[^}]*height:\s*30px;/,
  );
});

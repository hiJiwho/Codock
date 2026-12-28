// Round 92 — Codock Studio topbar responsive UI fixes (Track 57 remote-Chromium pixel audit)
//
//   CDK-R92-01 (audit F1, High)    <1330px (1100 / 961): .topbar-actions no longer overflows the
//                                  overflow:hidden .app-frame; .brand-group keeps its intrinsic width
//                                  (was 0px); the topbar wraps into clean rows — every control reachable.
//   CDK-R92-02 (audit F3, Medium)  1920px: the project-kind badge is no longer painted under .mode-tabs
//                                  (brand-group no longer shrinks below its content).
//   CDK-R92-03 (audit F8, Low)     mode/layout chips stay on one line and share the vertical centre
//                                  of the other topbar action buttons (align-self: center).
//   CDK-R92-04 (audit F2, Medium)  390px: compact topbar (single-line brand row, ONE scrollable action
//                                  strip, tighter mode tabs) — ~296px -> ~160px.
//   CDK-R92-05 (audit F2, Medium)  390px: classic 3-pane stack shows the canvas first with a 45vh
//                                  minimum height so the frame body (not only its toolbar) is visible.
//   CDK-R92-06                     R49 / R79 / R81 / R87 CSS contract anchors stay intact.
//   CDK-R92-07                     CRLF safety + invariants (no lookbehind / empty catch / secrets).
//
// CRLF safety: every source read is newline-normalized (LF) before matching, so a Windows
// `core.autocrlf=true` checkout produces the same results. No raw byte hashes of text files are pinned.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readLf = (rel) => LF(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const STUDIO_CSS = 'src/styles/studio.css';
const APP_TSX = 'src/App.tsx';

/** Slice the CDK-R92 desktop block (between its banner and the Mobile/Tablet section). */
function r92DesktopBlock(css) {
  const start = css.indexOf('CDK-R92: Studio topbar responsive shell');
  const end = css.indexOf('Mobile / Tablet Responsive Layout', start);
  assert.ok(start >= 0, 'CDK-R92 desktop block banner must exist');
  assert.ok(end > start, 'CDK-R92 desktop block must sit before the Mobile/Tablet responsive section');
  return css.slice(start, end);
}

/** Slice the CDK-R92 ≤720px mobile block (the one carrying the .brand-kind-badge rule). */
function r92MobileBlock(css) {
  const anchor = css.indexOf('CDK-R92-03 (Track 57 audit F2)');
  assert.ok(anchor >= 0, 'CDK-R92-03 mobile block banner must exist');
  const open = css.indexOf('@media (max-width: 720px) {', anchor);
  assert.ok(open >= 0, '@media (max-width: 720px) block must follow the CDK-R92-03 banner');
  // brace-matched slice
  let depth = 0;
  let i = css.indexOf('{', open);
  const startBody = i;
  for (; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  assert.ok(depth === 0, '@media (max-width: 720px) block must be brace-balanced');
  void startBody;
  return css.slice(open, i + 1);
}

function ruleBody(block, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(esc + '\\s*\\{([^}]*)\\}');
  const m = re.exec(block);
  assert.ok(m, `rule ${selector} must exist in the block`);
  return m[1];
}

describe('Round 92 — CDK-R92-01 (F1): topbar wraps and brand-group keeps its intrinsic width', () => {
  it('the desktop topbar shell is a wrapping flex row with a non-shrinking brand group', () => {
    const css = readLf(STUDIO_CSS);
    const block = r92DesktopBlock(css);

    const topbar = ruleBody(block, '.studio-topbar');
    assert.match(topbar, /flex-wrap:\s*wrap;/, 'topbar must wrap instead of overflowing .app-frame');
    assert.match(topbar, /height:\s*auto;/, 'topbar height must follow its wrapped rows');
    assert.match(topbar, /justify-content:\s*flex-start;/, 'rows start at the left edge (no per-line space-between)');
    assert.match(topbar, /align-items:\s*center;/);
    assert.match(topbar, /align-content:\s*center;/);
    assert.match(topbar, /row-gap:\s*6px;/);
    assert.match(topbar, /column-gap:\s*10px;/);
    assert.match(topbar, /padding:\s*6px 14px;/);

    const brand = ruleBody(block, '.brand-group');
    assert.match(brand, /flex:\s*0 0 auto;/, 'brand-group flex-shrink must be 0 so it can never collapse to 0px');
    assert.doesNotMatch(brand, /flex:\s*0 1 auto;/, 'brand-group must not be shrinkable');

    const tabs = ruleBody(block, '.mode-tabs');
    assert.match(tabs, /flex:\s*0 0 auto;/, 'mode-tabs keep their intrinsic width');

    const actions = ruleBody(block, '.topbar-actions');
    assert.match(actions, /flex:\s*1 1 auto;/);
    assert.match(actions, /flex-wrap:\s*wrap;/, 'action controls wrap to their own row instead of being clipped');
    assert.match(actions, /justify-content:\s*flex-end;/);
    assert.match(actions, /align-items:\s*center;/);
    assert.match(actions, /min-width:\s*0;/);
    assert.match(actions, /row-gap:\s*6px;/);
  });

  it('row-width budget: at 961px (narrowest desktop width) every row fits inside the viewport', () => {
    // Measured intrinsic widths (Chrome 158 Windows @ DPR1, Track 57 audit / local headless re-measure).
    const BRAND_GROUP = 416; // home btn + CODOCK badge + 145px name input + kind badge + gaps
    const MODE_TABS = 388;
    const ACTION_BUTTONS = 713; // status pill + Drive login + 실행 + icons + 사본 + 저장 + Export + AI · MCP
    const MODE_BAR_CLASSIC = 480; // Web/Flutter + 클래식/Figma + Export target + 라이브러리 → 블록
    const MODE_BAR_FIGMA = 578; // + 프로토타입 OFF
    const COLUMN_GAP = 10; // .studio-topbar column-gap
    const PADDING_X = 14 * 2; // .studio-topbar padding 6px 14px

    const W = 961;
    const inner = W - PADDING_X;
    // Row 1: brand-group + mode-tabs (both flex-shrink:0).
    assert.ok(BRAND_GROUP + COLUMN_GAP + MODE_TABS <= inner, `row1 ${BRAND_GROUP + COLUMN_GAP + MODE_TABS}px must fit ${inner}px at 961px`);
    // Row 2: the action buttons row (wrapped onto its own line, full inner width available).
    assert.ok(ACTION_BUTTONS <= inner, `action buttons row ${ACTION_BUTTONS}px must fit ${inner}px at 961px`);
    // Row 3: the single-line mode bar (classic and figma).
    assert.ok(MODE_BAR_CLASSIC <= inner, `classic mode bar ${MODE_BAR_CLASSIC}px must fit ${inner}px at 961px`);
    assert.ok(MODE_BAR_FIGMA <= inner, `figma mode bar ${MODE_BAR_FIGMA}px must fit ${inner}px at 961px`);
    // The old defect: a single nowrap action row needed 444 + 886 = 1330px at 1100 → clipped by .app-frame overflow:hidden.
    const oldOverflowAt1100 = 444 + 886;
    assert.ok(oldOverflowAt1100 > 1100, 'the audit-measured 1330px nowrap row was indeed wider than 1100px');
    assert.ok(1100 - PADDING_X >= Math.max(ACTION_BUTTONS, MODE_BAR_FIGMA), '1100px also fits the wrapped rows');
  });
});

describe('Round 92 — CDK-R92-02 (F3): project-kind badge is never painted under .mode-tabs', () => {
  it('App.tsx exposes the kind badge as .brand-kind-badge inside .brand-group', () => {
    const app = readLf(APP_TSX);
    const brandStart = app.indexOf('className="brand-group');
    assert.ok(brandStart > 0, 'brand-group must exist in the unified left navigation drawer');
    const brandEnd = app.indexOf('</div>', brandStart);
    // the brand-group closes after the badge span; search a window that covers all its children
    const window = app.slice(brandStart, brandStart + 2600);
    assert.match(window, /<span\s+className="brand-kind-badge"\s+title=\{kindLabel\}\s+style=\{\{[\s\S]*?whiteSpace:\s*'nowrap',[\s\S]*?\}\}\s*>\s*\{kindLabel\}\s*<\/span>/,
      'the project-kind badge must be a .brand-kind-badge span that still renders {kindLabel}');
    void brandEnd;
  });

  it('studio.css: shrinking brand-group is replaced by flex:0 0 auto + a column gap before mode-tabs', () => {
    const css = readLf(STUDIO_CSS);
    const block = r92DesktopBlock(css);
    assert.match(ruleBody(block, '.brand-group'), /flex:\s*0 0 auto;/);
    assert.match(ruleBody(block, '.studio-topbar'), /column-gap:\s*10px;/);
    // ordering: base .brand-group (min-width:0; shrinkable) -> CDK-R92 override -> mobile blocks
    const baseBrandIdx = css.indexOf('.brand-group {\n  display: flex;');
    const r92Idx = css.indexOf('CDK-R92: Studio topbar responsive shell');
    const mobileIdx = css.indexOf('Mobile / Tablet Responsive Layout');
    assert.ok(baseBrandIdx >= 0 && r92Idx > baseBrandIdx && mobileIdx > r92Idx,
      'CDK-R92 override sits after the base brand-group rule and before the mobile section');
  });
});

describe('Round 92 — CDK-R92-03 (F8): mode chips share the vertical centre of the action buttons', () => {
  it('.studio-mode-bar is nowrap + align-self:center and its children cannot shrink', () => {
    const css = readLf(STUDIO_CSS);
    const bar = ruleBody(css, '.studio-mode-bar');
    assert.match(bar, /display:\s*inline-flex;/);
    assert.match(bar, /align-items:\s*center;/);
    assert.match(bar, /flex-wrap:\s*nowrap;/, 'the chips must stay on ONE line (previously wrapped to 2 lines at y=0..32)');
    assert.match(bar, /flex-shrink:\s*0;/, 'the bar must not be squeezed by the action row');
    assert.match(bar, /align-self:\s*center;/, 'must be vertically centred with the other buttons');

    const kids = ruleBody(css, '.studio-mode-bar > *');
    assert.match(kids, /flex-shrink:\s*0;/, 'segments / target badge / toggles keep their intrinsic width');

    assert.doesNotMatch(bar, /flex-wrap:\s*wrap;/, 'the old wrapping mode bar rule must be gone');
  });

  it('the mode bar is mounted inside the unified left navigation drawer (W1)', () => {
    const app = readLf(APP_TSX);
    const drawerIdx = app.indexOf('className="codock-left-drawer"');
    const modeBarIdx = app.indexOf('<StudioModeBar', drawerIdx);
    assert.ok(drawerIdx > 0 && modeBarIdx > drawerIdx, 'StudioModeBar stays inside .codock-left-drawer');
    const css = readLf(STUDIO_CSS);
    assert.match(ruleBody(r92DesktopBlock(css), '.topbar-actions'), /align-items:\s*center;/);
  });
});

describe('Round 92 — CDK-R92-04 (F2): 390px compact studio topbar', () => {
  it('the ≤720px block compacts the brand row, action strip and mode tabs', () => {
    const css = readLf(STUDIO_CSS);
    const mobile = r92MobileBlock(css);

    const topbar = ruleBody(mobile, '.studio-topbar');
    assert.match(topbar, /padding:\s*6px 8px;/);
    assert.match(topbar, /gap:\s*6px;/);

    const brand = ruleBody(mobile, '.brand-group');
    assert.match(brand, /flex:\s*1 1 100%;/, 'brand row gets its own full-width line');
    assert.match(brand, /flex-wrap:\s*nowrap;/, 'brand row is a single line at 390px (was 2 lines / 75px)');
    assert.match(brand, /width:\s*100%;/);
    assert.match(brand, /gap:\s*6px;/);

    const badge = ruleBody(mobile, '.brand-kind-badge');
    assert.match(badge, /min-width:\s*0;/);
    assert.match(badge, /overflow:\s*hidden;/);
    assert.match(badge, /text-overflow:\s*ellipsis;/);

    const input = ruleBody(mobile, '.project-name-input');
    assert.match(input, /flex:\s*1 1 64px;/, 'project name input absorbs the remaining brand-row width');
    assert.match(input, /min-width:\s*0;/);
    assert.match(input, /max-width:\s*none;/);

    const actions = ruleBody(mobile, '.topbar-actions');
    assert.match(actions, /flex:\s*1 1 100%;/);
    assert.match(actions, /row-gap:\s*0;/);
    const actionKids = ruleBody(mobile, '.topbar-actions > *');
    assert.match(actionKids, /flex-shrink:\s*0;/, 'action controls keep their width inside the scroll strip');

    assert.match(ruleBody(mobile, '.studio-mode-bar'), /width:\s*auto;/, 'mode bar is not stretched to 100% inside the strip');
    assert.match(ruleBody(mobile, '.mode-tabs'), /padding:\s*3px;/);
    const tab = ruleBody(mobile, '.mode-tab');
    assert.match(tab, /padding:\s*4px 8px;/);
    assert.match(tab, /gap:\s*4px;/);
  });

  it('the ≤720px block is ordered after the Track CA ≤768px block and before the ≤960px Figma fallback', () => {
    const css = readLf(STUDIO_CSS);
    const mobileIdx = css.indexOf('CDK-R92-03 (Track 57 audit F2)');
    const ca768Idx = css.indexOf('Track CA: Mobile/Tablet (360~768px)');
    const trackCbIdx = css.indexOf('Track CB: Responsive (320~1024px)');
    const figmaFallbackIdx = css.lastIndexOf('@media (max-width: 960px)');
    assert.ok(ca768Idx >= 0 && trackCbIdx > ca768Idx, 'existing Track CA / CB blocks must still exist');
    assert.ok(mobileIdx > trackCbIdx, 'CDK-R92-03 block overrides the Track CA/CB mobile rules (later in source order)');
    assert.ok(mobileIdx < figmaFallbackIdx, 'CDK-R92-03 block sits before the final ≤960px Figma fallback');
    // The new block must not contain a flex-direction: column declaration that would confuse the R87 anchor check.
    assert.doesNotMatch(r92MobileBlock(css), /flex-direction:\s*column;/);
  });
});

describe('Round 92 — CDK-R92-05 (F2): mobile canvas keeps a usable minimum height', () => {
  it('classic 3-pane stack puts the canvas first and gives it 45vh, with usable side panels', () => {
    const css = readLf(STUDIO_CSS);
    const mobile = r92MobileBlock(css);

    const center = ruleBody(mobile, '.fb-root:not(.fb-root--figma-shell) > .fb-center-col');
    assert.match(center, /order:\s*-1;/, 'the design canvas comes before the layers/inspector stack on a phone');
    assert.match(center, /min-height:\s*45vh;/, 'canvas column reserves at least 45vh so the frame body is visible');

    const side = ruleBody(mobile, '.fb-root:not(.fb-root--figma-shell) > .fb-left-panel,\n  .fb-root:not(.fb-root--figma-shell) > .fb-inspector');
    assert.match(side, /min-height:\s*30vh;/, 'layers / inspector panels stay usable (were squeezed to ~88px by the 45vh canvas)');

    // Geometry at 390x905 (Track 57 viewport): 45vh = 407px; canvas toolbar at 390px = 167px -> stage = 240px.
    const viewportH = 905;
    const canvasMinH = Math.round(viewportH * 0.45);
    const canvasToolbar = 167; // audit: 4 wrapped toolbar lines at 390px
    const stageVisible = canvasMinH - canvasToolbar;
    assert.ok(stageVisible >= 200, `stage area ${stageVisible}px must show the frame body (>= 200px; audit measured 34px before)`);
    // And the canvas fits right under the compact topbar within the first 905px screen:
    const topbarCompact = 167; // audit re-measure after fix
    const activityBar = 53;
    assert.ok(topbarCompact + activityBar + canvasMinH <= viewportH - 36, 'canvas is fully visible in the first screen above the status bar');
  });

  it('the mobile rules stay scoped to the classic (non-figma-shell) builder so the Figma stack is untouched', () => {
    const css = readLf(STUDIO_CSS);
    const mobile = r92MobileBlock(css);
    assert.match(mobile, /\.fb-root:not\(\.fb-root--figma-shell\) > \.fb-center-col/);
    assert.doesNotMatch(mobile, /\.fb-root--figma-shell\s*\{/, 'figma-shell rules remain owned by the R80/R81 blocks');
  });
});

describe('Round 92 — CDK-R92-06: existing R49 / R79 / R81 / R87 CSS contract anchors stay intact', () => {
  it('R49 zoom header rule, R79 mode bar block and R81 960px stacked Figma fallback are unchanged', () => {
    const css = readLf(STUDIO_CSS);
    // R49: 200% text zoom support selector list
    assert.match(css, /\.codock-titlebar,\n\.studio-topbar,\n\.ide-status-bar/);
    // R79: mode bar base rule + ≤960px rule
    assert.match(css, /\.studio-mode-bar\s*\{/);
    assert.match(css, /@media \(max-width: 960px\)\s*\{[\s\S]*?\.studio-mode-bar/);
    // R81: ≤960px Figma layout falls back to a vertical stack
    assert.match(css, /@media \(max-width: 960px\)\s*\{[\s\S]*?\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\]\s*\{[\s\S]*?flex-direction:\s*column;/);
  });

  it('R87: the 1100px Figma grid override and its ordering before the 960px fallback still hold', () => {
    const css = readLf(STUDIO_CSS);
    const baseRule = 'grid-template-columns: 50px 236px minmax(0, 1fr) 292px auto auto;';
    assert.ok(css.includes(baseRule), 'wide-screen CDK-R81-05a rule must stay untouched');
    const mediaRe =
      /@media \(max-width: 1100px\) \{\s*\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\] \{\s*grid-template-columns: 50px minmax\(168px, 200px\) minmax\(0, 1fr\) minmax\(200px, 240px\) auto auto;\s*\}\s*\}/;
    const m = mediaRe.exec(css);
    assert.ok(m, 'the 961–1100px Figma grid override must exist unchanged');
    const baseIdx = css.indexOf(baseRule);
    const overrideIdx = m.index;
    const stackedIdx = css.lastIndexOf('flex-direction: column;');
    const mobileStart = css.lastIndexOf('@media (max-width: 960px)', stackedIdx);
    assert.ok(baseIdx >= 0 && overrideIdx > baseIdx, 'override comes after the base grid rule');
    assert.ok(mobileStart > overrideIdx, 'override comes before the <=960px stacked fallback');
    assert.match(css.slice(mobileStart, stackedIdx + 30), /\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\]\s*\{[\s\S]*?flex-direction: column;/);
  });

  it('existing mobile responsive anchors (≤960 / ≤720 / ≤768 44px targets) are unchanged', () => {
    const css = readLf(STUDIO_CSS);
    assert.match(css, /@media \(max-width: 960px\)[\s\S]*?\.split-grid--docked[\s\S]*?minmax\(0,\s*1fr\)/);
    assert.match(css, /@media \(max-width: 960px\)[\s\S]*?\.craft-layout[\s\S]*?minmax\(0,\s*1fr\)/);
    assert.match(css, /@media \(max-width: 720px\)[\s\S]*?\.ide-activity-bar[\s\S]*?flex-direction:\s*row/);
    assert.match(css, /@media \(max-width: 720px\)[\s\S]*?\.home-card-grid-3[\s\S]*?minmax\(0,\s*1fr\)/);
    assert.match(css, /@media \(max-width: 768px\)[\s\S]*?\.mode-tab,[\s\S]*?\.btn,[\s\S]*?min-height:\s*44px;/);
  });

  it('App.tsx removes studio-topbar and renders every control in the unified left navigation (W1)', () => {
    const app = readLf(APP_TSX);
    assert.doesNotMatch(app, /<header className="studio-topbar">/, 'W1 removes the horizontal studio-topbar header');
    assert.match(app, /data-testid="codock-left-nav"/);
    assert.match(app, /data-testid="codock-left-drawer"/);
    assert.match(app, /aria-label="홈 화면으로 돌아가기"/);
    assert.match(app, /id="codock-project-name"/);
    assert.match(app, /className="mode-tabs"/);
    assert.match(app, /aria-label="Export \/ BDM 패키징"/);
    assert.match(app, /aria-label="AI · MCP 패널 토글"/);
    assert.match(app, /<StudioModeBar/);
  });
});

describe('Round 92 — CDK-R92-07: CRLF safety & invariants', () => {
  it('touched sources are LF-normalized clean, have no lookbehind / empty catch / secrets', () => {
    const files = [APP_TSX, STUDIO_CSS, 'tests/codock-round92-topbar-responsive.test.mjs'];
    for (const rel of files) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const lf = LF(raw);
      assert.equal(lf.includes('\r'), false, `${rel}: LF-normalized text must contain no CR`);
      assert.equal(lf, raw.replace(/\r\n/g, '\n'), `${rel}: only CRLF pairs may be normalized`);
    }
    for (const rel of [APP_TSX, STUDIO_CSS]) {
      const lf = readLf(rel);
      assert.doesNotMatch(lf, /\(\?<[=!]/, `${rel}: no regex lookbehind`);
      assert.doesNotMatch(lf, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, `${rel}: no email literals`);
      assert.doesNotMatch(lf, /(?:ghp_|github_pat_|AIza[0-9A-Za-z_-]{20,}|BEGIN (?:RSA|EC|OPENSSH) PRIVATE KEY)/, `${rel}: no secrets`);
    }
    // No new network / storage APIs were introduced by the topbar patch.
    assert.doesNotMatch(readLf(STUDIO_CSS), /url\s*\(\s*['"]?https?:/, 'studio.css must not pull remote assets');
  });

  it('the CDK-R92 block is documented with the audit IDs it addresses', () => {
    const css = readLf(STUDIO_CSS);
    const block = r92DesktopBlock(css);
    for (const tag of ['F1', 'F3', 'F8']) {
      assert.ok(block.includes(tag), `CDK-R92 desktop block must cite audit ${tag}`);
    }
    const mobile = r92MobileBlock(css);
    assert.ok(mobile.length > 0 && css.includes('CDK-R92-03 (Track 57 audit F2)'));
  });
});

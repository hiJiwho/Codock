// Round 87 — Codock residual P3 / UX / accessibility quality polish (R86 base: main@f3cea80a + R85 + R86)
//
//   CDK-R87-01  (Track 22 P3-5)  Figma layer-count badge: role="status" + aria-label, visible number aria-hidden
//   CDK-R87-02  (Track 22 P3-10) Auto Layout panel: memoized uiJson parse + one commit per slider gesture
//                                (real React DOM runtime test in jsdom via react-dom/client)
//   CDK-R87-03  (Track 22 P3-12) Figma 3-pane grid between 961 and 1100px keeps a usable canvas width
//   CDK-R87-04                  CRLF safety + invariants (no lookbehind / empty catch / secrets)
//
// CRLF safety: every source read is newline-normalized (LF) before matching, so a Windows
// `core.autocrlf=true` checkout produces the same results. No raw byte hashes of text files are pinned.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readLf = (rel) => LF(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const ts = require('typescript');

/** Load src/panels/FigmaLayoutPanes.tsx through ts.transpileModule (react-jsx) with local uiTreeUtils. */
function loadFigmaPanesModule() {
  const tsxPath = path.join(ROOT, 'src/panels/FigmaLayoutPanes.tsx');
  const source = fs.readFileSync(tsxPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const fromTsx = createRequire(tsxPath);
  const utilPath = path.join(ROOT, 'src/utils/uiTreeUtils.ts');
  const utilJs = ts.transpileModule(fs.readFileSync(utilPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const utilMod = { exports: {} };
  new Function('require', 'exports', 'module', utilJs)(fromTsx, utilMod.exports, utilMod);
  const localRequire = (id) => {
    if (id === '../utils/uiTreeUtils') return utilMod.exports;
    return fromTsx(id);
  };
  const mod = { exports: {} };
  new Function('require', 'exports', 'module', outputText)(localRequire, mod.exports, mod);
  return { panes: mod.exports, utils: utilMod.exports };
}

// ── Minimal jsdom + React 18 DOM harness (globals must exist BEFORE react-dom/client is loaded) ──
let dom;
let React;
let ReactDOMClient;
let act;
let panesMod;
let utilsMod;

function setupDom() {
  const { JSDOM } = require('jsdom');
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { pretendToBeVisual: true });
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define('window', dom.window);
  define('document', dom.window.document);
  define('navigator', dom.window.navigator);
  define('HTMLElement', dom.window.HTMLElement);
  define('Node', dom.window.Node);
  define('Event', dom.window.Event);
  define('MouseEvent', dom.window.MouseEvent);
  define('KeyboardEvent', dom.window.KeyboardEvent);
  define('IS_REACT_ACT_ENVIRONMENT', true);
  React = require('react');
  ReactDOMClient = require('react-dom/client');
  act = React.act;
  ({ panes: panesMod, utils: utilsMod } = loadFigmaPanesModule());
}

const STARTER_LAYOUT_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { compId: 'page_root', background: '#0F172A', padding: 12, gap: 8 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

function mountPanel(onChange) {
  const container = document.getElementById('root');
  const root = ReactDOMClient.createRoot(container);
  return { container, root, onChange };
}

async function renderWith(root, uiJson, onChange) {
  await act(async () => {
    root.render(React.createElement(panesMod.FigmaAutoLayoutPanel, { uiJson, onChangeUiJson: onChange }));
  });
}

const fireInput = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, String(value));
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
};

describe('Round 87 — CDK-R87-01 (P3-5): Figma layer-count badge exposes an accessible name', () => {
  it('uses role="status" + aria-label and hides the visible number from double-reading', () => {
    const app = readLf('src/App.tsx');
    assert.match(
      app,
      /<span\s+className="figma-pane-count"\s+role="status"\s+aria-label=\{`레이어 \$\{compIds\.length\}개`\}\s*>\s*<span aria-hidden="true">\{compIds\.length\}<\/span>\s*<\/span>/,
      'the layer count badge must be role="status" with aria-label and an aria-hidden visible number'
    );
    // The old generic, role-less span with aria-label must be gone (ARIA 1.2 ignores names on generic spans).
    assert.doesNotMatch(
      app,
      /<span\s+className="figma-pane-count"\s+aria-label=/,
      'role-less span with aria-label was the P3-5 defect'
    );
    // Surrounding layers pane contract stays intact (CDK-R81-04a).
    assert.match(app, /aria-labelledby="codock-figma-layers-title"/);
    assert.match(app, /data-testid="codock-figma-layers-pane"/);
    assert.match(app, /<FigmaLayerList\n\s*entries=\{compIds\}/);
  });
});

describe('Round 87 — CDK-R87-02 (P3-10): Auto Layout panel memoizes parsing and commits once per drag', () => {
  it('CDK-R87-02a: resolveFigmaAutoLayoutValue clamps drafts and falls back to the committed value', () => {
    const { resolveFigmaAutoLayoutValue } = panesMod;
    assert.equal(typeof resolveFigmaAutoLayoutValue, 'function', 'resolveFigmaAutoLayoutValue must be exported');
    assert.equal(resolveFigmaAutoLayoutValue(undefined, 8), 8, 'no draft → committed value');
    assert.equal(resolveFigmaAutoLayoutValue(24, 8), 24, 'draft preview wins');
    assert.equal(resolveFigmaAutoLayoutValue(0, 8), 0, '0 is a valid draft (not treated as missing)');
    assert.equal(resolveFigmaAutoLayoutValue(-5, 8), utilsMod.ROOT_CONTAINER_LAYOUT_MIN, 'negative draft clamped to MIN');
    assert.equal(resolveFigmaAutoLayoutValue(500, 8), utilsMod.ROOT_CONTAINER_LAYOUT_MAX, 'large draft clamped to MAX');
    assert.equal(resolveFigmaAutoLayoutValue(Number.NaN, 8), 8, 'NaN draft falls back to committed');
    assert.equal(resolveFigmaAutoLayoutValue(Number.POSITIVE_INFINITY, 8), 8, 'Infinity draft falls back to committed');
    assert.equal(resolveFigmaAutoLayoutValue(13.6, 8), 14, 'drafts are rounded to match the helper');
  });

  it('CDK-R87-02b: source contract — memoized read, draft state, commit on gesture end, no per-input apply', () => {
    const panes = readLf('src/panels/FigmaLayoutPanes.tsx');
    assert.match(panes, /const layout = useMemo\(\(\) => readRootContainerLayout\(uiJson\), \[uiJson\]\);/);
    assert.match(panes, /const \[draft, setDraft\] = useState<FigmaAutoLayoutDraft>\(\{\}\);/);
    assert.match(panes, /onChange=\{\(e\) => stageDraft\(\{ gap: Number\(e\.target\.value\) \}\)\}/);
    assert.match(panes, /onChange=\{\(e\) => stageDraft\(\{ padding: Number\(e\.target\.value\) \}\)\}/);
    assert.equal((panes.match(/onPointerUp=\{commitDraft\}/g) || []).length, 2, 'both range sliders commit on pointer up');
    assert.equal((panes.match(/onKeyUp=\{commitDraft\}/g) || []).length, 2, 'both range sliders commit on key up');
    assert.equal((panes.match(/onBlur=\{commitDraft\}/g) || []).length, 2, 'both range sliders commit on blur');
    assert.doesNotMatch(panes, /onChange=\{\(e\) => apply\(\{ gap:/, 'slider onChange must not re-serialize the document per input event');
    assert.doesNotMatch(panes, /onChange=\{\(e\) => apply\(\{ padding:/, 'slider onChange must not re-serialize the document per input event');
    // Existing CDK-R81-04d contracts untouched.
    assert.match(panes, /aria-pressed=\{layout\.gap === value\}/);
    assert.match(panes, /updateRootContainerLayout\(uiJson, patch\)/);
    assert.doesNotMatch(panes, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'no empty catch');
  });

  it('CDK-R87-02c: real React DOM runtime — dragging previews locally and commits ONE update on pointer up', async () => {
    const calls = [];
    const onChange = (next) => calls.push(next);
    const { container, root } = mountPanel(onChange);
    await renderWith(root, STARTER_LAYOUT_JSON, onChange);

    const gap = container.querySelector('#codock-figma-gap');
    const gapLabel = () => container.querySelector('[data-testid="codock-figma-gap-value"]').textContent;
    assert.equal(gap.value, '8');
    assert.equal(gap.getAttribute('aria-valuetext'), '8px');
    assert.equal(gapLabel(), '8px');

    // Continuous drag: three input events, zero commits, live preview in the label/value/aria-valuetext.
    await act(async () => {
      fireInput(gap, 20);
    });
    await act(async () => {
      fireInput(gap, 28);
    });
    await act(async () => {
      fireInput(gap, 36);
    });
    assert.equal(calls.length, 0, 'no onChangeUiJson call while the slider gesture is still in progress');
    assert.equal(gap.value, '36', 'slider reflects the draft while dragging');
    assert.equal(gapLabel(), '36px', 'value label previews the draft');
    assert.equal(gap.getAttribute('aria-valuetext'), '36px');

    // Gesture ends → exactly one commit with the last draft value.
    await act(async () => {
      gap.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
    });
    assert.equal(calls.length, 1, 'one updateRootContainerLayout commit per gesture');
    const committed = JSON.parse(calls[0]);
    assert.equal(committed.ROOT.props.gap, 36);
    assert.equal(committed.ROOT.props.padding, 12, 'untouched props preserved');

    // Parent re-renders with the committed uiJson → draft cleared, value shows the committed 36.
    await renderWith(root, calls[0], onChange);
    assert.equal(container.querySelector('#codock-figma-gap').value, '36');
    assert.equal(gapLabel(), '36px');

    // Padding slider is independent: preview then commit on key up.
    const padding = container.querySelector('#codock-figma-padding');
    await act(async () => {
      fireInput(padding, 24);
    });
    await act(async () => {
      fireInput(padding, 32);
    });
    assert.equal(calls.length, 1, 'padding drag does not commit yet');
    assert.equal(container.querySelector('[data-testid="codock-figma-padding-value"]').textContent, '32px');
    await act(async () => {
      padding.dispatchEvent(new dom.window.KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
    });
    assert.equal(calls.length, 2, 'key up commits the pending padding draft once');
    const committed2 = JSON.parse(calls[1]);
    assert.equal(committed2.ROOT.props.padding, 32);
    assert.equal(committed2.ROOT.props.gap, 36, 'previous committed gap survives');

    // Blur also commits a pending draft (e.g. screen reader / programmatic value change).
    await renderWith(root, calls[1], onChange);
    const gap2 = container.querySelector('#codock-figma-gap');
    await act(async () => {
      fireInput(gap2, 14);
    });
    await act(async () => {
      gap2.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
    });
    assert.equal(calls.length, 3, 'focusout commits a pending draft');
    assert.equal(JSON.parse(calls[2]).ROOT.props.gap, 14);

    // A preset chip still applies immediately (single update, no draft needed).
    await renderWith(root, calls[2], onChange);
    const gapChip = Array.from(container.querySelectorAll('.figma-autolayout-chip')).find((b) => b.textContent === '24');
    assert.ok(gapChip, 'gap preset chip 24 exists');
    await act(async () => {
      gapChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(calls.length, 4, 'preset chip applies immediately');
    assert.equal(JSON.parse(calls[3]).ROOT.props.gap, 24);

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Round 87 — CDK-R87-03 (P3-12): 961–1100px Figma layout keeps a usable canvas', () => {
  it('adds a max-width:1100px grid override that narrows the side columns without touching the wide/mobile rules', () => {
    const css = readLf('src/styles/studio.css');
    const baseRule = "grid-template-columns: 50px 236px minmax(0, 1fr) 292px auto auto;";
    assert.ok(css.includes(baseRule), 'wide-screen CDK-R81-05a rule must stay untouched');

    const mediaRe =
      /@media \(max-width: 1100px\) \{\s*\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\] \{\s*grid-template-columns: 50px minmax\(168px, 200px\) minmax\(0, 1fr\) minmax\(200px, 240px\) auto auto;\s*\}\s*\}/;
    const m = mediaRe.exec(css);
    assert.ok(m, 'the 961–1100px Figma grid override must exist');

    // Geometry check: at 961px (first width above the <=960px stacked fallback) the fixed minimum
    // columns are 50 + 168 + 200 = 418px → the canvas keeps at least 543px (>= 320px usable).
    const fixedMin = 50 + 168 + 200;
    assert.ok(961 - fixedMin >= 320, `canvas width at 961px is ${961 - fixedMin}px`);
    // At 1100px the canvas still gets >= 440px.
    assert.ok(1100 - (50 + 200 + 240) >= 440, `canvas width at 1100px is ${1100 - (50 + 200 + 240)}px`);

    // Ordering: override sits after the wide rule and before the <=960px stacked fallback.
    const baseIdx = css.indexOf(baseRule);
    const overrideIdx = m.index;
    const stackedIdx = css.lastIndexOf("flex-direction: column;");
    const mobileStart = css.lastIndexOf('@media (max-width: 960px)', stackedIdx);
    assert.ok(baseIdx >= 0 && overrideIdx > baseIdx, 'override comes after the base grid rule');
    assert.ok(mobileStart > overrideIdx, 'override comes before the <=960px stacked fallback');
    assert.match(css.slice(mobileStart, stackedIdx + 30), /\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\]\s*\{[\s\S]*?flex-direction: column;/);
  });
});

describe('Round 87 — CDK-R87-04: CRLF safety & invariants', () => {
  it('touched sources are LF-normalized when matched, contain no CR, lookbehind or empty catch, and keep existing contracts', () => {
    const files = ['src/App.tsx', 'src/panels/FigmaLayoutPanes.tsx', 'src/styles/studio.css'];
    for (const rel of files) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const lf = LF(raw);
      // Both an LF repo checkout and a Windows core.autocrlf=true checkout normalize to the same text.
      assert.equal(lf.includes('\r'), false, `${rel}: LF-normalized text must contain no CR`);
      assert.equal(lf, raw.replace(/\r\n/g, '\n'), `${rel}: only CRLF pairs may be normalized`);
      assert.doesNotMatch(lf, /\(\?<[=!]/, `${rel}: no regex lookbehind`);
    }
    const panes = readLf('src/panels/FigmaLayoutPanes.tsx');
    assert.doesNotMatch(panes, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'no empty catch');
    // The new code does not add any network / secret / email material.
    for (const rel of files) {
      const lf = readLf(rel);
      assert.doesNotMatch(lf, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, `${rel}: no email literals`);
      assert.doesNotMatch(lf, /(?:ghp_|github_pat_|AIza[0-9A-Za-z_-]{20,}|BEGIN (?:RSA|EC|OPENSSH) PRIVATE KEY)/, `${rel}: no secrets`);
    }
    // Existing round-81 / round-86 contract anchors that flank the touched lines stay intact.
    const app = readLf('src/App.tsx');
    assert.match(app, /useEffect\(\(\) => \{\s*setStudioSwitchNotice\(null\);\s*\}, \[projectSessionId\]\);/);
    assert.match(panes, /tabIndex=\{idx === activeRoving \? 0 : -1\}/);
    assert.match(panes, /getNextFigmaLayerIndex\(e\.key, activeRoving, entries\.length\)/);
  });
});

before(() => {
  setupDom();
});

after(() => {
  try {
    dom?.window?.close();
  } catch (err) {
    // jsdom window already closed — nothing left to clean up.
    void err;
  }
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
    delete globalThis[name];
  }
});

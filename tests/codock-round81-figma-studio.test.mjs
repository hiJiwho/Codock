import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

const studioModule = () => require(path.join(ROOT, 'dist-electron/sdk/studio-mode.js'));

function loadTsModule(relPath) {
  const ts = require('typescript');
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', outputText);
  fn((spec) => require(spec), mod.exports, mod);
  return mod.exports;
}

function hexLuminance(hex) {
  const raw = String(hex).replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw.slice(0, 6);
  const channels = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(a, b) {
  const la = hexLuminance(a);
  const lb = hexLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function cssRuleBody(css, selectorRegex) {
  const match = css.match(selectorRegex);
  return match ? match[0] : '';
}

describe('Round 81 — CDK-R80-03 studio mode wiring (toolbox · Export target · switch notice)', () => {
  it('CDK-R81-01a: built-in block platform classification hides Web-only built-ins only in Flutter studio', () => {
    const sm = studioModule();
    assert.equal(sm.getBuiltinBlockPlatform('codock_node_exec'), 'web');
    assert.equal(sm.getBuiltinBlockPlatform('codock_npm_import'), 'web');
    assert.equal(sm.getBuiltinBlockPlatform('codock_net_fetch'), 'web');
    assert.equal(sm.getBuiltinBlockPlatform('codock_toast'), 'common');
    assert.equal(sm.getBuiltinBlockPlatform('controls_if'), 'common');
    assert.equal(sm.getBuiltinBlockPlatform(''), 'common');
    assert.equal(sm.getBuiltinBlockPlatform(null), 'common');
    assert.equal(sm.getBuiltinBlockPlatform('__proto__'), 'common');
    assert.equal(sm.isBuiltinBlockAvailableInStudio('codock_node_exec', 'web'), true);
    assert.equal(sm.isBuiltinBlockAvailableInStudio('codock_node_exec', 'flutter'), false);
    assert.equal(sm.isBuiltinBlockAvailableInStudio('codock_toast', 'flutter'), true);
    assert.equal(sm.isBuiltinBlockAvailableInStudio('controls_if', 'web'), true);
  });

  it('CDK-R81-01b: extractWorkspaceBlockTypes deduplicates block types and rejects garbage', () => {
    const sm = studioModule();
    const xml = '<xml xmlns="https://developers.google.com/blockly/xml"><block type="codock_on_start"><statement name="DO"><block type="codock_toast"></block></statement></block><block type="codock_on_start"></block></xml>';
    assert.deepEqual(sm.extractWorkspaceBlockTypes(xml), ['codock_on_start', 'codock_toast']);
    assert.deepEqual(sm.extractWorkspaceBlockTypes(''), []);
    assert.deepEqual(sm.extractWorkspaceBlockTypes(null), []);
    assert.deepEqual(sm.extractWorkspaceBlockTypes(123), []);
    assert.deepEqual(sm.extractWorkspaceBlockTypes('no blocks here'), []);
    assert.deepEqual(sm.extractWorkspaceBlockTypes('<block type="1bad"></block>'), []);
  });

  it('CDK-R81-01c: assessStudioSwitch reports hidden SDK blocks and incompatible workspace blocks (non-destructive)', () => {
    const sm = studioModule();
    const extensions = [
      { manifest: { id: 'ext-a', name: 'Ext A', blocks: [{ type: 'ext_web_btn', platform: 'web' }, { type: 'ext_common_btn' }] } },
      { manifest: { id: 'ext-f', name: 'Ext F', blocks: [{ type: 'ext_flutter_only', platform: 'flutter' }] } },
    ];
    const toFlutter = sm.assessStudioSwitch(extensions, ['codock_node_exec', 'codock_toast', 'ext_web_btn'], 'web', 'flutter');
    assert.equal(toFlutter.from, 'web');
    assert.equal(toFlutter.to, 'flutter');
    assert.deepEqual(toFlutter.hiddenExtensionBlockTypes, ['ext_web_btn']);
    assert.deepEqual(toFlutter.hiddenExtensionNames, ['Ext A']);
    assert.deepEqual(toFlutter.workspaceIncompatibleBlockTypes, ['codock_node_exec', 'ext_web_btn']);
    assert.equal(toFlutter.hasImpact, true);

    const toWeb = sm.assessStudioSwitch(extensions, ['codock_node_exec', 'codock_toast'], 'flutter', 'web');
    assert.deepEqual(toWeb.hiddenExtensionBlockTypes, ['ext_flutter_only']);
    assert.deepEqual(toWeb.workspaceIncompatibleBlockTypes, []);
    assert.equal(toWeb.hasImpact, true);

    const clean = sm.assessStudioSwitch(
      [{ manifest: { id: 'ext-c', name: 'Ext C', blocks: [{ type: 'ext_common_btn' }] } }],
      ['codock_toast', 'ext_common_btn'],
      'web',
      'flutter',
    );
    assert.equal(clean.hasImpact, false);
    assert.deepEqual(clean.workspaceIncompatibleBlockTypes, []);

    assert.equal(sm.assessStudioSwitch(null, null, 'web', 'flutter').hasImpact, false);
    assert.equal(sm.assessStudioSwitch('nope', 42, 'web', 'flux').to, 'web');
  });

  it('CDK-R81-01d: formatStudioSwitchSummary explains hidden counts and the stage-2 Dart codegen limit', () => {
    const sm = studioModule();
    const impact = sm.assessStudioSwitch(
      [{ manifest: { id: 'ext-a', name: 'Ext A', blocks: [{ type: 'ext_web_btn', platform: 'web' }] } }],
      ['codock_node_exec'],
      'web',
      'flutter',
    );
    const summary = sm.formatStudioSwitchSummary(impact);
    assert.match(summary, /SDK 확장 블록 1개/);
    assert.match(summary, /Ext A/);
    assert.match(summary, /워크스페이스의 비호환 블록 1개/);
    assert.match(summary, /codock_node_exec/);
    assert.match(summary, /Dart 코드젠은 2단계/);
    const empty = sm.formatStudioSwitchSummary({ from: 'web', to: 'flutter', hiddenExtensionBlockTypes: [], hiddenExtensionNames: [], workspaceIncompatibleBlockTypes: [], hasImpact: false });
    assert.match(empty, /호환되지 않는 블록이 없습니다/);
  });

  it('CDK-R81-02a: codockBlocks getCodockToolbox applies studioMode to built-in categories (Flutter hides Web-only)', () => {
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    const legacyNames = blocks.getCodockToolbox('electron-app', []).contents.map((c) => c.name);
    const webNames = blocks.getCodockToolbox('electron-app', [], 'web').contents.map((c) => c.name);
    const flutterNames = blocks.getCodockToolbox('electron-app', [], 'flutter').contents.map((c) => c.name);
    assert.deepEqual(webNames, legacyNames, 'web studio keeps the legacy toolbox byte-for-byte');
    assert.equal(legacyNames.includes('Node.js · NPM (Electron)'), true);
    assert.equal(legacyNames.includes('네트워크 · JSON'), true);
    assert.equal(flutterNames.includes('Node.js · NPM (Electron)'), false);
    assert.equal(flutterNames.includes('네트워크 · JSON'), false);
    assert.equal(flutterNames.includes('UI 이벤트'), true);
    assert.equal(flutterNames.includes('변수'), true);
    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((b) => b.type) : []));
    const flutterTypes = flatTypes(blocks.getCodockToolbox('electron-app', [], 'flutter'));
    for (const hidden of ['codock_node_read_file', 'codock_node_write_file', 'codock_node_exec', 'codock_node_platform', 'codock_npm_import', 'codock_net_fetch', 'codock_net_json', 'codock_json_pick']) {
      assert.equal(flutterTypes.includes(hidden), false, `${hidden} must be hidden in Flutter studio`);
    }
    assert.equal(flutterTypes.includes('codock_toast'), true);
    // Bo-dock project kinds keep their SDK category in both studios.
    const bodockFlutter = blocks.getCodockToolbox('bodock-flutter', [], 'flutter').contents.map((c) => c.name);
    assert.equal(bodockFlutter.includes('Bo-dock SDK v2.0'), true);
  });

  it('CDK-R81-02b: BlocklyWorkspace passes studioMode to getCodockToolbox and keeps the legacy 2-arg literals (R71/R79 contract)', () => {
    const ws = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions\)\);/);
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions, studioMode\)\);/);
    assert.match(ws, /toolbox: getCodockToolbox\(projectKind, sdkExtensions\),/);
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions, studioMode\)\);\n    \}/);
    assert.match(ws, /const buildToolboxProjectKey = \(\) =>\n\s*`\$\{projectKind\}::\$\{studioMode \?\? 'all'\}::/);
    assert.match(ws, /\}, \[projectKind, sdkExtensions, compIdSignature\]\);/);
  });

  it('CDK-R81-03a: StudioModeBar shows the studio target platform badge via getStudioTargetPlatform', () => {
    const bar = readLf('src/panels/StudioModeBar.tsx');
    assert.match(bar, /import[\s\S]*?getStudioTargetPlatform[\s\S]*?from '\.\.\/\.\.\/sdk\/studio-mode';/);
    assert.match(bar, /const targetPlatform = getStudioTargetPlatform\(studioMode\);/);
    assert.match(bar, /data-testid="codock-studio-target-badge"/);
    assert.match(bar, /data-target-platform=\{targetPlatform\}/);
    assert.match(bar, /Export → \{targetLabel\}/);
  });

  it('CDK-R81-03b: ExportModal wires studioMode → target guide card, preferred badge and project-kind mismatch notice', () => {
    const modal = readLf('src/panels/ExportModal.tsx');
    assert.match(modal, /studioMode\?: StudioMode;/);
    assert.match(modal, /getStudioTargetPlatform\(studioMode\)/);
    assert.match(modal, /data-testid="codock-export-studio-target-guide"/);
    assert.match(modal, /data-testid="codock-export-studio-target"/);
    assert.match(modal, /data-testid="codock-export-preferred-target-badge"/);
    assert.match(modal, /data-testid="codock-export-preferred-target-badge-flutter"/);
    assert.match(modal, /data-testid="codock-export-studio-mismatch"/);
    assert.match(modal, /studioTargetMismatch/);
    const app = readLf('src/App.tsx');
    assert.match(app, /const studioTargetPlatform = getStudioTargetPlatform\(studioMode\);/);
    assert.match(app, /<ExportModal\n[\s\S]*?studioMode=\{studioMode\}\n\s*\/>/);
  });

  it('CDK-R81-03c: App wires studio switch notice (assessStudioSwitch → banner → revert) for both bar and palette', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const handleStudioModeChange = useCallback\(/);
    assert.match(app, /assessStudioSwitch\(\n\s*project\.sdkExtensions \?\? \[\],\n\s*extractWorkspaceBlockTypes\(project\.blocksXml\),/);
    assert.match(app, /setStudioSwitchNotice\(impact\.hasImpact \? impact : null\);/);
    assert.match(app, /onStudioModeChange=\{handleStudioModeChange\}/);
    assert.match(app, /handleStudioModeChange\(toggleStudioMode\(studioMode\)\)/);
    assert.match(app, /data-testid="codock-studio-switch-notice"/);
    assert.match(app, /data-testid="codock-studio-switch-revert"/);
    assert.match(app, /data-testid="codock-studio-switch-dismiss"/);
    assert.match(app, /formatStudioSwitchSummary\(studioSwitchNotice\)/);
    assert.match(app, /role="status"\n\s*aria-live="polite"\n\s*data-testid="codock-studio-switch-notice"/);
  });
});

describe('Round 81 — CDK-R80-02 Figma layout structural branch (panes · portals · prototype preview)', () => {
  it('CDK-R81-04a: App renders conditional Figma panes (레이어 트리 · 자유 캔버스 · Auto Layout/인스펙터) only in figma layout', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const isFigmaLayout = editorLayout === 'figma';/);
    assert.match(app, /\{isFigmaLayout && \(\n\s*<aside\n\s*className="figma-pane figma-pane--layers"/);
    assert.match(app, /data-testid="codock-figma-layers-pane"/);
    assert.match(app, /aria-labelledby="codock-figma-layers-title"/);
    assert.match(app, /data-testid="codock-figma-layers-slot"/);
    assert.match(app, /className=\{`studio-main\$\{isFigmaLayout \? ' studio-main--figma-canvas' : ''\}`\}/);
    assert.match(app, /data-testid=\{isFigmaLayout \? 'codock-figma-canvas-pane' : undefined\}/);
    assert.match(app, /aria-label=\{isFigmaLayout \? '자유 캔버스' : undefined\}/);
    assert.match(app, /\{isFigmaLayout && \(\n\s*<aside\n\s*className="figma-pane figma-pane--inspector"/);
    assert.match(app, /data-testid="codock-figma-inspector-pane"/);
    assert.match(app, /data-testid="codock-figma-inspector-slot"/);
    assert.match(app, /<FigmaAutoLayoutPanel uiJson=\{project\.uiJson\} onChangeUiJson=\{handleChangeUiJson\} \/>/);
    assert.match(app, /<FigmaLayerList\n\s*entries=\{compIds\}/);
    // Classic layout must not render the Figma panes.
    assert.match(app, /studio-shell--layout-\$\{editorLayout\}/);
    assert.match(app, /data-editor-layout=\{editorLayout\}/);
    // CraftCanvas receives the portal targets + external selection only in figma layout.
    assert.match(app, /leftPanelPortalTarget=\{isFigmaLayout \? figmaLeftPortalTarget : null\}/);
    assert.match(app, /inspectorPortalTarget=\{isFigmaLayout \? figmaInspectorPortalTarget : null\}/);
    assert.match(app, /externalSelectCompId=\{isFigmaLayout \? figmaSelectedCompId : null\}/);
  });

  it('CDK-R81-04b: Figma prototype preview replaces the design surface with the live PreviewPane and has an exit button', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /\{isFigmaLayout && prototypePreview \? \(\n\s*<div\n\s*className="figma-prototype-stage"/);
    assert.match(app, /data-testid="codock-figma-prototype-stage"/);
    assert.match(app, /data-testid="codock-prototype-preview-exit"/);
    assert.match(app, /onClick=\{\(\) => setStudioPrefs\(\(prev\) => \(\{ \.\.\.prev, prototypePreview: false \}\)\)\}/);
    assert.match(app, /<PreviewPane\n\s*key=\{projectSessionId\}\n\s*docked\n\s*project=\{project\}/);
  });

  it('CDK-R81-04c: CraftCanvas portals PaletteAndLayers / Inspector into the Figma panes and selects by compId', () => {
    const canvas = readLf('src/builder/CraftCanvas.tsx');
    assert.match(canvas, /import \{ createPortal \} from 'react-dom';/);
    assert.match(canvas, /leftPanelPortalTarget\?: HTMLElement \| null;/);
    assert.match(canvas, /inspectorPortalTarget\?: HTMLElement \| null;/);
    assert.match(canvas, /externalSelectCompId\?: string \| null;/);
    assert.match(canvas, /createPortal\(\n\s*<PaletteAndLayers/);
    assert.match(canvas, /createPortal\(<Inspector assets=\{assets\} onJumpToCode=\{onJumpToCode\} \/>, inspectorPortalTarget\)/);
    assert.match(canvas, /fb-root\$\{leftPanelPortalTarget \|\| inspectorPortalTarget \? ' fb-root--figma-shell' : ''\}/);
    assert.match(canvas, /const ExternalSelectionBridge: React\.FC<\{ compId\?: string \| null \}>/);
    assert.match(canvas, /<ExternalSelectionBridge compId=\{externalSelectCompId\} \/>/);
    assert.match(canvas, /actions\.selectNode\(match\)/);
  });

  it('CDK-R81-04d: FigmaLayoutPanes exposes accessible layer tree + Auto Layout controls wired to root container helpers', () => {
    const panes = readLf('src/panels/FigmaLayoutPanes.tsx');
    assert.match(panes, /role="tree"/);
    assert.match(panes, /role="treeitem"/);
    assert.match(panes, /aria-selected=\{active\}/);
    assert.match(panes, /aria-setsize=\{entries\.length\}/);
    assert.match(panes, /id="codock-figma-gap"/);
    assert.match(panes, /aria-label="Auto Layout 세로 간격 \(gap\)"/);
    assert.match(panes, /aria-valuetext=/);
    assert.match(panes, /id="codock-figma-padding"/);
    assert.match(panes, /aria-label="Auto Layout 안쪽 여백 \(padding\)"/);
    assert.match(panes, /aria-pressed=\{layout\.gap === value\}/);
    assert.match(panes, /aria-label=\{`배경색 \$\{value\}`\}/);
    assert.match(panes, /updateRootContainerLayout\(uiJson, patch\)/);
    assert.match(panes, /readRootContainerLayout\(uiJson\)/);
    assert.doesNotMatch(panes, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'no empty catch');
    assert.doesNotMatch(panes, /\(\?<[=!]/, 'no regex lookbehind');
  });

  it('CDK-R81-04e: App keyboard focus movement cycles the three Figma panes with F6 / Shift+F6', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /if \(editorLayout === 'figma' && e\.key === 'F6' && !e\.ctrlKey && !e\.metaKey && !e\.altKey\)/);
    assert.match(app, /const paneOrder = \[figmaLayersPaneRef, figmaCanvasPaneRef, figmaInspectorPaneRef\];/);
    assert.match(app, /const delta = e\.shiftKey \? -1 : 1;/);
    assert.match(app, /targetPane\.focus\(\);/);
    assert.match(app, /aria-keyshortcuts=\{isFigmaLayout \? 'F6' : undefined\}/);
    assert.match(app, /tunnelSaveConflict, editorLayout\]\);/);
  });

  it('CDK-R81-04f: readRootContainerLayout / updateRootContainerLayout patch only the ROOT PageContainer props safely', () => {
    const utils = loadTsModule('src/utils/uiTreeUtils.ts');
    const starter = utils.STARTER_WIDGET_UI_JSON;
    const layout = utils.readRootContainerLayout(starter);
    assert.equal(layout.padding, 12);
    assert.equal(layout.gap, 8);
    assert.equal(layout.background, '#0F172A');
    assert.equal(utils.readRootContainerLayout(''), null);
    assert.equal(utils.readRootContainerLayout('{bad json'), null);
    assert.equal(utils.readRootContainerLayout('[]'), null);
    assert.equal(utils.readRootContainerLayout(JSON.stringify({ nope: {} })), null);

    const updated = utils.updateRootContainerLayout(starter, { padding: 32, gap: 999 });
    assert.ok(updated);
    const next = JSON.parse(updated);
    assert.equal(next.ROOT.props.padding, 32);
    assert.equal(next.ROOT.props.gap, utils.ROOT_CONTAINER_LAYOUT_MAX);
    assert.equal(next.ROOT.props.title, '홈 위젯');
    assert.equal(JSON.parse(starter).ROOT.props.padding, 12, 'input must stay untouched');

    const bg = JSON.parse(utils.updateRootContainerLayout(starter, { background: '#123456' }));
    assert.equal(bg.ROOT.props.background, '#123456');
    assert.equal(utils.updateRootContainerLayout(starter, { background: 'url(javascript:1)' }), null);
    assert.equal(utils.updateRootContainerLayout(starter, { padding: 'abc' }), null);
    assert.equal(utils.updateRootContainerLayout('{bad json', { padding: 8 }), null);
    assert.equal(utils.updateRootContainerLayout(starter, null), null);
  });
});

describe('Round 81 — Figma layout styles, contrast & immutable contracts', () => {
  it('CDK-R81-05a: studio.css defines the Figma 3-pane grid, portal slots, prototype stage and mobile fallback', () => {
    const css = readLf('src/styles/studio.css');
    // R79 contract kept intact
    assert.match(css, /\.studio-shell--layout-figma\s+\.studio-body\[data-prototype-preview='on'\]/);
    assert.match(css, /\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\][\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*50px 236px minmax\(0, 1fr\) 292px auto auto;/);
    assert.match(css, /\.figma-pane\s*\{/);
    assert.match(css, /\.figma-pane--layers\s*\{/);
    assert.match(css, /\.figma-pane--inspector\s*\{/);
    assert.match(css, /\.figma-pane:focus-visible\s*\{[\s\S]*?outline:\s*2px solid #2563eb;/);
    assert.match(css, /\.figma-portal-slot\s*\{/);
    assert.match(css, /\.figma-portal-slot > \.fb-left-panel,\s*\n\.figma-portal-slot > \.fb-inspector\s*\{/);
    assert.match(css, /\.figma-prototype-stage\s*\{/);
    assert.match(css, /\.figma-autolayout-swatch:focus-visible/);
    assert.match(css, /\.studio-switch-notice\s*\{/);
    assert.match(css, /\.studio-target-badge\s*\{/);
    assert.match(css, /@media \(max-width: 960px\)\s*\{[\s\S]*?\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\]\s*\{[\s\S]*?flex-direction:\s*column;/);
    const fbCss = readLf('src/styles/figma-builder.css');
    assert.match(fbCss, /\.fb-root\.fb-root--figma-shell\s*\{/);
  });

  it('CDK-R81-05b: Figma layout & notice text contrast meets WCAG AA (>= 4.5:1)', () => {
    const css = readLf('src/styles/studio.css');
    const activityRule = cssRuleBody(css, /\.studio-shell--layout-figma \.studio-body\[data-editor-layout='figma'\] \.ide-activity-bar \.ide-activity-btn \{[^}]*color: #cbd5e1;[^}]*\}/);
    assert.ok(activityRule, 'figma activity bar icon color override must exist');
    assert.ok(contrastRatio('#cbd5e1', '#0f172a') >= 4.5, `activity icon contrast ${contrastRatio('#cbd5e1', '#0f172a')}`);
    const pairs = [
      ['#0f172a', '#f8fafc', 'figma pane title'],
      ['#475569', '#ffffff', 'figma pane desc'],
      ['#ffffff', '#1d4ed8', 'figma pane count badge'],
      ['#3730a3', '#e0e7ff', 'auto layout badge'],
      ['#334155', '#f8fafc', 'auto layout label'],
      ['#4c1d95', '#f5f3ff', 'prototype bar'],
      ['#ffffff', '#6d28d9', 'prototype badge'],
      ['#92400e', '#fffbeb', 'studio switch notice desc'],
      ['#3730a3', '#eef2ff', 'studio target badge'],
    ];
    for (const [fg, bg, label] of pairs) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${label}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1`);
    }
    // The CSS actually uses those exact colours for the corresponding rules.
    assert.match(css, /\.figma-pane-title\s*\{[\s\S]*?color: #0f172a;/);
    assert.match(css, /\.figma-pane-desc\s*\{[\s\S]*?color: #475569;/);
    assert.match(css, /\.studio-switch-notice-desc\s*\{[\s\S]*?color: #92400e;/);
  });

  it('CDK-R81-05c: built-in Web-only block lists stay in sync between sdk/studio-mode.ts and src/logic/codockBlocks.ts', () => {
    const sm = studioModule();
    const blocks = loadTsModule('src/logic/codockBlocks.ts');
    const fromStudio = Object.keys(sm.BUILTIN_STUDIO_BLOCK_PLATFORMS).filter((k) => sm.BUILTIN_STUDIO_BLOCK_PLATFORMS[k] === 'web').sort();
    const fromBlocks = [...blocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(fromBlocks, fromStudio);
  });

  it('CDK-R81-05d: immutable contracts — CDK-R37-03 Drive warn lines, fixture SHA-256, no empty catch, no lookbehind, no secrets', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(lines[133].includes(expected), `line 134 must keep the OAuth transition warn: ${lines[133]}`);
    assert.ok(lines[401].includes(expected), `line 402 must keep the OAuth transition warn: ${lines[401]}`);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    const touched = [
      'sdk/studio-mode.ts',
      'src/utils/uiTreeUtils.ts',
      'src/panels/FigmaLayoutPanes.tsx',
      'src/panels/StudioModeBar.tsx',
      'src/panels/ExportModal.tsx',
      'src/logic/codockBlocks.ts',
      'src/logic/BlocklyWorkspace.tsx',
      'src/builder/CraftCanvas.tsx',
      'src/App.tsx',
    ];
    for (const rel of touched) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@(?:gmail|naver|kakao|daum|outlook|hotmail)\.(?:com|net)/i, `${rel} must not add a personal email`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b/, `${rel} must not embed a secret token`);
    }
    // No *new* empty catch: only the files that received new catch blocks this round.
    for (const rel of ['sdk/studio-mode.ts', 'src/utils/uiTreeUtils.ts', 'src/panels/FigmaLayoutPanes.tsx', 'src/builder/CraftCanvas.tsx']) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
  });
});

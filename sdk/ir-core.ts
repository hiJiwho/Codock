/**
 * Pure Craft.js JSON IR -> (HTML/CSS/JS) & (Flutter dart_eval Dart) core transpiler.
 * 100% browser- and Node-safe: ZERO `typescript` import, ZERO Node-only imports.
 */

import {
  buildFlutterTitlebarDartSource,
  buildWebTitlebarCss,
  buildWebTitlebarHtml,
  buildWebTitlebarScript,
  injectWebTitlebar,
} from './titlebar-spec';
import { compileTsToFlutterDart, type FlutterLogicUiSeed } from './flutter-logic-codegen';
import { inlineAssetDataUris, isSafeAssetDataUri, type CodockAsset } from './asset-utils';
import type { PreviewScenarioId } from './preview-scenarios';
import {
  buildScreenNavigationRuntimeScript,
  isValidSurfaceId,
  MAIN_SURFACE_ID,
  type CodockScreen,
} from './surfaces';

export interface CraftSerializedNode {
  type: { resolvedName: string } | string;
  props: Record<string, unknown>;
  nodes?: string[];
  linkedNodes?: Record<string, string>;
  displayName?: string;
}

export type CraftSerializedTree = Record<string, CraftSerializedNode>;

export interface TranspileInput {
  id: string;
  name: string;
  projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web';
  uiJson: string;
  widgetUiJson?: string;
  customHtml?: string;
  customCss?: string;
  tsCode: string;
  dartCodeOverride?: string;
  assets?: CodockAsset[];
  previewScenario?: PreviewScenarioId;
  /** Codock v2 W3: optional sub-screens for multi-screen apps (omitted for isolated widget builds). */
  screens?: ReadonlyArray<Pick<CodockScreen, 'id' | 'name' | 'uiJson' | 'tsCode'>>;
  /** Codock v2 W3: initial screen id for multi-screen rendering (defaults to 'main'). */
  initialScreenId?: string;
}

export function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeDart(s: string): string {
  return String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\$/g, '\\$')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\0/g, '')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(
      /[\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u202f\ufeff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
}

export function isValidCraftUiJson(uiJson?: string): boolean {
  // CDK-R78-05: a validator must answer false for non-string input (corrupted project JSON,
  // MCP args) instead of throwing `uiJson.trim is not a function`.
  if (typeof uiJson !== 'string' || !uiJson.trim()) return false;
  try {
    const parsed = JSON.parse(uiJson);
    return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ROOT && typeof parsed.ROOT === 'object' && !Array.isArray(parsed.ROOT) && (parsed.ROOT.nodes === undefined || Array.isArray(parsed.ROOT.nodes)));
  } catch {
    return false;
  }
}

export function findDuplicateCompIds(uiJson?: string): string[] {
  if (typeof uiJson !== 'string' || !isValidCraftUiJson(uiJson)) return [];
  const parsed = JSON.parse(uiJson!) as CraftSerializedTree;
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const [nodeId, node] of Object.entries(parsed)) {
    if (!node || typeof node !== 'object') continue;
    const rawCompId = node.props?.compId;
    const compId = typeof rawCompId === 'string' && rawCompId.trim() ? rawCompId.trim() : (nodeId === 'ROOT' ? '' : nodeId);
    if (!compId) continue;
    if (seen.has(compId)) duplicates.add(compId);
    else seen.add(compId);
  }
  return Array.from(duplicates);
}

const LEGACY_TYPE_ALIASES: Record<string, string> = {
  Button: 'CodockButton',
  Text: 'CodockText',
};

function getTypeName(node: CraftSerializedNode): string {
  const raw = typeof node.type === 'string' ? node.type : node.type?.resolvedName || 'Container';
  return Object.prototype.hasOwnProperty.call(LEGACY_TYPE_ALIASES, raw) ? LEGACY_TYPE_ALIASES[raw] : raw;
}

export function parseCraftTree(uiJson: string): CraftSerializedTree {
  try {
    const parsed = JSON.parse(uiJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ROOT && typeof parsed.ROOT === 'object') {
      return parsed as CraftSerializedTree;
    }
  } catch {
    // Fallback
  }
  return {
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      props: { background: '#0A0D14', padding: 24, gap: 14 },
      nodes: [],
    },
  };
}

function toSafeFiniteNum(raw: unknown, fallback: number): number {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * CDK-R90-03 (U5): Web progress labels printed the raw float (e.g. `33.333333333333336%`).
 * Round to a whole percent and clamp to 0..100 — width/aria-valuenow stay untouched.
 */
export function formatProgressPercent(rawPercent: unknown): string {
  const n = Number(rawPercent);
  const clamped = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  return `${Math.round(clamped)}%`;
}

/**
 * CDK-R90-01 (U3): collect the initial UI state the Web runtime reads from the DOM so the
 * Flutter `_getValue` / `_getText` helpers can answer the same value before any interaction.
 * Only leaf widgets are collected; containers aggregate child text on the Web (textContent).
 */
function collectFlutterUiSeed(tree: CraftSerializedTree): FlutterLogicUiSeed {
  const seed: FlutterLogicUiSeed = { switchInitial: {}, textInitial: {}, statInitial: {}, formInitial: {} };
  const visited = new Set<string>();
  let count = 0;
  const walk = (nodeId: string, depth: number): void => {
    if (depth > MAX_IR_RENDER_DEPTH || count >= MAX_IR_RENDER_NODES || visited.has(nodeId)) return;
    if (!Object.prototype.hasOwnProperty.call(tree, nodeId)) return;
    const node = tree[nodeId];
    if (!node || typeof node !== 'object') return;
    count += 1;
    visited.add(nodeId);
    try {
      const type = getTypeName(node);
      const p = node.props && typeof node.props === 'object' ? node.props : {};
      const compId = String(p.compId || nodeId);
      if (type === 'CodockSwitch') {
        seed.switchInitial![compId] = Boolean(p.checked);
      } else if (type === 'CodockText') {
        seed.textInitial![compId] = String(p.text ?? '텍스트');
      } else if (type === 'CodockButton') {
        seed.textInitial![compId] = String(p.label ?? '버튼');
      } else if (type === 'CodockBadge') {
        seed.textInitial![compId] = String(p.text ?? 'LIVE');
      } else if (type === 'CodockAlert') {
        seed.textInitial![compId] = String(p.text ?? '안내 메시지입니다.');
      } else if (type === 'FreeItem') {
        seed.textInitial![compId] = String(p.text ?? '');
      } else if (type === 'CodockStat') {
        seed.statInitial![compId] = {
          label: String(p.label ?? '지표'),
          value: String(p.value ?? '0'),
        };
      } else if (type === 'CodockInput' || type === 'CodockTextarea') {
        // CDK-R93-01: Web getValue reads el.value (the prefilled defaultValue); Flutter's
        // _inputValues started empty so the field rendered empty and getValue returned ''.
        const defaultValue = String(p.defaultValue ?? '');
        if (defaultValue !== '') seed.formInitial![compId] = defaultValue;
      } else if (type === 'CodockSelect') {
        // CDK-R93-01: an untouched <select> reports its first option on the Web; seed the same.
        const firstOption = String(p.options ?? '옵션 1,옵션 2,옵션 3')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)[0];
        if (firstOption) seed.formInitial![compId] = firstOption;
      }
      const childIds = Array.isArray(node.nodes) ? node.nodes : [];
      for (const cid of childIds) walk(String(cid), depth + 1);
    } finally {
      visited.delete(nodeId);
    }
  };
  walk('ROOT', 0);
  return seed;
}

function mergeFlutterUiSeed(target: FlutterLogicUiSeed, extra: FlutterLogicUiSeed): void {
  Object.assign(target.switchInitial!, extra.switchInitial);
  Object.assign(target.textInitial!, extra.textInitial);
  Object.assign(target.statInitial!, extra.statInitial);
  Object.assign(target.formInitial!, extra.formInitial);
}

function safeCssDeclValue(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  // CDK-R60-02: also reject Bidi override controls alongside C0/C1/surrogates
  if (/[;{}\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(trimmed)) return fallback;
  // CDK-R61-02: linear O(N) CSS comment stripping to avoid quadratic ReDoS on unclosed /* markers
  let uncommented = trimmed;
  if (trimmed.includes('/*')) {
    let out = '';
    let idx = 0;
    while (idx < trimmed.length) {
      const start = trimmed.indexOf('/*', idx);
      if (start === -1) { out += trimmed.slice(idx); break; }
      out += trimmed.slice(idx, start);
      const end = trimmed.indexOf('*/', start + 2);
      if (end === -1) break;
      idx = end + 2;
    }
    uncommented = out;
  }
  if (
    /(?:url|image-set|-webkit-image-set|src|cross-fade|element|paint|expression|@import)\s*\(?/i.test(uncommented) ||
    /(?:javascript|vbscript|data|blob|filesystem|electron|ftp|chrome)\s*:/i.test(uncommented)
  ) {
    return fallback;
  }
  return trimmed;
}

function isValidRasterDataUriPayload(uri: string): boolean {
  const ci = uri.indexOf(',');
  if (ci < 0) return false;
  const header = uri.slice(0, ci).toLowerCase();
  const payload = uri.slice(ci + 1);
  if (header.endsWith(';base64')) {
    const cleanB64 = payload.replace(/\s+/g, '');
    return cleanB64.length > 0 && cleanB64.length % 4 !== 1 && /^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64);
  }
  return !/["')<>\\;]/.test(payload);
}

function safeHtmlImageSrc(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(trimmed)) return fallback;
  if (/^(?:[\\/]{2}|(?:javascript|vbscript|file|blob|filesystem|electron|ftp|chrome|chrome-extension|moz-extension|ms-appx|view-source|resource|about):)/i.test(trimmed)) return fallback;
  if (/^data:/i.test(trimmed)) {
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      if (!isSafeAssetDataUri(trimmed)) return fallback;
    } else if (
      !/^data:image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon)(?:;[a-z0-9._-]+=[a-z0-9._-]+)*(?:;base64)?,/i.test(trimmed) ||
      !isValidRasterDataUriPayload(trimmed)
    ) {
      return fallback;
    }
  }
  return trimmed;
}

export function formatBgImageCss(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(s)) return '';
  if (/^(?:[\\/]{2}|(?:javascript|vbscript|file|blob|filesystem|electron|ftp|chrome|chrome-extension|moz-extension|ms-appx|view-source|resource|about):)/i.test(s)) return '';
  if (/^data:/i.test(s)) {
    if (/^data:image\/svg\+xml/i.test(s)) {
      if (!isSafeAssetDataUri(s)) return '';
    } else if (
      !/^data:image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon)(?:;[a-z0-9._-]+=[a-z0-9._-]+)*(?:;base64)?,/i.test(s) ||
      !isValidRasterDataUriPayload(s)
    ) {
      return '';
    }
  }
  const cssEscaped = s
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
  return `background-image:url('${escapeHtml(cssEscaped)}');background-size:cover;background-position:center;`;
}

const MAX_IR_RENDER_DEPTH = 128;
const MAX_IR_RENDER_NODES = 5000;

export function renderNodeToHtml(
  tree: CraftSerializedTree,
  nodeId: string,
  visited = new Set<string>(),
  depth = 0,
  budget: { count: number } = { count: 0 }
): string {
  if (depth > MAX_IR_RENDER_DEPTH || budget.count >= MAX_IR_RENDER_NODES || visited.has(nodeId)) return '';
  if (!tree || typeof tree !== 'object' || !Object.prototype.hasOwnProperty.call(tree, nodeId)) return '';
  const node = tree[nodeId];
  if (!node || typeof node !== 'object') return '';
  budget.count += 1;
  visited.add(nodeId);
  let childrenHtml = '';
  try {
    const childIds = Array.isArray(node.nodes) ? node.nodes : [];
    childrenHtml = childIds.map((cid) => renderNodeToHtml(tree, cid, visited, depth + 1, budget)).join('\n');
  } finally {
    visited.delete(nodeId);
  }
  const type = getTypeName(node);
  const p = (node.props && typeof node.props === 'object') ? node.props : {};
  const compId = escapeHtml(String(p.compId || nodeId));

  switch (type) {
    case 'PageContainer':
      return `<main id="${compId}" class="cd-page" style="background:${escapeHtml(safeCssDeclValue(p.background, '#0A0D14'))};${formatBgImageCss(p.backgroundImage)}padding:${toSafeFiniteNum(p.padding, 24)}px;gap:${toSafeFiniteNum(p.gap, 14)}px;">\n${childrenHtml}\n</main>`;
    case 'RowBox':
      return `<div id="${compId}" class="cd-row" style="gap:${toSafeFiniteNum(p.gap, 12)}px;align-items:${escapeHtml(safeCssDeclValue(p.align, 'center'))};justify-content:${escapeHtml(safeCssDeclValue(p.justify, 'flex-start'))};">\n${childrenHtml}\n</div>`;
    case 'ColumnBox':
      return `<div id="${compId}" class="cd-col" style="gap:${toSafeFiniteNum(p.gap, 10)}px;">\n${childrenHtml}\n</div>`;
    case 'CardBox':
      return `<section id="${compId}" class="cd-card" style="padding:${toSafeFiniteNum(p.padding, 18)}px;background:${escapeHtml(safeCssDeclValue(p.background, '#111827'))};${formatBgImageCss(p.backgroundImage)}border-radius:${toSafeFiniteNum(p.radius, 14)}px;">\n${p.title ? `<h3 class="cd-card-title">${escapeHtml(String(p.title))}</h3>` : ''}\n${childrenHtml}\n</section>`;
    case 'DividerBox':
      return `<hr id="${compId}" class="cd-divider" style="border-color:${escapeHtml(safeCssDeclValue(p.color, '#1F2937'))};" />`;
    case 'SpacerBox':
      return `<div id="${compId}" style="height:${toSafeFiniteNum(p.height, 16)}px;"></div>`;
    case 'CodockText':
      return `<p id="${compId}" class="cd-text" style="font-size:${toSafeFiniteNum(p.fontSize, 15)}px;font-weight:${p.bold ? 700 : 400};color:${escapeHtml(safeCssDeclValue(p.color, '#F1F5F9'))};text-align:${escapeHtml(safeCssDeclValue(p.align, 'left'))};">${escapeHtml(String(p.text ?? '텍스트'))}</p>`;
    case 'CodockButton': {
      const variant = String(p.variant || 'primary');
      const fullWidth = p.fullWidth ? 'width:100%;' : '';
      const bgImg = formatBgImageCss(p.backgroundImage);
      const navTarget = typeof p.navigateScreen === 'string' && isValidSurfaceId(p.navigateScreen) ? ` data-navigate-screen="${escapeHtml(p.navigateScreen)}"` : '';
      return `<button id="${compId}" class="cd-btn cd-btn-${escapeHtml(variant)}"${navTarget} style="${fullWidth}${bgImg}">${escapeHtml(String(p.label ?? '버튼'))}</button>`;
    }
    case 'CodockInput':
      return `<input id="${compId}" class="cd-input" type="${escapeHtml(String(p.inputType || 'text'))}" placeholder="${escapeHtml(String(p.placeholder ?? '입력하세요...'))}" value="${escapeHtml(String(p.defaultValue ?? ''))}" />`;
    case 'CodockTextarea':
      return `<textarea id="${compId}" class="cd-input cd-textarea" rows="${Math.max(1, Math.round(toSafeFiniteNum(p.rows, 3)))}" placeholder="${escapeHtml(String(p.placeholder ?? '여러 줄 입력...'))}">${escapeHtml(String(p.defaultValue ?? ''))}</textarea>`;
    case 'CodockSwitch':
      return `<label class="cd-switch-row"><input id="${compId}" type="checkbox" class="cd-switch-input" ${p.checked ? 'checked' : ''} /><span>${escapeHtml(String(p.label ?? '옵션 켜기'))}</span></label>`;
    case 'CodockSelect': {
      const opts = String(p.options ?? '옵션 1,옵션 2,옵션 3')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return `<select id="${compId}" class="cd-input">${opts.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('')}</select>`;
    }
    case 'CodockBadge':
      return `<span id="${compId}" class="cd-badge" style="background:${escapeHtml(safeCssDeclValue(p.color, '#3B82F6'))};">${escapeHtml(String(p.text ?? 'LIVE'))}</span>`;
    case 'CodockAlert': {
      const tone = String(p.tone || 'info');
      return `<div id="${compId}" class="cd-alert cd-alert-${escapeHtml(tone)}">${escapeHtml(String(p.text ?? '안내 메시지입니다.'))}</div>`;
    }
    case 'CodockImage': {
      const defaultImg = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%22600%22%20height%3D%22240%22%20viewBox%3D%220%200%20600%20240%22%3E%3Crect%20width%3D%22600%22%20height%3D%22240%22%20fill%3D%22%23111827%22/%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2250%25%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%2322D3EE%22%20font-family%3D%22sans-serif%22%20font-size%3D%2224%22%3ECodock%20Image%3C/text%3E%3C/svg%3E';
      return `<img id="${compId}" class="cd-img" src="${escapeHtml(safeHtmlImageSrc(p.src, defaultImg))}" alt="${escapeHtml(String(p.alt || 'image'))}" style="height:${toSafeFiniteNum(p.height, 180)}px;border-radius:${toSafeFiniteNum(p.radius, 10)}px;" />`;
    }
    case 'CodockStat':
      return `<div id="${compId}" class="cd-stat"><span class="cd-stat-label">${escapeHtml(String(p.label ?? '오늘의 지표'))}</span><strong class="cd-stat-val" style="color:${escapeHtml(safeCssDeclValue(p.color, '#22D3EE'))};">${escapeHtml(String(p.value ?? '0'))}</strong></div>`;
    case 'CodockProgress': {
      const pct = Math.max(0, Math.min(100, toSafeFiniteNum(p.value, 60)));
      const labelText = String(p.label ?? '진행률');
      return `<div class="cd-progress-wrap"><div class="cd-progress-head"><span>${escapeHtml(labelText)}</span><span id="${compId}_label">${formatProgressPercent(pct)}</span></div><div class="cd-progress-track" role="progressbar" aria-label="${escapeHtml(labelText)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div id="${compId}" class="cd-progress-fill" style="width:${pct}%;background:${escapeHtml(safeCssDeclValue(p.color, '#3B82F6'))};"></div></div></div>`;
    }
    case 'FreeCanvas':
      return `<div id="${compId}" class="cd-free-board" style="position:relative;width:100%;height:${toSafeFiniteNum(p.height, 360)}px;background:${escapeHtml(safeCssDeclValue(p.background, '#0B1220'))};border-radius:${toSafeFiniteNum(p.radius, 14)}px;overflow:hidden;">\n${childrenHtml}\n</div>`;
    case 'FreeItem': {
      const tag = p.kind === 'button' ? 'button' : 'div';
      const bg = p.kind === 'button' ? '#3B82F6' : p.kind === 'text' ? 'transparent' : safeCssDeclValue(p.background, '#1E293B');
      const justify = p.kind === 'text' ? 'flex-start' : 'center';
      const cursor = p.kind === 'button' ? 'cursor:pointer;' : '';
      return `<${tag} id="${compId}" style="position:absolute;left:${toSafeFiniteNum(p.x, 0)}px;top:${toSafeFiniteNum(p.y, 0)}px;width:${toSafeFiniteNum(p.width, 180)}px;height:${toSafeFiniteNum(p.height, 56)}px;background:${escapeHtml(bg)};color:${escapeHtml(safeCssDeclValue(p.color, '#F8FAFC'))};font-size:${toSafeFiniteNum(p.fontSize, 14)}px;font-weight:${p.kind === 'button' ? 700 : 500};border-radius:${toSafeFiniteNum(p.radius, 10)}px;border:none;display:flex;align-items:center;justify-content:${justify};padding:6px 12px;${cursor}">${escapeHtml(String(p.text ?? ''))}</${tag}>`;
    }
    default:
      return `<div id="${compId}">${childrenHtml}</div>`;
  }
}

export function buildHtmlBodyFromUiJson(uiJson: string): string {
  const tree = parseCraftTree(uiJson);
  return renderNodeToHtml(tree, 'ROOT');
}

export function buildMultiScreenBodyHtml(
  mainUiJson: string,
  screens?: ReadonlyArray<Pick<CodockScreen, 'id' | 'name' | 'uiJson'>>,
  initialScreenId: string = MAIN_SURFACE_ID
): string {
  const mainBody = buildHtmlBodyFromUiJson(mainUiJson);
  if (!screens || screens.length === 0) return mainBody;
  const validScreens = screens.filter((s) => s && isValidSurfaceId(s.id) && s.id !== MAIN_SURFACE_ID);
  if (validScreens.length === 0) return mainBody;
  const activeId = validScreens.some((s) => s.id === initialScreenId) ? initialScreenId : MAIN_SURFACE_ID;
  const blocks: string[] = [
    `<div data-codock-screen="${MAIN_SURFACE_ID}"${activeId === MAIN_SURFACE_ID ? ' aria-hidden="false"' : ' style="display:none" aria-hidden="true"'}>
${mainBody}
</div>`,
  ];
  for (const s of validScreens) {
    const isVisible = activeId === s.id;
    blocks.push(
      `<div data-codock-screen="${escapeHtml(s.id)}" data-codock-screen-name="${escapeHtml(s.name)}"${isVisible ? ' aria-hidden="false"' : ' style="display:none" aria-hidden="true"'}>
${buildHtmlBodyFromUiJson(s.uiJson)}
</div>`
    );
  }
  return blocks.join('\n');
}

export const CODOCK_BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: 'Pretendard', 'Segoe UI', system-ui, -apple-system, sans-serif;
  background: #0A0D14;
  color: #F1F5F9;
  min-height: 100vh;
}
.cd-page { display: flex; flex-direction: column; min-height: 100vh; width: 100%; }
.cd-row { display: flex; flex-direction: row; flex-wrap: wrap; }
.cd-col { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.cd-card {
  background: #111827;
  border: 1px solid #1F2937;
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}
.cd-card-title { font-size: 15.5px; font-weight: 700; color: #22D3EE; }
.cd-divider { border: none; border-top: 1px solid #1F2937; width: 100%; margin: 4px 0; }
.cd-text { line-height: 1.55; white-space: pre-line; }
.cd-btn {
  padding: 10px 18px;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 8px;
  border: none;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  width: fit-content;
  transition: transform 0.1s, opacity 0.15s;
}
.cd-btn:hover { opacity: 0.92; }
.cd-btn:active { transform: scale(0.98); }
.cd-btn-primary { background: #3B82F6; color: #FFFFFF; }
.cd-btn-secondary { background: #1E293B; color: #E2E8F0; border: 1px solid #334155; }
.cd-btn-success { background: #10B981; color: #FFFFFF; }
.cd-btn-danger { background: #EF4444; color: #FFFFFF; }
.cd-input {
  background: #0F172A;
  color: #F8FAFC;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 14px;
  outline: none;
  width: 100%;
}
.cd-input:focus { border-color: #3B82F6; }
.cd-textarea { resize: vertical; font-family: inherit; }
.cd-switch-row { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; }
.cd-switch-input { width: 17px; height: 17px; accent-color: #3B82F6; cursor: pointer; }
.cd-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #FFFFFF;
  width: fit-content;
}
.cd-alert { padding: 12px 14px; border-radius: 10px; font-size: 13.5px; font-weight: 500; border: 1px solid; }
.cd-alert-info { background: rgba(59,130,246,0.12); border-color: rgba(59,130,246,0.4); color: #93C5FD; }
.cd-alert-success { background: rgba(16,185,129,0.12); border-color: rgba(16,185,129,0.4); color: #6EE7B7; }
.cd-alert-warn { background: rgba(245,158,11,0.12); border-color: rgba(245,158,11,0.4); color: #FCD34D; }
.cd-alert-danger { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.4); color: #FCA5A5; }
.cd-img { width: 100%; object-fit: cover; display: block; border: 1px solid #1F2937; }
.cd-stat { background: #0F172A; border: 1px solid #1E293B; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 140px; }
.cd-stat-label { font-size: 12px; color: #94A3B8; font-weight: 600; }
.cd-stat-val { font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
.cd-progress-wrap { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.cd-progress-head { display: flex; justify-content: space-between; font-size: 12.5px; color: #CBD5E1; font-weight: 600; }
.cd-progress-track { height: 10px; background: #1E293B; border-radius: 999px; overflow: hidden; }
.cd-progress-fill { height: 100%; border-radius: 999px; transition: width 0.25s ease; }
.cd-free-board { border: 1px solid #1E293B; }
` + '\n' + buildWebTitlebarCss() + '\n';

function buildRuntimeScript(
  input: TranspileInput,
  runnableJs: string,
  options: { isPreview: boolean }
): string {
  const isStandaloneApp = input.projectKind === 'electron-app';
  const isPreview = options.isPreview;
  const previewScenario = input.previewScenario || 'meal-ok';
  const kvPrefix = (isPreview ? 'codock_preview_' : 'codock_kv_') + input.id + '_';
  const storagePrefix = 'codock_storage_' + input.id + '_';

  return `
// Codock Runtime Shim (Bo-dock WebView / Electron Standalone / Live Preview)
const codock = (() => {
  const rawBodock = typeof window !== 'undefined' ? window.BodockSDK : undefined;
  const hasBodockBridge = Boolean(rawBodock);
  const hostMode = !rawBodock ? 'standalone' : (rawBodock.hostMode === 'standalone' ? 'standalone' : 'full');
  const hasBodock = hostMode === 'full';
  const hostCapabilities = (() => {
    const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
    const caps = rawBodock && rawBodock.capabilities;
    if (!caps) return Object.create(null);
    if (Array.isArray(caps)) {
      const out = Object.create(null);
      for (const item of caps) {
        const trimmed = typeof item === 'string' ? item.trim() : '';
        if (trimmed && !forbidden.has(trimmed)) out[trimmed] = true;
      }
      return out;
    }
    if (typeof caps === 'object') {
      const out = Object.create(null);
      for (const k of Object.keys(caps)) {
        if (!forbidden.has(k)) out[k] = Boolean(caps[k]);
      }
      return out;
    }
    return Object.create(null);
  })();
  const canHostFeature = (feature) => {
    if (!rawBodock) return false;
    if (typeof rawBodock.can === 'function') {
      try { return Boolean(rawBodock.can(feature)); } catch (_) { return false; }
    }
    if (Array.isArray(rawBodock.capabilities)) return rawBodock.capabilities.includes(feature);
    if (rawBodock.capabilities && typeof rawBodock.capabilities === 'object') return Object.prototype.hasOwnProperty.call(rawBodock.capabilities, feature) && Boolean(rawBodock.capabilities[feature]);
    return hasBodock;
  };
  const hasDesktop = typeof window !== 'undefined' && !!window.codockDesktop;
  const IS_STANDALONE = ${JSON.stringify(isStandaloneApp)};
  const IS_PREVIEW = ${JSON.stringify(isPreview)};
  const PREVIEW_SCENARIO = ${JSON.stringify(previewScenario)};
  const KV_PREFIX = ${JSON.stringify(kvPrefix)};
  const STORAGE_PREFIX = ${JSON.stringify(storagePrefix)};
  let __codockPaused = false;

  // CDK-R90-03 (U5): progress label formatter — round to a whole percent and clamp 0..100
  // (same rule as the exported formatProgressPercent used by the initial HTML render).
  const formatProgressPercent = (rawPercent) => {
    const numeric = Number(rawPercent);
    const clamped = Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : 0;
    return Math.round(clamped) + '%';
  };

  // Safe localStorage wrapper with in-memory Map fallback for sandboxed iframes (opaque origin)
  const __memoryStore = new Map();
  let __nativeStorage = null;
  try {
    const ls = (typeof window !== 'undefined' && 'localStorage' in window)
      ? window.localStorage
      : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function' && typeof ls.removeItem === 'function') {
      const __probeKey = '__codock_storage_probe__';
      ls.setItem(__probeKey, '1');
      ls.removeItem(__probeKey);
      __nativeStorage = ls;
    }
  } catch {
    __nativeStorage = null;
  }

  // CDK-R61-07: keep __nativeStorage alive across single-key QuotaExceededError by shadowing failed key in __memoryStore
  const __safeStorage = {
    getItem(key) {
      const k = String(key);
      if (__memoryStore.has(k)) return __memoryStore.get(k);
      if (__nativeStorage) {
        try {
          return __nativeStorage.getItem(k);
        } catch (err) {
          if (err && typeof err === 'object' && err.name === 'SecurityError') {
            __nativeStorage = null;
          }
        }
      }
      return null;
    },
    setItem(key, val) {
      const k = String(key);
      const v = String(val);
      if (__nativeStorage) {
        try {
          __nativeStorage.setItem(k, v);
          __memoryStore.delete(k);
          return;
        } catch (err) {
          const isSecurityErr = err && typeof err === 'object' && err.name === 'SecurityError';
          if (isSecurityErr) __nativeStorage = null;
        }
      }
      __memoryStore.set(k, v);
    },
    removeItem(key) {
      const k = String(key);
      __memoryStore.delete(k);
      if (__nativeStorage) {
        try {
          __nativeStorage.removeItem(k);
          return;
        } catch (err) {
          const isSecurityErr = err && typeof err === 'object' && err.name === 'SecurityError';
          if (isSecurityErr) __nativeStorage = null;
        }
      }
    },
    clearByPrefix(prefix) {
      const p = String(prefix);
      if (__nativeStorage) {
        try {
          const ks = [];
          if (typeof __nativeStorage.length === 'number' && typeof __nativeStorage.key === 'function') {
            for (let i = 0; i < __nativeStorage.length; i++) {
              const k = __nativeStorage.key(i);
              if (k !== null && k.startsWith(p)) ks.push(k);
            }
          } else {
            for (const k of Object.keys(__nativeStorage)) {
              if (k.startsWith(p)) ks.push(k);
            }
          }
          ks.forEach((k) => __nativeStorage.removeItem(k));
        } catch (err) {
          if (err && typeof err === 'object' && err.name === 'SecurityError') {
            __nativeStorage = null;
          }
        }
      }
      for (const k of Array.from(__memoryStore.keys())) {
        if (k.startsWith(p)) __memoryStore.delete(k);
      }
    },
  };

  function emitPreviewLog(kind, level, source, msg) {
    if (!IS_PREVIEW) return;
    try {
      window.parent?.postMessage({
        type: 'codock-preview-log',
        kind,
        level,
        source,
        msg: String(msg),
        timestamp: Date.now(),
      }, '*');
    } catch {
      // ignore postMessage errors in non-browser VM contexts
    }
  }

  if (IS_PREVIEW && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const _origConsoleError = console.error.bind(console);
    const _origConsoleWarn = console.warn.bind(console);
    console.error = (...args) => {
      _origConsoleError(...args);
      emitPreviewLog('error', 'error', 'console.error', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    };
    console.warn = (...args) => {
      _origConsoleWarn(...args);
      emitPreviewLog('system', 'warn', 'console.warn', args.map((a) => String(a)).join(' '));
    };
    window.addEventListener('message', (ev) => {
      if (window.parent === window || (ev.source !== undefined && ev.source !== window.parent) || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'codock-preview-control') {
        if (ev.data.action === 'pause') {
          __codockPaused = true;
          emitPreviewLog('system', 'warn', 'control', '프리뷰 일시정지됨');
        } else if (ev.data.action === 'resume') {
          __codockPaused = false;
          emitPreviewLog('system', 'info', 'control', '프리뷰 재개됨');
        }
      }
    });
    window.addEventListener('error', (ev) => {
      emitPreviewLog('error', 'error', 'window.error', ev.message || '알 수 없는 런타임 오류');
    });
    window.addEventListener('unhandledrejection', (ev) => {
      const reason = ev.reason;
      emitPreviewLog('error', 'error', 'unhandledrejection', reason && reason.message ? reason.message : String(reason));
    });
  }

  function formatYmd(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  function showOverlayToast(msg, level = 'info') {
    let el = document.getElementById('__codock_toast');
    if (!el) {
      el = document.createElement('div');
      el.id = '__codock_toast';
      el.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#1E293B;border:1px solid #22D3EE;color:#fff;padding:9px 18px;border-radius:999px;font-size:13px;font-weight:600;z-index:9999;box-shadow:0 8px 24px rgba(0,0,0,0.45);transition:opacity 0.2s;pointer-events:none;';
      document.body.appendChild(el);
    }
    const colors = { info: '#22D3EE', success: '#10B981', warn: '#F59E0B', error: '#EF4444' };
    el.style.borderColor = colors[level] || '#22D3EE';
    el.textContent = IS_PREVIEW ? '[' + String(level).toUpperCase() + '] ' + String(msg) : String(msg);
    el.style.opacity = '1';
    clearTimeout(window.__codockToastTimer);
    window.__codockToastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2800);
  }

  function warnBodockOnly(apiName) {
    if (IS_STANDALONE && !hasBodock) {
      showOverlayToast('[' + apiName + '] 일반 앱에서는 Bo-dock 전용 API를 사용할 수 없습니다.', 'warn');
      return true;
    }
    return false;
  }

  function warnUnsupportedInBodock(apiName) {
    const msg = '[' + apiName + '] 보독 컨테이너에서 지원되지 않음';
    console.warn('[Codock] ' + msg);
    if (hasBodock && window.BodockSDK.toast && typeof window.BodockSDK.toast.show === 'function') {
      void window.BodockSDK.toast.show(msg);
    } else {
      showOverlayToast(msg, 'warn');
    }
  }

  const getTodayTimetableImpl = async (options) => {
    emitPreviewLog('sdk', 'info', 'timetable.getToday', '호출 (' + PREVIEW_SCENARIO + ')');
    if (warnBodockOnly('timetable.getToday')) {
      return { grade: 0, classNo: 0, weekday: 1, isWeekend: false, schoolName: '(Bo-dock 전용)', periods: [], origin: 'fallback' };
    }
    if (hasBodock && window.BodockSDK.timetable?.getToday) return window.BodockSDK.timetable.getToday(options);
    if (IS_PREVIEW && (PREVIEW_SCENARIO === 'no-school-profile' || PREVIEW_SCENARIO === 'timetable-empty')) {
      return {
        grade: options?.grade ?? (PREVIEW_SCENARIO === 'no-school-profile' ? 0 : 2),
        classNo: options?.classNo ?? (PREVIEW_SCENARIO === 'no-school-profile' ? 0 : 3),
        weekday: options?.weekday ?? Math.min(Math.max(new Date().getDay(), 1), 5),
        isWeekend: false,
        schoolName: PREVIEW_SCENARIO === 'no-school-profile' ? '' : '보독샘플고등학교',
        periods: [],
        origin: 'mock',
        updatedAt: Date.now(),
      };
    }
    return {
      grade: options?.grade ?? 2,
      classNo: options?.classNo ?? 3,
      weekday: options?.weekday ?? Math.min(Math.max(new Date().getDay(), 1), 5),
      isWeekend: false,
      schoolName: '보독샘플고등학교',
      periods: [
        { period: 1, subject: '국어', teacher: '김교사' },
        { period: 2, subject: '수학', teacher: '이교사' },
        { period: 3, subject: '영어', teacher: '박교사' },
        { period: 4, subject: '정보', teacher: '최교사' },
      ],
      origin: 'mock',
      updatedAt: Date.now(),
    };
  };

  const getMealImpl = async (options) => {
    emitPreviewLog('sdk', 'info', 'neis.getMeal', '호출 (' + PREVIEW_SCENARIO + ')');
    if (warnBodockOnly('neis.getMeal')) {
      return { ymd: formatYmd(0), requestedYmd: formatYmd(0), isExactDate: true, dateLabel: formatYmd(0), offsetDays: 0, schoolName: '(Bo-dock 전용)', dishes: ['(Bo-dock 전용 기능)'], calories: '0 Kcal', origin: 'fallback' };
    }
    if (hasBodock && window.BodockSDK.neis?.getMeal) return window.BodockSDK.neis.getMeal(options);
    const offset = options?.offsetDays ?? 0;
    const ymd = options?.ymd ?? formatYmd(offset);
    if (IS_PREVIEW && PREVIEW_SCENARIO === 'meal-error') {
      const msg = 'NEIS 급식 정보를 불러오지 못했습니다. (시뮬레이션 오류)';
      emitPreviewLog('error', 'error', 'neis.getMeal', msg);
      throw new Error(msg);
    }
    if (IS_PREVIEW && PREVIEW_SCENARIO === 'meal-empty') {
      return {
        ymd,
        requestedYmd: ymd,
        isExactDate: true,
        dateLabel: ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8),
        offsetDays: offset,
        schoolName: '보독샘플고등학교',
        dishes: [],
        calories: '',
        message: '등록된 급식 정보가 없습니다.',
        origin: 'mock',
        updatedAt: Date.now(),
      };
    }
    if (IS_PREVIEW && PREVIEW_SCENARIO === 'no-school-profile') {
      return {
        ymd,
        requestedYmd: ymd,
        isExactDate: true,
        dateLabel: ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8),
        offsetDays: offset,
        schoolName: '',
        dishes: [],
        calories: '',
        message: '학교 프로필이 설정되지 않았습니다.',
        origin: 'fallback',
        updatedAt: Date.now(),
      };
    }
    return {
      ymd,
      requestedYmd: ymd,
      isExactDate: true,
      dateLabel: ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8),
      offsetDays: offset,
      schoolName: '보독샘플고등학교',
      dishes: ['친환경쌀밥', '미역국', '돈까스', '배추김치'],
      calories: '785.4 Kcal',
      origin: 'mock',
      updatedAt: Date.now(),
    };
  };

  const parseHostIpcResponse = (raw, featureLabel) => {
    if (raw === null || raw === undefined || raw === '') return null;
    let parsed = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    if (parsed && typeof parsed === 'object') {
      if (parsed.ok === false) {
        if (parsed.code === 'E_HOST_API_UNAVAILABLE') {
          showUnsupportedPopupImpl(featureLabel);
        }
        return null;
      }
      if ('data' in parsed) return parsed.data;
    }
    return parsed;
  };

  const showUnsupportedPopupImpl = (feature) => {
    const label = feature && String(feature).trim() ? String(feature).trim() + ' 기능은 ' : '이 기능은 ';
    const msg = label + 'Bo-dock BDM 환경 전용입니다. 독립 실행(Standalone) 앱에서는 지원되지 않습니다.';
    emitPreviewLog('toast', 'warn', 'unsupported', msg);
    if (typeof document !== 'undefined' && document.body) {
      const existing = document.getElementById('codock-unsupported-dialog');
      if (existing) existing.remove();
      const backdrop = document.createElement('div');
      backdrop.id = 'codock-unsupported-dialog';
      backdrop.setAttribute('role', 'alertdialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;padding:16px;';
      const card = document.createElement('div');
      card.style.cssText = 'max-width:380px;width:100%;background:#0F172A;color:#F8FAFC;border:1px solid #334155;border-radius:14px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,0.45);font-family:system-ui,-apple-system,sans-serif;';
      const title = document.createElement('div');
      title.textContent = '지원되지 않는 기능 (Standalone)';
      title.style.cssText = 'font-size:15px;font-weight:700;margin-bottom:8px;color:#FBBF24;';
      const body = document.createElement('div');
      body.textContent = msg;
      body.style.cssText = 'font-size:13px;line-height:1.5;color:#CBD5E1;margin-bottom:14px;';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '확인';
      btn.style.cssText = 'width:100%;padding:9px 12px;border-radius:8px;border:none;background:#2563EB;color:#FFFFFF;font-weight:700;cursor:pointer;';
      const close = () => backdrop.remove();
      btn.onclick = close;
      backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
      card.append(title, body, btn);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);
      if (typeof btn.focus === 'function') btn.focus();
      return;
    }
    showOverlayToast(msg, 'warn');
  };

  return {
    version: '2.0.0',
    runtime: hasBodock ? 'bodock-web' : (hasDesktop ? 'electron' : 'preview'),
    env: {
      mode: hasBodock ? 'bdm' : 'standalone',
      hostMode,
      isBdm: hasBodock,
      isStandalone: !hasBodock,
      track: 'web',
      capabilities: hostCapabilities,
      can: canHostFeature,
    },
    showUnsupportedPopup: showUnsupportedPopupImpl,
    async dual(handlers) {
      if (!handlers || typeof handlers.bdm !== 'function') {
        throw new Error('codock.dual({ bdm, standalone })에는 BDM 실행용 bdm 함수가 필요합니다.');
      }
      if (handlers.standalone !== 'unsupported' && typeof handlers.standalone !== 'function') {
        throw new Error('codock.dual({ bdm, standalone })에는 Standalone 실행용 함수 또는 "unsupported"가 필요합니다.');
      }
      if (hasBodock) return await handlers.bdm();
      if (handlers.standalone === 'unsupported') {
        showUnsupportedPopupImpl(handlers.feature);
        return null;
      }
      return await handlers.standalone();
    },
    toast(msg, level = 'info') {
      emitPreviewLog('toast', level, 'toast', String(msg));
      if (hasBodockBridge && window.BodockSDK.toast) {
        const t = window.BodockSDK.toast;
        if (typeof t === 'function') return t(msg, level);
        if (typeof t.show === 'function') return t.show(msg, level);
      }
      if (hasDesktop && window.codockDesktop.toast) window.codockDesktop.toast(msg, level);
      showOverlayToast(msg, level);
    },
    alert(msg) { window.alert(String(msg)); },
    delay(ms) {
      const numericMs = Number(ms);
      const safeMs = Number.isFinite(numericMs) ? Math.max(0, numericMs) : 0;
      return new Promise((r) => setTimeout(r, safeMs));
    },
    now(fmt = 'datetime') {
      const d = new Date();
      if (fmt === 'iso') return d.toISOString();
      if (fmt === 'date') return d.toLocaleDateString('ko-KR');
      if (fmt === 'time') return d.toLocaleTimeString('ko-KR');
      return d.toLocaleString('ko-KR');
    },
    kv: {
      async get(k) {
        emitPreviewLog('sdk', 'info', 'kv.get', String(k));
        if (hasBodockBridge && window.BodockSDK.kv) return window.BodockSDK.kv.get(k);
        if (hasDesktop && window.codockDesktop.kvGet) return window.codockDesktop.kvGet(k);
        return __safeStorage.getItem(KV_PREFIX + k);
      },
      async set(k, v) {
        emitPreviewLog('sdk', 'info', 'kv.set', String(k) + ' = ' + String(v).slice(0, 60));
        if (hasBodockBridge && window.BodockSDK.kv) return window.BodockSDK.kv.set(k, v);
        if (hasDesktop && window.codockDesktop.kvSet) return window.codockDesktop.kvSet(k, v);
        __safeStorage.setItem(KV_PREFIX + k, String(v));
      },
      async remove(k) {
        emitPreviewLog('sdk', 'info', 'kv.remove', String(k));
        if (hasBodockBridge && window.BodockSDK.kv?.remove) return window.BodockSDK.kv.remove(k);
        if (hasDesktop && window.codockDesktop.kvRemove) return window.codockDesktop.kvRemove(k);
        __safeStorage.removeItem(KV_PREFIX + k);
      },
    },
    storage: {
      async get(k) {
        emitPreviewLog('sdk', 'info', 'storage.get', String(k));
        if (hasBodock && window.BodockSDK.storage?.get) return window.BodockSDK.storage.get(k);
        const raw = __safeStorage.getItem(STORAGE_PREFIX + k);
        if (raw === null) return null;
        try { return JSON.parse(raw); } catch { return raw; }
      },
      async set(k, v) {
        let serialized;
        try {
          serialized = JSON.stringify(v) ?? 'null';
        } catch {
          emitPreviewLog('sdk', 'warn', 'storage.set', String(k) + ' 직렬화 실패');
          return;
        }
        emitPreviewLog('sdk', 'info', 'storage.set', String(k) + ' = ' + String(serialized).slice(0, 60));
        if (hasBodock && window.BodockSDK.storage?.set) return window.BodockSDK.storage.set(k, v);
        __safeStorage.setItem(STORAGE_PREFIX + k, serialized);
      },
      async remove(k) {
        emitPreviewLog('sdk', 'info', 'storage.remove', String(k));
        if (hasBodock && window.BodockSDK.storage?.remove) return window.BodockSDK.storage.remove(k);
        __safeStorage.removeItem(STORAGE_PREFIX + k);
      },
      async clear() {
        emitPreviewLog('sdk', 'info', 'storage.clear', '호출');
        if (hasBodock && window.BodockSDK.storage?.clear) return window.BodockSDK.storage.clear();
        __safeStorage.clearByPrefix(STORAGE_PREFIX);
      },
    },
    theme: {
      async get() {
        emitPreviewLog('sdk', 'info', 'theme.get', '호출');
        if (hasBodock && window.BodockSDK.theme?.get) return window.BodockSDK.theme.get();
        return { mode: 'dark', accentColor: '#3B82F6', backgroundColor: '#0A0D14', surfaceColor: '#111827', cardColor: '#1E293B', textColor: '#F8FAFC', mutedTextColor: '#94A3B8', borderColor: '#334155' };
      },
    },
    ui: {
      getText: (id) => document.getElementById(id)?.textContent ?? '',
      setText: (id, t) => {
        const el = document.getElementById(id);
        if (!el) return;
        const statVal = el.querySelector?.('.cd-stat-val');
        if (statVal) statVal.textContent = String(t);
        else el.textContent = String(t);
      },
      getValue: (id) => {
        const el = document.getElementById(id);
        if (!el) return '';
        return el.type === 'checkbox' ? String(el.checked) : (el.value ?? '');
      },
      setValue: (id, v) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (el.type === 'checkbox') {
          // CDK-R88b-04 (Track 48): codock_set_value emits String(value), so setting a switch to
          // 'false' arrived here as the non-empty string 'false' and Boolean('false') === true
          // CHECKED every switch the block tried to uncheck. Treat only true/'true'/1/'1' as on.
          const raw = typeof v === 'string' ? v.trim().toLowerCase() : v;
          el.checked = raw === true || raw === 1 || raw === 'true' || raw === '1' || raw === 'on';
        } else el.value = String(v);
      },
      setVisible: (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; },
      setStyle: (id, prop, val) => {
        const el = document.getElementById(id);
        const p = String(prop ?? '').trim().toLowerCase();
        const v = String(val ?? '').trim();
        let vu = v;
        if (v.includes('/*')) {
          let out = '', ci = 0;
          while (ci < v.length) {
            const st = v.indexOf('/*', ci);
            if (st === -1) { out += v.slice(ci); break; }
            out += v.slice(ci, st);
            const en = v.indexOf('*/', st + 2);
            if (en === -1) break;
            ci = en + 2;
          }
          vu = out;
        }
        if (!el || !/^[a-z-]+$/.test(p) || p === 'behavior' || p === '-moz-binding' || !v || /[;{}\\\\\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069\\uD800-\\uDFFF]/.test(v) || /(?:url|image-set|-webkit-image-set|src|cross-fade|element|paint|expression|@import)\\s*\\(?/i.test(vu) || /(?:javascript|vbscript|data|blob|filesystem|electron|ftp|chrome)\\s*:/i.test(vu)) return;
        el.style.setProperty(p, v);
      },
      addClass: (id, cls) => {
        const el = document.getElementById(id);
        if (!el) return;
        for (const token of String(cls ?? '').trim().split(/\\s+/)) {
          if (token) el.classList.add(token);
        }
      },
      removeClass: (id, cls) => {
        const el = document.getElementById(id);
        if (!el) return;
        for (const token of String(cls ?? '').trim().split(/\\s+/)) {
          if (token) el.classList.remove(token);
        }
      },
      setProgress: (id, pct) => {
        const n = Math.max(0, Math.min(100, Number(pct) || 0));
        const fill = document.getElementById(id);
        if (fill) fill.style.width = n + '%';
        const lbl = document.getElementById(id + '_label');
        if (lbl) lbl.textContent = formatProgressPercent(n);
      },
      setBg: (id, color) => {
        const el = document.getElementById(id);
        const v = String(color ?? '').trim();
        let vu = v;
        if (v.includes('/*')) {
          let out = '', ci = 0;
          while (ci < v.length) {
            const st = v.indexOf('/*', ci);
            if (st === -1) { out += v.slice(ci); break; }
            out += v.slice(ci, st);
            const en = v.indexOf('*/', st + 2);
            if (en === -1) break;
            ci = en + 2;
          }
          vu = out;
        }
        if (!el || !v || /[;{}\\\\\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069\\uD800-\\uDFFF]/.test(v) || /(?:url|image-set|-webkit-image-set|src|cross-fade|element|paint|expression|@import)\\s*\\(?/i.test(vu) || /(?:javascript|vbscript|data|blob|filesystem|electron|ftp|chrome)\\s*:/i.test(vu)) return;
        el.style.background = v;
      },
      setImage: (id, url) => {
        const el = document.getElementById(id);
        if (!el || String(el.tagName || '').toUpperCase() !== 'IMG') return;
        const s = typeof url === 'string' ? url.trim() : '';
        if (!s || /[\\u0000-\\u001f\\u007f]/.test(s) || /^(?:javascript|vbscript|file|blob|filesystem|electron):/i.test(s)) return;
        if (/^data:/i.test(s)) {
          if (/^data:image\\/svg\\+xml/i.test(s)) {
            const ci = s.indexOf(',');
            const hdr = ci >= 0 ? s.slice(0, ci).toLowerCase() : '';
            if (!/^data:image\\/svg\\+xml(?:;charset=utf-8)?(?:;base64)?$/i.test(hdr)) return;
            const rawPayload = s.slice(ci + 1);
            let svgDecoded = '';
            try {
              if (hdr.endsWith(';base64')) { const cleanB64 = rawPayload.replace(/\\s+/g, ''); if (cleanB64.length === 0 || cleanB64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) return; const bin = atob(cleanB64); if (typeof TextDecoder !== 'undefined') { const bytes = new Uint8Array(bin.length); for (let bi = 0; bi < bin.length; bi += 1) bytes[bi] = bin.charCodeAt(bi); svgDecoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } else { svgDecoded = bin; } } else { if (/["')<>\\\\;]/.test(rawPayload)) return; svgDecoded = decodeURIComponent(rawPayload); }
            } catch {
              return;
            }
            const decodeEnt = (inp) => {
              let cur = inp;
              for (let p = 0; p < 3; p += 1) {
                const nxt = cur
                  .replace(/&#x([0-9a-f]+);?/gi, (_, h) => { const cp = parseInt(h, 16); return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '\\uFFFD'; })
                  .replace(/&#([0-9]+);?/g, (_, d) => { const cp = parseInt(d, 10); return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '\\uFFFD'; })
                  .replace(/&colon;/gi, ':').replace(/&tab;/gi, '\\t').replace(/&newline;/gi, '\\n')
                  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&amp;/gi, '&');
                if (nxt === cur) break;
                cur = nxt;
              }
              return cur;
            };
            const decodeCssSinglePass = (str) => str.replace(/\\\\(?:\\r?\\n|\\f|([0-9a-fA-F]{1,6})[ \\t\\r\\n\\f]?|([^\\r\\n\\f]))/g, (m, hex, lit) => { if (hex !== undefined) { const cp = parseInt(hex, 16); return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '\\uFFFD'; } return lit !== undefined ? lit : ''; });
            const hasUnsafeSvgTagHref = (src) => { const tagRe = /<\\s*(?:[a-z0-9_.-]+:)?([a-z][a-z0-9_.-]*)(?=[\\s/>]|$)/gi; const len = src.length; let m; while ((m = tagRe.exec(src)) !== null) { const tag = m[1].toLowerCase(); let j = tagRe.lastIndex; let q = 0; while (j < len) { const c = src.charCodeAt(j); if (q) { if (c === q) q = 0; } else if (c === 34 || c === 39) { q = c; } else if (c === 62) { break; } j += 1; } const attrs = src.slice(tagRe.lastIndex, j); tagRe.lastIndex = j < len ? j + 1 : len; const hrefRe = /(?:^|[\\s/])(?:[a-z0-9_.-]+:)?href\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']*))/gi; let hm; while ((hm = hrefRe.exec(attrs)) !== null) { const rawVal = (hm[1] ?? hm[2] ?? hm[3] ?? '').replace(/[\\u0000-\\u0020\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069\\uD800-\\uDFFF]+/g, ''); if (tag === 'image') { if (!/^(?:#|data:image\\/(?:png|jpe?g|webp|gif)(?:;base64)?,)/i.test(rawVal)) return true; } else if (/^(?:https?:|[\\\\/]{2}|ftp:|file:|blob:|filesystem:|electron:|chrome:|javascript:|vbscript:|data:(?!image\\/(?:png|jpe?g|webp|gif)(?:;base64)?,))/i.test(rawVal)) { return true; } } } return false; };
            const cleanedSvg = svgDecoded.replace(/\\u0000+/g, '');
            const entSvg = decodeEnt(cleanedSvg).replace(/\\u0000+/g, '');
            const cssEscSvg = decodeCssSinglePass(entSvg).replace(/\\u0000+/g, '');
            const cssSvg = entSvg.replace(/^[\\s\\S]*$/, (all) => { if (!all.includes('/*')) return all; let out = '', ci = 0; while (ci < all.length) { const st = all.indexOf('/*', ci); if (st === -1) { out += all.slice(ci); break; } out += all.slice(ci, st); const en = all.indexOf('*/', st + 2); if (en === -1) break; ci = en + 2; } return out; });
            const cssNoComSvg = decodeCssSinglePass(cssSvg).replace(/\\u0000+/g, '');
            const svgDangerRe = /<\\s*(?:[a-z0-9_.-]+:)?(?:script|foreignobject|iframe|object|embed|meta|link|base|animate|animatetransform|animatemotion|set|use|feimage|handler|listener)\\b|<!(?:doctype|entity)\\b|<\\?xml-stylesheet\\b|<!\\[cdata\\[|\\bon[a-z]+\\s*=|\\b(?:javascript|vbscript)\\s*:|\\bdata\\s*:(?!image\\/(?:png|jpe?g|webp|gif)(?:;base64)?,)|@import\\b|url\\s*\\(\\s*(?!(?:#[^)'"\\s]+|'#[^)'"]+'|"#[^)"]+")\\s*\\))|(?:^|[^a-z0-9-])(?:-[a-z]{1,16}-)?image-set\\s*\\(/i;
            for (const sv of [cleanedSvg, entSvg, cssEscSvg, cssNoComSvg]) {
              if (svgDangerRe.test(sv) || hasUnsafeSvgTagHref(sv)) return;
              const compact = sv.replace(/[\\u0000-\\u0020]+/g, '');
              if (/(?:^|[^a-z0-9_])(?:javascript|vbscript):|(?:^|[^a-z0-9_])data:(?!image\\/(?:png|jpe?g|webp|gif)(?:;base64)?,)/i.test(compact)) return;
            }
          } else {
            if (!/^data:image\\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\\.microsoft\\.icon)(?:;[a-z0-9._-]+=[a-z0-9._-]+)*(?:;base64)?,/i.test(s)) return;
            const ci2 = s.indexOf(',');
            const hdr2 = ci2 >= 0 ? s.slice(0, ci2).toLowerCase() : '';
            const pay2 = ci2 >= 0 ? s.slice(ci2 + 1) : '';
            if (hdr2.endsWith(';base64')) {
              const b64 = pay2.replace(/\\s+/g, '');
              if (b64.length === 0 || b64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return;
            } else if (/["')<>\\\\;]/.test(pay2)) {
              return;
            }
          }
        }
        if (/[\\u0080-\\u009f\\u202a-\\u202e\\u2066-\\u2069\\uD800-\\uDFFF]/.test(s) || /^(?:[\\\\/]{2}|(?:ftp|chrome|chrome-extension|moz-extension|ms-appx|view-source|resource|about):)/i.test(s)) return;
        el.src = s;
      },
      onClick: (id, fn) => {
        const el = document.getElementById(id);
        if (!el) return () => {};
        const listener = () => {
          if (__codockPaused) return;
          emitPreviewLog('sdk', 'info', 'ui.onClick', String(id) + ' 클릭');
          return fn();
        };
        el.addEventListener('click', listener);
        return () => el.removeEventListener('click', listener);
      },
      onChange: (id, fn) => {
        const el = document.getElementById(id);
        if (!el) return () => {};
        const readVal = () => (el.type === 'checkbox' ? String(el.checked) : (el.value ?? ''));
        const listener = () => { if (!__codockPaused) fn(readVal()); };
        el.addEventListener('input', listener);
        el.addEventListener('change', listener);
        return () => {
          el.removeEventListener('input', listener);
          el.removeEventListener('change', listener);
        };
      },
    },
    os: {
      async clipboardSet(text) {
        if (hasBodock) {
          warnUnsupportedInBodock('os.clipboardSet');
          return;
        }
        try {
          if (navigator.clipboard) await navigator.clipboard.writeText(String(text));
        } catch {
          codock.toast('클립보드 복사가 차단되었거나 지원되지 않습니다.', 'warn');
        }
      },
      async clipboardGet() {
        if (hasBodock) {
          warnUnsupportedInBodock('os.clipboardGet');
          return '';
        }
        try {
          if (navigator.clipboard) return await navigator.clipboard.readText();
        } catch {
          codock.toast('클립보드 읽기가 차단되었거나 지원되지 않습니다.', 'warn');
        }
        return '';
      },
      openUrl(url) {
        if (hasBodock) {
          warnUnsupportedInBodock('os.openUrl');
          return;
        }
        try {
          const parsed = new URL(String(url));
          const allowed = ['https:', 'http:', 'mailto:', 'bodock:', 'boardest:'];
          if (!allowed.includes(parsed.protocol)) {
            codock.toast('허용되지 않은 URL 형식입니다: ' + parsed.protocol, 'warn');
            return;
          }
          if (parsed.protocol === 'bodock:' || parsed.protocol === 'boardest:') {
            codock.os.openDeepLink(parsed.toString());
            return;
          }
          const opened = window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
          if (!opened) {
            codock.toast('팝업이 차단되었습니다. 브라우저 팝업 허용을 확인해 주세요.', 'warn');
          }
        } catch {
          codock.toast('유효하지 않은 URL입니다.', 'warn');
        }
      },
      openDeepLink(url, fallbackUrl) {
        try {
          const parsed = new URL(String(url));
          if (parsed.protocol !== 'bodock:' && parsed.protocol !== 'boardest:') {
            codock.toast('지원되지 않는 딥링크 스킴입니다: ' + parsed.protocol, 'warn');
            return;
          }
          if (IS_PREVIEW) {
            emitPreviewLog('system', 'info', 'deeplink', '딥링크 호출 시뮬레이션: ' + parsed.toString());
            codock.toast('미리보기에서는 딥링크(' + parsed.protocol + ')를 시뮬레이션합니다.', 'info');
            return;
          }
          const opened = window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
          if (!opened && fallbackUrl) {
            const fb = new URL(String(fallbackUrl));
            if (fb.protocol === 'https:' || fb.protocol === 'http:') {
              window.open(fb.toString(), '_blank', 'noopener,noreferrer');
            }
          } else if (!opened) {
            codock.toast('Bo-dock 앱이 설치되지 않았거나 팝업이 차단되었습니다.', 'warn');
          }
        } catch {
          codock.toast('유효하지 않은 딥링크입니다.', 'warn');
        }
      },
    },
    net: {
      async fetchText(url, init) {
        const res = await fetch(String(url), init);
        return await res.text();
      },
      async fetchJson(url, init) {
        const res = await fetch(String(url), init);
        return await res.json();
      },
      jsonPick(objOrStr, key) {
        try {
          const o = typeof objOrStr === 'string' ? JSON.parse(objOrStr) : objOrStr;
          return o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key) && o[key] !== undefined ? String(o[key]) : '';
        } catch { return ''; }
      },
    },
    node: {
      async readFile(filePath) {
        if (hasDesktop && window.codockDesktop.nodeReadFile) return window.codockDesktop.nodeReadFile(String(filePath));
        throw new Error('codock.node.readFile은 Electron 데스크톱 앱에서만 사용할 수 있습니다.');
      },
      async writeFile(filePath, content) {
        if (hasDesktop && window.codockDesktop.nodeWriteFile) return window.codockDesktop.nodeWriteFile(String(filePath), String(content));
        throw new Error('codock.node.writeFile은 Electron 데스크톱 앱에서만 사용할 수 있습니다.');
      },
      async exec(command) {
        if (hasDesktop && window.codockDesktop.nodeExec) return window.codockDesktop.nodeExec(String(command));
        throw new Error('codock.node.exec는 Electron 데스크톱 앱에서만 사용할 수 있습니다.');
      },
      platform() {
        if (hasDesktop && window.codockDesktop.platform) return window.codockDesktop.platform;
        return typeof navigator !== 'undefined' ? navigator.platform : 'web';
      },
    },
    module: {
      open(moduleId) {
        if (warnBodockOnly('module.open')) return;
        warnUnsupportedInBodock('module.open(' + String(moduleId) + ')');
      },
    },
    event: {
      emit(topic, payload) {
        if (warnBodockOnly('event.emit')) return;
        if (hasBodock) {
          warnUnsupportedInBodock('event.emit');
          return;
        }
        window.dispatchEvent(new CustomEvent('bodock:' + topic, { detail: payload }));
      },
      on(topic, fn) {
        if (warnBodockOnly('event.on')) return () => {};
        if (hasBodock) {
          warnUnsupportedInBodock('event.on');
          return () => {};
        }
        const listener = (e) => fn(e.detail);
        window.addEventListener('bodock:' + topic, listener);
        return () => window.removeEventListener('bodock:' + topic, listener);
      },
    },
    school: {
      async getProfile() {
        emitPreviewLog('sdk', 'info', 'school.getProfile', '호출 (' + PREVIEW_SCENARIO + ')');
        if (warnBodockOnly('school.getProfile')) return { schoolId: 'standalone', schoolName: '(Bo-dock 전용)', grade: 0, classNo: 0, mode: 'standalone' };
        if (hasBodock && window.BodockSDK.school?.getProfile) return window.BodockSDK.school.getProfile();
        if (IS_PREVIEW && PREVIEW_SCENARIO === 'no-school-profile') return null;
        return { schoolId: 'mock-school-01', schoolName: '보독샘플고등학교', grade: 2, classNo: 3, mode: 'classroom', role: 'teacher', schoolKind: '고등학교' };
      },
    },
    neis: {
      getMeal: getMealImpl,
      async getTodayMeals() {
        emitPreviewLog('sdk', 'info', 'neis.getTodayMeals', '호출 (' + PREVIEW_SCENARIO + ')');
        if (warnBodockOnly('neis.getTodayMeals')) return ['(Bo-dock 전용 기능)'];
        if (hasBodock && window.BodockSDK.neis?.getMeal) {
          return (await window.BodockSDK.neis.getMeal({ offsetDays: 0 })).dishes;
        }
        return (await getMealImpl({ offsetDays: 0 })).dishes;
      },
      async getMonthMeals(options) {
        emitPreviewLog('sdk', 'info', 'neis.getMonthMeals', '호출 (' + PREVIEW_SCENARIO + ')');
        if (hasBodock && window.BodockSDK.neis?.getMonthMeals) return window.BodockSDK.neis.getMonthMeals(options);
        const now = new Date();
        const today = await getMealImpl({ offsetDays: 0 });
        return { year: options?.year ?? now.getFullYear(), month: options?.month ?? now.getMonth() + 1, schoolName: today.schoolName, days: [today], origin: 'mock', updatedAt: Date.now() };
      },
      async getSchedule(options) {
        emitPreviewLog('sdk', 'info', 'neis.getSchedule', '호출 (' + PREVIEW_SCENARIO + ')');
        if (warnBodockOnly('neis.getSchedule')) return { year: new Date().getFullYear(), month: new Date().getMonth() + 1, schoolName: '(Bo-dock 전용)', events: [], origin: 'fallback' };
        if (hasBodock && window.BodockSDK.neis?.getSchedule) return window.BodockSDK.neis.getSchedule(options);
        const now = new Date();
        return {
          year: options?.year ?? now.getFullYear(),
          month: options?.month ?? now.getMonth() + 1,
          schoolName: IS_PREVIEW && PREVIEW_SCENARIO === 'no-school-profile' ? '' : '보독샘플고등학교',
          events: IS_PREVIEW && PREVIEW_SCENARIO === 'no-school-profile' ? [] : [
            { ymd: formatYmd(0), title: '학급 자치회 (Mock)', isHoliday: false },
            { ymd: formatYmd(3), title: '수행평가 마감 (Mock)', isHoliday: false },
          ],
          origin: 'mock',
          updatedAt: Date.now(),
        };
      },
      async getTimetable() {
        emitPreviewLog('sdk', 'info', 'neis.getTimetable', '호출 (' + PREVIEW_SCENARIO + ')');
        if (warnBodockOnly('neis.getTimetable')) return ['(Bo-dock 전용 기능)'];
        if (hasBodock && window.BodockSDK.timetable?.getToday) {
          return (await window.BodockSDK.timetable.getToday()).periods.map((p) => p.subject);
        }
        return (await getTodayTimetableImpl()).periods.map((p) => p.subject);
      },
    },
    timetable: {
      getToday: getTodayTimetableImpl,
      async getWeek(options) {
        if (hasBodock && window.BodockSDK.timetable?.getWeek) return window.BodockSDK.timetable.getWeek(options);
        const today = await getTodayTimetableImpl(options);
        return { ...today, offset: options?.offset ?? 0, days: [today.periods, today.periods, today.periods, today.periods, today.periods] };
      },
    },
    widget: {
      id: (hasBodock && window.BodockSDK.widget?.id) || (IS_PREVIEW ? 'preview' : 'default'),
      isWidgetMode: Boolean(hasBodock && window.BodockSDK.widget?.isWidgetMode),
      getSize() {
        if (hasBodock && window.BodockSDK.widget?.getSize) return window.BodockSDK.widget.getSize();
        return { spanX: 2, spanY: 2, sizeClass: 'medium' };
      },
      onResize(fn) {
        if (hasBodock && window.BodockSDK.widget?.onResize) return window.BodockSDK.widget.onResize(fn);
        return () => undefined;
      },
      async openApp(params) {
        if (warnBodockOnly('widget.openApp')) return;
        if (hasBodock && window.BodockSDK.widget?.openApp) return window.BodockSDK.widget.openApp(params);
        codock.toast('위젯 -> 메인 앱 열기' + (params ? ': ' + JSON.stringify(params) : ''), 'info');
      },
      async requestRefresh() {
        if (warnBodockOnly('widget.requestRefresh')) return;
        if (hasBodock && window.BodockSDK.widget?.requestRefresh) return window.BodockSDK.widget.requestRefresh();
        codock.toast('위젯 새로고침 요청됨', 'info');
      },
    },
    cloud: {
      async get(key) {
        emitPreviewLog('sdk', 'info', 'cloud.get', String(key));
        if (hasBodock && typeof window.bodockCall === 'function') {
          const raw = await window.bodockCall('ipc.call', JSON.stringify({ channel: 'cloud-core.get', payload: { key } }));
          return parseHostIpcResponse(raw, '클라우드 저장소');
        }
        const raw = __safeStorage.getItem(KV_PREFIX + 'cloud_' + key);
        if (raw === null) return null;
        try { return JSON.parse(raw); } catch { return raw; }
      },
      async set(key, value) {
        emitPreviewLog('sdk', 'info', 'cloud.set', String(key));
        if (hasBodock && typeof window.bodockCall === 'function') {
          const raw = await window.bodockCall('ipc.call', JSON.stringify({ channel: 'cloud-core.set', payload: { key, value } }));
          parseHostIpcResponse(raw, '클라우드 저장소');
          return;
        }
        let serialized;
        try {
          serialized = JSON.stringify(value) ?? 'null';
        } catch {
          emitPreviewLog('sdk', 'warn', 'cloud.set', String(key) + ' 직렬화 실패');
          return;
        }
        __safeStorage.setItem(KV_PREFIX + 'cloud_' + key, serialized);
      },
      async remove(key) {
        emitPreviewLog('sdk', 'info', 'cloud.remove', String(key));
        if (hasBodock && typeof window.bodockCall === 'function') {
          const raw = await window.bodockCall('ipc.call', JSON.stringify({ channel: 'cloud-core.remove', payload: { key } }));
          parseHostIpcResponse(raw, '클라우드 저장소');
          return;
        }
        __safeStorage.removeItem(KV_PREFIX + 'cloud_' + key);
      },
    },
    tbp: {
      async call(action, payload) {
        const cleanAction = String(action ?? '').trim();
        if (!cleanAction || !/^[a-zA-Z0-9_-]+$/.test(cleanAction) || /^(?:__proto__|constructor|prototype|tostring|valueof|hasownproperty)$/i.test(cleanAction)) {
          throw new Error('Invalid tbp action: ' + String(action));
        }
        emitPreviewLog('sdk', 'info', 'tbp.call', cleanAction);
        if (hasBodock && typeof window.bodockCall === 'function') {
          const raw = await window.bodockCall('ipc.call', JSON.stringify({ channel: 'sys-tbp.' + cleanAction, payload: payload || {} }));
          return parseHostIpcResponse(raw, 'TBP (' + cleanAction + ')');
        }
        showUnsupportedPopupImpl('TBP (' + cleanAction + ')');
        return null;
      },
    },
    sysApi: {
      async call(sysModId, action, payload) {
        const cleanModId = String(sysModId ?? '').trim().toLowerCase();
        if (!cleanModId || cleanModId.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(cleanModId) || /^(?:constructor|prototype|tostring|valueof|hasownproperty)$/.test(cleanModId)) {
          throw new Error('Invalid sysModId: ' + String(sysModId));
        }
        const cleanAction = String(action ?? '').trim();
        if (!cleanAction || !/^[a-zA-Z0-9_-]+$/.test(cleanAction) || /^(?:__proto__|constructor|prototype|tostring|valueof|hasownproperty)$/i.test(cleanAction)) {
          throw new Error('Invalid sysApi action: ' + String(action));
        }
        const channel = cleanModId + '.' + cleanAction;
        emitPreviewLog('sdk', 'info', 'sysApi.call', channel);
        if (hasBodock && typeof window.bodockCall === 'function') {
          const raw = await window.bodockCall('ipc.call', JSON.stringify({ channel, payload: payload || {} }));
          return parseHostIpcResponse(raw, 'sysApi (' + channel + ')');
        }
        showUnsupportedPopupImpl('sysApi (' + channel + ')');
        return null;
      },
    },
  };
})();

window.addEventListener('DOMContentLoaded', async () => {
  try {
${runnableJs
  .split('\n')
  .map((l) => '    ' + l)
  .join('\n')}
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    console.error('[Codock App Error]', err);
    if (typeof window !== 'undefined' && ${JSON.stringify(isPreview)}) {
      try {
        window.parent?.postMessage({
          type: 'codock-preview-log',
          kind: 'error',
          level: 'error',
          source: 'runtime',
          msg: errMsg,
          timestamp: Date.now(),
        }, '*');
      } catch {}
    }
    codock.toast('실행 오류: ' + errMsg, 'error');
  }
});
`;
}

export function assembleWebBundleFiles(
  input: TranspileInput,
  runnableJs: string
): {
  html: string;
  css: string;
  js: string;
} {
  const bodyHtml = buildMultiScreenBodyHtml(input.uiJson, input.screens, input.initialScreenId);
  const navRuntimeJs =
    input.screens && input.screens.length > 0
      ? `\n${buildScreenNavigationRuntimeScript(input.screens.map((s) => s.id), input.initialScreenId)}`
      : '';
  const js = buildRuntimeScript(input, runnableJs, { isPreview: false }) + navRuntimeJs;
  const titlebarHtml = buildWebTitlebarHtml(input.name);
  const titlebarScript = escapeInlineScript(buildWebTitlebarScript({ isPreview: false }));

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.name)}</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
${titlebarHtml}
${bodyHtml}
  <script src="./app.js"></script>
  <script data-codock-titlebar="1">
${titlebarScript}
  </script>
</body>
</html>
`;

  return { html, css: CODOCK_BASE_CSS, js };
}

export function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

export function escapeInlineScript(js: string): string {
  return js
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<script/gi, '<\\script')
    .replace(/<!--/g, '<\\!--')
    .replace(/-->/g, '--\\>')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(
      /[\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u202f\ufeff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
}

export function inlineHtmlAssets(
  html: string,
  opts: {
    css?: string;
    js?: string;
    assets?: CodockAsset[];
    injectCssIfMissing?: boolean;
    injectJsIfMissing?: boolean;
  }
): string {
  let cssMatched = false;
  let out = html.replace(
    /<link\b[^<>]*\bhref\s*=\s*["'](?:\.\/)?(?:styles|widget)\.css["'][^<>]*\/?>/gi,
    () => {
      cssMatched = true;
      return opts.css ? `<style>\n${escapeInlineStyle(opts.css)}\n</style>` : '';
    }
  );

  if (!cssMatched && opts.injectCssIfMissing && opts.css?.trim()) {
    const styleTag = `<style>\n${escapeInlineStyle(opts.css)}\n</style>`;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, (m) => `${styleTag}\n${m}`);
    } else if (/<head[^>]*>/i.test(out)) {
      out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${styleTag}`);
    } else {
      out = `${styleTag}\n${out}`;
    }
  }

  // Inline asset data URIs into HTML & CSS BEFORE injecting <script>, so JS string literals
  // like `'url(logo.png)'` or `src="logo.png"` are never corrupted into SyntaxErrors (CDK-R44-07).
  if (opts.assets && opts.assets.length > 0) {
    out = inlineAssetDataUris(out, opts.assets);
  }

  let jsMatched = false;
  out = out.replace(
    /<script\b[^<>]*\bsrc\s*=\s*["'](?:\.\/)?app\.js["'][^<>]*>\s*<\/script>/gi,
    () => {
      jsMatched = true;
      return opts.js ? `<script>\n${escapeInlineScript(opts.js)}\n</script>` : '';
    }
  );

  if (!jsMatched && opts.injectJsIfMissing && opts.js?.trim()) {
    const scriptTag = `<script>\n${escapeInlineScript(opts.js)}\n</script>`;
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, (m) => `${scriptTag}\n${m}`);
    } else if (/<\/html>/i.test(out)) {
      out = out.replace(/<\/html>/i, (m) => `${scriptTag}\n${m}`);
    } else {
      out = `${out}\n${scriptTag}`;
    }
  }

  return out;
}

export function buildWebBdmIndexHtml(opts: {
  name: string;
  bundleHtml: string;
  finalCss: string;
  js: string;
  customHtml?: string;
  customCss?: string;
  assets?: CodockAsset[];
}): string {
  const trimmedCustomHtml = opts.customHtml?.trim();
  if (!trimmedCustomHtml) {
    return inlineHtmlAssets(opts.bundleHtml, {
      css: opts.finalCss,
      js: opts.js,
      assets: opts.assets,
      injectCssIfMissing: true,
      injectJsIfMissing: true,
    });
  }

  const isFullDocument = /^<!doctype\s+html|^<html[\s>]/i.test(trimmedCustomHtml);
  if (isFullDocument) {
    const inlined = inlineHtmlAssets(trimmedCustomHtml, {
      css: opts.finalCss,
      js: opts.js,
      assets: opts.assets,
      injectCssIfMissing: Boolean(opts.customCss?.trim()),
      injectJsIfMissing: false,
    });
    return injectWebTitlebar(inlined, opts.name, { isPreview: false });
  }

  const wrappedHtml = `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtml(opts.name)}</title><link rel="stylesheet" href="./styles.css" /></head><body>${trimmedCustomHtml}<script src="./app.js"></script></body></html>`;
  const inlined = inlineHtmlAssets(wrappedHtml, {
    css: opts.finalCss,
    js: opts.js,
    assets: opts.assets,
    injectCssIfMissing: true,
    injectJsIfMissing: true,
  });
  return injectWebTitlebar(inlined, opts.name, { isPreview: false });
}

function buildWebWidgetBridgeScript(moduleId: string): string {
  const safeModuleId = JSON.stringify(moduleId);
  return `
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const MODULE_ID = (typeof window.__BODOCK_MODULE_ID__ === 'string' && window.__BODOCK_MODULE_ID__) || ${safeModuleId};
  const STORAGE_PREFIX = 'codock_storage_' + MODULE_ID + '_';
  const KV_PREFIX = 'codock_kv_' + MODULE_ID + '_';
  const LEGACY_LOADING_TEXT = '위젯 데이터를 불러오는 중...';
  const EMPTY_STATE_TEXT = '저장된 상태가 없습니다. 앱을 열어 시작해 보세요.';
  const COMMON_STATE_KEYS = ['latest_notice', 'count', 'status', 'summary', 'state'];
  let initialStatusText = null;
  let lastAppliedStatusText = null;

  function formatValue(val) {
    if (val === null || val === undefined) return '';
    if (Array.isArray(val)) return val.length + '개 항목';
    if (typeof val === 'object') {
      try {
        const s = JSON.stringify(val);
        return s.length > 48 ? s.slice(0, 48) + '…' : s;
      } catch {
        return String(val);
      }
    }
    const str = String(val).trim();
    return str.length > 60 ? str.slice(0, 60) + '…' : str;
  }

  function parseStoredRaw(raw) {
    if (raw === null || raw === undefined) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }

  async function readStoredStateEntries() {
    const entries = [];
    try {
      const ls = window.localStorage;
      if (ls && typeof ls.length === 'number' && typeof ls.key === 'function') {
        for (let i = 0; i < ls.length; i++) {
          const fullKey = ls.key(i);
          if (!fullKey) continue;
          let shortKey = '';
          if (fullKey.startsWith(STORAGE_PREFIX)) {
            shortKey = fullKey.slice(STORAGE_PREFIX.length);
          } else if (fullKey.startsWith(KV_PREFIX)) {
            shortKey = fullKey.slice(KV_PREFIX.length);
          } else {
            continue;
          }
          const raw = ls.getItem(fullKey);
          const parsed = parseStoredRaw(raw);
          const formatted = formatValue(parsed);
          if (formatted) entries.push({ key: shortKey, value: formatted });
        }
      }
    } catch {
      // Sandboxed iframe may block localStorage; fall back to codock.storage below
    }

    if (entries.length === 0 && typeof codock !== 'undefined' && codock && codock.storage && typeof codock.storage.get === 'function') {
      for (const k of COMMON_STATE_KEYS) {
        try {
          const v = await codock.storage.get(k);
          const formatted = formatValue(v);
          if (formatted) entries.push({ key: k, value: formatted });
        } catch {
          // ignore individual key read errors
        }
      }
    }
    return entries;
  }

  function formatEntriesSummary(entries) {
    if (!entries || entries.length === 0) return EMPTY_STATE_TEXT;
    if (entries.length === 1) {
      return entries[0].key === 'count' ? '현재 값: ' + entries[0].value : entries[0].value;
    }
    return entries
      .slice(0, 3)
      .map((e) => e.key + ': ' + e.value)
      .join(' · ');
  }

  async function refreshWidgetStatus() {
    const statusEl = document.getElementById('widget_status');
    if (!statusEl) return;
    const currentText = (statusEl.textContent || '').trim();
    if (initialStatusText === null) {
      initialStatusText = currentText;
    }
    const isManagedText =
      !currentText ||
      currentText === initialStatusText ||
      currentText === LEGACY_LOADING_TEXT ||
      currentText === EMPTY_STATE_TEXT ||
      currentText === lastAppliedStatusText;
    if (!isManagedText) return;

    const entries = await readStoredStateEntries();
    const nextText = formatEntriesSummary(entries);
    statusEl.textContent = nextText;
    lastAppliedStatusText = nextText;
  }

  function openAppFromWidget() {
    try {
      if (window.BodockSDK && window.BodockSDK.widget && typeof window.BodockSDK.widget.openApp === 'function') {
        return window.BodockSDK.widget.openApp({ moduleId: MODULE_ID });
      }
      if (window.parent && window.parent !== window && typeof window.parent.postMessage === 'function') {
        window.parent.postMessage(
          {
            type: 'bodock:widget:open-app',
            action: 'openApp',
            moduleId: MODULE_ID,
          },
          '*'
        );
        return;
      }
      if (typeof codock !== 'undefined' && codock && codock.widget && typeof codock.widget.openApp === 'function') {
        return codock.widget.openApp({ moduleId: MODULE_ID });
      }
      if (typeof window.location !== 'undefined' && typeof window.location.assign === 'function') {
        window.location.assign('index.html');
      }
    } catch (err) {
      console.warn('[Codock Widget] openApp failed:', err);
    }
  }

  function wireWidgetOpenButton() {
    const openBtn = document.getElementById('widget_open_btn');
    if (!openBtn || openBtn.dataset.codockWidgetOpenWired === '1') return;
    openBtn.dataset.codockWidgetOpenWired = '1';
    openBtn.addEventListener('click', () => {
      void openAppFromWidget();
    });
  }

  function initWidgetBridge() {
    wireWidgetOpenButton();
    window.setTimeout(() => {
      void refreshWidgetStatus();
    }, 0);
    window.addEventListener('storage', (ev) => {
      const key = ev && typeof ev.key === 'string' ? ev.key : null;
      if (key === null || key.startsWith(STORAGE_PREFIX) || key.startsWith(KV_PREFIX)) {
        void refreshWidgetStatus();
      }
    });
    const refreshTimer = window.setInterval(() => {
      void refreshWidgetStatus();
    }, 5000);
    window.addEventListener('beforeunload', () => {
      window.clearInterval(refreshTimer);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWidgetBridge);
  } else {
    initWidgetBridge();
  }
})();
`;
}

export function buildWebBdmWidgetHtml(opts: {
  moduleId: string;
  widgetBundleHtml: string;
  widgetCss: string;
  mainJs: string;
  assets?: CodockAsset[];
}): string {
  // CDK-R68-03 (R68-CAND-04): parity with escapeInlineScript/escapeJsStringLiteral for Bidi, zero-width, C1, and -->
  const widgetModeScript = `<script>window.__BODOCK_WIDGET_MODE__=true;window.__BODOCK_MODULE_ID__=${JSON.stringify(
    opts.moduleId
  )
    .replace(/</g, '\\u003c')
    .replace(/-->/g, '--\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(
      /[\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u202f\ufeff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    )};</script>`;
  const withMode = /<head[^>]*>/i.test(opts.widgetBundleHtml)
    ? opts.widgetBundleHtml.replace(/<head[^>]*>/i, (m) => `${m}${widgetModeScript}`)
    : `${widgetModeScript}${opts.widgetBundleHtml}`;

  const inlined = inlineHtmlAssets(withMode, {
    css: opts.widgetCss,
    js: opts.mainJs,
    assets: opts.assets,
    injectCssIfMissing: true,
    injectJsIfMissing: true,
  });

  const bridgeTag = `<script data-codock-widget-bridge="1">\n${escapeInlineScript(
    buildWebWidgetBridgeScript(opts.moduleId)
  )}\n</script>`;
  if (/<\/body>/i.test(inlined)) {
    return inlined.replace(/<\/body>/i, (m) => `${bridgeTag}\n${m}`);
  }
  return `${inlined}\n${bridgeTag}`;
}

export function assembleLivePreviewHtml(input: TranspileInput, runnableJs: string): string {
  const bodyHtml = buildMultiScreenBodyHtml(input.uiJson, input.screens, input.initialScreenId);
  const navRuntimeJs =
    input.screens && input.screens.length > 0
      ? `\n${buildScreenNavigationRuntimeScript(input.screens.map((s) => s.id), input.initialScreenId)}`
      : '';
  const safeInlineJs = escapeInlineScript(buildRuntimeScript(input, runnableJs, { isPreview: true }) + navRuntimeJs);
  const titlebarHtml = buildWebTitlebarHtml(input.name);
  const titlebarScript = escapeInlineScript(buildWebTitlebarScript({ isPreview: true }));
  const toastCss =
    '    #__codock_toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: #1E293B; border: 1px solid #22D3EE; color: #fff; padding: 9px 18px; border-radius: 999px; font-size: 13px; font-weight: 600; opacity: 0; transition: opacity 0.2s; pointer-events: none; z-index: 9999; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); }';
  const trimmedCustomCss = input.customCss?.trim();
  const trimmedCustomHtml = input.customHtml?.trim();
  const customStyleTag = trimmedCustomCss
    ? `  <style data-codock-custom-css>\n${escapeInlineStyle(trimmedCustomCss)}\n  </style>`
    : '';

  let html: string;

  if (trimmedCustomHtml && /^<!doctype\s+html|^<html[\s>]/i.test(trimmedCustomHtml)) {
    html = trimmedCustomHtml;
    const headStyles = [
      `<style data-codock-preview-base>\n${escapeInlineStyle(CODOCK_BASE_CSS)}\n${toastCss}\n  </style>`,
      customStyleTag,
    ]
      .filter(Boolean)
      .join('\n');
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, (m) => `${headStyles}\n${m}`);
    } else if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${headStyles}`);
    } else {
      html = `${headStyles}\n${html}`;
    }

    const runtimeBlock = `<div id="__codock_toast"></div>\n<script>\n${safeInlineJs}\n</script>`;
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, (m) => `${runtimeBlock}\n${m}`);
    } else if (/<\/html>/i.test(html)) {
      html = html.replace(/<\/html>/i, (m) => `${runtimeBlock}\n${m}`);
    } else {
      html = `${html}\n${runtimeBlock}`;
    }
    html = injectWebTitlebar(html, input.name, { isPreview: true, includeStyleTag: false });
  } else {
    html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.name)}</title>
  <style>
${escapeInlineStyle(CODOCK_BASE_CSS)}
${escapeInlineStyle(toastCss)}
  </style>${customStyleTag ? `\n${customStyleTag}` : ''}
</head>
<body>
${titlebarHtml}
${trimmedCustomHtml || bodyHtml}
<div id="__codock_toast"></div>
<script>
${safeInlineJs}
</script>
<script data-codock-titlebar="1">
${titlebarScript}
</script>
</body>
</html>`;
  }

  return input.assets && input.assets.length > 0 ? inlineAssetDataUris(html, input.assets) : html;
}

const DEFAULT_DART_IMAGE_URL = 'https://placehold.co/600x260/111827/22D3EE?text=Codock+Image';

function hexToDartColor(hex: unknown, fallback = '0xFF0A0D14'): string {
  if (typeof hex !== 'string') return fallback;
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = clean[0] + clean[0];
    const g = clean[1] + clean[1];
    const b = clean[2] + clean[2];
    return `0xFF${(r + g + b).toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{4}$/.test(clean)) {
    const r = clean[0] + clean[0];
    const g = clean[1] + clean[1];
    const b = clean[2] + clean[2];
    const a = clean[3] + clean[3];
    return `0x${(a + r + g + b).toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `0xFF${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return `0x${clean.toUpperCase()}`;
  return fallback;
}

function safeDartImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_DART_IMAGE_URL;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(trimmed)) return DEFAULT_DART_IMAGE_URL;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_DART_IMAGE_URL;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return DEFAULT_DART_IMAGE_URL;
    }
    return parsed.toString();
  } catch {
    return DEFAULT_DART_IMAGE_URL;
  }
}

function safeDartDouble(raw: unknown, fallback: number, min = 0, max = 10000): string {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return Number.isInteger(fallback) ? `${fallback}.0` : String(fallback);
  }
  const n = Number(raw);
  const v = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  return Number.isInteger(v) ? `${v}.0` : String(v);
}

function safeDartInt(raw: unknown, fallback: number, min = 0, max = 100): number {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

function wrapVisibilityDart(compId: string, expr: string, pad: string): string {
  return `${pad}_isVisible('${compId}') ? ${expr} : const SizedBox.shrink()`;
}

export function renderNodeToDart(
  tree: CraftSerializedTree,
  nodeId: string,
  indent = 6,
  visited = new Set<string>(),
  depth = 0,
  budget: { count: number } = { count: 0 }
): string {
  const pad = ' '.repeat(indent);
  if (depth > MAX_IR_RENDER_DEPTH || budget.count >= MAX_IR_RENDER_NODES || visited.has(nodeId)) {
    return `${pad}const SizedBox.shrink()`;
  }
  if (!tree || typeof tree !== 'object' || !Object.prototype.hasOwnProperty.call(tree, nodeId)) {
    return `${pad}const SizedBox.shrink()`;
  }
  const node = tree[nodeId];
  if (!node || typeof node !== 'object') return `${pad}const SizedBox.shrink()`;
  budget.count += 1;
  visited.add(nodeId);
  let childrenDart = '';
  let childDartList: string[] = [];
  try {
    const childIds = Array.isArray(node.nodes) ? node.nodes : [];
    childDartList = childIds.map((cid) => renderNodeToDart(tree, cid, indent + 4, visited, depth + 1, budget));
    childrenDart = childDartList.join(',\n');
  } finally {
    visited.delete(nodeId);
  }
  const type = getTypeName(node);
  const p = node.props && typeof node.props === 'object' ? node.props : {};
  const compId = escapeDart(String(p.compId || nodeId));

  switch (type) {
    case 'PageContainer':
      return `${pad}Container(\n${pad}  color: const Color(${hexToDartColor(String(p.background || '#0A0D14'))}),\n${pad}  padding: const EdgeInsets.all(${safeDartDouble(p.padding, 24, 0, 500)}),\n${pad}  child: ListView(\n${pad}    children: [\n${childrenDart}\n${pad}    ],\n${pad}  ),\n${pad})`;
    case 'RowBox': {
      // CDK-R88b-01 (Track 48): a Row hands its children UNBOUNDED width, which crashes Flutter at
      // layout time for TextField (CodockInput/CodockTextarea), SwitchListTile (CodockSwitch) and
      // flex children such as CodockProgress — the Web export lays them out fine, so the same app
      // that works on the web showed a red error screen after Flutter export. Wrapping every row
      // child in Expanded bounds the width (Expanded is the flex wrapper flutter_eval 1.0.1
      // bridges; $Flexible has no constructor binding, so EVC compile rejects Flexible(...)).
      const rowChildren = childDartList
        .map((d) => `${' '.repeat(indent + 4)}Expanded(child: ${d.trim()}),`)
        .join('\n');
      return wrapVisibilityDart(
        compId,
        `Row(children: [\n${rowChildren}\n${pad}])`,
        pad
      );
    }
    case 'ColumnBox':
      return wrapVisibilityDart(
        compId,
        `Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [\n${childrenDart}\n${pad}])`,
        pad
      );
    case 'CardBox':
      return wrapVisibilityDart(
        compId,
        `Card(color: const Color(${hexToDartColor(String(p.background || '#111827'), '0xFF111827')}), margin: const EdgeInsets.symmetric(vertical: 6), child: Padding(padding: const EdgeInsets.all(${safeDartDouble(p.padding, 18, 0, 500)}), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [\n${p.title ? `${pad}  const Text('${escapeDart(String(p.title))}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF22D3EE))),\n${pad}  const SizedBox(height: 8),\n` : ''}${childrenDart}\n${pad}])))`,
        pad
      );
    case 'DividerBox':
      return wrapVisibilityDart(
        compId,
        `Container(height: 1.0, color: const Color(${hexToDartColor(String(p.color || '#1F2937'), '0xFF1F2937')}))`,
        pad
      );
    case 'SpacerBox':
      return wrapVisibilityDart(compId, `const SizedBox(height: ${safeDartDouble(p.height, 16, 0, 2000)})`, pad);
    case 'CodockText':
      return wrapVisibilityDart(
        compId,
        `Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '텍스트'))}', style: const TextStyle(fontSize: ${safeDartDouble(p.fontSize, 15, 1, 200)}, fontWeight: ${p.bold ? 'FontWeight.bold' : 'FontWeight.normal'}, color: Color(${hexToDartColor(String(p.color || '#F1F5F9'), '0xFFF1F5F9')})))`,
        pad
      );
    case 'CodockButton': {
      const bg = p.variant === 'danger' ? '0xFFEF4444' : p.variant === 'success' ? '0xFF10B981' : p.variant === 'secondary' ? '0xFF1E293B' : '0xFF3B82F6';
      return wrapVisibilityDart(
        compId,
        `ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: Colors.white), onPressed: () => _handleAction('${compId}'), child: Text(_stateText['${compId}'] ?? '${escapeDart(String(p.label ?? '버튼'))}'))`,
        pad
      );
    }
    case 'CodockInput':
      return wrapVisibilityDart(
        compId,
        `TextField(controller: _textControllerFor('${compId}'), style: const TextStyle(color: Colors.white), onChanged: (v) => _handleChange('${compId}', v))`,
        pad
      );
    case 'CodockTextarea':
      return wrapVisibilityDart(
        compId,
        `TextField(controller: _textControllerFor('${compId}'), maxLines: ${safeDartInt(p.rows, 3, 1, 50)}, style: const TextStyle(color: Colors.white), onChanged: (v) => _handleChange('${compId}', v))`,
        pad
      );
    case 'CodockSwitch':
      return wrapVisibilityDart(
        compId,
        `SwitchListTile(title: const Text('${escapeDart(String(p.label ?? '옵션 켜기'))}', style: TextStyle(color: Colors.white)), value: _switchValues['${compId}'] ?? ${Boolean(p.checked)}, onChanged: (v) => _handleChange('${compId}', v.toString()))`,
        pad
      );
    case 'CodockSelect': {
      const rawOpts = Array.isArray(p.options)
        ? p.options.map((v) => String(v ?? '').trim())
        : String(p.options ?? '옵션 1,옵션 2,옵션 3')
            .split(',')
            .map((s) => s.trim());
      const opts = Array.from(new Set(rawOpts.filter(Boolean)));
      const safeOpts = opts.length > 0 ? opts : ['옵션 1'];
      const firstOpt = escapeDart(safeOpts[0]);
      const optsLiteral = safeOpts.map((o) => `'${escapeDart(o)}'`).join(', ');
      return wrapVisibilityDart(
        compId,
        `ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0F172A), foregroundColor: Colors.white), onPressed: () { final opts = <String>[${optsLiteral}]; final cur = _inputValues['${compId}'] ?? '${firstOpt}'; final idx = opts.indexOf(cur); final next = opts[(idx + 1) % opts.length]; _handleChange('${compId}', next); }, child: Text(_inputValues['${compId}'] ?? '${firstOpt}'))`,
        pad
      );
    }
    case 'CodockBadge':
      return wrapVisibilityDart(
        compId,
        `Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4), decoration: BoxDecoration(color: const Color(${hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6')}), borderRadius: BorderRadius.circular(999)), child: Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? 'LIVE'))}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12)))`,
        pad
      );
    case 'CodockAlert': {
      const tone = String(p.tone || 'info');
      const bg = tone === 'danger' ? '0x33EF4444' : tone === 'warn' ? '0x33F59E0B' : tone === 'success' ? '0x3310B981' : '0x333B82F6';
      const fg = tone === 'danger' ? '0xFFFCA5A5' : tone === 'warn' ? '0xFFFCD34D' : tone === 'success' ? '0xFF6EE7B7' : '0xFF93C5FD';
      return wrapVisibilityDart(
        compId,
        `Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: const Color(${bg}), borderRadius: BorderRadius.circular(10)), child: Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '안내 메시지입니다.'))}', style: const TextStyle(color: Color(${fg}))))`,
        pad
      );
    }
    case 'CodockImage':
      return wrapVisibilityDart(
        compId,
        `ClipRRect(borderRadius: BorderRadius.circular(${safeDartDouble(p.radius, 10, 0, 999)}), child: Image.network('${escapeDart(safeDartImageUrl(p.src))}', height: ${safeDartDouble(p.height, 180, 1, 4000)}, width: double.infinity, fit: BoxFit.cover))`,
        pad
      );
    case 'CodockStat':
      return wrapVisibilityDart(
        compId,
        `Card(color: const Color(0xFF0F172A), child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('${escapeDart(String(p.label ?? '지표'))}', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12)), Text(_stateText['${compId}'] ?? '${escapeDart(String(p.value ?? '0'))}', style: const TextStyle(color: Color(${hexToDartColor(String(p.color || '#22D3EE'), '0xFF22D3EE')}), fontSize: 24, fontWeight: FontWeight.bold))])))`,
        pad
      );
    case 'CodockProgress': {
      // CDK-R88b-03 (Track 48): until the app calls codock.ui.setProgress() the bar keeps the
      // static UI-JSON value (exactly as before). Once setProgress() writes a runtime value into
      // _progressValues[compId] (0..1) the bar follows it in real time — the Web export already
      // moves the bar, the Flutter export was frozen at the initial value.
      const clamped = safeDartInt(p.value, 60, 0, 100);
      const rest = Math.max(0, 100 - clamped);
      const fillColor = hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6');
      const fillBar = `Expanded(flex: ${Math.max(1, clamped)}, child: Container(color: const Color(${fillColor})))`;
      const restBar = rest > 0 ? `, Expanded(flex: ${rest}, child: const SizedBox.shrink())` : '';
      const staticBar = `Container(height: 8.0, color: const Color(0xFF1E293B), child: Row(children: [${clamped > 0 ? fillBar : 'const SizedBox.shrink()'}${restBar}]))`;
      const liveBar = `Container(height: 8.0, color: const Color(0xFF1E293B), child: FractionallySizedBox(alignment: Alignment.centerLeft, widthFactor: (_progressValues['${compId}'] ?? ${(clamped / 100).toFixed(4)}).clamp(0.0, 1.0).toDouble(), child: Container(color: const Color(${fillColor}))))`;
      // CDK-R98-01 (Track 75): the Web CodockProgress renders a header row with the label on the
      // left AND the rounded percent readout (`#<id>_label`, formatProgressPercent) on the right.
      // The Flutter widget only rendered the label + bar, so the numeric completion rate vanished
      // on the Flutter export. Mirror the Web header: label (left) + percent (right), where the
      // percent follows _progressValues once setProgress() has written a normalized 0..1 share.
      const percentText = `_progressValues['${compId}'] == null ? '${Math.round(clamped)}%' : '\${(_progressValues['${compId}']! * 100).round()}%'`;
      return wrapVisibilityDart(
        compId,
        `Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('${escapeDart(String(p.label ?? '진행률'))}', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(${percentText}, style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))]), const SizedBox(height: 6), _progressValues['${compId}'] == null ? ${staticBar} : ${liveBar}])`,
        pad
      );
    }
    case 'FreeCanvas':
      return wrapVisibilityDart(
        compId,
        `SizedBox(\n${pad}  height: ${safeDartDouble(p.height, 360, 1, 4000)},\n${pad}  child: Container(\n${pad}    decoration: BoxDecoration(\n${pad}      color: const Color(${hexToDartColor(String(p.background || '#0B1220'), '0xFF0B1220')}),\n${pad}      borderRadius: BorderRadius.circular(${safeDartDouble(p.radius, 14, 0, 999)}),\n${pad}    ),\n${pad}    child: Stack(\n${pad}      children: [\n${childrenDart}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`,
        pad
      );
    case 'FreeItem': {
      const x = safeDartDouble(p.x, 0, -10000, 10000);
      const y = safeDartDouble(p.y, 0, -10000, 10000);
      const w = safeDartDouble(p.width, 180, 1, 10000);
      const h = safeDartDouble(p.height, 56, 1, 10000);
      const text = escapeDart(String(p.text ?? ''));
      const fg = hexToDartColor(String(p.color || '#F8FAFC'), '0xFFF8FAFC');
      const bg = p.kind === 'button' ? '0xFF3B82F6' : p.kind === 'text' ? '0x00000000' : hexToDartColor(String(p.background || '#1E293B'), '0xFF1E293B');
      const inner =
        p.kind === 'button'
          ? `ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: const Color(${fg})), onPressed: () => _handleAction('${compId}'), child: Text(_stateText['${compId}'] ?? '${text}'))`
          : `Container(alignment: ${p.kind === 'text' ? 'Alignment.centerLeft' : 'Alignment.center'}, decoration: BoxDecoration(color: const Color(${bg}), borderRadius: BorderRadius.circular(${safeDartDouble(p.radius, 10, 0, 999)})), child: Text(_stateText['${compId}'] ?? '${text}', style: const TextStyle(color: Color(${fg}), fontSize: ${safeDartDouble(p.fontSize, 14, 1, 200)})))`;
      return `${pad}Positioned(left: ${x}, top: ${y}, width: ${w}, height: ${h}, child: _isVisible('${compId}') ? ${inner} : const SizedBox.shrink())`;
    }
    default:
      return `${pad}const SizedBox.shrink()`;
  }
}

function buildStateBodyFromLogic(logic: ReturnType<typeof compileTsToFlutterDart>): string {
  return [
    logic.stateFieldsDart,
    logic.lifecycleDart,
    logic.helperMethodsDart,
    logic.userFunctionsDart,
    logic.handlersDart,
  ]
    .filter((section) => section && section.trim().length > 0)
    .join('\n\n');
}

export function buildFlutterDartSource(
  input: TranspileInput,
  options?: { target?: 'bdm' | 'standalone' }
): string {
  if (input.dartCodeOverride && input.dartCodeOverride.trim().length > 0) {
    return input.dartCodeOverride;
  }
  const tree = parseCraftTree(input.uiJson);
  const bodyWidget = renderNodeToDart(tree, 'ROOT', 8);
  const hasCustomWidget = Boolean(input.widgetUiJson && input.widgetUiJson.trim().length > 0);
  const widgetTree = hasCustomWidget ? parseCraftTree(input.widgetUiJson!) : null;
  // CDK-R90-01 (U3): seed initial switch/text values from the UI JSON so Flutter `_getValue` / `_getText`
  // match the Web runtime before any interaction. Empty for apps without those components → Dart
  // output stays byte-identical to R88b.
  const uiSeed = collectFlutterUiSeed(tree);
  if (widgetTree) mergeFlutterUiSeed(uiSeed, collectFlutterUiSeed(widgetTree));
  const logic = compileTsToFlutterDart(input.tsCode || '', uiSeed);
  const stateBody = buildStateBodyFromLogic(logic);
  const extraImportsBlock =
    logic.extraImports.length > 0 ? logic.extraImports.join('\n') + '\n' : '';

  // CDK-R60-02: O(N) linear scanner for showDialog<void>(...) -> SnackBar rewrite (eliminates quadratic ReDoS)
  const rewriteShowDialogLinear = (src: string): string => {
    const startRe = /showDialog<void>\(\s*context: context,\s*builder: \(ctx\) => AlertDialog\(/g;
    let out = '';
    let cursor = 0;
    let m: RegExpExecArray | null;
    while ((m = startRe.exec(src)) !== null) {
      let depth = 1;
      let j = startRe.lastIndex;
      let inStr = '';
      while (j < src.length && depth > 0) {
        const ch = src[j];
        if (inStr) {
          if (ch === '\\') {
            j += 2;
            continue;
          }
          if (ch === inStr) inStr = '';
        } else if (ch === "'" || ch === '"') {
          inStr = ch;
        } else if (ch === '(') {
          depth += 1;
        } else if (ch === ')') {
          depth -= 1;
        }
        j += 1;
      }
      if (depth !== 0) {
        // Unclosed AlertDialog(: advance linearly without rescanning the tail
        out += src.slice(cursor);
        return out;
      }
      const tailMatch = /^,\s*\);/.exec(src.slice(j, j + 32));
      if (!tailMatch) {
        startRe.lastIndex = j;
        continue;
      }
      out += src.slice(cursor, m.index) + 'ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));';
      cursor = j + tailMatch[0].length;
      startRe.lastIndex = cursor;
    }
    out += src.slice(cursor);
    return out;
  };

  const bdmStateBody =
    options?.target === 'standalone'
      ? stateBody
      : rewriteShowDialogLinear(stateBody)
          .replace(/\bdebugPrint\(/g, 'print(')
          .replace(
            /if\s*\(_isTruthy\((?:navigator\.clipboard\.writeText|\(\(dynamic _o\) => _o == null \? null : _o\.writeText\)\(navigator\.clipboard\))\)\)\s*\{\s*\(await navigator\.clipboard\.writeText\(([^)]*)\)\);\s*\}/g,
            "bodockCallSync('clipboard.write', jsonEncode(<String, dynamic>{'text': _toText($1)}));"
          )
          .replace(/^[ \t]*_v_void;\s*\n/gm, '');

  const widgetBodyDart = widgetTree
    ? renderNodeToDart(widgetTree, 'ROOT', 6)
    : '';

  const customWidgetClass = hasCustomWidget
    ? `
class _CodockGeneratedWidget extends StatefulWidget {
  const _CodockGeneratedWidget();
  @override
  State<_CodockGeneratedWidget> createState() => _CodockGeneratedWidgetState();
}

class _CodockGeneratedWidgetState extends State<_CodockGeneratedWidget> {
${bdmStateBody}

  @override
  Widget build(BuildContext context) {
    return
${widgetBodyDart};
  }
}
`
    : '';

  const titleBarClass = buildFlutterTitlebarDartSource();

  const dedupedExtraImports = extraImportsBlock
    .split('\n')
    .filter((line) => line.trim() !== "import 'dart:convert';")
    .join('\n');

  return `// Auto-generated by Codock Studio for Bo-dock dart_eval (.flutter.BDM)
// ignore_for_file: unused_element, unused_element_parameter, unused_field, dead_code, deprecated_member_use
// F5 (Track 34 / Round 84): keep package:flutter/material.dart — flutter_eval 1.0.1 binds only this library for
// .flutter.BDM (package:material_ui/material_ui.dart fails EVC compile) and material_ui requires Flutter >=3.47 for standalone apps.
import 'dart:convert';
import 'package:flutter/material.dart';
${dedupedExtraImports}import 'package:bodock_root/bridge.dart';

bool _codockIsHost() {
  try {
    final raw = bodockCallSync('bridge.hostMode', '{}');
    final decoded = jsonDecode(raw);
    if (decoded is Map) {
      return decoded['hostMode'] == 'full';
    }
  } catch (_) {}
  return false;
}

Widget buildRoot() => const _CodockGeneratedApp();
Widget buildWidget([Map<String, dynamic> params = const <String, dynamic>{}]) => const ${hasCustomWidget ? '_CodockGeneratedWidget' : '_CodockGeneratedApp'}();

${titleBarClass}

class _CodockGeneratedApp extends StatefulWidget {
  const _CodockGeneratedApp();
  @override
  State<_CodockGeneratedApp> createState() => _CodockGeneratedAppState();
}

class _CodockGeneratedAppState extends State<_CodockGeneratedApp> {
${bdmStateBody}

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0D14),
      body: Column(
        children: [
          _CodockTitleBar(
            title: '${escapeDart(input.name)}',
            embedded: _codockIsHost(),
            initialMaximized: true,
          ),
          Expanded(
            child:
${bodyWidget},
          ),
        ],
      ),
    );
  }
}
${customWidgetClass}${buildFlutterScreensRoutingBlock(input.screens)}`;
}

function buildFlutterScreensRoutingBlock(
  screens?: ReadonlyArray<Pick<CodockScreen, 'id' | 'name' | 'uiJson' | 'tsCode'>>,
): string {
  const validScreens = Array.isArray(screens)
    ? screens.filter((s) => s && typeof s.id === 'string' && s.id.trim() && s.id !== 'main')
    : [];
  if (validScreens.length === 0) return '';
  const routeEntries = validScreens.map((s) => {
    const safeId = s.id.replace(/[^A-Za-z0-9_-]/g, '_');
    const safeTitle = (s.name || safeId).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const screenTree = parseCraftTree(s.uiJson || '');
    const screenBody = renderNodeToDart(screenTree, 'ROOT', 10);
    return (
      `    '/${safeId}': (BuildContext context) => Scaffold(\n` +
      `      appBar: AppBar(title: const Text('${safeTitle}')),\n` +
      `      body: SingleChildScrollView(\n` +
      `        padding: const EdgeInsets.all(16),\n` +
      `        child: ${screenBody},\n` +
      `      ),\n` +
      `    ),`
    );
  });
  return (
    `\n\nMap<String, WidgetBuilder> buildCodockScreenRoutes() {\n` +
    `  return <String, WidgetBuilder>{\n` +
    `${routeEntries.join('\n')}\n` +
    `  };\n` +
    `}\n\n` +
    `void navigateCodockScreen(BuildContext context, String screenId) {\n` +
    `  final normalized = screenId.startsWith('/') ? screenId : '/\$screenId';\n` +
    `  if (normalized == '/main') {\n` +
    `    Navigator.of(context).popUntil((route) => route.isFirst);\n` +
    `    return;\n` +
    `  }\n` +
    `  Navigator.of(context).pushNamed(normalized);\n` +
    `}`
  );
}

export function buildFlutterStandaloneDartSource(input: TranspileInput): string {
  let source = buildFlutterDartSource(input, { target: 'standalone' }).replace(/\r\n/g, '\n');

  // Update Bo-dock dart_eval header comment to standalone app header
  source = source.replace(
    /^\/\/ Auto-generated by Codock Studio for Bo-dock dart_eval \(\.flutter\.BDM\)\s*$/m,
    '// Auto-generated by Codock Studio for Standalone Flutter App'
  );

  // Remove package:bodock_root imports (including bridge.dart, whitespace/quote/semicolon variants)
  source = source.replace(
    /^[ \t]*import\s+['"]package:bodock_root\/[^'"]+['"][^;\n]*;?[ \t]*(?:\n)?/gm,
    ''
  );

  // Ensure package:flutter/material.dart import exists at the top
  if (!/import\s+['"]package:flutter\/material\.dart['"]\s*;/.test(source)) {
    const leadingCommentsMatch = source.match(/^(?:[ \t]*\/\/[^\n]*\n)+/);
    if (leadingCommentsMatch) {
      const prefix = leadingCommentsMatch[0];
      source = `${prefix}import 'package:flutter/material.dart';\n${source.slice(prefix.length)}`;
    } else {
      source = `import 'package:flutter/material.dart';\n${source}`;
    }
  }

  const additions: string[] = [];

  // Add minimal bodockCallSync stub if called and not already defined
  const usesBodockCallSync = /\bbodockCallSync\s*\(/.test(source);
  const definesBodockCallSync =
    /^[ \t]*(?:[\w<>?]+[ \t]+)?bodockCallSync\s*\([^)]*\)\s*(?:async\s*)?(?:\{|=>)/m.test(
      source
    );
  if (usesBodockCallSync && !definesBodockCallSync) {
    additions.push(
      `String bodockCallSync(String action, [String payloadJson = '{}']) {\n` +
        `  if (action == 'bridge.hostMode') {\n` +
        `    return '{"ok":true,"hostMode":"standalone"}';\n` +
        `  }\n` +
        `  debugPrint('bodockCallSync $action $payloadJson');\n` +
        `  return '{"ok":true}';\n` +
        `}`
    );
  }

  // Add minimal async bodockCall stub if called (distinct from bodockCallSync) and not already defined
  const usesBodockCall = /\bbodockCall\s*\(/.test(source);
  const definesBodockCall =
    /^[ \t]*(?:[\w<>?]+[ \t]+)?bodockCall\s*\([^)]*\)\s*(?:async\s*)?(?:\{|=>)/m.test(
      source
    );
  if (usesBodockCall && !definesBodockCall) {
    additions.push(
      `Future<String> bodockCall(String action, [String payloadJson = '{}']) async {\n` +
        `  debugPrint('bodockCall $action $payloadJson');\n` +
        `  return '{"ok":false,"code":"E_HOST_API_UNAVAILABLE"}';\n` +
        `}`
    );
  }

  // Add standalone Flutter entrypoint if void main(...) is not already present
  const hasMain = /^[ \t]*(?:(?:Future<void>|void)\s+)?main\s*\(/m.test(source);
  if (!hasMain) {
    const hasBuildRoot = /\bbuildRoot\s*\(/.test(source);
    const rootExpr = hasBuildRoot ? 'buildRoot()' : '_CodockGeneratedApp()';
    additions.push(
      `void main() {\n` +
        `  WidgetsFlutterBinding.ensureInitialized();\n` +
        `  runApp(const _CodockStandaloneApp());\n` +
        `}\n\n` +
        `class _CodockStandaloneApp extends StatelessWidget {\n` +
        `  const _CodockStandaloneApp();\n\n` +
        `  @override\n` +
        `  Widget build(BuildContext context) {\n` +
        `    return MaterialApp(\n` +
        `      debugShowCheckedModeBanner: false,\n` +
        `      theme: ThemeData.dark(useMaterial3: true),\n` +
        `      home: Builder(builder: (_) => ${rootExpr}),\n` +
        (source.includes('buildCodockScreenRoutes()')
          ? `      routes: buildCodockScreenRoutes(),\n`
          : '') +
        `    );\n` +
        `  }\n` +
        `}`
    );
  }

  if (additions.length > 0) {
    source = `${source.trimEnd()}\n\n${additions.join('\n\n')}\n`;
  }

  return source;
}

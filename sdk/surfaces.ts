/**
 * Codock v2 Surfaces & Multi-Screen Pure Model (W2 / W3).
 *
 * Completely separates:
 *  - `surfaces.widget`: Bo-dock Home Screen Widget (isolated UI, TS, Blockly, Dart)
 *  - `surfaces.main`: Main Application Screen (cannot be deleted)
 *  - `surfaces.screens`: User-defined Sub-Screens (CRUD + navigateScreen)
 *
 * Pure module (zero `node:*` or DOM imports) — safe for Web (Vite), Electron (CJS), and CLI.
 */

export type CodockSurfaceKind = 'main' | 'widget' | 'screen';

export interface CodockSurface {
  id: string;
  name: string;
  kind: CodockSurfaceKind;
  uiJson: string;
  tsCode?: string;
  blocksXml?: string;
  dartCode?: string;
  customHtml?: string;
  customCss?: string;
}

export interface CodockScreen extends CodockSurface {
  kind: 'screen';
}

export interface CodockProjectSurfaces {
  widget: CodockSurface | null;
  main: CodockSurface;
  screens: CodockScreen[];
}

export const MAIN_SURFACE_ID = 'main' as const;
export const WIDGET_SURFACE_ID = 'widget' as const;
export const CODOCK_SURFACES_SCHEMA_VERSION = 3 as const;

export const DEFAULT_EMPTY_SCREEN_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: {
      compId: 'screen_root',
      padding: 16,
      gap: 12,
      background: '#ffffff',
    },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['screen_title_1'],
    linkedNodes: {},
  },
  screen_title_1: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: {
      compId: 'screen_title',
      text: '새 화면',
      fontSize: 20,
      bold: true,
      color: '#0f172a',
    },
    displayName: 'CodockText',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

const SURFACE_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/;

function isPlainRecord(v: unknown): v is Record<string, any> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function isValidSurfaceId(id: unknown): id is string {
  return typeof id === 'string' && SURFACE_ID_RE.test(id);
}

export function sanitizeSurfaceId(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 48);
  return SURFACE_ID_RE.test(cleaned) ? cleaned : fallback;
}

function isValidCraftJson(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = JSON.parse(value);
    return isPlainRecord(parsed) && isPlainRecord(parsed.ROOT);
  } catch {
    return false;
  }
}

function normalizeSurface(
  raw: unknown,
  kind: CodockSurfaceKind,
  fallbackId: string,
  fallbackName: string,
  fallbackUiJson: string,
): CodockSurface {
  const src = isPlainRecord(raw) ? raw : {};
  const id = kind === 'main'
    ? MAIN_SURFACE_ID
    : kind === 'widget'
      ? WIDGET_SURFACE_ID
      : sanitizeSurfaceId(src.id, fallbackId);
  const name = typeof src.name === 'string' && src.name.trim()
    ? src.name.trim().slice(0, 64)
    : fallbackName;
  const uiJson = typeof src.uiJson === 'string' && src.uiJson.trim()
    ? src.uiJson
    : fallbackUiJson;

  const surface: CodockSurface = {
    id,
    name,
    kind,
    uiJson,
  };
  if (typeof src.tsCode === 'string') surface.tsCode = src.tsCode;
  if (typeof src.blocksXml === 'string') surface.blocksXml = src.blocksXml;
  if (typeof src.dartCode === 'string') surface.dartCode = src.dartCode;
  if (typeof src.customHtml === 'string') surface.customHtml = src.customHtml;
  if (typeof src.customCss === 'string') surface.customCss = src.customCss;
  return surface;
}

/**
 * Ensures any CodockProject (including legacy v1/v2 projects without `surfaces`)
 * has a normalized `surfaces: { widget, main, screens }` structure while keeping
 * top-level legacy fields synchronized for full backward compatibility.
 */
export function ensureProjectSurfaces<T extends Record<string, any>>(
  project: T,
): T & { surfaces: CodockProjectSurfaces } {
  const rawSurfaces = isPlainRecord(project?.surfaces) ? project.surfaces : null;
  const legacyMainUi = typeof project?.uiJson === 'string' ? project.uiJson : DEFAULT_EMPTY_SCREEN_UI_JSON;
  const legacyWidgetUi = typeof project?.widgetUiJson === 'string' ? project.widgetUiJson : '';
  const widgetEnabled = Boolean(project?.meta?.widgetEnabled);

  const mainRaw = rawSurfaces && isPlainRecord(rawSurfaces.main)
    ? {
        ...rawSurfaces.main,
        // If legacy top-level fields were mutated directly by older callers/MCP when surfaces wasn't updated,
        // keep surface values when present and non-empty, otherwise fall back to legacy fields.
        uiJson: typeof project?.uiJson === 'string' && project.uiJson.trim()
          ? project.uiJson
          : (typeof rawSurfaces.main.uiJson === 'string' && rawSurfaces.main.uiJson.trim()
            ? rawSurfaces.main.uiJson
            : legacyMainUi),
        tsCode: typeof rawSurfaces.main.tsCode === 'string'
          ? rawSurfaces.main.tsCode
          : (typeof project?.tsCode === 'string' ? project.tsCode : ''),
        blocksXml: typeof rawSurfaces.main.blocksXml === 'string'
          ? rawSurfaces.main.blocksXml
          : (typeof project?.blocksXml === 'string' ? project.blocksXml : ''),
        dartCode: typeof rawSurfaces.main.dartCode === 'string'
          ? rawSurfaces.main.dartCode
          : (typeof project?.dartCode === 'string' ? project.dartCode : ''),
        customHtml: typeof rawSurfaces.main.customHtml === 'string'
          ? rawSurfaces.main.customHtml
          : (typeof project?.customHtml === 'string' ? project.customHtml : undefined),
        customCss: typeof rawSurfaces.main.customCss === 'string'
          ? rawSurfaces.main.customCss
          : (typeof project?.customCss === 'string' ? project.customCss : undefined),
      }
    : {
        id: MAIN_SURFACE_ID,
        name: '메인 화면',
        kind: 'main' as const,
        uiJson: legacyMainUi,
        tsCode: typeof project?.tsCode === 'string' ? project.tsCode : '',
        blocksXml: typeof project?.blocksXml === 'string' ? project.blocksXml : '',
        dartCode: typeof project?.dartCode === 'string' ? project.dartCode : '',
        ...(typeof project?.customHtml === 'string' ? { customHtml: project.customHtml } : {}),
        ...(typeof project?.customCss === 'string' ? { customCss: project.customCss } : {}),
      };

  const main = normalizeSurface(mainRaw, 'main', MAIN_SURFACE_ID, '메인 화면', legacyMainUi);

  let widget: CodockSurface | null = null;
  if (rawSurfaces && rawSurfaces.widget !== undefined) {
    if (isPlainRecord(rawSurfaces.widget)) {
      widget = normalizeSurface(
        rawSurfaces.widget,
        'widget',
        WIDGET_SURFACE_ID,
        '홈 위젯',
        legacyWidgetUi || DEFAULT_EMPTY_SCREEN_UI_JSON,
      );
    } else if (rawSurfaces.widget === null && !widgetEnabled && !legacyWidgetUi.trim()) {
      widget = null;
    } else if (widgetEnabled || legacyWidgetUi.trim()) {
      widget = normalizeSurface(
        {
          id: WIDGET_SURFACE_ID,
          name: '홈 위젯',
          kind: 'widget',
          uiJson: legacyWidgetUi,
          tsCode: '',
          blocksXml: '',
          dartCode: '',
        },
        'widget',
        WIDGET_SURFACE_ID,
        '홈 위젯',
        legacyWidgetUi,
      );
    }
  } else if (widgetEnabled || legacyWidgetUi.trim()) {
    widget = normalizeSurface(
      {
        id: WIDGET_SURFACE_ID,
        name: '홈 위젯',
        kind: 'widget',
        uiJson: legacyWidgetUi,
        tsCode: '',
        blocksXml: '',
        dartCode: '',
      },
      'widget',
      WIDGET_SURFACE_ID,
      '홈 위젯',
      legacyWidgetUi,
    );
  }

  const seenIds = new Set<string>([MAIN_SURFACE_ID, WIDGET_SURFACE_ID]);
  const screens: CodockScreen[] = [];
  if (rawSurfaces && Array.isArray(rawSurfaces.screens)) {
    for (let i = 0; i < rawSurfaces.screens.length; i += 1) {
      const entry = rawSurfaces.screens[i];
      if (!isPlainRecord(entry)) continue;
      const candidateId = sanitizeSurfaceId(entry.id, `screen_${i + 2}`);
      let uniqueId = candidateId;
      let suffix = 2;
      while (seenIds.has(uniqueId)) {
        uniqueId = `${candidateId}_${suffix}`;
        suffix += 1;
      }
      seenIds.add(uniqueId);
      const normalized = normalizeSurface(
        { ...entry, id: uniqueId },
        'screen',
        uniqueId,
        `화면 ${screens.length + 2}`,
        DEFAULT_EMPTY_SCREEN_UI_JSON,
      ) as CodockScreen;
      screens.push(normalized);
    }
  }

  const surfaces: CodockProjectSurfaces = { widget, main, screens };
  return {
    ...project,
    uiJson: main.uiJson,
    tsCode: main.tsCode ?? '',
    blocksXml: main.blocksXml ?? '',
    dartCode: main.dartCode ?? '',
    ...(main.customHtml !== undefined ? { customHtml: main.customHtml } : {}),
    ...(main.customCss !== undefined ? { customCss: main.customCss } : {}),
    widgetUiJson: widget ? widget.uiJson : (typeof project?.widgetUiJson === 'string' ? project.widgetUiJson : ''),
    surfaces,
  };
}

export function listProjectSurfaces<T extends Record<string, any>>(project: T): CodockSurface[] {
  const normalized = ensureProjectSurfaces(project);
  const out: CodockSurface[] = [normalized.surfaces.main];
  if (normalized.surfaces.widget) {
    out.push(normalized.surfaces.widget);
  }
  for (const s of normalized.surfaces.screens) {
    out.push(s);
  }
  return out;
}

export function getProjectSurface<T extends Record<string, any>>(
  project: T,
  surfaceId: string,
): CodockSurface | null {
  const normalized = ensureProjectSurfaces(project);
  if (surfaceId === MAIN_SURFACE_ID) return normalized.surfaces.main;
  if (surfaceId === WIDGET_SURFACE_ID) return normalized.surfaces.widget;
  return normalized.surfaces.screens.find((s) => s.id === surfaceId) ?? null;
}

export type SurfacePatch = Partial<
  Pick<CodockSurface, 'name' | 'uiJson' | 'tsCode' | 'blocksXml' | 'dartCode' | 'customHtml' | 'customCss'>
>;

export function updateProjectSurface<T extends Record<string, any>>(
  project: T,
  surfaceId: string,
  patch: SurfacePatch,
): T & { surfaces: CodockProjectSurfaces } {
  const base = ensureProjectSurfaces(project);
  if (surfaceId === MAIN_SURFACE_ID) {
    const nextMain: CodockSurface = { ...base.surfaces.main, ...patch, id: MAIN_SURFACE_ID, kind: 'main' };
    return ensureProjectSurfaces({
      ...base,
      uiJson: nextMain.uiJson,
      tsCode: nextMain.tsCode ?? base.tsCode,
      blocksXml: nextMain.blocksXml ?? base.blocksXml,
      dartCode: nextMain.dartCode ?? base.dartCode,
      ...(nextMain.customHtml !== undefined ? { customHtml: nextMain.customHtml } : {}),
      ...(nextMain.customCss !== undefined ? { customCss: nextMain.customCss } : {}),
      surfaces: {
        ...base.surfaces,
        main: nextMain,
      },
    });
  }
  if (surfaceId === WIDGET_SURFACE_ID) {
    const currentWidget = base.surfaces.widget ?? {
      id: WIDGET_SURFACE_ID,
      name: '홈 위젯',
      kind: 'widget' as const,
      uiJson: base.widgetUiJson || DEFAULT_EMPTY_SCREEN_UI_JSON,
      tsCode: '',
      blocksXml: '',
      dartCode: '',
    };
    const nextWidget: CodockSurface = {
      ...currentWidget,
      ...patch,
      id: WIDGET_SURFACE_ID,
      kind: 'widget',
    };
    return ensureProjectSurfaces({
      ...base,
      widgetUiJson: nextWidget.uiJson,
      surfaces: {
        ...base.surfaces,
        widget: nextWidget,
      },
    });
  }
  const idx = base.surfaces.screens.findIndex((s) => s.id === surfaceId);
  if (idx < 0) return base;
  const nextScreens = base.surfaces.screens.slice();
  nextScreens[idx] = {
    ...nextScreens[idx],
    ...patch,
    id: nextScreens[idx].id,
    kind: 'screen',
  };
  return {
    ...base,
    surfaces: {
      ...base.surfaces,
      screens: nextScreens,
    },
  };
}

export interface AddScreenOptions {
  id?: string;
  name?: string;
  uiJson?: string;
  tsCode?: string;
  blocksXml?: string;
  dartCode?: string;
}

export function addProjectScreen<T extends Record<string, any>>(
  project: T,
  opts: AddScreenOptions = {},
): { project: T & { surfaces: CodockProjectSurfaces }; screen: CodockScreen } {
  const base = ensureProjectSurfaces(project);
  const usedIds = new Set<string>([
    MAIN_SURFACE_ID,
    WIDGET_SURFACE_ID,
    ...base.surfaces.screens.map((s) => s.id),
  ]);
  let nextNum = base.surfaces.screens.length + 2;
  let id = opts.id ? sanitizeSurfaceId(opts.id, `screen_${nextNum}`) : `screen_${nextNum}`;
  while (usedIds.has(id)) {
    nextNum += 1;
    id = `screen_${nextNum}`;
  }
  const name = typeof opts.name === 'string' && opts.name.trim()
    ? opts.name.trim().slice(0, 64)
    : `화면 ${nextNum}`;
  const screen: CodockScreen = {
    id,
    name,
    kind: 'screen',
    uiJson: typeof opts.uiJson === 'string' && opts.uiJson.trim() ? opts.uiJson : DEFAULT_EMPTY_SCREEN_UI_JSON,
    tsCode: typeof opts.tsCode === 'string' ? opts.tsCode : '',
    blocksXml: typeof opts.blocksXml === 'string' ? opts.blocksXml : '',
    dartCode: typeof opts.dartCode === 'string' ? opts.dartCode : '',
  };
  return {
    project: {
      ...base,
      surfaces: {
        ...base.surfaces,
        screens: [...base.surfaces.screens, screen],
      },
    },
    screen,
  };
}

export function renameProjectScreen<T extends Record<string, any>>(
  project: T,
  screenId: string,
  nextName: string,
): { ok: boolean; project: T & { surfaces: CodockProjectSurfaces }; error?: string } {
  const base = ensureProjectSurfaces(project);
  const trimmed = String(nextName ?? '').trim().slice(0, 64);
  if (!trimmed) {
    return { ok: false, project: base, error: '화면 이름은 비워둘 수 없습니다.' };
  }
  if (screenId === MAIN_SURFACE_ID) {
    return {
      ok: true,
      project: {
        ...base,
        surfaces: {
          ...base.surfaces,
          main: { ...base.surfaces.main, name: trimmed },
        },
      },
    };
  }
  if (screenId === WIDGET_SURFACE_ID) {
    return { ok: false, project: base, error: '위젯 서피스 이름은 변경할 수 없습니다.' };
  }
  const idx = base.surfaces.screens.findIndex((s) => s.id === screenId);
  if (idx < 0) {
    return { ok: false, project: base, error: `화면을 찾을 수 없습니다: ${screenId}` };
  }
  const nextScreens = base.surfaces.screens.slice();
  nextScreens[idx] = { ...nextScreens[idx], name: trimmed };
  return {
    ok: true,
    project: {
      ...base,
      surfaces: {
        ...base.surfaces,
        screens: nextScreens,
      },
    },
  };
}

export function duplicateProjectScreen<T extends Record<string, any>>(
  project: T,
  sourceSurfaceId: string,
): { ok: boolean; project: T & { surfaces: CodockProjectSurfaces }; screen?: CodockScreen; error?: string } {
  const base = ensureProjectSurfaces(project);
  const source = getProjectSurface(base, sourceSurfaceId);
  if (!source) {
    return { ok: false, project: base, error: `복제할 화면을 찾을 수 없습니다: ${sourceSurfaceId}` };
  }
  const { project: updated, screen } = addProjectScreen(base, {
    name: `${source.name} 사본`,
    uiJson: source.uiJson,
    tsCode: source.tsCode ?? '',
    blocksXml: source.blocksXml ?? '',
    dartCode: source.dartCode ?? '',
  });
  return { ok: true, project: updated, screen };
}

export function deleteProjectScreen<T extends Record<string, any>>(
  project: T,
  screenId: string,
): { ok: boolean; project: T & { surfaces: CodockProjectSurfaces }; error?: string } {
  const base = ensureProjectSurfaces(project);
  if (screenId === MAIN_SURFACE_ID) {
    return { ok: false, project: base, error: '메인 화면은 삭제할 수 없습니다.' };
  }
  if (screenId === WIDGET_SURFACE_ID) {
    return { ok: false, project: base, error: '위젯 서피스는 프로젝트 설정에서 비활성화하세요.' };
  }
  const exists = base.surfaces.screens.some((s) => s.id === screenId);
  if (!exists) {
    return { ok: false, project: base, error: `삭제할 화면을 찾을 수 없습니다: ${screenId}` };
  }
  return {
    ok: true,
    project: {
      ...base,
      surfaces: {
        ...base.surfaces,
        screens: base.surfaces.screens.filter((s) => s.id !== screenId),
      },
    },
  };
}

/**
 * W2 — Strictly isolated Main-only build projection.
 * Widget UI and widget code are completely stripped so they can never leak into main builds.
 */
export function extractMainOnlyProject<T extends Record<string, any>>(
  project: T,
): T & { surfaces: CodockProjectSurfaces } {
  const base = ensureProjectSurfaces(project);
  const main = base.surfaces.main;
  return {
    ...base,
    uiJson: main.uiJson,
    tsCode: main.tsCode ?? '',
    blocksXml: main.blocksXml ?? '',
    dartCode: main.dartCode ?? '',
    customHtml: main.customHtml,
    customCss: main.customCss,
    widgetUiJson: '',
    surfaces: {
      widget: null,
      main,
      screens: base.surfaces.screens,
    },
  };
}

/**
 * W2 — Strictly isolated Widget-only build projection.
 * Main screen UI, main screen TS/Blockly/Dart logic, and sub-screens are completely stripped
 * so main logic can never leak into widget builds.
 */
export function extractWidgetOnlyProject<T extends Record<string, any>>(
  project: T,
): (T & { surfaces: CodockProjectSurfaces }) | null {
  const base = ensureProjectSurfaces(project);
  const widget = base.surfaces.widget;
  if (!widget || !widget.uiJson.trim()) return null;
  const isolatedMain: CodockSurface = {
    id: MAIN_SURFACE_ID,
    name: widget.name,
    kind: 'main',
    uiJson: widget.uiJson,
    tsCode: widget.tsCode ?? '',
    blocksXml: widget.blocksXml ?? '',
    dartCode: widget.dartCode ?? '',
    customHtml: widget.customHtml,
    customCss: widget.customCss,
  };
  return {
    ...base,
    uiJson: widget.uiJson,
    widgetUiJson: widget.uiJson,
    tsCode: widget.tsCode ?? '',
    blocksXml: widget.blocksXml ?? '',
    dartCode: widget.dartCode ?? '',
    customHtml: widget.customHtml,
    customCss: widget.customCss,
    surfaces: {
      widget,
      main: isolatedMain,
      screens: [],
    },
  };
}

/**
 * W2/W3 — Strictly isolated projection for a single selected surface (`main`, `widget`, or sub-screen).
 */
export function extractSurfaceOnlyProject<T extends Record<string, any>>(
  project: T,
  surfaceId: string,
): T & { surfaces: CodockProjectSurfaces } {
  if (surfaceId === WIDGET_SURFACE_ID) {
    return extractWidgetOnlyProject(project) ?? extractMainOnlyProject(project);
  }
  if (surfaceId === MAIN_SURFACE_ID) {
    return extractMainOnlyProject(project);
  }
  const base = ensureProjectSurfaces(project);
  const target = getProjectSurface(base, surfaceId);
  if (!target) return extractMainOnlyProject(base);
  const isolatedMain: CodockSurface = {
    ...target,
    id: MAIN_SURFACE_ID,
    kind: 'main',
  };
  return {
    ...base,
    uiJson: target.uiJson,
    widgetUiJson: '',
    tsCode: target.tsCode ?? '',
    blocksXml: target.blocksXml ?? '',
    dartCode: target.dartCode ?? '',
    customHtml: target.customHtml,
    customCss: target.customCss,
    surfaces: {
      widget: null,
      main: isolatedMain,
      screens: base.surfaces.screens,
    },
  };
}

export interface SurfacesValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateProjectSurfaces(project: unknown): SurfacesValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainRecord(project)) {
    return { ok: false, errors: ['프로젝트 객체가 올바르지 않습니다.'], warnings };
  }
  const normalized = ensureProjectSurfaces(project);
  if (!isValidCraftJson(normalized.surfaces.main.uiJson)) {
    errors.push('메인 화면(surfaces.main)의 uiJson이 유효한 Craft.js JSON이 아닙니다.');
  }
  if (normalized.surfaces.widget && normalized.surfaces.widget.uiJson.trim()) {
    if (!isValidCraftJson(normalized.surfaces.widget.uiJson)) {
      errors.push('위젯(surfaces.widget)의 uiJson이 유효한 Craft.js JSON이 아닙니다.');
    }
  }
  const seen = new Set<string>([MAIN_SURFACE_ID, WIDGET_SURFACE_ID]);
  for (const s of normalized.surfaces.screens) {
    if (!isValidSurfaceId(s.id)) {
      errors.push(`유효하지 않은 화면 ID입니다: ${String(s.id)}`);
    } else if (seen.has(s.id)) {
      errors.push(`중복된 화면 ID입니다: ${s.id}`);
    } else {
      seen.add(s.id);
    }
    if (!isValidCraftJson(s.uiJson)) {
      errors.push(`화면 "${s.name}"(${s.id})의 uiJson이 유효한 Craft.js JSON이 아닙니다.`);
    }
  }
  if (project.meta?.widgetEnabled && (!normalized.surfaces.widget || !normalized.surfaces.widget.uiJson.trim())) {
    warnings.push('widgetEnabled가 활성화되어 있지만 위젯 UI(surfaces.widget)가 비어 있습니다.');
  }
  return { ok: errors.length === 0, errors, warnings };
}

/**
 * W3 — Generates a safe, DOM-only (no innerHTML) multi-screen navigation runtime snippet
 * shared by PreviewPane and web/BDM/Electron exporters.
 */
export function buildScreenNavigationRuntimeScript(
  screenIds: readonly string[],
  initialScreenId: string = MAIN_SURFACE_ID,
): string {
  const safeIds = Array.from(new Set([MAIN_SURFACE_ID, ...screenIds.filter((id) => isValidSurfaceId(id))]));
  const safeInitial = safeIds.includes(initialScreenId) ? initialScreenId : MAIN_SURFACE_ID;
  const serializedIds = JSON.stringify(safeIds);
  const serializedInitial = JSON.stringify(safeInitial);
  return `(function(){
  var __screens = ${serializedIds};
  var __activeScreen = ${serializedInitial};
  function __applyScreen(id) {
    if (typeof id !== 'string' || __screens.indexOf(id) === -1) return false;
    __activeScreen = id;
    var nodes = document.querySelectorAll('[data-codock-screen]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var sid = el.getAttribute('data-codock-screen');
      el.style.display = sid === id ? '' : 'none';
      el.setAttribute('aria-hidden', sid === id ? 'false' : 'true');
    }
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'codock-screen-changed', screenId: id }, '*');
      }
    } catch (_e) {}
    return true;
  }
  function navigateScreen(id) {
    return __applyScreen(id);
  }
  window.navigateScreen = navigateScreen;
  window.getCurrentScreen = function() { return __activeScreen; };
  if (typeof window.codock === 'object' && window.codock) {
    window.codock.navigateScreen = navigateScreen;
    window.codock.getCurrentScreen = function() { return __activeScreen; };
  }
  document.addEventListener('click', function(ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest('[data-navigate-screen]') : null;
    if (!target) return;
    var dest = target.getAttribute('data-navigate-screen');
    if (dest) navigateScreen(dest);
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { __applyScreen(__activeScreen); });
  } else {
    __applyScreen(__activeScreen);
  }
})();`;
}

/**
 * Resolves the active CraftCanvas surface ('main' | 'widget') from a single source of truth.
 * When controlled by App (`controlled: true`), `activeSurfaceId` is authoritative so clicking
 * between Main Screen and Home Widget tabs always stays synchronized with ScreenManagerPanel.
 */
export function resolveCanvasSurface(options: {
  activeSurfaceId?: string;
  internalSurface?: 'main' | 'widget';
  showWidgetTab: boolean;
  controlled?: boolean;
}): 'main' | 'widget' {
  if (!options.showWidgetTab) return 'main';
  if (options.controlled) {
    return options.activeSurfaceId === WIDGET_SURFACE_ID ? 'widget' : 'main';
  }
  return options.internalSurface === 'widget' ? 'widget' : 'main';
}

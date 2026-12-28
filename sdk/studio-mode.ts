/**
 * Codock Round 79 — Studio mode (Web / Flutter) + editor layout (classic / figma)
 * pure model layer.
 *
 * Zero Node/DOM imports: safe to use from the renderer, Electron main, CLI and tests.
 *
 * Responsibilities
 *  - Studio mode (`web` = React/npm, `flutter` = Flutter/pub.dev) descriptors & persistence.
 *  - Editor layout (`classic` 3-pane ↔ `figma` free canvas + layer tree + right inspector +
 *    prototype preview toggle) descriptors & persistence.
 *  - Block platform classification ("common" / "web" / "flutter") and filtering of
 *    studio-exclusive blocks (Web-only blocks are hidden in Flutter studio, Flutter-only
 *    blocks are hidden in Web studio).
 *  - Declarative, eval-free code rendering of SDK blocks for the active studio mode:
 *    common blocks are auto-converted between JavaScript/TypeScript (`codeTemplate`) and
 *    Dart (`dartCodeTemplate`, falling back to `irHint.dartEquivalent`).
 */

export type StudioMode = 'web' | 'flutter';
export type EditorLayoutMode = 'classic' | 'figma';
export type BlockPlatform = 'common' | 'web' | 'flutter';
export type StudioLanguage = 'typescript' | 'dart';

export const STUDIO_MODES: readonly StudioMode[] = ['web', 'flutter'];
export const EDITOR_LAYOUT_MODES: readonly EditorLayoutMode[] = ['classic', 'figma'];
export const BLOCK_PLATFORMS: readonly BlockPlatform[] = ['common', 'web', 'flutter'];

export const DEFAULT_STUDIO_MODE: StudioMode = 'web';
export const DEFAULT_EDITOR_LAYOUT: EditorLayoutMode = 'classic';

export const STUDIO_PREFERENCES_STORAGE_KEY = 'codock.studio.preferences.v1';

export interface StudioModeDescriptor {
  mode: StudioMode;
  label: string;
  shortLabel: string;
  runtime: string;
  language: StudioLanguage;
  packageManager: 'npm' | 'pub.dev';
  fileExtension: '.ts' | '.dart';
  summary: string;
}

export const STUDIO_MODE_DESCRIPTORS: Readonly<Record<StudioMode, StudioModeDescriptor>> = {
  web: {
    mode: 'web',
    label: 'Web 스튜디오',
    shortLabel: 'Web',
    runtime: 'React + TypeScript',
    language: 'typescript',
    packageManager: 'npm',
    fileExtension: '.ts',
    summary: 'React/npm 라이브러리와 Web 전용 블록을 사용하는 웹 앱 스튜디오',
  },
  flutter: {
    mode: 'flutter',
    label: 'Flutter 스튜디오',
    shortLabel: 'Flutter',
    runtime: 'Flutter + Dart',
    language: 'dart',
    packageManager: 'pub.dev',
    fileExtension: '.dart',
    summary: 'pub.dev 위젯 라이브러리와 Flutter 전용 블록을 사용하는 Flutter 앱 스튜디오',
  },
};

export interface EditorLayoutDescriptor {
  mode: EditorLayoutMode;
  label: string;
  shortLabel: string;
  panes: readonly string[];
  hasFreeCanvas: boolean;
  hasLayerTree: boolean;
  hasRightInspector: boolean;
  hasPrototypeToggle: boolean;
  summary: string;
}

export const EDITOR_LAYOUT_DESCRIPTORS: Readonly<Record<EditorLayoutMode, EditorLayoutDescriptor>> = {
  classic: {
    mode: 'classic',
    label: '클래식 3분할 레이아웃',
    shortLabel: '클래식',
    panes: ['블록함 · 레이어', '중앙 캔버스', '우측 인스펙터 · 프리뷰'],
    hasFreeCanvas: false,
    hasLayerTree: true,
    hasRightInspector: true,
    hasPrototypeToggle: false,
    summary: '블록함/레이어 · 캔버스 · 인스펙터를 3분할로 배치한 기본 코독 에디터 레이아웃',
  },
  figma: {
    mode: 'figma',
    label: 'Figma 자유 캔버스 레이아웃',
    shortLabel: 'Figma',
    panes: ['레이어 트리', '자유 캔버스', '우측 인스펙터'],
    hasFreeCanvas: true,
    hasLayerTree: true,
    hasRightInspector: true,
    hasPrototypeToggle: true,
    summary: '자유 캔버스 · 레이어 트리 · 우측 인스펙터 · 프로토타입 미리보기 토글이 있는 Figma형 레이아웃',
  },
};

export interface StudioPreferences {
  studioMode: StudioMode;
  editorLayout: EditorLayoutMode;
  prototypePreview: boolean;
}

export const DEFAULT_STUDIO_PREFERENCES: Readonly<StudioPreferences> = {
  studioMode: DEFAULT_STUDIO_MODE,
  editorLayout: DEFAULT_EDITOR_LAYOUT,
  prototypePreview: false,
};

function asLowerTrimmed(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * Accepts the canonical values plus friendly aliases; anything else falls back to `web`.
 */
export function normalizeStudioMode(raw: unknown): StudioMode {
  const value = asLowerTrimmed(raw);
  if (value === 'flutter' || value === 'dart' || value === 'pub' || value === 'pub.dev') return 'flutter';
  if (value === 'web' || value === 'react' || value === 'npm' || value === 'ts' || value === 'typescript') return 'web';
  return DEFAULT_STUDIO_MODE;
}

/**
 * Accepts the canonical values plus friendly aliases; anything else falls back to `classic`.
 */
export function normalizeEditorLayout(raw: unknown): EditorLayoutMode {
  const value = asLowerTrimmed(raw);
  if (value === 'figma' || value === 'canvas' || value === 'free' || value === 'free-canvas') return 'figma';
  if (value === 'classic' || value === 'split' || value === '3-pane' || value === '3pane') return 'classic';
  return DEFAULT_EDITOR_LAYOUT;
}

export function toggleStudioMode(mode: unknown): StudioMode {
  return normalizeStudioMode(mode) === 'web' ? 'flutter' : 'web';
}

export function toggleEditorLayout(layout: unknown): EditorLayoutMode {
  return normalizeEditorLayout(layout) === 'classic' ? 'figma' : 'classic';
}

export function getStudioModeDescriptor(mode: unknown): StudioModeDescriptor {
  return STUDIO_MODE_DESCRIPTORS[normalizeStudioMode(mode)];
}

export function getEditorLayoutDescriptor(layout: unknown): EditorLayoutDescriptor {
  return EDITOR_LAYOUT_DESCRIPTORS[normalizeEditorLayout(layout)];
}

export function getStudioTargetPlatform(mode: unknown): 'web-bdm' | 'flutter-bdm' {
  return normalizeStudioMode(mode) === 'flutter' ? 'flutter-bdm' : 'web-bdm';
}

export function getStudioLanguage(mode: unknown): StudioLanguage {
  return normalizeStudioMode(mode) === 'flutter' ? 'dart' : 'typescript';
}

export function getStudioPackageManager(mode: unknown): 'npm' | 'pub.dev' {
  return normalizeStudioMode(mode) === 'flutter' ? 'pub.dev' : 'npm';
}

/**
 * Parses persisted studio preferences (JSON string or plain object).
 * Never throws: missing/corrupt values fall back to the defaults field by field.
 */
export function parseStudioPreferences(raw: unknown): StudioPreferences {
  let source: unknown = raw;
  if (typeof raw === 'string') {
    try {
      source = JSON.parse(raw);
    } catch {
      // Invalid JSON (corrupt localStorage) — fall back to defaults.
      source = null;
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { ...DEFAULT_STUDIO_PREFERENCES };
  }
  const record = source as Record<string, unknown>;
  return {
    studioMode: normalizeStudioMode(record.studioMode),
    editorLayout: normalizeEditorLayout(record.editorLayout),
    prototypePreview: record.prototypePreview === true,
  };
}

export function serializeStudioPreferences(prefs: unknown): string {
  const normalized = parseStudioPreferences(prefs);
  return JSON.stringify({
    studioMode: normalized.studioMode,
    editorLayout: normalized.editorLayout,
    prototypePreview: normalized.prototypePreview,
  });
}

// ── Block platform classification ───────────────────────────────────────────

export interface PlatformAwareBlock {
  type?: string;
  platform?: unknown;
  platforms?: unknown;
  codeTemplate?: unknown;
  dartCodeTemplate?: unknown;
  shape?: unknown;
  [key: string]: unknown;
}

/**
 * Resolves a block's platform declaration.
 *  - `platform: 'common' | 'web' | 'flutter'` (canonical; `all`/`both` alias common)
 *  - `platforms: ['web', 'flutter']` (array form)
 *  - omitted / unknown → `common` (legacy blocks stay visible in both studios)
 */
export function resolveBlockPlatform(block: unknown): BlockPlatform {
  if (!block || typeof block !== 'object' || Array.isArray(block)) return 'common';
  const record = block as PlatformAwareBlock;
  const single = asLowerTrimmed(record.platform);
  if (single) {
    if (single === 'web' || single === 'react' || single === 'npm') return 'web';
    if (single === 'flutter' || single === 'dart' || single === 'pub' || single === 'pub.dev') return 'flutter';
    if (single === 'common' || single === 'all' || single === 'both') return 'common';
  }
  const list = record.platforms;
  if (Array.isArray(list)) {
    let hasWeb = false;
    let hasFlutter = false;
    for (const entry of list) {
      const v = asLowerTrimmed(entry);
      if (v === 'web' || v === 'react' || v === 'npm') hasWeb = true;
      if (v === 'flutter' || v === 'dart' || v === 'pub' || v === 'pub.dev') hasFlutter = true;
    }
    if (hasWeb && hasFlutter) return 'common';
    if (hasFlutter) return 'flutter';
    if (hasWeb) return 'web';
  }
  return 'common';
}

export function isBlockAvailableInStudio(block: unknown, mode: unknown): boolean {
  const platform = resolveBlockPlatform(block);
  const studio = normalizeStudioMode(mode);
  if (platform === 'common') return true;
  return platform === studio;
}

export function filterBlocksForStudio<T>(blocks: unknown, mode: unknown): T[] {
  if (!Array.isArray(blocks)) return [];
  const studio = normalizeStudioMode(mode);
  return blocks.filter((block) => isBlockAvailableInStudio(block, studio)) as T[];
}

export function hiddenBlocksForStudio<T>(blocks: unknown, mode: unknown): T[] {
  if (!Array.isArray(blocks)) return [];
  const studio = normalizeStudioMode(mode);
  return blocks.filter((block) => !isBlockAvailableInStudio(block, studio)) as T[];
}

export interface StudioBlockCounts {
  total: number;
  common: number;
  webOnly: number;
  flutterOnly: number;
  visibleInWeb: number;
  visibleInFlutter: number;
}

export function countStudioBlocks(blocks: unknown): StudioBlockCounts {
  const counts: StudioBlockCounts = {
    total: 0,
    common: 0,
    webOnly: 0,
    flutterOnly: 0,
    visibleInWeb: 0,
    visibleInFlutter: 0,
  };
  if (!Array.isArray(blocks)) return counts;
  for (const block of blocks) {
    const platform = resolveBlockPlatform(block);
    counts.total += 1;
    if (platform === 'common') {
      counts.common += 1;
      counts.visibleInWeb += 1;
      counts.visibleInFlutter += 1;
    } else if (platform === 'web') {
      counts.webOnly += 1;
      counts.visibleInWeb += 1;
    } else {
      counts.flutterOnly += 1;
      counts.visibleInFlutter += 1;
    }
  }
  return counts;
}

export interface StudioFilteredManifest<TManifest = Record<string, unknown>> {
  manifest: TManifest;
  visibleBlocks: unknown[];
  hiddenBlocks: unknown[];
  counts: StudioBlockCounts;
}

/**
 * Returns a shallow copy of the manifest whose `blocks` are filtered for the studio mode.
 * Never mutates the input manifest.
 */
export function filterManifestForStudio<TManifest extends { blocks?: unknown }>(
  manifest: TManifest,
  mode: unknown,
): StudioFilteredManifest<TManifest> {
  const studio = normalizeStudioMode(mode);
  const blocks = manifest && Array.isArray(manifest.blocks) ? (manifest.blocks as unknown[]) : [];
  const visibleBlocks = blocks.filter((block) => isBlockAvailableInStudio(block, studio));
  const hiddenBlocks = blocks.filter((block) => !isBlockAvailableInStudio(block, studio));
  const nextManifest = { ...manifest, blocks: visibleBlocks } as TManifest;
  return { manifest: nextManifest, visibleBlocks, hiddenBlocks, counts: countStudioBlocks(blocks) };
}

export interface StudioExtensionLike {
  manifest: {
    id?: string;
    blocks?: unknown[];
  };
}

/**
 * Filters every installed SDK extension's blocks for the active studio mode.
 * `mode === undefined | null` returns the list untouched (legacy callers).
 * Extensions whose blocks are all exclusive to the other studio are dropped from the list.
 */
export function filterExtensionsForStudio<TExtension extends StudioExtensionLike>(
  extensions: unknown,
  mode: unknown,
): TExtension[] {
  if (!Array.isArray(extensions)) return [];
  if (mode === undefined || mode === null) {
    return extensions.slice() as TExtension[];
  }
  const studio = normalizeStudioMode(mode);
  const result: TExtension[] = [];
  for (const ext of extensions) {
    if (!ext || typeof ext !== 'object' || !ext.manifest || typeof ext.manifest !== 'object') continue;
    const blocks = Array.isArray(ext.manifest.blocks) ? (ext.manifest.blocks as unknown[]) : [];
    const visibleBlocks = blocks.filter((block) => isBlockAvailableInStudio(block, studio));
    if (blocks.length > 0 && visibleBlocks.length === 0) continue;
    result.push({
      ...ext,
      manifest: { ...ext.manifest, blocks: visibleBlocks },
    } as TExtension);
  }
  return result;
}

// ── Platform consistency validation ─────────────────────────────────────────

export interface BlockPlatformIssue {
  code: string;
  message: string;
}

export interface BlockPlatformCheckResult {
  ok: boolean;
  platform: BlockPlatform;
  declared: boolean;
  issues: BlockPlatformIssue[];
}

function nonEmptyTemplate(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Checks that a block's platform declaration matches its templates.
 * Legacy blocks without a `platform`/`platforms` declaration stay valid (treated as common).
 */
export function validateBlockPlatformConsistency(block: unknown): BlockPlatformCheckResult {
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    return {
      ok: false,
      platform: 'common',
      declared: false,
      issues: [{ code: 'INVALID_BLOCK', message: '블록 정의는 JSON 객체여야 합니다.' }],
    };
  }
  const record = block as PlatformAwareBlock;
  const declared = nonEmptyTemplate(record.platform) || Array.isArray(record.platforms);
  const platform = resolveBlockPlatform(record);
  const issues: BlockPlatformIssue[] = [];
  const hasWeb = nonEmptyTemplate(record.codeTemplate);
  const hasDart = nonEmptyTemplate(record.dartCodeTemplate);
  const irHint =
    record.irHint && typeof record.irHint === 'object' && !Array.isArray(record.irHint)
      ? (record.irHint as { dartEquivalent?: unknown })
      : null;
  const hasDartEquivalent = nonEmptyTemplate(irHint?.dartEquivalent);

  if (!declared) {
    return { ok: true, platform, declared, issues };
  }

  if (platform === 'web') {
    if (!hasWeb) {
      issues.push({ code: 'WEB_BLOCK_MISSING_WEB_TEMPLATE', message: 'Web 전용 블록에는 codeTemplate이 필요합니다.' });
    }
    if (hasDart || hasDartEquivalent) {
      issues.push({
        code: 'WEB_BLOCK_HAS_DART_TEMPLATE',
        message: 'Web 전용 블록에는 Flutter용 Dart 템플릿(dartCodeTemplate/dartEquivalent)을 지정할 수 없습니다.',
      });
    }
  } else if (platform === 'flutter') {
    if (!hasDart && !hasDartEquivalent) {
      issues.push({
        code: 'FLUTTER_BLOCK_MISSING_DART_TEMPLATE',
        message: 'Flutter 전용 블록에는 dartCodeTemplate 또는 irHint.dartEquivalent가 필요합니다.',
      });
    }
    if (hasWeb) {
      issues.push({
        code: 'FLUTTER_BLOCK_HAS_WEB_TEMPLATE',
        message: 'Flutter 전용 블록에는 Web용 codeTemplate을 지정할 수 없습니다.',
      });
    }
  } else {
    if (!hasWeb) {
      issues.push({
        code: 'COMMON_BLOCK_MISSING_WEB_TEMPLATE',
        message: '공통 블록에는 Web용 codeTemplate이 필요합니다.',
      });
    }
    if (!hasDart && !hasDartEquivalent) {
      issues.push({
        code: 'COMMON_BLOCK_MISSING_DART_TEMPLATE',
        message: '공통 블록에는 자동 변환용 dartCodeTemplate 또는 irHint.dartEquivalent가 필요합니다.',
      });
    }
  }
  return { ok: issues.length === 0, platform, declared, issues };
}

// ── Declarative code rendering (eval-free) ──────────────────────────────────

const PLACEHOLDER_RE = /\{\{([A-Z][A-Z0-9_]{0,31})\}\}/g;

export type BlockTemplateSource = 'codeTemplate' | 'dartCodeTemplate' | 'irHint.dartEquivalent' | 'none';

export interface StudioRenderResult {
  ok: boolean;
  mode: StudioMode;
  language: StudioLanguage;
  code: string;
  templateSource: BlockTemplateSource;
  unknownArgs: string[];
  error?: string;
}

interface BlockArgLike {
  name?: unknown;
  type?: unknown;
  default?: unknown;
}

function escapeJsStringLiteral(value: unknown): string {
  return JSON.stringify(String(value ?? ''))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(
      /[\x7f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

function escapeDartStringBody(value: unknown): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\$/g, '\\$')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      (ch) => `\\u{${ch.charCodeAt(0).toString(16)}}`,
    );
}

function resolveArgValue(spec: BlockArgLike | undefined, overrides: Record<string, unknown> | undefined, name: string): unknown {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, name)) return overrides[name];
  if (spec && Object.prototype.hasOwnProperty.call(spec, 'default')) return spec.default;
  return undefined;
}

function renderWebArg(spec: BlockArgLike | undefined, value: unknown): string {
  const type = typeof spec?.type === 'string' ? spec.type : 'string';
  switch (type) {
    case 'number': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(n) ? String(n) : '0';
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value ? 'true' : 'false';
      return String(value).toLowerCase() === 'true' ? 'true' : 'false';
    }
    case 'value':
    case 'statement':
      return typeof value === 'string' ? value : '';
    case 'string':
    case 'dropdown':
    case 'comp_id':
    default:
      return escapeJsStringLiteral(value ?? '');
  }
}

function renderDartArg(spec: BlockArgLike | undefined, value: unknown, interpolated: boolean): string {
  const type = typeof spec?.type === 'string' ? spec.type : 'string';
  switch (type) {
    case 'number': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(n) ? String(n) : '0';
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value ? 'true' : 'false';
      return String(value).toLowerCase() === 'true' ? 'true' : 'false';
    }
    case 'value':
    case 'statement': {
      const raw = typeof value === 'string' ? value : '';
      return interpolated ? escapeDartStringBody(raw) : raw;
    }
    case 'string':
    case 'dropdown':
    case 'comp_id':
    default: {
      if (interpolated) return escapeDartStringBody(value ?? '');
      return `'${escapeDartStringBody(value ?? '')}'`;
    }
  }
}

function renderDeclarativeTemplate(
  template: string,
  argSpecs: BlockArgLike[],
  overrides: Record<string, unknown> | undefined,
  language: StudioLanguage,
): { code: string; unknownArgs: string[] } {
  const specMap = new Map<string, BlockArgLike>();
  for (const spec of argSpecs) {
    if (spec && typeof spec.name === 'string') specMap.set(spec.name, spec);
  }
  const unknownArgs: string[] = [];
  const code = template.replace(PLACEHOLDER_RE, (match, argName: string, offset: number) => {
    const spec = specMap.get(argName);
    if (!spec) {
      unknownArgs.push(argName);
      return match;
    }
    const value = resolveArgValue(spec, overrides, argName);
    if (language === 'dart') {
      const prev = offset > 0 ? template.charAt(offset - 1) : '';
      return renderDartArg(spec, value, prev === '$');
    }
    return renderWebArg(spec, value);
  });
  return { code, unknownArgs };
}

function extractDartEquivalent(block: PlatformAwareBlock): string {
  const irHint = block.irHint;
  if (irHint && typeof irHint === 'object' && !Array.isArray(irHint)) {
    const candidate = (irHint as { dartEquivalent?: unknown }).dartEquivalent;
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  return '';
}

/**
 * Renders a block's declarative code for the active studio mode.
 *  - web → `codeTemplate` (JS/TS literal escaping)
 *  - flutter → `dartCodeTemplate`, else `irHint.dartEquivalent` (Dart literal escaping)
 * Common blocks are thereby "auto-converted" between the two languages without eval.
 */
export function renderBlockCodeForStudio(
  block: unknown,
  mode: unknown,
  argValues?: Record<string, unknown>,
): StudioRenderResult {
  const studio = normalizeStudioMode(mode);
  const language = getStudioLanguage(studio);
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    return {
      ok: false,
      mode: studio,
      language,
      code: '',
      templateSource: 'none',
      unknownArgs: [],
      error: '블록 정의가 올바르지 않습니다.',
    };
  }
  const record = block as PlatformAwareBlock;
  const argSpecs = Array.isArray(record.args) ? (record.args as BlockArgLike[]) : [];
  const overrides =
    argValues && typeof argValues === 'object' && !Array.isArray(argValues) ? argValues : undefined;

  let template = '';
  let source: BlockTemplateSource = 'none';
  if (studio === 'web') {
    if (typeof record.codeTemplate === 'string' && record.codeTemplate.trim()) {
      template = record.codeTemplate;
      source = 'codeTemplate';
    }
  } else if (typeof record.dartCodeTemplate === 'string' && record.dartCodeTemplate.trim()) {
    template = record.dartCodeTemplate;
    source = 'dartCodeTemplate';
  } else {
    const dartEquivalent = extractDartEquivalent(record);
    if (dartEquivalent) {
      template = dartEquivalent;
      source = 'irHint.dartEquivalent';
    }
  }

  if (!template) {
    return {
      ok: false,
      mode: studio,
      language,
      code: '',
      templateSource: 'none',
      unknownArgs: [],
      error:
        studio === 'web'
          ? '이 블록에는 Web용 codeTemplate이 없습니다.'
          : '이 블록에는 Flutter용 Dart 템플릿(dartCodeTemplate / irHint.dartEquivalent)이 없습니다.',
    };
  }

  const { code, unknownArgs } = renderDeclarativeTemplate(template, argSpecs, overrides, language);
  if (unknownArgs.length > 0) {
    return {
      ok: false,
      mode: studio,
      language,
      code,
      templateSource: source,
      unknownArgs,
      error: `템플릿이 선언되지 않은 인자({{${unknownArgs[0]}}})를 참조합니다.`,
    };
  }
  return { ok: true, mode: studio, language, code, templateSource: source, unknownArgs: [] };
}

export interface StudioModeSummary {
  studioMode: StudioMode;
  editorLayout: EditorLayoutMode;
  studioLabel: string;
  layoutLabel: string;
  packageManager: 'npm' | 'pub.dev';
  language: StudioLanguage;
  prototypeToggleVisible: boolean;
}

// ── CDK-R80-03: built-in block platforms & studio switch impact ─────────────

/**
 * Built-in (non-SDK) Codock blocks that only make sense in the Web/Electron runtime.
 * Kept in sync with `CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS` in `src/logic/codockBlocks.ts`
 * (round 81 test `CDK-R81-04c` asserts both lists are identical).
 */
export const BUILTIN_STUDIO_BLOCK_PLATFORMS: Readonly<Record<string, BlockPlatform>> = {
  codock_node_read_file: 'web',
  codock_node_write_file: 'web',
  codock_node_exec: 'web',
  codock_node_platform: 'web',
  codock_npm_import: 'web',
  codock_net_fetch: 'web',
  codock_net_json: 'web',
  codock_json_pick: 'web',
};

/**
 * Returns the studio platform of a built-in block type. Unknown / common Blockly
 * blocks (controls_if, math_number, codock_toast, …) classify as `common`.
 */
export function getBuiltinBlockPlatform(blockType: unknown): BlockPlatform {
  const key = typeof blockType === 'string' ? blockType.trim() : '';
  if (!key) return 'common';
  if (!Object.prototype.hasOwnProperty.call(BUILTIN_STUDIO_BLOCK_PLATFORMS, key)) return 'common';
  return BUILTIN_STUDIO_BLOCK_PLATFORMS[key];
}

export function isBuiltinBlockAvailableInStudio(blockType: unknown, mode: unknown): boolean {
  const platform = getBuiltinBlockPlatform(blockType);
  if (platform === 'common') return true;
  return platform === normalizeStudioMode(mode);
}

const MAX_WORKSPACE_XML_CHARS = 2 * 1024 * 1024;
const MAX_WORKSPACE_BLOCK_TYPES = 256;
const WORKSPACE_BLOCK_TYPE_RE = /\btype="([A-Za-z][A-Za-z0-9_]{0,63})"/g;

/**
 * Extracts the distinct `type="…"` block types referenced by a serialized Blockly
 * workspace XML string. Pure string scan (no DOM / XML parser) — safe in Electron main
 * and in Node-based tests. Returns `[]` for empty, non-string or oversized input.
 */
export function extractWorkspaceBlockTypes(blocksXml: unknown): string[] {
  if (typeof blocksXml !== 'string' || !blocksXml.trim() || blocksXml.length > MAX_WORKSPACE_XML_CHARS) return [];
  const types: string[] = [];
  const seen = new Set<string>();
  WORKSPACE_BLOCK_TYPE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORKSPACE_BLOCK_TYPE_RE.exec(blocksXml)) !== null) {
    const type = match[1];
    if (seen.has(type)) continue;
    seen.add(type);
    types.push(type);
    if (types.length >= MAX_WORKSPACE_BLOCK_TYPES) break;
  }
  return types;
}

export interface StudioSwitchImpact {
  from: StudioMode;
  to: StudioMode;
  /** SDK extension blocks that disappear from the toolbox in the target studio. */
  hiddenExtensionBlockTypes: string[];
  hiddenExtensionNames: string[];
  /** Block types already placed on the workspace that the target studio cannot offer. */
  workspaceIncompatibleBlockTypes: string[];
  hasImpact: boolean;
}

/**
 * Computes the non-destructive impact of switching the studio mode: which SDK extension
 * blocks are hidden from the toolbox and which existing workspace blocks belong to the
 * other studio. Nothing is removed from the workspace or the project data.
 */
export function assessStudioSwitch(
  extensions: unknown,
  workspaceBlockTypes: unknown,
  from: unknown,
  to: unknown,
): StudioSwitchImpact {
  const fromMode = normalizeStudioMode(from);
  const toMode = normalizeStudioMode(to);
  const hiddenExtensionBlockTypes: string[] = [];
  const hiddenExtensionNames: string[] = [];
  const platformByType = new Map<string, BlockPlatform>();

  if (Array.isArray(extensions)) {
    for (const ext of extensions) {
      if (!ext || typeof ext !== 'object') continue;
      const manifest = (ext as { manifest?: { id?: unknown; name?: unknown; blocks?: unknown } }).manifest;
      if (!manifest || typeof manifest !== 'object') continue;
      const blocks = Array.isArray(manifest.blocks) ? manifest.blocks : [];
      const extName =
        typeof manifest.name === 'string' && manifest.name.trim()
          ? manifest.name.trim()
          : typeof manifest.id === 'string' && manifest.id.trim()
            ? manifest.id.trim()
            : 'SDK';
      for (const block of blocks) {
        const platform = resolveBlockPlatform(block);
        const type =
          block && typeof block === 'object' && typeof (block as { type?: unknown }).type === 'string'
            ? (block as { type: string }).type
            : '';
        if (type) platformByType.set(type, platform);
        if (platform === 'common' || platform === toMode) continue;
        hiddenExtensionBlockTypes.push(type || extName);
        if (!hiddenExtensionNames.includes(extName)) hiddenExtensionNames.push(extName);
      }
    }
  }

  const workspaceIncompatibleBlockTypes: string[] = [];
  const workspaceTypes = Array.isArray(workspaceBlockTypes) ? workspaceBlockTypes : [];
  for (const raw of workspaceTypes) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const type = raw.trim();
    if (workspaceIncompatibleBlockTypes.includes(type)) continue;
    const platform = platformByType.has(type) ? (platformByType.get(type) as BlockPlatform) : getBuiltinBlockPlatform(type);
    if (platform !== 'common' && platform !== toMode) workspaceIncompatibleBlockTypes.push(type);
  }

  return {
    from: fromMode,
    to: toMode,
    hiddenExtensionBlockTypes,
    hiddenExtensionNames,
    workspaceIncompatibleBlockTypes,
    hasImpact: hiddenExtensionBlockTypes.length > 0 || workspaceIncompatibleBlockTypes.length > 0,
  };
}

/**
 * Korean one-line summary for the studio switch notice banner.
 */
export function formatStudioSwitchSummary(impact: StudioSwitchImpact): string {
  const toLabel = STUDIO_MODE_DESCRIPTORS[normalizeStudioMode(impact.to)].label;
  const parts: string[] = [];
  const hiddenCount = Array.isArray(impact.hiddenExtensionBlockTypes) ? impact.hiddenExtensionBlockTypes.length : 0;
  if (hiddenCount > 0) {
    const names = (impact.hiddenExtensionNames || []).slice(0, 3).join(', ');
    parts.push(
      `SDK 확장 블록 ${hiddenCount}개가 ${toLabel} 툴박스에서 숨겨집니다${names ? ` (${names})` : ''}.`,
    );
  }
  const incompatible = Array.isArray(impact.workspaceIncompatibleBlockTypes) ? impact.workspaceIncompatibleBlockTypes : [];
  if (incompatible.length > 0) {
    parts.push(
      `워크스페이스의 비호환 블록 ${incompatible.length}개(${incompatible.slice(0, 3).join(', ')})는 삭제되지 않고 유지되며, 지금은 TS 코드로 계속 생성됩니다(Dart 코드젠은 2단계).`,
    );
  }
  if (parts.length === 0) {
    parts.push('전환할 스튜디오와 호환되지 않는 블록이 없습니다.');
  }
  return parts.join(' ');
}

export function describeStudioState(
  studioMode: unknown,
  editorLayout: unknown,
): StudioModeSummary {
  const mode = normalizeStudioMode(studioMode);
  const layout = normalizeEditorLayout(editorLayout);
  const modeDesc = STUDIO_MODE_DESCRIPTORS[mode];
  const layoutDesc = EDITOR_LAYOUT_DESCRIPTORS[layout];
  return {
    studioMode: mode,
    editorLayout: layout,
    studioLabel: modeDesc.label,
    layoutLabel: layoutDesc.label,
    packageManager: modeDesc.packageManager,
    language: modeDesc.language,
    prototypeToggleVisible: layoutDesc.hasPrototypeToggle,
  };
}

/**
 * Synchronizes project metadata (`runtimeEngine`, `projectKind`, `useNodeJs`)
 * with the active Studio Mode so the status bar, code editor (TS vs Dart),
 * and export target stay consistent without leaving a mixed state.
 */
export function syncProjectMetaForStudioMode<
  T extends {
    runtimeEngine?: 'web' | 'flutter';
    projectKind?: 'electron-app' | 'bodock-web' | 'bodock-flutter' | string;
    packagingMode?: 'app' | 'bdm';
    distributionMode?: string;
    useNodeJs?: boolean;
  },
>(meta: T, nextMode: StudioMode): T {
  const targetRuntime = normalizeStudioMode(nextMode);
  const isStandalone =
    meta.packagingMode === 'app' ||
    meta.distributionMode === 'standalone-app' ||
    (!meta.packagingMode && meta.projectKind === 'electron-app');

  if (targetRuntime === 'flutter') {
    const nextProjectKind = 'bodock-flutter';
    const nextUseNodeJs = false;
    if (
      meta.runtimeEngine === 'flutter' &&
      meta.projectKind === nextProjectKind &&
      Boolean(meta.useNodeJs) === nextUseNodeJs
    ) {
      return meta;
    }
    return {
      ...meta,
      runtimeEngine: 'flutter',
      projectKind: nextProjectKind,
      useNodeJs: nextUseNodeJs,
    };
  }

  const nextProjectKind = isStandalone ? 'electron-app' : 'bodock-web';
  if (meta.runtimeEngine === 'web' && meta.projectKind === nextProjectKind) {
    return meta;
  }
  return {
    ...meta,
    runtimeEngine: 'web',
    projectKind: nextProjectKind,
  };
}

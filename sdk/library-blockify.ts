/**
 * Codock Round 79 — "Instant library → block" (라이브러리 즉석 블록화) generator.
 *
 * Pure functions + a built-in OFFLINE catalog (no network, no Date.now/random):
 *  - search npm (React/TypeScript) and pub.dev (Flutter/Dart) library entries
 *  - turn a catalog entry, a common web+flutter pair, or a custom `npm:<pkg>` /
 *    `pub.dev:<pkg>` spec into a schema-v1 Codock SDK block definition (JSON) plus
 *    the matching import + call snippet for the active studio mode.
 */
import { validateCodockSdkManifest, type CodockSdkBlockArg, type CodockSdkBlockDef, type CodockSdkManifest } from './codock-sdk-extension';
import {
  renderBlockCodeForStudio,
  type StudioLanguage,
  type StudioMode,
} from './studio-mode';

export type LibraryEcosystem = 'npm' | 'pub.dev';

export interface LibraryArgSpec {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'dropdown';
  label: string;
  default: string | number | boolean;
  options?: Array<[string, string]>;
}

export interface LibraryCatalogItem {
  id: string;
  ecosystem: LibraryEcosystem;
  packageName: string;
  studioMode: StudioMode;
  title: string;
  description: string;
  blockKey: string;
  label: string;
  shape: 'statement' | 'value';
  output?: 'String' | 'Number' | 'Boolean';
  color: string;
  args: LibraryArgSpec[];
  importLine: string;
  codeTemplate?: string;
  dartImportLine?: string;
  dartCodeTemplate?: string;
  targetApi: string;
  tags: string[];
}

const WEB_COLOR = '#2563EB';
const FLUTTER_COLOR = '#0EA5E9';

export const LIBRARY_CATALOG: readonly LibraryCatalogItem[] = [
  // ── Web · npm / React ─────────────────────────────────────────────────────
  {
    id: 'npm:react-router-dom#navigate',
    ecosystem: 'npm',
    packageName: 'react-router-dom',
    studioMode: 'web',
    title: 'React Router',
    description: 'useNavigate()로 React Router 페이지를 이동합니다. (useNavigate 훅이 있는 컴포넌트 안에서 사용)',
    blockKey: 'navigate',
    label: '[React Router] 페이지 이동 %1',
    shape: 'statement',
    color: WEB_COLOR,
    args: [{ name: 'PATH', type: 'string', label: '경로', default: '/home' }],
    importLine: "import { useNavigate } from 'react-router-dom';",
    codeTemplate: 'navigate({{PATH}});\n',
    targetApi: 'react-router-dom.useNavigate',
    tags: ['web', 'react', 'router', 'navigation', 'routing'],
  },
  {
    id: 'npm:date-fns#format_date',
    ecosystem: 'npm',
    packageName: 'date-fns',
    studioMode: 'web',
    title: 'date-fns',
    description: 'date-fns의 format()으로 현재 날짜를 지정한 형식의 문자열로 만듭니다.',
    blockKey: 'format_date',
    label: '[date-fns] 날짜 포맷 %1',
    shape: 'value',
    output: 'String',
    color: WEB_COLOR,
    args: [{ name: 'FORMAT', type: 'string', label: '포맷', default: 'yyyy-MM-dd' }],
    importLine: "import { format } from 'date-fns';",
    codeTemplate: 'format(new Date(), {{FORMAT}})',
    targetApi: 'date-fns.format',
    tags: ['web', 'react', 'date', 'time', 'format'],
  },
  {
    id: 'npm:axios#get_text',
    ecosystem: 'npm',
    packageName: 'axios',
    studioMode: 'web',
    title: 'axios',
    description: 'axios.get()으로 URL의 응답 본문을 문자열로 가져옵니다.',
    blockKey: 'get_text',
    label: '[axios] HTTP GET 텍스트 %1',
    shape: 'value',
    output: 'String',
    color: WEB_COLOR,
    args: [{ name: 'URL', type: 'string', label: 'URL', default: 'https://example.com' }],
    importLine: "import axios from 'axios';",
    codeTemplate: '(await axios.get({{URL}})).data',
    targetApi: 'axios.get',
    tags: ['web', 'react', 'http', 'network', 'api', 'axios'],
  },
  {
    id: 'npm:lodash-es#debounce',
    ecosystem: 'npm',
    packageName: 'lodash-es',
    studioMode: 'web',
    title: 'lodash-es',
    description: 'lodash-es의 debounce()로 연속 호출을 지연 시간만큼 묶습니다.',
    blockKey: 'debounce',
    label: '[lodash-es] 디바운스 (지연 %1 ms)',
    shape: 'value',
    color: WEB_COLOR,
    args: [{ name: 'WAIT_MS', type: 'number', label: '지연(ms)', default: 300 }],
    importLine: "import { debounce } from 'lodash-es';",
    codeTemplate: 'debounce(() => {}, {{WAIT_MS}})',
    targetApi: 'lodash-es.debounce',
    tags: ['web', 'react', 'utility', 'debounce', 'lodash'],
  },
  {
    id: 'npm:@tanstack/react-query#invalidate_queries',
    ecosystem: 'npm',
    packageName: '@tanstack/react-query',
    studioMode: 'web',
    title: 'TanStack Query',
    description: 'queryClient.invalidateQueries()로 지정한 쿼리 캐시를 무효화해 다시 불러오게 합니다.',
    blockKey: 'invalidate_queries',
    label: '[TanStack Query] 쿼리 무효화 %1',
    shape: 'statement',
    color: WEB_COLOR,
    args: [{ name: 'KEY', type: 'string', label: '쿼리 키', default: 'meals' }],
    importLine: "import { useQueryClient } from '@tanstack/react-query';",
    codeTemplate: 'queryClient.invalidateQueries({ queryKey: [{{KEY}}] });\n',
    targetApi: '@tanstack/react-query.useQueryClient.invalidateQueries',
    tags: ['web', 'react', 'query', 'cache', 'tanstack', 'data'],
  },
  {
    id: 'npm:clsx#class_names',
    ecosystem: 'npm',
    packageName: 'clsx',
    studioMode: 'web',
    title: 'clsx',
    description: 'clsx()로 조건부 CSS 클래스 이름 문자열을 합칩니다.',
    blockKey: 'class_names',
    label: '[clsx] 클래스 이름 합치기 %1 %2',
    shape: 'value',
    output: 'String',
    color: WEB_COLOR,
    args: [
      { name: 'BASE', type: 'string', label: '기본 클래스', default: 'card' },
      { name: 'EXTRA', type: 'string', label: '추가 클래스', default: '' },
    ],
    importLine: "import clsx from 'clsx';",
    codeTemplate: 'clsx({{BASE}}, {{EXTRA}})',
    targetApi: 'clsx',
    tags: ['web', 'react', 'css', 'class', 'style'],
  },
  {
    id: 'npm:idb-keyval#get_string',
    ecosystem: 'npm',
    packageName: 'idb-keyval',
    studioMode: 'web',
    title: 'idb-keyval',
    description: 'IndexedDB에 저장된 값을 get()으로 읽어 문자열로 사용합니다. (Web 전용 키-값 저장소)',
    blockKey: 'get_string',
    label: '[idb-keyval] 저장소 문자열 읽기 %1',
    shape: 'value',
    output: 'String',
    color: WEB_COLOR,
    args: [{ name: 'KEY', type: 'string', label: '키', default: 'username' }],
    importLine: "import { get } from 'idb-keyval';",
    codeTemplate: "(await get({{KEY}})) ?? ''",
    targetApi: 'idb-keyval.get',
    tags: ['web', 'react', 'storage', 'indexeddb', 'kv'],
  },

  // ── Flutter · pub.dev ─────────────────────────────────────────────────────
  {
    id: 'pub.dev:http#get_text',
    ecosystem: 'pub.dev',
    packageName: 'http',
    studioMode: 'flutter',
    title: 'http (pub.dev)',
    description: 'http.get()으로 URL의 응답 본문을 문자열로 가져옵니다.',
    blockKey: 'get_text',
    label: '[http] HTTP GET 텍스트 %1',
    shape: 'value',
    output: 'String',
    color: FLUTTER_COLOR,
    args: [{ name: 'URL', type: 'string', label: 'URL', default: 'https://example.com' }],
    importLine: '',
    dartImportLine: "import 'package:http/http.dart' as http;",
    dartCodeTemplate: '(await http.get(Uri.parse({{URL}}))).body',
    targetApi: 'package:http/http.get',
    tags: ['flutter', 'dart', 'http', 'network', 'api', 'pub'],
  },
  {
    id: 'pub.dev:shared_preferences#get_string',
    ecosystem: 'pub.dev',
    packageName: 'shared_preferences',
    studioMode: 'flutter',
    title: 'shared_preferences',
    description: 'SharedPreferences에 저장된 문자열 값을 읽습니다.',
    blockKey: 'get_string',
    label: '[shared_preferences] 문자열 읽기 %1',
    shape: 'value',
    output: 'String',
    color: FLUTTER_COLOR,
    args: [{ name: 'KEY', type: 'string', label: '키', default: 'username' }],
    importLine: '',
    dartImportLine: "import 'package:shared_preferences/shared_preferences.dart';",
    dartCodeTemplate: "(await SharedPreferences.getInstance()).getString({{KEY}}) ?? ''",
    targetApi: 'package:shared_preferences/getString',
    tags: ['flutter', 'dart', 'storage', 'preferences', 'kv', 'pub'],
  },
  {
    id: 'pub.dev:shared_preferences#set_string',
    ecosystem: 'pub.dev',
    packageName: 'shared_preferences',
    studioMode: 'flutter',
    title: 'shared_preferences',
    description: 'SharedPreferences에 문자열 값을 저장합니다.',
    blockKey: 'set_string',
    label: '[shared_preferences] 문자열 저장 %1 = %2',
    shape: 'statement',
    color: FLUTTER_COLOR,
    args: [
      { name: 'KEY', type: 'string', label: '키', default: 'username' },
      { name: 'VALUE', type: 'string', label: '값', default: '' },
    ],
    importLine: '',
    dartImportLine: "import 'package:shared_preferences/shared_preferences.dart';",
    dartCodeTemplate: '(await SharedPreferences.getInstance()).setString({{KEY}}, {{VALUE}});\n',
    targetApi: 'package:shared_preferences/setString',
    tags: ['flutter', 'dart', 'storage', 'preferences', 'kv', 'pub'],
  },
  {
    id: 'pub.dev:intl#format_date',
    ecosystem: 'pub.dev',
    packageName: 'intl',
    studioMode: 'flutter',
    title: 'intl',
    description: 'intl의 DateFormat으로 현재 날짜를 지정한 형식의 문자열로 만듭니다.',
    blockKey: 'format_date',
    label: '[intl] 날짜 포맷 %1',
    shape: 'value',
    output: 'String',
    color: FLUTTER_COLOR,
    args: [{ name: 'FORMAT', type: 'string', label: '포맷', default: 'yyyy-MM-dd' }],
    importLine: '',
    dartImportLine: "import 'package:intl/intl.dart';",
    dartCodeTemplate: 'DateFormat({{FORMAT}}).format(DateTime.now())',
    targetApi: 'package:intl/DateFormat.format',
    tags: ['flutter', 'dart', 'date', 'time', 'format', 'intl', 'pub'],
  },
  {
    id: 'pub.dev:go_router#go_route',
    ecosystem: 'pub.dev',
    packageName: 'go_router',
    studioMode: 'flutter',
    title: 'go_router',
    description: 'go_router의 context.go()로 Flutter 앱 화면 경로를 이동합니다.',
    blockKey: 'go_route',
    label: '[go_router] 경로 이동 %1',
    shape: 'statement',
    color: FLUTTER_COLOR,
    args: [{ name: 'ROUTE', type: 'string', label: '경로', default: '/home' }],
    importLine: '',
    dartImportLine: "import 'package:go_router/go_router.dart';",
    dartCodeTemplate: 'context.go({{ROUTE}});\n',
    targetApi: 'package:go_router/context.go',
    tags: ['flutter', 'dart', 'router', 'navigation', 'routing', 'pub'],
  },
  {
    id: 'pub.dev:url_launcher#open_url',
    ecosystem: 'pub.dev',
    packageName: 'url_launcher',
    studioMode: 'flutter',
    title: 'url_launcher',
    description: 'url_launcher의 launchUrl()로 외부 URL을 엽니다.',
    blockKey: 'open_url',
    label: '[url_launcher] URL 열기 %1',
    shape: 'statement',
    color: FLUTTER_COLOR,
    args: [{ name: 'URL', type: 'string', label: 'URL', default: 'https://codock.753210.xyz' }],
    importLine: '',
    dartImportLine: "import 'package:url_launcher/url_launcher.dart';",
    dartCodeTemplate: 'await launchUrl(Uri.parse({{URL}}));\n',
    targetApi: 'package:url_launcher/launchUrl',
    tags: ['flutter', 'dart', 'url', 'browser', 'launcher', 'pub'],
  },
];

export interface LibraryCommonPair {
  id: string;
  title: string;
  description: string;
  webItemId: string;
  flutterItemId: string;
  blockKey: string;
}

/**
 * Curated Web+Flutter library pairs that become ONE common block whose code is
 * auto-converted per studio mode.
 */
export const LIBRARY_COMMON_PAIRS: readonly LibraryCommonPair[] = [
  {
    id: 'format-date',
    title: '날짜 포맷 (공통)',
    description: 'Web은 date-fns, Flutter는 intl로 현재 날짜를 포맷합니다.',
    webItemId: 'npm:date-fns#format_date',
    flutterItemId: 'pub.dev:intl#format_date',
    blockKey: 'format_date',
  },
  {
    id: 'http-get-text',
    title: 'HTTP GET 텍스트 (공통)',
    description: 'Web은 axios, Flutter는 http 패키지로 URL의 응답 본문을 가져옵니다.',
    webItemId: 'npm:axios#get_text',
    flutterItemId: 'pub.dev:http#get_text',
    blockKey: 'http_get_text',
  },
  {
    id: 'kv-get-string',
    title: '저장소 문자열 읽기 (공통)',
    description: 'Web은 idb-keyval, Flutter는 shared_preferences로 저장된 문자열을 읽습니다.',
    webItemId: 'npm:idb-keyval#get_string',
    flutterItemId: 'pub.dev:shared_preferences#get_string',
    blockKey: 'kv_get_string',
  },
];

export interface BlockifySnippet {
  language: StudioLanguage;
  importLine: string;
  code: string;
}

export interface BlockifyCandidate {
  id: string;
  title: string;
  packageName: string;
  studioMode: StudioMode;
  blockKey: string;
}

export interface BlockifySource {
  kind: 'catalog' | 'common-pair' | 'custom';
  id: string;
}

export interface BlockifyResult {
  ok: boolean;
  error?: string;
  candidates?: BlockifyCandidate[];
  block?: CodockSdkBlockDef;
  manifest?: CodockSdkManifest;
  snippets?: BlockifySnippet[];
  notes: string[];
  source?: BlockifySource;
}

export interface BlockifyOptions {
  sdkId?: string;
  sdkName?: string;
  version?: string;
}

const SDK_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const BLOCK_TYPE_RE = /^ext_[a-z0-9_]{2,32}_[a-z0-9_]{1,40}$/;
const NPM_PACKAGE_RE = /^(?:@[a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9._-]{0,63}$/;
const PUB_PACKAGE_RE = /^[a-z][a-z0-9_]{1,63}$/;
const FN_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]{0,40}$/;
const ARG_NAME_RE = /^[A-Z][A-Z0-9_]{0,31}$/;
const FORBIDDEN_PACKAGE_TOKENS = new Set(['__proto__', 'constructor', 'prototype', 'eval', 'function']);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function toCandidate(item: LibraryCatalogItem): BlockifyCandidate {
  return {
    id: item.id,
    title: item.title,
    packageName: item.packageName,
    studioMode: item.studioMode,
    blockKey: item.blockKey,
  };
}

export function listLibraryCatalog(studioMode?: StudioMode | null): LibraryCatalogItem[] {
  if (!studioMode) return LIBRARY_CATALOG.slice();
  return LIBRARY_CATALOG.filter((item) => item.studioMode === studioMode);
}

function catalogHaystack(item: LibraryCatalogItem): string {
  return [
    item.id,
    item.ecosystem,
    item.packageName,
    item.title,
    item.description,
    item.blockKey,
    item.label,
    item.targetApi,
    item.tags.join(' '),
  ]
    .join(' ')
    .toLowerCase();
}

export function searchLibraryCatalog(
  query: unknown,
  options: { studioMode?: StudioMode | null; limit?: number } = {},
): LibraryCatalogItem[] {
  const pool = listLibraryCatalog(options.studioMode ?? null);
  const limitRaw = options.limit;
  const limit =
    typeof limitRaw === 'number' && Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(Math.floor(limitRaw), LIBRARY_CATALOG.length)
      : LIBRARY_CATALOG.length;
  if (!isNonEmptyString(query)) return pool.slice(0, limit);
  const lower = query.trim().toLowerCase();
  const parsed = parseLibraryQuery(lower);
  const tokens = lower.split(/\s+/).filter(Boolean);
  const matched = pool.filter((item) => {
    if (parsed && item.ecosystem === parsed.ecosystem && item.packageName === parsed.packageName) return true;
    const hay = catalogHaystack(item);
    return tokens.every((token) => hay.includes(token));
  });
  return matched.slice(0, limit);
}

export interface ParsedLibraryQuery {
  ecosystem: LibraryEcosystem;
  packageName: string;
}

/**
 * Normalizes a package name for an ecosystem. Returns '' when invalid.
 *  - npm: `pkg`, `@scope/pkg`, optional `@version` suffix is stripped
 *  - pub.dev: `package_name`
 */
export function normalizePackageName(raw: unknown, ecosystem: LibraryEcosystem): string {
  if (typeof raw !== 'string') return '';
  let name = raw.trim().toLowerCase();
  if (!name || name.length > 80) return '';
  if (name.includes('..') || name.includes('\\') || /\s/.test(name)) return '';
  if (ecosystem === 'npm') {
    // Strip a trailing @version (but keep the leading @ of a scoped package).
    const at = name.lastIndexOf('@');
    if (at > 0) name = name.slice(0, at);
    if (!NPM_PACKAGE_RE.test(name)) return '';
    const bare = name.startsWith('@') ? name.slice(name.indexOf('/') + 1) : name;
    if (FORBIDDEN_PACKAGE_TOKENS.has(bare) || FORBIDDEN_PACKAGE_TOKENS.has(name)) return '';
    return name;
  }
  if (!PUB_PACKAGE_RE.test(name)) return '';
  if (FORBIDDEN_PACKAGE_TOKENS.has(name)) return '';
  return name;
}

/**
 * Parses `npm:<pkg>`, `pub.dev:<pkg>`, `pub:<pkg>`, `https://www.npmjs.com/package/<pkg>`
 * or `https://pub.dev/packages/<pkg>` into `{ ecosystem, packageName }`.
 * Bare names (no prefix) return null — they are treated as catalog search text.
 */
export function parseLibraryQuery(raw: unknown): ParsedLibraryQuery | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().toLowerCase();
  if (!text || text.length > 160) return null;
  const prefixed = /^(npm|pub\.dev|pub|flutter):(.+)$/.exec(text);
  if (prefixed) {
    const ecosystem: LibraryEcosystem = prefixed[1] === 'npm' ? 'npm' : 'pub.dev';
    const packageName = normalizePackageName(prefixed[2], ecosystem);
    return packageName ? { ecosystem, packageName } : null;
  }
  if (text.startsWith('https://www.npmjs.com/package/') || text.startsWith('https://npmjs.com/package/')) {
    const rest = text.slice(text.indexOf('/package/') + '/package/'.length).split(/[?#]/)[0];
    const packageName = normalizePackageName(rest, 'npm');
    return packageName ? { ecosystem: 'npm', packageName } : null;
  }
  if (text.startsWith('https://pub.dev/packages/')) {
    const rest = text.slice('https://pub.dev/packages/'.length).split(/[?#]/)[0].replace(/\/+$/, '');
    const packageName = normalizePackageName(rest, 'pub.dev');
    return packageName ? { ecosystem: 'pub.dev', packageName } : null;
  }
  return null;
}

export function findLibraryCatalogItem(idOrPackage: unknown): LibraryCatalogItem | null {
  if (typeof idOrPackage !== 'string') return null;
  const key = idOrPackage.trim().toLowerCase();
  if (!key) return null;
  return LIBRARY_CATALOG.find((item) => item.id.toLowerCase() === key) ?? null;
}

export function deriveSdkIdFromPackage(packageName: string): string {
  const cleaned = packageName
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned.length >= 2) return cleaned.slice(0, 48).replace(/-+$/g, '');
  return `${cleaned || 'sdk'}-lib`.slice(0, 48);
}

function resolveSdkIdOption(itemPackage: string, options: BlockifyOptions): string {
  if (isNonEmptyString(options.sdkId)) return options.sdkId.trim().toLowerCase();
  return deriveSdkIdFromPackage(itemPackage);
}

function sdkIdError(sdkId: string): string | null {
  if (!SDK_ID_RE.test(sdkId)) return `sdkId("${sdkId}")는 소문자 영숫자/하이픈 2~64자여야 합니다.`;
  if (sdkId.startsWith('sys-') || sdkId.startsWith('mod-')) return 'sdkId는 예약 접두사(sys-, mod-)로 시작할 수 없습니다.';
  return null;
}

function toBlockArgs(args: LibraryArgSpec[]): CodockSdkBlockArg[] {
  return args.map((arg) => ({
    name: arg.name,
    type: arg.type,
    label: arg.label,
    default: arg.default,
    ...(arg.options ? { options: arg.options.map(([label, value]) => [label, value] as [string, string]) } : {}),
  }));
}

function buildManifest(
  sdkId: string,
  name: string,
  version: string,
  description: string,
  blocks: CodockSdkBlockDef[],
  targets: Array<'web-bdm' | 'flutter-bdm'>,
): CodockSdkManifest {
  return {
    schemaVersion: 1,
    id: sdkId,
    name: name.trim().slice(0, 48) || 'Library Block',
    version,
    description: description.trim().slice(0, 240),
    author: 'codock-library-blockify',
    blocks,
    exportTarget: {
      targets,
      bdmTier: 'third',
    },
  };
}

function normalizeVersionOption(options: BlockifyOptions): string {
  const v = isNonEmptyString(options.version) ? options.version.trim() : '1.0.0';
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v) ? v : '1.0.0';
}

function renderSnippet(block: CodockSdkBlockDef, mode: StudioMode, importLine: string): BlockifySnippet | null {
  const rendered = renderBlockCodeForStudio(block, mode);
  if (!rendered.ok) return null;
  const language: StudioLanguage = mode === 'flutter' ? 'dart' : 'typescript';
  const code = importLine ? `${importLine}\n${rendered.code}` : rendered.code;
  return { language, importLine, code: code.trimEnd() };
}

/**
 * Converts one offline-catalog library entry into a studio-exclusive SDK block
 * (Web-only for npm, Flutter-only for pub.dev) with manifest + import/call snippet.
 */
export function blockifyCatalogItem(
  itemOrId: LibraryCatalogItem | string,
  options: BlockifyOptions = {},
): BlockifyResult {
  const item = typeof itemOrId === 'string' ? findLibraryCatalogItem(itemOrId) : itemOrId;
  if (!item || typeof item !== 'object') {
    return { ok: false, error: '카탈로그에서 해당 라이브러리 항목을 찾을 수 없습니다.', notes: [] };
  }
  const sdkId = resolveSdkIdOption(item.packageName, options);
  const idErr = sdkIdError(sdkId);
  if (idErr) return { ok: false, error: idErr, notes: [] };
  const blockType = `ext_${sdkId.replace(/-/g, '_')}_${item.blockKey}`;
  if (!BLOCK_TYPE_RE.test(blockType) || !blockType.startsWith(`ext_${sdkId.replace(/-/g, '_')}_`)) {
    return {
      ok: false,
      error: `블록 타입("${blockType}")이 스키마 형식(ext_<sdk>_<이름>, 32/40자 상한)을 넘습니다. 더 짧은 sdkId를 지정하세요.`,
      notes: [],
    };
  }
  const isWeb = item.studioMode === 'web';
  const block: CodockSdkBlockDef = {
    type: blockType,
    label: item.label,
    category: item.title.slice(0, 32),
    color: item.color,
    tooltip: item.description.slice(0, 200),
    shape: item.shape,
    ...(item.output ? { output: item.output } : {}),
    platform: item.studioMode,
    args: toBlockArgs(item.args),
    ...(isWeb ? { codeTemplate: item.codeTemplate } : { dartCodeTemplate: item.dartCodeTemplate }),
    irHint: {
      targetApi: item.targetApi.slice(0, 80),
      summary: item.description.slice(0, 200),
      ...(isWeb ? {} : { dartEquivalent: item.dartCodeTemplate?.slice(0, 200) }),
    },
  };
  const manifest = buildManifest(
    sdkId,
    isNonEmptyString(options.sdkName) ? options.sdkName : item.title,
    normalizeVersionOption(options),
    item.description,
    [block],
    [isWeb ? 'web-bdm' : 'flutter-bdm'],
  );
  const snippet = renderSnippet(block, item.studioMode, isWeb ? item.importLine : item.dartImportLine || '');
  return {
    ok: true,
    block,
    manifest,
    snippets: snippet ? [snippet] : [],
    notes: [
      `${isWeb ? 'npm' : 'pub.dev'} 라이브러리 "${item.packageName}"을(를) ${isWeb ? 'Web 전용' : 'Flutter 전용'} 블록으로 만들었습니다.`,
      isWeb
        ? '반대 스튜디오(Flutter)에서는 이 블록이 자동으로 숨겨집니다.'
        : '반대 스튜디오(Web)에서는 이 블록이 자동으로 숨겨집니다.',
    ],
    source: { kind: 'catalog', id: item.id },
  };
}

export function findLibraryCommonPair(id: unknown): LibraryCommonPair | null {
  if (typeof id !== 'string') return null;
  const key = id.trim().toLowerCase().replace(/^(pair|common):/, '');
  if (!key) return null;
  return LIBRARY_COMMON_PAIRS.find((pair) => pair.id === key) ?? null;
}

/**
 * Merges a curated Web+Flutter library pair into ONE common block with both
 * `codeTemplate` (Web) and `dartCodeTemplate` (Flutter) so codock auto-converts.
 */
export function buildCommonPairBlockify(
  pairOrId: LibraryCommonPair | string,
  options: BlockifyOptions = {},
): BlockifyResult {
  const pair = typeof pairOrId === 'string' ? findLibraryCommonPair(pairOrId) : pairOrId;
  if (!pair || typeof pair !== 'object') {
    return { ok: false, error: '공통 라이브러리 쌍을 찾을 수 없습니다.', notes: [] };
  }
  const webItem = findLibraryCatalogItem(pair.webItemId);
  const flutterItem = findLibraryCatalogItem(pair.flutterItemId);
  if (!webItem || !flutterItem) {
    return { ok: false, error: '공통 쌍의 Web/Flutter 카탈로그 항목이 없습니다.', notes: [] };
  }
  const webArgs = webItem.args;
  const flutterArgs = flutterItem.args;
  const argsMatch =
    webArgs.length === flutterArgs.length &&
    webArgs.every((arg, i) => arg.name === flutterArgs[i].name && arg.type === flutterArgs[i].type);
  if (!argsMatch) {
    return { ok: false, error: '공통 쌍의 Web/Flutter 블록 인자가 일치하지 않아 자동 변환할 수 없습니다.', notes: [] };
  }
  const sdkId = resolveSdkIdOption(`common-${pair.id}`, options);
  const idErr = sdkIdError(sdkId);
  if (idErr) return { ok: false, error: idErr, notes: [] };
  const blockType = `ext_${sdkId.replace(/-/g, '_')}_${pair.blockKey}`;
  if (!BLOCK_TYPE_RE.test(blockType)) {
    return { ok: false, error: `블록 타입("${blockType}")이 스키마 형식(32/40자 상한)을 넘습니다.`, notes: [] };
  }
  const block: CodockSdkBlockDef = {
    type: blockType,
    label: `[공통] ${webItem.label.replace(/^\[[^\]]+\]\s*/, '')}`,
    category: pair.title.slice(0, 32),
    color: '#7C3AED',
    tooltip: pair.description.slice(0, 200),
    shape: webItem.shape,
    ...(webItem.output ? { output: webItem.output } : {}),
    platform: 'common',
    args: toBlockArgs(webArgs),
    codeTemplate: webItem.codeTemplate,
    dartCodeTemplate: flutterItem.dartCodeTemplate,
    irHint: {
      targetApi: webItem.targetApi.slice(0, 80),
      dartEquivalent: flutterItem.dartCodeTemplate?.slice(0, 200),
      summary: pair.description.slice(0, 200),
    },
  };
  const manifest = buildManifest(
    sdkId,
    isNonEmptyString(options.sdkName) ? options.sdkName : pair.title,
    normalizeVersionOption(options),
    pair.description,
    [block],
    ['web-bdm', 'flutter-bdm'],
  );
  const webSnippet = renderSnippet(block, 'web', webItem.importLine);
  const flutterSnippet = renderSnippet(block, 'flutter', flutterItem.dartImportLine || '');
  return {
    ok: true,
    block,
    manifest,
    snippets: [webSnippet, flutterSnippet].filter((s): s is BlockifySnippet => Boolean(s)),
    notes: [
      `공통 블록: Web은 "${webItem.packageName}", Flutter는 "${flutterItem.packageName}"으로 자동 변환됩니다.`,
      '스튜디오 모드를 바꾸면 같은 블록이 TS 또는 Dart 코드로 바뀝니다.',
    ],
    source: { kind: 'common-pair', id: pair.id },
  };
}

export interface CustomBlockifyInput {
  ecosystem: LibraryEcosystem | 'web' | 'flutter';
  packageName: string;
  fnName?: string;
  label?: string;
  argName?: string;
  argDefault?: string;
  sdkId?: string;
  title?: string;
  version?: string;
}

function blockKeyFromFn(fnName: string, fallback: string): string {
  const key = fnName
    .replace(/\$/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const cleaned = key.replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function camelFromPackage(packageName: string): string {
  const parts = packageName.replace(/^@/, '').split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const camel = parts
    .map((part, i) => (i === 0 ? part.toLowerCase() : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()))
    .join('');
  return /^[A-Za-z_$][A-Za-z0-9_$]{0,40}$/.test(camel) ? camel : 'callLibrary';
}

/**
 * Generic blockify for libraries that are NOT in the offline catalog:
 * accepts `npm:<pkg>` / `pub.dev:<pkg>` strings or a `CustomBlockifyInput` object.
 * The generated block targets the matching studio only (npm → Web, pub.dev → Flutter).
 */
export function blockifyCustomSpec(input: unknown, options: BlockifyOptions = {}): BlockifyResult {
  let spec: CustomBlockifyInput | null = null;
  if (typeof input === 'string') {
    const parsed = parseLibraryQuery(input);
    if (parsed) spec = { ecosystem: parsed.ecosystem, packageName: parsed.packageName };
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    const ecoRaw = typeof record.ecosystem === 'string' ? record.ecosystem.trim().toLowerCase() : '';
    const ecosystem: LibraryEcosystem | null =
      ecoRaw === 'npm' || ecoRaw === 'web' ? 'npm' : ecoRaw === 'pub.dev' || ecoRaw === 'pub' || ecoRaw === 'flutter' ? 'pub.dev' : null;
    if (ecosystem) {
      const packageName = normalizePackageName(record.packageName, ecosystem);
      if (packageName) {
        spec = {
          ecosystem,
          packageName,
          ...(isNonEmptyString(record.fnName) ? { fnName: record.fnName.trim() } : {}),
          ...(isNonEmptyString(record.label) ? { label: record.label.trim() } : {}),
          ...(isNonEmptyString(record.argName) ? { argName: record.argName.trim() } : {}),
          ...(typeof record.argDefault === 'string' ? { argDefault: record.argDefault } : {}),
          ...(isNonEmptyString(record.sdkId) ? { sdkId: record.sdkId.trim() } : {}),
          ...(isNonEmptyString(record.title) ? { title: record.title.trim() } : {}),
          ...(isNonEmptyString(record.version) ? { version: record.version.trim() } : {}),
        };
      }
    }
  }
  if (!spec) {
    return {
      ok: false,
      error: '사용자 지정 블록화는 "npm:<패키지>" 또는 "pub.dev:<패키지>" 형식이 필요합니다.',
      notes: [],
    };
  }
  const ecosystemIsNpm = spec.ecosystem === 'npm' || spec.ecosystem === 'web';
  const packageName = spec.packageName;
  if (!packageName) {
    return { ok: false, error: '패키지 이름이 올바르지 않습니다.', notes: [] };
  }
  const fnName = isNonEmptyString(spec.fnName) ? spec.fnName : ecosystemIsNpm ? camelFromPackage(packageName) : packageName.replace(/-/g, '_');
  if (!FN_NAME_RE.test(fnName) || FORBIDDEN_PACKAGE_TOKENS.has(fnName.toLowerCase())) {
    return { ok: false, error: `함수 이름("${fnName}")이 올바르지 않습니다.`, notes: [] };
  }
  const argName = isNonEmptyString(spec.argName) && ARG_NAME_RE.test(spec.argName) ? spec.argName : 'VALUE';
  const argDefault = typeof spec.argDefault === 'string' ? spec.argDefault : '';
  const sdkId = resolveSdkIdOption(packageName, {
    ...options,
    ...(spec.sdkId ? { sdkId: spec.sdkId } : {}),
  });
  const idErr = sdkIdError(sdkId);
  if (idErr) return { ok: false, error: idErr, notes: [] };
  const blockKey = blockKeyFromFn(fnName, 'call');
  const blockType = `ext_${sdkId.replace(/-/g, '_')}_${blockKey}`;
  if (!BLOCK_TYPE_RE.test(blockType) || !blockType.startsWith(`ext_${sdkId.replace(/-/g, '_')}_`)) {
    return { ok: false, error: `블록 타입("${blockType}")이 스키마 형식(32/40자 상한)을 넘습니다.`, notes: [] };
  }
  const title = isNonEmptyString(spec.title) ? spec.title : packageName;
  const label = isNonEmptyString(spec.label) ? spec.label.slice(0, 120) : `[${packageName}] ${fnName} %1`;
  const description = `사용자 지정 블록화: ${packageName}의 ${fnName} 호출`;
  const isWeb = ecosystemIsNpm;
  const importLine = isWeb
    ? fnName === camelFromPackage(packageName)
      ? `import ${fnName} from '${packageName}';`
      : `import { ${fnName} } from '${packageName}';`
    : `import 'package:${packageName}/${packageName}.dart';`;
  const template = `${fnName}({{${argName}}})`;
  const block: CodockSdkBlockDef = {
    type: blockType,
    label,
    category: title.slice(0, 32),
    color: isWeb ? WEB_COLOR : FLUTTER_COLOR,
    tooltip: description.slice(0, 200),
    shape: 'value',
    platform: isWeb ? 'web' : 'flutter',
    args: [{ name: argName, type: 'string', label: '인자', default: argDefault }],
    ...(isWeb ? { codeTemplate: template } : { dartCodeTemplate: template }),
    irHint: { targetApi: `${packageName}.${fnName}`.slice(0, 80), summary: description.slice(0, 200) },
  };
  const manifest = buildManifest(
    sdkId,
    isNonEmptyString(spec.title) ? spec.title : isNonEmptyString(options.sdkName) ? options.sdkName : title,
    normalizeVersionOption({ ...options, ...(spec.version ? { version: spec.version } : {}) }),
    description,
    [block],
    [isWeb ? 'web-bdm' : 'flutter-bdm'],
  );
  // CDK-R80-06: never hand back a manifest that the loader's own validator would reject
  // (e.g. over-long argDefault, HTML in label, forbidden fnName in the generated template).
  const selfCheck = validateCodockSdkManifest(manifest);
  if (!selfCheck.valid) {
    return {
      ok: false,
      error: `생성된 블록이 코독 SDK 스키마 검증을 통과하지 못했습니다: ${selfCheck.errors.slice(0, 2).join(' / ')}`,
      notes: [],
    };
  }
  const snippet = renderSnippet(block, isWeb ? 'web' : 'flutter', importLine);
  return {
    ok: true,
    block,
    manifest,
    snippets: snippet ? [snippet] : [],
    notes: [
      '오프라인 카탈로그에 없는 라이브러리라 일반 호출 블록으로 만들었습니다.',
      isWeb
        ? '실제 사용하는 export 이름·인자에 맞게 label과 codeTemplate을 조정하세요.'
        : 'pub.dev 패키지의 실제 라이브러리 경로가 다르면 dartImportLine을 조정하세요.',
    ],
    source: { kind: 'custom', id: `${spec.ecosystem}:${packageName}` },
  };
}

/**
 * One-call entry point for the UI query box:
 *  - "common:<pairId>" or a pair id → common block (web + flutter pair)
 *  - exact catalog item id ("npm:axios#get_text") → that entry
 *  - "<eco>:<pkg>" or npmjs/pub.dev URL → matching catalog entry, else custom block
 *  - free text → catalog search (1 hit = blockified, many = candidates, none = error hint)
 */
export function blockifyFromQuery(raw: unknown, options: BlockifyOptions = {}): BlockifyResult {
  if (!isNonEmptyString(raw)) {
    return { ok: false, error: '라이브러리 이름이나 패키지(npm:<pkg> / pub.dev:<pkg>)를 입력하세요.', notes: [] };
  }
  const text = raw.trim();
  const lower = text.toLowerCase();

  if (lower.startsWith('common:') || lower.startsWith('pair:')) {
    return buildCommonPairBlockify(lower, options);
  }
  const exactItem = findLibraryCatalogItem(lower);
  if (exactItem) return blockifyCatalogItem(exactItem, options);

  const parsed = parseLibraryQuery(text);
  if (parsed) {
    const matches = LIBRARY_CATALOG.filter(
      (item) => item.ecosystem === parsed.ecosystem && item.packageName === parsed.packageName,
    );
    if (matches.length === 1) return blockifyCatalogItem(matches[0], options);
    if (matches.length > 1) {
      return {
        ok: false,
        error: `"${parsed.packageName}"에는 여러 블록이 있습니다. 사용할 항목을 선택하세요.`,
        candidates: matches.map(toCandidate),
        notes: [],
      };
    }
    return blockifyCustomSpec(text, options);
  }

  const pair = findLibraryCommonPair(lower);
  if (pair) return buildCommonPairBlockify(pair, options);

  const hits = searchLibraryCatalog(text);
  if (hits.length === 1) return blockifyCatalogItem(hits[0], options);
  if (hits.length > 1) {
    return {
      ok: false,
      error: `"${text}" 검색 결과가 ${hits.length}개입니다. 항목을 선택하거나 "npm:<패키지>" / "pub.dev:<패키지>"로 입력하세요.`,
      candidates: hits.map(toCandidate),
      notes: [],
    };
  }
  return {
    ok: false,
    error: `"${text}"을(를) 찾지 못했습니다. 오프라인 카탈로그에 없는 라이브러리는 "npm:<패키지>" 또는 "pub.dev:<패키지>"로 입력하세요.`,
    notes: [],
  };
}

export function formatBlockJson(block: unknown): string {
  if (!block || typeof block !== 'object') return '{}';
  try {
    return JSON.stringify(block, null, 2);
  } catch {
    // Non-serializable input (e.g. circular object) — return an empty JSON object.
    return '{}';
  }
}

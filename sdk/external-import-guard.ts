/**
 * Track 72 / Round 97 — External code & package import boundary pre-check.
 *
 * Pure TypeScript helper (no Node/DOM/Electron APIs) that detects external imports from
 * TypeScript/JavaScript/Dart source, `package.json` fragments, `pubspec.yaml` fragments and
 * `project.meta.npmDependencies`, then assesses compatibility for the three Codock targets:
 *
 *   - electron-app   : 가능     (React/web UI · npm packages · Node.js built-ins)
 *   - bodock-web     : 조건부   (browser-safe React/npm only, allow-list + single-HTML inline bundle;
 *                                Node built-ins, forbidden APIs and Flutter/pub imports are blocked)
 *   - bodock-flutter : 불가     (flutter_eval 1.0.1 + bodock_root bridge widgets/calls only;
 *                                external pub.dev modules, Flutter widget packages, npm/Node imports are blocked)
 *
 * The boundary follows the Gemini 1st-round review (`gemini_raw_02_codock_ecosystem.md` §3).
 * Detection is a lexical pre-check (comments stripped, string literals kept) and is not a substitute
 * for a full bundler/compiler pass — messages are fixed Korean guidance strings suitable for UI.
 */

import { stripCodeComments } from './bdm-manifest';

export type ExternalImportPlatform = 'electron-app' | 'bodock-web' | 'bodock-flutter';

export type ExternalImportSupportLevel = 'supported' | 'conditional' | 'blocked';

export type ExternalImportEcosystem = 'npm' | 'node' | 'flutter' | 'dart' | 'unknown';

export type ExternalImportCategory =
  | 'react-ui'
  | 'npm-package'
  | 'node-builtin'
  | 'flutter-widget'
  | 'pub-package'
  | 'flutter-sdk'
  | 'bodock-bridge'
  | 'dart-core'
  | 'unknown';

export type ExternalImportForm =
  | 'import'
  | 'export'
  | 'dynamic-import'
  | 'require'
  | 'dart-import'
  | 'dart-export'
  | 'npm-marker'
  | 'package.json'
  | 'pubspec.yaml'
  | 'npmDependencies';

export interface ClassifiedExternalSpecifier {
  specifier: string;
  packageName: string;
  ecosystem: ExternalImportEcosystem;
  category: ExternalImportCategory;
  /** `package:flutter/material.dart`, `package:bodock_root/bridge.dart`, `dart:convert` */
  isBuiltinAllowed: boolean;
}

export interface ExternalImportItem extends ClassifiedExternalSpecifier {
  source: 'code' | 'package.json' | 'pubspec.yaml' | 'npmDependencies';
  form: ExternalImportForm;
  /** 1-based source line (0 for dependency records without a line). */
  line: number;
  isDevDependency?: boolean;
  version?: string;
  snippet?: string;
}

export interface ExternalImportBlockedItem {
  packageName: string;
  specifier: string;
  category: ExternalImportCategory;
  source: ExternalImportItem['source'];
  form: ExternalImportForm;
  reasonKo: string;
}

export interface ExternalImportConditionalItem extends ExternalImportBlockedItem {}

export interface ExternalImportPlatformAssessment {
  platform: ExternalImportPlatform;
  level: ExternalImportSupportLevel;
  levelKo: '가능' | '조건부' | '불가';
  /** true when the level is not `blocked` */
  compatible: boolean;
  boundaryKo: string;
  headlineKo: string;
  guidanceKo: string[];
  reasonsKo: string[];
  supportedItems: string[];
  conditionalItems: ExternalImportConditionalItem[];
  blockedItems: ExternalImportBlockedItem[];
}

export interface ExternalImportAnalysisInput {
  code?: string;
  language?: 'ts' | 'js' | 'dart' | 'auto';
  packageJson?: string;
  pubspecYaml?: string;
  npmDependencies?: Record<string, string>;
}

export interface ExternalImportAnalysisResult {
  /** Every detected non-relative import (including allowed SDK/bridge built-ins). */
  detected: ExternalImportItem[];
  /** External dependencies that need a platform compatibility decision (built-ins excluded). */
  externalItems: ExternalImportItem[];
  platforms: Record<ExternalImportPlatform, ExternalImportPlatformAssessment>;
  summaryKo: string;
  recommendedPlatforms: ExternalImportPlatform[];
  errors: string[];
}

/* ───────────────────────────── constants ───────────────────────────── */

export const EXTERNAL_IMPORT_PLATFORMS: readonly ExternalImportPlatform[] = [
  'electron-app',
  'bodock-web',
  'bodock-flutter',
];

export const EXTERNAL_IMPORT_PLATFORM_LABELS_KO: Readonly<Record<ExternalImportPlatform, string>> = {
  'electron-app': 'Electron 독립 앱 (electron-app)',
  'bodock-web': 'Bo-dock 웹 모듈 (bodock-web · .web.BDM)',
  'bodock-flutter': 'Bo-dock Flutter 모듈 (bodock-flutter · .flutter.BDM)',
};

export const EXTERNAL_IMPORT_PLATFORM_BOUNDARY_KO: Readonly<Record<ExternalImportPlatform, string>> = {
  'electron-app':
    '가능 — Electron 독립 앱은 React/웹 UI, npm 패키지, Node.js 내장 모듈을 사용할 수 있습니다. 단 .BDM 스토어 제출 대상은 아닙니다.',
  'bodock-web':
    '조건부 — 브라우저에서 안전한 React/순수 JS 패키지만 허용 목록과 단일 HTML 인라인 번들(esbuild) 범위에서 가능합니다. Node.js 내장 모듈·금지 API·Flutter/pub 불가.',
  'bodock-flutter':
    '불가 — flutter_eval 1.0.1과 bodock_root 브리지에 미리 등록된 위젯/호출만 사용할 수 있으며, 외부 pub.dev 모듈·Flutter 위젯 패키지·npm/Node import는 불가합니다.',
};

export const EXTERNAL_IMPORT_PLATFORM_GUIDANCE_KO: Readonly<Record<ExternalImportPlatform, readonly string[]>> = {
  'electron-app': [
    'Electron 독립 앱은 useNodeJs·npmDependencies로 React/npm/Node.js 생태계를 사용할 수 있습니다.',
    'Electron 앱은 .BDM 스토어 제출 대상이 아니므로, .web.BDM/.flutter.BDM으로 내보내려면 금지 API와 외부 의존성을 제거해야 합니다.',
  ],
  'bodock-web': [
    '브라우저에서 안전한 React/순수 JS 패키지만 허용 목록과 단일 HTML 인라인 번들(esbuild) 범위에서 조건부로 사용할 수 있습니다.',
    'Node.js 내장 모듈(fs, path, child_process 등)과 파일·네트워크·인증 API는 .web.BDM 샌드박스에서 차단됩니다.',
    'Flutter 위젯과 pub.dev 모듈은 .web.BDM에서 사용할 수 없습니다.',
    '스토어 제출 전 scripts/validate-bdm-for-store.mjs로 권한·금지 API·크기를 다시 검사하세요.',
  ],
  'bodock-flutter': [
    'Flutter(.flutter.BDM)는 flutter_eval 1.0.1 + bodock_root 브리지에 미리 등록된 위젯/호출만 사용할 수 있습니다.',
    '외부 pub.dev 모듈과 미브리지 Flutter 위젯은 컴파일·실행되지 않습니다.',
    '외부 패키지가 꼭 필요하면 Electron 독립 앱 또는 bodock-web(조건부)으로 설계를 검토하세요.',
  ],
};

/** Node.js built-in module names (without the `node:` prefix). */
export const NODE_BUILTIN_MODULES: ReadonlySet<string> = new Set([
  'assert',
  'assert/strict',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'dns/promises',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'inspector/promises',
  'module',
  'net',
  'os',
  'path',
  'path/posix',
  'path/win32',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'readline/promises',
  'repl',
  'sea',
  'sqlite',
  'stream',
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'sys',
  'test',
  'timers',
  'timers/promises',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'util/types',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
]);

/**
 * Allowed built-in Dart/Flutter imports inside a Codock `.flutter.BDM`:
 * safe core Dart libraries used by generated code plus the flutter_eval material binding
 * and the Bo-dock `bodock_root` bridge. `dart:io`, `dart:html`, `dart:ffi` and any external
 * `package:` import are NOT allowed.
 */
export const FLUTTER_BDM_ALLOWED_IMPORTS: readonly string[] = [
  'dart:async',
  'dart:collection',
  'dart:convert',
  'dart:core',
  'dart:math',
  'dart:typed_data',
  'package:flutter/material.dart',
  'package:bodock_root/bridge.dart',
];

const NODE_BUILTIN_TOP_LEVEL: ReadonlySet<string> = new Set(
  Array.from(NODE_BUILTIN_MODULES).map((name) => name.split('/')[0])
);

const NODE_PREFIX_BUILTIN_RE = /^node:[a-z0-9_/-]+$/i;

const REACT_UI_PACKAGE_RE =
  /^(?:react|react-dom|preact|vue|svelte|solid-js|@angular\/core|next|nuxt|@mui\/[\w.-]+|@chakra-ui\/[\w.-]+|@mantine\/[\w.-]+|@radix-ui\/[\w.-]+|@headlessui\/[\w.-]+|@nextui-org\/[\w.-]+|@heroui\/[\w.-]+|antd|framer-motion|lucide-react|react-[\w.-]+|@emotion\/[\w.-]+|styled-components|zustand|jotai|recoil|redux|react-redux|@reduxjs\/[\w.-]+|@tanstack\/[\w.-]+|clsx|classnames)$/i;

const FLUTTER_WIDGET_PACKAGE_RE =
  /^(?:provider|riverpod|flutter_riverpod|hooks_riverpod|bloc|flutter_bloc|get|go_router|material_ui|cupertino_icons|google_fonts|lottie|flutter_svg|animations|shimmer|awesome_dialog|gap|flutter_rating_bar|carousel_slider|syncfusion_flutter_[\w]+|flutter_(?!lints$|test$|localizations$|pub$|driver$|launcher_icons$|native_splash$)[\w]+)$/i;

const STATIC_IMPORT_RE =
  /\b(import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+|\s*)(['"])([^'"\r\n]+)\2/g;

const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"])([^'"\r\n]+)\1\s*\)/g;

const REQUIRE_RE = /\brequire\s*\(\s*(['"])([^'"\r\n]+)\1\s*\)/g;

const NPM_MARKER_RE = /^[ \t]*\/\/[ \t]*@codock-npm:[ \t]*(\S+)/gm;

const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/* ───────────────────────────── helpers ───────────────────────────── */

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isNodeBuiltinName(name: string): boolean {
  const raw = String(name ?? '').trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith('node:')) {
    return NODE_PREFIX_BUILTIN_RE.test(raw);
  }
  if (NODE_BUILTIN_MODULES.has(raw)) return true;
  const top = raw.split('/')[0];
  return NODE_BUILTIN_TOP_LEVEL.has(top);
}

export function isNodeBuiltinSpecifier(specifier: string): boolean {
  const raw = String(specifier ?? '').trim();
  if (!raw) return false;
  if (raw.startsWith('node:')) return NODE_PREFIX_BUILTIN_RE.test(raw);
  if (raw.startsWith('.') || raw.startsWith('/') || raw.startsWith('package:') || raw.startsWith('dart:')) {
    return false;
  }
  return isNodeBuiltinName(raw);
}

export function isRelativeOrUrlSpecifier(specifier: string): boolean {
  const raw = String(specifier ?? '').trim();
  if (!raw) return true;
  if (raw === '.' || raw === '..') return true;
  if (raw.startsWith('./') || raw.startsWith('../') || raw.startsWith('/') || raw.startsWith('#')) return true;
  if (/^(?:https?|data|blob|asset|about|javascript):/i.test(raw)) return true;
  // Dart relative imports/exports have no scheme and end with `.dart` (e.g. `import 'helper.dart';`).
  if (/\.dart$/i.test(raw) && !raw.includes(':')) return true;
  return false;
}

export function normalizePackageName(specifier: string): string {
  const raw = String(specifier ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('node:')) return raw.slice('node:'.length).split('/')[0].toLowerCase();
  if (raw.startsWith('package:')) return raw.slice('package:'.length).split('/')[0];
  if (raw.startsWith('dart:')) return raw;
  if (raw.startsWith('@')) {
    const parts = raw.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : raw;
  }
  return raw.split('/')[0].toLowerCase();
}

/**
 * Classifies any module specifier (JS/TS import, Dart directive, package.json dependency,
 * pubspec dependency) into ecosystem/category used by the platform boundary.
 */
export function classifyExternalSpecifier(
  specifier: string,
  options?: { ecosystemHint?: 'npm' | 'flutter' | 'dart' }
): ClassifiedExternalSpecifier {
  const raw = String(specifier ?? '').trim();
  if (raw.startsWith('node:')) {
    const name = raw.slice('node:'.length).split('/')[0];
    return {
      specifier: raw,
      packageName: name,
      ecosystem: 'node',
      category: 'node-builtin',
      isBuiltinAllowed: false,
    };
  }
  if (raw.startsWith('dart:')) {
    return {
      specifier: raw,
      packageName: raw,
      ecosystem: 'dart',
      category: 'dart-core',
      isBuiltinAllowed: true,
    };
  }
  if (raw.startsWith('package:')) {
    const rest = raw.slice('package:'.length);
    const name = rest.split('/')[0];
    if (name === 'flutter') {
      return {
        specifier: raw,
        packageName: name,
        ecosystem: 'flutter',
        category: 'flutter-sdk',
        isBuiltinAllowed: true,
      };
    }
    if (name === 'bodock_root') {
      return {
        specifier: raw,
        packageName: name,
        ecosystem: 'flutter',
        category: 'bodock-bridge',
        isBuiltinAllowed: true,
      };
    }
    const isWidget = FLUTTER_WIDGET_PACKAGE_RE.test(name);
    return {
      specifier: raw,
      packageName: name,
      ecosystem: 'flutter',
      category: isWidget ? 'flutter-widget' : 'pub-package',
      isBuiltinAllowed: false,
    };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    // file:, git:, github:, link:, portal:, workspace: and other non-registry specifiers.
    return {
      specifier: raw,
      packageName: normalizePackageName(raw),
      ecosystem: 'unknown',
      category: 'unknown',
      isBuiltinAllowed: false,
    };
  }
  const name = normalizePackageName(raw);
  if (options?.ecosystemHint === 'flutter') {
    const isWidget = FLUTTER_WIDGET_PACKAGE_RE.test(name);
    return {
      specifier: raw,
      packageName: name,
      ecosystem: 'flutter',
      category: isWidget ? 'flutter-widget' : 'pub-package',
      isBuiltinAllowed: false,
    };
  }
  if (options?.ecosystemHint === 'npm') {
    // Registry dependencies (package.json / npmDependencies) are npm packages even when their
    // name matches a Node.js built-in module (e.g. `buffer` polyfill).
    return {
      specifier: raw,
      packageName: name,
      ecosystem: 'npm',
      category: REACT_UI_PACKAGE_RE.test(name) ? 'react-ui' : 'npm-package',
      isBuiltinAllowed: false,
    };
  }
  if (isNodeBuiltinName(name)) {
    return {
      specifier: raw,
      packageName: name,
      ecosystem: 'node',
      category: 'node-builtin',
      isBuiltinAllowed: false,
    };
  }
  if (REACT_UI_PACKAGE_RE.test(name)) {
    return {
      specifier: raw,
      packageName: name,
      ecosystem: 'npm',
      category: 'react-ui',
      isBuiltinAllowed: false,
    };
  }
  return {
    specifier: raw,
    packageName: name,
    ecosystem: 'npm',
    category: 'npm-package',
    isBuiltinAllowed: false,
  };
}

function makeItem(
  classified: ClassifiedExternalSpecifier,
  meta: {
    source: ExternalImportItem['source'];
    form: ExternalImportForm;
    line: number;
    isDevDependency?: boolean;
    version?: string;
    snippet?: string;
  }
): ExternalImportItem {
  return {
    ...classified,
    source: meta.source,
    form: meta.form,
    line: meta.line,
    ...(meta.isDevDependency !== undefined ? { isDevDependency: meta.isDevDependency } : {}),
    ...(meta.version !== undefined ? { version: meta.version } : {}),
    ...(meta.snippet !== undefined ? { snippet: meta.snippet } : {}),
  };
}

/* ───────────────────────────── code scanning ───────────────────────────── */

/**
 * Detects non-relative imports from JS/TS/Dart source:
 * static `import`/`export ... from`, dynamic `import()`, CommonJS `require()`,
 * Dart `import`/`export 'package:...'` directives, and `// @codock-npm: pkg@ver` markers.
 * Comments are stripped first; relative imports and URLs are skipped.
 */
export function detectExternalImports(
  rawCode: string,
  options?: { includeBuiltins?: boolean }
): ExternalImportItem[] {
  const original = String(rawCode ?? '');
  if (!original.trim()) return [];
  const includeBuiltins = options?.includeBuiltins !== false;
  const code = stripCodeComments(original);
  const items: ExternalImportItem[] = [];

  const pushSpecifier = (
    specifier: string,
    form: ExternalImportForm,
    matchIndex: number,
    matchText: string
  ): void => {
    const spec = String(specifier ?? '').trim();
    if (!spec || isRelativeOrUrlSpecifier(spec)) return;
    const classified = classifyExternalSpecifier(spec);
    if (!includeBuiltins && classified.isBuiltinAllowed) return;
    items.push(
      makeItem(classified, {
        source: 'code',
        form,
        line: lineNumberAt(code, matchIndex),
        snippet: matchText.slice(0, 160),
      })
    );
  };

  for (const match of code.matchAll(STATIC_IMPORT_RE)) {
    const keyword = match[1];
    const spec = match[3];
    const isDart = spec.startsWith('package:') || spec.startsWith('dart:');
    const form: ExternalImportForm = isDart
      ? keyword === 'export'
        ? 'dart-export'
        : 'dart-import'
      : keyword === 'export'
        ? 'export'
        : 'import';
    pushSpecifier(spec, form, match.index ?? 0, match[0]);
  }

  for (const match of code.matchAll(DYNAMIC_IMPORT_RE)) {
    pushSpecifier(match[2], 'dynamic-import', match.index ?? 0, match[0]);
  }

  for (const match of code.matchAll(REQUIRE_RE)) {
    pushSpecifier(match[2], 'require', match.index ?? 0, match[0]);
  }

  // `// @codock-npm: pkg@ver` is a comment marker intentionally produced by codock_npm_import,
  // so scan the original source (comments are otherwise ignored above).
  for (const match of original.matchAll(NPM_MARKER_RE)) {
    const token = String(match[1] ?? '').trim().replace(/[;,]+$/g, '');
    if (!token) continue;
    let name = token;
    let version: string | undefined;
    const at = token.lastIndexOf('@');
    if (at > 0) {
      name = token.slice(0, at);
      version = token.slice(at + 1) || undefined;
    }
    const classified = classifyExternalSpecifier(name, { ecosystemHint: 'npm' });
    if (!includeBuiltins && classified.isBuiltinAllowed) continue;
    items.push(
      makeItem(classified, {
        source: 'code',
        form: 'npm-marker',
        line: lineNumberAt(original, match.index ?? 0),
        ...(version !== undefined ? { version } : {}),
        snippet: match[0].trim().slice(0, 160),
      })
    );
  }

  return items;
}

/* ───────────────────────────── manifest snippets ───────────────────────────── */

export interface ExternalDependencyParseResult {
  items: ExternalImportItem[];
  errors: string[];
}

/** Parses a `package.json` text fragment and returns runtime/dev npm dependencies. */
export function parsePackageJsonExternalDependencies(text: string): ExternalDependencyParseResult {
  const errors: string[] = [];
  const items: ExternalImportItem[] = [];
  const raw = String(text ?? '').trim();
  if (!raw) return { items, errors };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    errors.push('package.json을 JSON으로 읽을 수 없습니다. 형식(쉼표·따옴표)을 확인해 주세요.');
    return { items, errors };
  }
  if (!isPlainRecord(parsed)) {
    errors.push('package.json의 최상위 값은 객체여야 합니다.');
    return { items, errors };
  }
  const sections: Array<{ key: string; dev: boolean }> = [
    { key: 'dependencies', dev: false },
    { key: 'peerDependencies', dev: false },
    { key: 'optionalDependencies', dev: false },
    { key: 'devDependencies', dev: true },
  ];
  const rawLines = raw.split(/\r?\n/);
  for (const section of sections) {
    const value = parsed[section.key];
    if (!isPlainRecord(value)) continue;
    for (const [name, version] of Object.entries(value)) {
      if (FORBIDDEN_PROTO_KEYS.has(name)) continue;
      const pkg = name.trim();
      if (!pkg || typeof version !== 'string') continue;
      const classified = classifyExternalSpecifier(pkg, { ecosystemHint: 'npm' });
      const lineIndex = rawLines.findIndex((line) => line.includes(`"${pkg}"`));
      items.push(
        makeItem(classified, {
          source: 'package.json',
          form: 'package.json',
          line: lineIndex >= 0 ? lineIndex + 1 : 0,
          version: version.trim(),
          isDevDependency: section.dev,
          snippet: `"${pkg}": "${version.trim()}"`,
        })
      );
    }
  }
  return { items, errors };
}

/**
 * Parses a `pubspec.yaml` text fragment. Only direct dependency entries under
 * `dependencies:` / `dev_dependencies:` are read; `flutter`/`flutter_test` SDK entries and
 * `bodock_root` (Bo-dock bridge) are skipped.
 */
export function parsePubspecExternalDependencies(text: string): ExternalDependencyParseResult {
  const errors: string[] = [];
  const items: ExternalImportItem[] = [];
  const raw = String(text ?? '');
  if (!raw.trim()) return { items, errors };
  const lines = raw.split(/\r?\n/);
  let section: 'dependencies' | 'dev_dependencies' | null = null;
  let entryIndent: number | null = null;
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      const header = trimmed.match(/^(dependencies|dev_dependencies)\s*:\s*(?:#.*)?$/);
      if (header) {
        section = header[1] as 'dependencies' | 'dev_dependencies';
        entryIndent = null;
        continue;
      }
      section = null;
      entryIndent = null;
      continue;
    }
    if (!section) continue;
    if (entryIndent === null) entryIndent = indent;
    if (indent < entryIndent) {
      // A less-indented top-level line ended the section (defensive; indent 0 handled above).
      section = null;
      entryIndent = null;
      continue;
    }
    if (indent > entryIndent) continue; // nested property such as `sdk: flutter` or `version:`
    const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
    if (!m) continue;
    const name = m[1];
    const rest = m[2].replace(/\s+#.*$/, '').trim();
    const isDev = section === 'dev_dependencies';
    if (name === 'flutter' || name === 'flutter_test' || name === 'flutter_localizations') continue;
    if (name === 'sdk' || name === 'version' || name === 'path' || name === 'git' || name === 'hosted') continue;
    if (name === 'bodock_root') continue;
    if (rest.startsWith('sdk:')) continue;
    if (seen.has(`${section}:${name}`)) continue;
    seen.add(`${section}:${name}`);
    const classified = classifyExternalSpecifier(name, { ecosystemHint: 'flutter' });
    items.push(
      makeItem(classified, {
        source: 'pubspec.yaml',
        form: 'pubspec.yaml',
        line: i + 1,
        version: rest || undefined,
        isDevDependency: isDev,
        snippet: trimmed.slice(0, 160),
      })
    );
  }
  return { items, errors };
}

/** Converts `project.meta.npmDependencies` (`{ pkg: '^1.0.0' }`) to import items. */
export function detectNpmDependencyRecord(record: Record<string, string> | undefined): ExternalImportItem[] {
  if (!isPlainRecord(record)) return [];
  const items: ExternalImportItem[] = [];
  for (const [name, version] of Object.entries(record)) {
    if (FORBIDDEN_PROTO_KEYS.has(name)) continue;
    const pkg = name.trim();
    if (!pkg || typeof version !== 'string') continue;
    const classified = classifyExternalSpecifier(pkg, { ecosystemHint: 'npm' });
    items.push(
      makeItem(classified, {
        source: 'npmDependencies',
        form: 'npmDependencies',
        line: 0,
        version: version.trim(),
        snippet: `${pkg}: ${version.trim()}`,
      })
    );
  }
  return items;
}

/* ───────────────────────────── platform assessment ───────────────────────────── */

interface ItemJudgement {
  level: ExternalImportSupportLevel;
  reasonKo: string;
}

/**
 * Per-item compatibility boundary. Kept as a pure lookup so the same wording is used in tests,
 * UI previews and reports.
 */
export function judgeExternalImportItemForPlatform(
  item: ExternalImportItem,
  platform: ExternalImportPlatform
): ItemJudgement {
  if (item.isBuiltinAllowed) {
    if (platform === 'bodock-flutter') {
      return {
        level: 'supported',
        reasonKo: 'Flutter(.flutter.BDM) 내장 브리지/Flutter SDK 범위 안의 import입니다.',
      };
    }
    return {
      level: 'blocked',
      reasonKo: 'Dart/Flutter 내장 import는 JS/TS 기반 플랫폼에서 실행할 수 없습니다.',
    };
  }

  if (item.isDevDependency) {
    return {
      level: 'supported',
      reasonKo: '개발 전용(devDependencies) 의존성은 런타임 번들에 포함되지 않습니다.',
    };
  }

  const category = item.category;
  if (category === 'react-ui') {
    if (platform === 'electron-app') {
      return { level: 'supported', reasonKo: 'React/웹 UI 컴포넌트는 Electron 독립 앱에서 사용할 수 있습니다.' };
    }
    if (platform === 'bodock-web') {
      return {
        level: 'conditional',
        reasonKo:
          '브라우저용 React UI는 허용 목록 + 단일 HTML 인라인 번들(esbuild) 범위에서 조건부로 사용할 수 있습니다. BodockSDK 전역·샌드박스 제약을 지켜야 합니다.',
      };
    }
    return {
      level: 'blocked',
      reasonKo:
        'Flutter(.flutter.BDM)는 flutter_eval 1.0.1 브리지에 등록된 위젯만 사용할 수 있어 React UI를 직접 불러올 수 없습니다.',
    };
  }

  if (category === 'npm-package') {
    if (platform === 'electron-app') {
      return { level: 'supported', reasonKo: 'npm 패키지와 Node.js 런타임을 Electron 독립 앱에서 사용할 수 있습니다.' };
    }
    if (platform === 'bodock-web') {
      return {
        level: 'conditional',
        reasonKo:
          '브라우저/순수 JS 패키지만 허용 목록과 인라인 번들 범위에서 조건부로 사용할 수 있으며, fs/net/auth 등 금지 API나 Node 내장 의존 패키지는 사용할 수 없습니다.',
      };
    }
    return { level: 'blocked', reasonKo: 'Flutter(.flutter.BDM)는 외부 npm 패키지를 지원하지 않습니다.' };
  }

  if (category === 'node-builtin') {
    if (platform === 'electron-app') {
      return { level: 'supported', reasonKo: 'Node.js 내장 모듈은 Electron 독립 앱에서 사용할 수 있습니다.' };
    }
    if (platform === 'bodock-web') {
      return {
        level: 'blocked',
        reasonKo:
          'Node.js 내장 모듈(fs, path, child_process 등)은 .web.BDM 샌드박스에서 차단되므로 사용할 수 없습니다.',
      };
    }
    return { level: 'blocked', reasonKo: 'Flutter(.flutter.BDM)는 Node.js 내장 모듈을 지원하지 않습니다.' };
  }

  if (category === 'flutter-widget') {
    if (platform === 'bodock-flutter') {
      return {
        level: 'blocked',
        reasonKo:
          '외부 Flutter 위젯 패키지는 flutter_eval 1.0.1에 미브리지되어 불가합니다. package:flutter/material.dart 등 내장 브리지 위젯만 사용할 수 있습니다.',
      };
    }
    if (platform === 'bodock-web') {
      return { level: 'blocked', reasonKo: '.web.BDM은 Flutter 위젯을 실행할 수 없습니다.' };
    }
    return { level: 'blocked', reasonKo: 'Electron 앱(JS/TS)은 Flutter 위젯을 직접 불러올 수 없습니다.' };
  }

  if (category === 'pub-package') {
    if (platform === 'bodock-flutter') {
      return {
        level: 'blocked',
        reasonKo:
          '외부 pub.dev 모듈은 지원되지 않습니다. flutter_eval 1.0.1과 bodock_root 브리지에 등록된 호출만 사용할 수 있습니다.',
      };
    }
    if (platform === 'bodock-web') {
      return { level: 'blocked', reasonKo: '.web.BDM은 Dart pub 패키지를 실행할 수 없습니다.' };
    }
    return { level: 'blocked', reasonKo: 'Electron 앱(JS/TS)은 Dart pub 패키지를 직접 불러올 수 없습니다.' };
  }

  if (platform === 'electron-app') {
    return {
      level: 'conditional',
      reasonKo: '알 수 없는 형식의 의존성입니다. Electron 앱에서 사용 전 패키지 형식과 라이선스를 확인하세요.',
    };
  }
  return {
    level: 'blocked',
    reasonKo: '알 수 없거나 지원되지 않는 형식의 의존성입니다. 지원되는 내장 API로 바꿔 주세요.',
  };
}

const LEVEL_RANK: Readonly<Record<ExternalImportSupportLevel, number>> = {
  supported: 0,
  conditional: 1,
  blocked: 2,
};

function levelKo(level: ExternalImportSupportLevel): '가능' | '조건부' | '불가' {
  if (level === 'supported') return '가능';
  if (level === 'conditional') return '조건부';
  return '불가';
}

function dedupeItems(items: ExternalImportItem[]): ExternalImportItem[] {
  const seen = new Set<string>();
  const out: ExternalImportItem[] = [];
  for (const item of items) {
    if (!item.packageName && !item.specifier) continue;
    // Dedupe across sources/forms: the same package imported in code and declared in
    // package.json/pubspec/npmDependencies counts once for platform assessment.
    const key = `${item.category}|${item.packageName}|${item.isDevDependency === true ? 'dev' : 'rt'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function assessExternalImportsForPlatform(
  items: ExternalImportItem[],
  platform: ExternalImportPlatform
): ExternalImportPlatformAssessment {
  const reasonsKo: string[] = [];
  const supportedItems: string[] = [];
  const conditionalItems: ExternalImportConditionalItem[] = [];
  const blockedItems: ExternalImportBlockedItem[] = [];
  let worst: ExternalImportSupportLevel = 'supported';

  for (const item of items) {
    const judgement = judgeExternalImportItemForPlatform(item, platform);
    if (LEVEL_RANK[judgement.level] > LEVEL_RANK[worst]) worst = judgement.level;
    if (judgement.level === 'supported') {
      supportedItems.push(item.packageName || item.specifier);
      continue;
    }
    const entry = {
      packageName: item.packageName || item.specifier,
      specifier: item.specifier,
      category: item.category,
      source: item.source,
      form: item.form,
      reasonKo: judgement.reasonKo,
    };
    if (judgement.level === 'conditional') conditionalItems.push(entry);
    else blockedItems.push(entry);
    if (!reasonsKo.includes(judgement.reasonKo)) reasonsKo.push(judgement.reasonKo);
  }

  const boundaryKo = EXTERNAL_IMPORT_PLATFORM_BOUNDARY_KO[platform];
  const guidanceKo = [...EXTERNAL_IMPORT_PLATFORM_GUIDANCE_KO[platform]];
  const hasExternal = items.some((item) => !item.isBuiltinAllowed);
  let headlineKo: string;
  if (!hasExternal) {
    headlineKo =
      platform === 'bodock-flutter'
        ? '외부 의존성 없음 — 내장 Flutter/bodock_root 브리지 범위에서 사용 가능합니다.'
        : '외부 의존성 없음 — 추가 패키지 없이 사용할 수 있습니다.';
  } else {
    headlineKo = `${levelKo(worst)} — ${boundaryKo}`;
  }

  return {
    platform,
    level: worst,
    levelKo: levelKo(worst),
    compatible: worst !== 'blocked',
    boundaryKo,
    headlineKo,
    guidanceKo,
    reasonsKo,
    supportedItems,
    conditionalItems,
    blockedItems,
  };
}

/**
 * Assesses all three Codock platforms from optional code, package.json, pubspec.yaml and
 * npmDependencies inputs. Pure function: never throws on malformed input (errors are returned).
 */
export function assessExternalImports(
  input?: ExternalImportAnalysisInput | string | null
): ExternalImportAnalysisResult {
  const normalized: ExternalImportAnalysisInput =
    typeof input === 'string' ? { code: input } : input && typeof input === 'object' ? input : {};
  const errors: string[] = [];
  const collected: ExternalImportItem[] = [];

  if (typeof normalized.code === 'string' && normalized.code.trim()) {
    collected.push(...detectExternalImports(normalized.code));
  }
  if (typeof normalized.packageJson === 'string' && normalized.packageJson.trim()) {
    const parsed = parsePackageJsonExternalDependencies(normalized.packageJson);
    collected.push(...parsed.items);
    errors.push(...parsed.errors);
  }
  if (typeof normalized.pubspecYaml === 'string' && normalized.pubspecYaml.trim()) {
    const parsed = parsePubspecExternalDependencies(normalized.pubspecYaml);
    collected.push(...parsed.items);
    errors.push(...parsed.errors);
  }
  if (normalized.npmDependencies && typeof normalized.npmDependencies === 'object') {
    collected.push(...detectNpmDependencyRecord(normalized.npmDependencies));
  }

  const detected = dedupeItems(collected);
  const externalItems = detected.filter((item) => !item.isBuiltinAllowed);
  // Built-in SDK/bridge imports (flutter/material, bodock_root, dart:convert) are not external
  // dependencies; platform verdicts are computed from external items only.
  const platforms = {
    'electron-app': assessExternalImportsForPlatform(externalItems, 'electron-app'),
    'bodock-web': assessExternalImportsForPlatform(externalItems, 'bodock-web'),
    'bodock-flutter': assessExternalImportsForPlatform(externalItems, 'bodock-flutter'),
  } satisfies Record<ExternalImportPlatform, ExternalImportPlatformAssessment>;

  const recommendedPlatforms = EXTERNAL_IMPORT_PLATFORMS.filter((p) => platforms[p].level !== 'blocked');
  const counts = (p: ExternalImportPlatform): string => {
    const a = platforms[p];
    return `${p}=${a.levelKo}(지원 ${a.supportedItems.length}·조건부 ${a.conditionalItems.length}·불가 ${a.blockedItems.length})`;
  };
  const summaryKo = externalItems.length
    ? `감지된 외부 의존성 ${externalItems.length}개 — ${counts('electron-app')} · ${counts('bodock-web')} · ${counts('bodock-flutter')}`
    : '외부 import가 감지되지 않았습니다. 모든 플랫폼에서 내장 API만으로 사용할 수 있습니다.';

  return {
    detected,
    externalItems,
    platforms,
    summaryKo,
    recommendedPlatforms,
    errors,
  };
}

/** Convenience wrapper: returns the assessment for one platform only. */
export function assessExternalImportsForKind(
  input: ExternalImportAnalysisInput | string | null | undefined,
  platform: ExternalImportPlatform
): ExternalImportPlatformAssessment {
  return assessExternalImports(input).platforms[platform];
}

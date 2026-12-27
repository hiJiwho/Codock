/**
 * Track 72 / Round 97 — Bo-dock Store compatibility validator for generated `.BDM` archives.
 *
 * Pure TypeScript module (no fs/Zip library) that takes an already-opened archive listing
 * (entry paths, sizes, decoded text for text entries, first bytes for binary headers) and
 * checks whether the package can be submitted to the Bo-dock Store:
 *
 *   - manifest.json: presence · JSON · schema v3 (validateBdmManifest) · Store PR policy
 *     (validateForStorePr: tier/required/forbidden permissions/self-module/review policy)
 *   - extension ↔ manifest.format parity (`.web.BDM` / `.flutter.BDM`)
 *   - entry file presence and layout expectations (web: index.html; flutter: module.evc + XVC magic)
 *   - permission declaration + code-inferred permission consistency
 *   - archive path safety (traversal · absolute · hidden · forbidden executable extensions · duplicates)
 *   - size limits (package/uncompressed <= 50 MB; single entry > 10 MB warn)
 *   - security scan of app code (privileged APIs · Node built-ins · external package imports ·
 *     eval/Function · dynamic import · network APIs · external script/iframe embeds · @codock-npm)
 *
 * The CLI wrapper is `scripts/validate-bdm-for-store.mjs` (reads real `.BDM` ZIP files with JSZip).
 */

import {
  formatReviewPolicyKo,
  inferPermissionsFromCode,
  isForbiddenPermission,
  stripCodeComments,
  tierToKind,
  validateBdmManifest,
  validateForStorePr,
  type BodockModuleManifest,
  type StorePrValidationResult,
} from './bdm-manifest';
import { detectExternalImports, FLUTTER_BDM_ALLOWED_IMPORTS } from './external-import-guard';

export const BDM_STORE_MAX_PACKAGE_BYTES = 50 * 1024 * 1024; // 50 MB (same cap as Codock exporters)
export const BDM_STORE_WARN_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB per-entry warning threshold
export const BDM_STORE_EVC_MAGIC_BYTES: readonly number[] = [0x58, 0x56, 0x43, 0x00]; // "XVC\0"
export const BDM_STORE_WEB_SHIM_MARKER = '// Codock Runtime Shim';
export const BDM_STORE_WEB_APP_MARKER = '// Auto-generated from Codock Blocks';

export const BDM_STORE_WEB_FILES: readonly string[] = [
  'manifest.json',
  'index.html',
  'styles.css',
  'app.js',
  'widget.html',
  'widget.css',
];

export const BDM_STORE_FLUTTER_FILES: readonly string[] = [
  'manifest.json',
  'module.evc',
  'lib/main.dart',
  'ui_ir.json',
  'widget_ir.json',
];

const BDM_STORE_FORBIDDEN_EXTENSIONS: readonly string[] = [
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.py',
  '.rb',
  '.pl',
  '.php',
  '.vbs',
  '.jar',
  '.msi',
  '.dmg',
  '.pkg',
  '.app',
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.wasm',
];

export interface BdmArchiveEntryInput {
  path: string;
  /** Uncompressed size in bytes. */
  size: number;
  compressedSize?: number;
  isDirectory?: boolean;
  /** UTF-8 decoded text for text entries (manifest/code). Omitted for binary entries. */
  text?: string;
  /** First bytes (0..255) of the file, used for the module.evc magic check. */
  headBytes?: number[];
}

export interface BdmArchiveInput {
  fileName?: string;
  /** Compressed .BDM archive size in bytes. */
  archiveBytes: number;
  entries: BdmArchiveEntryInput[];
}

export interface BdmStoreValidationOptions {
  maxPackageBytes?: number;
  warnEntryBytes?: number;
}

export type BdmStoreCheckStatus = 'pass' | 'warn' | 'fail';

export interface BdmStoreCheck {
  id: string;
  label: string;
  status: BdmStoreCheckStatus;
  detail: string;
}

export interface BdmSecurityFinding {
  path: string;
  rule: string;
  pattern: string;
  count: number;
  sample: string;
}

export interface BdmStoreValidationReport {
  fileName: string;
  appId: string | null;
  appName: string | null;
  version: string | null;
  format: string | null;
  tier: string | null;
  kind: string | null;
  entry: string | null;
  permissions: string[];
  forbiddenPermissions: string[];
  reviewPolicy: StorePrValidationResult['reviewPolicy'] | null;
  reviewPolicyKo: string | null;
  eligible: boolean;
  verdict: 'submittable-auto-merge' | 'submittable-review' | 'rejected';
  verdictKo: string;
  recommendedStorePath: string | null;
  checks: BdmStoreCheck[];
  errors: string[];
  warnings: string[];
  securityFindings: BdmSecurityFinding[];
  stats: {
    archiveBytes: number;
    totalUncompressedBytes: number;
    entryCount: number;
    largestEntry: { path: string; size: number } | null;
  };
  manifest: BodockModuleManifest | null;
}

/* ───────────────────────────── helpers ───────────────────────────── */

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function formatBdmBytes(bytes: number): string {
  const n = Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

function isDirectoryEntry(entry: BdmArchiveEntryInput): boolean {
  return entry.isDirectory === true || String(entry.path ?? '').endsWith('/');
}

export function isUnsafeBdmArchivePath(rawPath: string): boolean {
  const path = String(rawPath ?? '');
  if (!path || path.length > 240) return true;
  if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(path)) return true;
  if (path.includes('\\')) return true;
  if (path.startsWith('/')) return true;
  if (/^[A-Za-z]:/.test(path)) return true;
  const segments = path.split('/');
  for (const seg of segments) {
    if (!seg) return true;
    if (seg === '.' || seg === '..') return true;
    if (seg.startsWith('.')) return true; // hidden file/dir (.env, .DS_Store, .git)
    if (/[ .]$/.test(seg)) return true;
    const base = seg.split('.')[0].toUpperCase();
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(base)) return true;
  }
  return false;
}

function hasForbiddenExtension(rawPath: string): boolean {
  const lower = String(rawPath ?? '').toLowerCase();
  return BDM_STORE_FORBIDDEN_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * For Codock-generated web BDM code, the runtime shim (which intentionally contains guarded
 * Electron/Node fallbacks) precedes the `// Auto-generated from Codock Blocks` marker.
 * Security scans only the generated app region so the shim never triggers false positives.
 */
export function extractWebAppCode(source: string): string {
  const text = String(source ?? '');
  const idx = text.indexOf(BDM_STORE_WEB_APP_MARKER);
  return idx >= 0 ? text.slice(idx) : text;
}

/** Codock injects its own window-control titlebar script after the app script in index.html. */
export function stripCodockTitlebarScript(html: string): string {
  return String(html ?? '').replace(/<script\b[^>]*\bdata-codock-titlebar\s*=\s*["']1["'][^>]*>[\s\S]*?<\/script>/gi, '');
}

function scanPattern(
  findings: BdmSecurityFinding[],
  text: string,
  path: string,
  rule: string,
  pattern: RegExp
): void {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  let count = 0;
  let sample = '';
  for (const match of text.matchAll(re)) {
    count += 1;
    if (!sample) sample = String(match[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  if (count > 0) {
    findings.push({ path, rule, pattern: pattern.source, count, sample });
  }
}

const WEB_PRIVILEGED_API_RE =
  /\b(?:codock|BodockSDK)\s*(?:\??\.\s*(?:node|net|os|cloud|tbp|sysApi)\b|\[\s*['"`](?:node|net|os|cloud|tbp|sysApi)['"`]\s*\])/g;
const WEB_ELECTRON_BRIDGE_RE = /\bcodockDesktop\b/g;
const WEB_DYNAMIC_EXEC_RE = /\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(/g;
const WEB_NETWORK_API_RE =
  /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bnavigator\s*\.\s*sendBeacon\b/g;
const WEB_DOCUMENT_COOKIE_RE = /\bdocument\s*\.\s*cookie\b/g;
const WEB_DYNAMIC_IMPORT_RE = /\bimport\s*\(/g;
const HTML_EXTERNAL_SCRIPT_RE = /<script\b[^>]*\bsrc\s*=/gi;
const HTML_IFRAME_RE = /<iframe\b/gi;
const HTML_EXTERNAL_LINK_RE = /<link\b[^>]*\bhref\s*=\s*['"]\s*(?:https?:)?\/\//gi;
const HTML_EMBED_OBJECT_RE = /<(?:object|embed)\b/gi;
const FLUTTER_PRIVILEGED_API_RE =
  /\b(?:codock|codockDesktop)\s*(?:\??\.\s*(?:node|net|os|cloud|tbp|sysApi)\b|\[\s*['"`](?:node|net|os|cloud|tbp|sysApi)['"`]\s*\])/g;

/* ───────────────────────────── main validator ───────────────────────────── */

export function validateBdmArchiveForStore(
  archive: BdmArchiveInput,
  options?: BdmStoreValidationOptions
): BdmStoreValidationReport {
  const fileName = typeof archive?.fileName === 'string' && archive.fileName.trim()
    ? archive.fileName.trim()
    : '(unknown)';
  const archiveBytes =
    typeof archive?.archiveBytes === 'number' && Number.isFinite(archive.archiveBytes) && archive.archiveBytes >= 0
      ? archive.archiveBytes
      : 0;
  const allEntries: BdmArchiveEntryInput[] = Array.isArray(archive?.entries)
    ? archive.entries.filter((e): e is BdmArchiveEntryInput => Boolean(e) && typeof e === 'object')
    : [];
  const fileEntries = allEntries.filter((e) => !isDirectoryEntry(e));
  const maxPackageBytes =
    typeof options?.maxPackageBytes === 'number' && options.maxPackageBytes > 0
      ? options.maxPackageBytes
      : BDM_STORE_MAX_PACKAGE_BYTES;
  const warnEntryBytes =
    typeof options?.warnEntryBytes === 'number' && options.warnEntryBytes > 0
      ? options.warnEntryBytes
      : BDM_STORE_WARN_ENTRY_BYTES;

  const checks: BdmStoreCheck[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const securityFindings: BdmSecurityFinding[] = [];

  const addCheck = (id: string, label: string, status: BdmStoreCheckStatus, detail: string): void => {
    checks.push({ id, label, status, detail });
    if (status === 'fail' && !errors.includes(detail)) errors.push(detail);
    if (status === 'warn' && !warnings.includes(detail)) warnings.push(detail);
  };

  /* 1. archive entries */
  if (fileEntries.length === 0) {
    addCheck('archive:entries', '아카이브 파일 목록', 'fail', 'BDM 아카이브에 파일이 없습니다.');
  } else {
    addCheck('archive:entries', '아카이브 파일 목록', 'pass', `파일 ${fileEntries.length}개`);
  }

  /* 2. archive paths */
  const pathIssues: string[] = [];
  const seenPaths = new Set<string>();
  for (const entry of allEntries) {
    const rawPath = String(entry.path ?? '');
    const checkPath = isDirectoryEntry(entry) && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
    if (!checkPath || isUnsafeBdmArchivePath(checkPath)) {
      pathIssues.push(`안전하지 않은 경로 "${rawPath.slice(0, 80)}"`);
      continue;
    }
    if (!isDirectoryEntry(entry)) {
      if (hasForbiddenExtension(checkPath)) {
        pathIssues.push(`금지 확장자 "${checkPath.slice(0, 80)}"`);
      }
      if (seenPaths.has(checkPath)) {
        pathIssues.push(`중복 경로 "${checkPath.slice(0, 80)}"`);
      }
      seenPaths.add(checkPath);
    }
  }
  if (pathIssues.length > 0) {
    const shown = pathIssues.slice(0, 4).join(' / ');
    const more = pathIssues.length > 4 ? ` 외 ${pathIssues.length - 4}건` : '';
    addCheck('archive:paths', '아카이브 경로 안전성', 'fail', `위험하거나 중복된 경로: ${shown}${more}`);
  } else {
    addCheck('archive:paths', '아카이브 경로 안전성', 'pass', '상대 경로·숨김/실행 파일·중복 없음');
  }

  const byPath = new Map<string, BdmArchiveEntryInput>();
  for (const entry of fileEntries) {
    const p = String(entry.path ?? '');
    if (!byPath.has(p)) byPath.set(p, entry);
  }

  /* 3. size limits */
  let totalUncompressedBytes = 0;
  let largestEntry: { path: string; size: number } | null = null;
  for (const entry of fileEntries) {
    const size = Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0;
    totalUncompressedBytes += size;
    if (!largestEntry || size > largestEntry.size) {
      largestEntry = { path: String(entry.path ?? ''), size };
    }
  }
  const sizeSummary = `패키지 ${formatBdmBytes(archiveBytes)} · 압축 해제 ${formatBdmBytes(totalUncompressedBytes)} · 최대 항목 ${
    largestEntry ? `${largestEntry.path} ${formatBdmBytes(largestEntry.size)}` : '-'
  } (상한 ${formatBdmBytes(maxPackageBytes)})`;
  if (archiveBytes > maxPackageBytes || totalUncompressedBytes > maxPackageBytes) {
    addCheck('archive:size', '패키지 크기 제한', 'fail', `최대 허용 용량(${formatBdmBytes(maxPackageBytes)}) 초과 — ${sizeSummary}`);
  } else if (largestEntry && largestEntry.size > warnEntryBytes) {
    addCheck(
      'archive:size',
      '패키지 크기 제한',
      'warn',
      `단일 파일이 ${formatBdmBytes(warnEntryBytes)}를 초과합니다(${largestEntry.path}) — ${sizeSummary}`
    );
  } else {
    addCheck('archive:size', '패키지 크기 제한', 'pass', sizeSummary);
  }

  /* 4. manifest.json */
  let manifest: BodockModuleManifest | null = null;
  let manifestParsed = false;
  const manifestEntry = byPath.get('manifest.json');
  if (!manifestEntry) {
    addCheck('manifest:present', 'manifest.json 존재', 'fail', 'manifest.json 파일이 없습니다.');
  } else if (typeof manifestEntry.text !== 'string' || !manifestEntry.text.trim()) {
    addCheck('manifest:present', 'manifest.json 존재', 'fail', 'manifest.json을 UTF-8 텍스트로 읽을 수 없습니다.');
  } else {
    try {
      const parsed: unknown = JSON.parse(manifestEntry.text);
      if (!isPlainRecord(parsed)) {
        addCheck('manifest:present', 'manifest.json 존재', 'fail', 'manifest.json 최상위 값은 객체여야 합니다.');
      } else {
        manifest = parsed as unknown as BodockModuleManifest;
        manifestParsed = true;
        addCheck('manifest:present', 'manifest.json 존재', 'pass', 'manifest.json 파싱 성공');
      }
    } catch {
      addCheck('manifest:present', 'manifest.json 존재', 'fail', 'manifest.json JSON 구문 오류가 있습니다.');
    }
  }

  let storeResult: StorePrValidationResult | null = null;
  if (manifest) {
    const schemaErrors = validateBdmManifest(manifest);
    if (schemaErrors.length > 0) {
      addCheck('manifest:schema', '매니페스트 스키마 v3', 'fail', `매니페스트 오류: ${schemaErrors.join(' / ')}`);
    } else {
      addCheck('manifest:schema', '매니페스트 스키마 v3', 'pass', 'validateBdmManifest 오류 0건');
    }
    storeResult = validateForStorePr(manifest);
    if (!storeResult.valid) {
      addCheck(
        'manifest:store-policy',
        'Bodock-store PR 정책',
        'fail',
        `Store PR 검증 실패: ${storeResult.errors.join(' / ')}`
      );
    } else {
      addCheck(
        'manifest:store-policy',
        'Bodock-store PR 정책',
        'pass',
        `심사 예상: ${formatReviewPolicyKo(storeResult.reviewPolicy)}${
          storeResult.warnings.length ? ` — ${storeResult.warnings.join(' / ')}` : ''
        }`
      );
      for (const w of storeResult.warnings) {
        if (!warnings.includes(w)) warnings.push(w);
      }
    }
  } else {
    addCheck('manifest:schema', '매니페스트 스키마 v3', 'fail', 'manifest.json이 없어 스키마를 검증할 수 없습니다.');
    addCheck('manifest:store-policy', 'Bodock-store PR 정책', 'fail', 'manifest.json이 없어 Store PR 정책을 검증할 수 없습니다.');
  }

  const metaString = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;
  const appId = manifest ? metaString(manifest.id) : null;
  const appName = manifest ? metaString(manifest.name) : null;
  const version = manifest ? metaString(manifest.version) : null;
  const format = manifest ? metaString(manifest.format) : null;
  const tier = manifest ? metaString(manifest.tier) : null;
  const kind = manifest ? metaString(manifest.kind) : null;
  const entryPath = manifest ? metaString(manifest.entry) : null;
  const permissions = manifest && Array.isArray(manifest.permissions)
    ? manifest.permissions.filter((p): p is string => typeof p === 'string')
    : [];
  const forbiddenPermissions = permissions.filter(isForbiddenPermission);

  /* 5. extension ↔ format parity */
  const lowerName = fileName.toLowerCase();
  const extFormat = lowerName.endsWith('.web.bdm')
    ? 'web.BDM'
    : lowerName.endsWith('.flutter.bdm')
      ? 'flutter.BDM'
      : lowerName.endsWith('.sys.bdm')
        ? 'sys.BDM'
        : null;
  if (fileName === '(unknown)') {
    addCheck('format:extension', '확장자 ↔ 형식 일치', 'pass', '파일명 미제공 — 확장자 검사 생략');
  } else if (!extFormat) {
    addCheck(
      'format:extension',
      '확장자 ↔ 형식 일치',
      'fail',
      `파일 이름이 .web.BDM/.flutter.BDM/.sys.BDM 형식이 아닙니다: ${fileName}`
    );
  } else if (!format) {
    addCheck('format:extension', '확장자 ↔ 형식 일치', 'fail', `manifest.format이 없어 확장자(${extFormat})와 대조할 수 없습니다.`);
  } else if (format.toLowerCase() !== extFormat.toLowerCase()) {
    addCheck(
      'format:extension',
      '확장자 ↔ 형식 일치',
      'fail',
      `파일 확장자(${extFormat})와 manifest.format(${format})이 일치하지 않습니다.`
    );
  } else {
    addCheck('format:extension', '확장자 ↔ 형식 일치', 'pass', `${extFormat} ↔ manifest.format=${format}`);
  }

  /* 6. entry file existence */
  if (!manifest) {
    addCheck('entry:exists', 'entry 파일 존재', 'fail', 'manifest.json이 없어 entry 파일을 확인할 수 없습니다.');
  } else if (!entryPath) {
    addCheck('entry:exists', 'entry 파일 존재', 'fail', 'manifest.entry가 비어 있습니다.');
  } else {
    const entryFile = byPath.get(entryPath);
    if (!entryFile || entryFile.size <= 0) {
      addCheck('entry:exists', 'entry 파일 존재', 'fail', `entry 파일 "${entryPath}"이(가) 아카이브에 없습니다.`);
    } else {
      addCheck('entry:exists', 'entry 파일 존재', 'pass', `entry=${entryPath} (${formatBdmBytes(entryFile.size)})`);
    }
  }

  /* 7. layout checks */
  const isFlutter = kind === 'flutter' || format?.toLowerCase() === 'flutter.bdm' || tierToKindSafe(tier) === 'flutter';
  const isWeb = kind === 'web' || format?.toLowerCase() === 'web.bdm' || tierToKindSafe(tier) === 'web';
  if (isWeb) {
    const missing: string[] = [];
    if (!byPath.has('index.html')) missing.push('index.html');
    if (!byPath.has('app.js')) missing.push('app.js');
    if (!byPath.has('styles.css')) missing.push('styles.css');
    if (!byPath.has('index.html')) {
      addCheck('layout:files', '패키지 파일 구성', 'fail', 'web.BDM에는 index.html이 필요합니다.');
    } else {
      const unknownFiles = fileEntries
        .map((e) => String(e.path ?? ''))
        .filter((p) => !BDM_STORE_WEB_FILES.includes(p));
      if (unknownFiles.length > 0) {
        addCheck(
          'layout:files',
          '패키지 파일 구성',
          'warn',
          `예상 외 파일이 포함되어 있습니다: ${unknownFiles.slice(0, 5).join(', ')}`
        );
      } else if (missing.length > 0) {
        addCheck(
          'layout:files',
          '패키지 파일 구성',
          'warn',
          `기본 동반 파일 누락: ${missing.join(', ')} (index.html에 인라인되었을 수 있음)`
        );
      } else {
        addCheck('layout:files', '패키지 파일 구성', 'pass', 'manifest.json · index.html · app.js · styles.css 확인');
      }
    }
    if (manifest?.widget?.entry === 'widget.html' && !byPath.has('widget.html')) {
      addCheck('layout:widget', '홈 위젯 파일', 'fail', 'manifest.widget.entry가 widget.html인데 widget.html이 없습니다.');
    } else if (manifest?.widget?.entry === 'widget.html' && byPath.has('widget.html')) {
      addCheck('layout:widget', '홈 위젯 파일', 'pass', 'widget.html 확인');
    }
  } else if (isFlutter) {
    const layoutProblems: string[] = [];
    let layoutFail = false;
    const moduleEntry = byPath.get('module.evc');
    if (!moduleEntry) {
      layoutProblems.push('module.evc 누락');
      layoutFail = true;
    }
    if (!byPath.has('lib/main.dart')) layoutProblems.push('lib/main.dart 누락');
    const uiIr = byPath.get('ui_ir.json');
    if (!uiIr) layoutProblems.push('ui_ir.json 누락');
    else if (typeof uiIr.text === 'string' && uiIr.text.trim()) {
      try {
        const parsedUi: unknown = JSON.parse(uiIr.text);
        if (!isPlainRecord(parsedUi)) layoutProblems.push('ui_ir.json 형식 오류');
      } catch {
        layoutProblems.push('ui_ir.json JSON 구문 오류');
      }
    }
    const unknownFiles = fileEntries
      .map((e) => String(e.path ?? ''))
      .filter((p) => !BDM_STORE_FLUTTER_FILES.includes(p) && !p.startsWith('assets/'));
    if (unknownFiles.length > 0) layoutProblems.push(`예상 외 파일: ${unknownFiles.slice(0, 5).join(', ')}`);
    if ((manifest?.hasWidget === true || manifest?.widget?.enabled === true) && !byPath.has('widget_ir.json')) {
      layoutProblems.push('widget_ir.json 누락');
    }
    if (layoutFail) {
      addCheck('layout:files', '패키지 파일 구성', 'fail', `flutter.BDM 구성 오류: ${layoutProblems.join(' / ')}`);
    } else if (layoutProblems.length > 0) {
      addCheck('layout:files', '패키지 파일 구성', 'warn', `flutter.BDM 구성 주의: ${layoutProblems.join(' / ')}`);
    } else {
      addCheck('layout:files', '패키지 파일 구성', 'pass', 'manifest.json · module.evc · lib/main.dart · ui_ir.json 확인');
    }
  } else if (manifest) {
    addCheck('layout:files', '패키지 파일 구성', 'fail', 'kind/format을 해석할 수 없어 파일 구성을 확인할 수 없습니다.');
  }

  /* 8. module.evc (flutter only) */
  if (isFlutter) {
    const moduleEntry = byPath.get('module.evc');
    if (!moduleEntry) {
      addCheck('module:evc', 'module.evc 무결성', 'fail', 'module.evc 파일이 없습니다.');
    } else if (!Number.isFinite(moduleEntry.size) || moduleEntry.size <= 0) {
      addCheck('module:evc', 'module.evc 무결성', 'fail', 'module.evc 파일이 비어 있습니다.');
    } else if (!Array.isArray(moduleEntry.headBytes) || moduleEntry.headBytes.length < BDM_STORE_EVC_MAGIC_BYTES.length) {
      addCheck(
        'module:evc',
        'module.evc 무결성',
        'warn',
        `module.evc 크기 ${formatBdmBytes(moduleEntry.size)} · 매직 헤더 미제공으로 XVC 서명 확인 생략`
      );
    } else {
      const magicOk = BDM_STORE_EVC_MAGIC_BYTES.every((b, i) => moduleEntry.headBytes?.[i] === b);
      if (!magicOk) {
        addCheck(
          'module:evc',
          'module.evc 무결성',
          'fail',
          `module.evc가 XVC(dart_eval) 매직 헤더로 시작하지 않습니다: ${moduleEntry.headBytes.slice(0, 8).join(',')}`
        );
      } else {
        const evcFormat = manifest?.compat?.evcFormat;
        if (!evcFormat) {
          addCheck(
            'module:evc',
            'module.evc 무결성',
            'warn',
            `module.evc XVC 헤더 확인 · ${formatBdmBytes(moduleEntry.size)} · compat.evcFormat 미지정`
          );
        } else {
          addCheck(
            'module:evc',
            'module.evc 무결성',
            'pass',
            `XVC 헤더 확인 · evcFormat=${evcFormat} · ${formatBdmBytes(moduleEntry.size)}`
          );
        }
      }
    }
  }

  /* 9. permissions + inference */
  if (!manifest) {
    addCheck('permission:declared', '권한 허용 범위', 'fail', 'manifest.json이 없어 권한을 확인할 수 없습니다.');
  } else if (forbiddenPermissions.length > 0) {
    addCheck('permission:declared', '권한 허용 범위', 'fail', `금지 권한이 포함되어 있습니다: ${forbiddenPermissions.join(', ')}`);
  } else {
    addCheck(
      'permission:declared',
      '권한 허용 범위',
      'pass',
      `권한: ${permissions.length > 0 ? permissions.join(', ') : '(없음)'} — 금지 권한 0건`
    );
  }

  let inferenceCode = '';
  let inferenceSource = '';
  if (isWeb) {
    const appJs = byPath.get('app.js');
    const indexHtml = byPath.get('index.html');
    if (appJs && typeof appJs.text === 'string' && appJs.text.trim()) {
      inferenceCode = extractWebAppCode(appJs.text);
      inferenceSource = 'app.js';
    } else if (indexHtml && typeof indexHtml.text === 'string' && indexHtml.text.trim()) {
      inferenceCode = extractWebAppCode(stripCodockTitlebarScript(indexHtml.text));
      inferenceSource = 'index.html';
    }
  } else if (isFlutter) {
    const mainDart = byPath.get('lib/main.dart');
    if (mainDart && typeof mainDart.text === 'string' && mainDart.text.trim()) {
      inferenceCode = mainDart.text;
      inferenceSource = 'lib/main.dart';
    }
  }
  if (!manifest || !inferenceCode) {
    addCheck(
      'permission:inferred',
      '코드 ↔ 권한 일치',
      'pass',
      manifest ? '검사할 코드 텍스트가 없어 권한 추론 생략' : 'manifest.json이 없어 권한 추론을 확인할 수 없습니다.'
    );
  } else {
    const inferred = inferPermissionsFromCode(inferenceCode);
    const inferredForbidden = inferred.filter(isForbiddenPermission);
    if (inferredForbidden.length > 0) {
      addCheck(
        'permission:inferred',
        '코드 ↔ 권한 일치',
        'fail',
        `${inferenceSource} 코드에서 금지 권한이 감지되었습니다: ${inferredForbidden.join(', ')}`
      );
    } else {
      const missing = inferred.filter((p) => !permissions.includes(p));
      if (missing.length > 0) {
        addCheck(
          'permission:inferred',
          '코드 ↔ 권한 일치',
          'warn',
          `${inferenceSource}에서 감지된 권한(${missing.join(', ')})이 manifest.permissions에 없습니다.`
        );
      } else {
        addCheck(
          'permission:inferred',
          '코드 ↔ 권한 일치',
          'pass',
          `${inferenceSource} 추론 권한: ${inferred.length > 0 ? inferred.join(', ') : '(없음)'} — 매니페스트와 일치`
        );
      }
    }
  }

  /* 10. security scan */
  const scannedPaths: string[] = [];
  if (isWeb) {
    const appJs = byPath.get('app.js');
    const indexHtml = byPath.get('index.html');
    const targets: Array<{ path: string; text: string }> = [];
    if (appJs && typeof appJs.text === 'string' && appJs.text.trim()) {
      targets.push({ path: 'app.js', text: extractWebAppCode(appJs.text) });
    }
    if (indexHtml && typeof indexHtml.text === 'string' && indexHtml.text.trim()) {
      const rawHtml = stripCodockTitlebarScript(indexHtml.text);
      targets.push({ path: 'index.html', text: extractWebAppCode(rawHtml) });
      scanPattern(securityFindings, rawHtml, 'index.html', 'external-script', HTML_EXTERNAL_SCRIPT_RE);
      scanPattern(securityFindings, rawHtml, 'index.html', 'iframe-embed', HTML_IFRAME_RE);
      scanPattern(securityFindings, rawHtml, 'index.html', 'external-stylesheet', HTML_EXTERNAL_LINK_RE);
      scanPattern(securityFindings, rawHtml, 'index.html', 'embedded-object', HTML_EMBED_OBJECT_RE);
    }
    for (const target of targets) {
      scannedPaths.push(target.path);
      const imports = detectExternalImports(target.text, { includeBuiltins: true });
      const seenRuleKeys = new Set<string>();
      for (const item of imports) {
        let rule: string | null = null;
        if (item.form === 'npm-marker') rule = 'npm-marker';
        else if (item.category === 'node-builtin') rule = 'node-builtin';
        else if (item.isBuiltinAllowed) rule = 'flutter-sdk-import';
        else if (item.ecosystem === 'flutter' || item.ecosystem === 'dart') rule = 'flutter-package-import';
        else rule = 'external-package-import';
        const key = `${target.path}|${rule}|${item.packageName}`;
        if (seenRuleKeys.has(key)) continue;
        seenRuleKeys.add(key);
        const existing = securityFindings.find(
          (f) => f.path === target.path && f.rule === rule && f.sample === item.snippet
        );
        if (existing) {
          existing.count += 1;
        } else {
          securityFindings.push({
            path: target.path,
            rule,
            pattern: item.specifier,
            count: 1,
            sample: (item.snippet ?? item.specifier).slice(0, 120),
          });
        }
      }
      const cleanedCode = stripCommentsSafe(target.text);
      scanPattern(securityFindings, cleanedCode, target.path, 'privileged-api', WEB_PRIVILEGED_API_RE);
      scanPattern(securityFindings, cleanedCode, target.path, 'electron-bridge', WEB_ELECTRON_BRIDGE_RE);
      scanPattern(securityFindings, cleanedCode, target.path, 'dynamic-exec', WEB_DYNAMIC_EXEC_RE);
      scanPattern(securityFindings, cleanedCode, target.path, 'network-api', WEB_NETWORK_API_RE);
      scanPattern(securityFindings, cleanedCode, target.path, 'document-cookie', WEB_DOCUMENT_COOKIE_RE);
      scanPattern(securityFindings, cleanedCode, target.path, 'dynamic-import', WEB_DYNAMIC_IMPORT_RE);
    }
  } else if (isFlutter) {
    const mainDart = byPath.get('lib/main.dart');
    if (mainDart && typeof mainDart.text === 'string' && mainDart.text.trim()) {
      scannedPaths.push('lib/main.dart');
      const dartText = mainDart.text;
      const imports = detectExternalImports(dartText, { includeBuiltins: true });
      const allowed = new Set<string>(FLUTTER_BDM_ALLOWED_IMPORTS);
      for (const item of imports) {
        let rule: string | null = null;
        if (item.form === 'npm-marker') rule = 'flutter-npm-marker';
        else if (!allowed.has(item.specifier)) {
          rule = item.category === 'node-builtin' ? 'node-builtin' : 'flutter-unsupported-import';
        }
        if (!rule) continue;
        const existing = securityFindings.find(
          (f) => f.path === 'lib/main.dart' && f.rule === rule && f.pattern === item.specifier
        );
        if (existing) existing.count += 1;
        else {
          securityFindings.push({
            path: 'lib/main.dart',
            rule,
            pattern: item.specifier,
            count: 1,
            sample: (item.snippet ?? item.specifier).slice(0, 120),
          });
        }
      }
      const cleanedDart = stripCommentsSafe(dartText);
      scanPattern(securityFindings, cleanedDart, 'lib/main.dart', 'privileged-api', FLUTTER_PRIVILEGED_API_RE);
    }
  }
  if (securityFindings.length > 0) {
    const summary = securityFindings
      .slice(0, 6)
      .map((f) => `${f.rule}(${f.path}: ${f.pattern}${f.count > 1 ? ` ×${f.count}` : ''})`)
      .join(' / ');
    const more = securityFindings.length > 6 ? ` 외 ${securityFindings.length - 6}건` : '';
    addCheck('security:scan', '보안 스캔', 'fail', `고위험 패턴 ${securityFindings.length}건: ${summary}${more}`);
  } else if (scannedPaths.length === 0) {
    addCheck('security:scan', '보안 스캔', 'warn', '스캔할 앱 코드 텍스트가 없어 보안 스캔을 생략했습니다.');
  } else {
    addCheck(
      'security:scan',
      '보안 스캔',
      'pass',
      `금지 API·외부 패키지/스크립트·위험 구문 0건 (${scannedPaths.join(', ')})`
    );
  }

  /* verdict */
  const hasFail = checks.some((c) => c.status === 'fail');
  const eligible = !hasFail && manifestParsed && Boolean(storeResult?.valid);
  const reviewPolicy = storeResult?.valid ? storeResult.reviewPolicy : null;
  let verdict: BdmStoreValidationReport['verdict'];
  let verdictKo: string;
  if (!eligible) {
    verdict = 'rejected';
    verdictKo = `스토어 제출 불가 (오류 ${checks.filter((c) => c.status === 'fail').length}건)`;
  } else if (reviewPolicy === 'auto-merge') {
    verdict = 'submittable-auto-merge';
    verdictKo = '스토어 제출 가능 · 자동 병합 예정';
  } else if (reviewPolicy === 'needs-maintainer-review') {
    verdict = 'submittable-review';
    verdictKo = '스토어 제출 가능 · 관리자 검토 필요';
  } else {
    verdict = 'rejected';
    verdictKo = '스토어 제출 불가 (심사 정책 확인 필요)';
  }

  const recommendedStorePath = manifest && manifest.kind === 'web' && appId ? `third/${appId}/` : null;

  return {
    fileName,
    appId,
    appName,
    version,
    format,
    tier,
    kind,
    entry: entryPath,
    permissions,
    forbiddenPermissions,
    reviewPolicy,
    reviewPolicyKo: reviewPolicy ? formatReviewPolicyKo(reviewPolicy) : null,
    eligible,
    verdict,
    verdictKo,
    recommendedStorePath,
    checks,
    errors,
    warnings,
    securityFindings,
    stats: {
      archiveBytes,
      totalUncompressedBytes,
      entryCount: fileEntries.length,
      largestEntry,
    },
    manifest,
  };
}

function tierToKindSafe(tier: string | null): string | null {
  if (!tier) return null;
  if (tier === 'system' || tier === 'first' || tier === 'second' || tier === 'third') {
    return tierToKind(tier);
  }
  return null;
}

function stripCommentsSafe(text: string): string {
  return stripCodeComments(text);
}

/** Formats a deterministic Korean summary table for one or more validation reports. */
export function formatBdmStoreValidationTableKo(reports: BdmStoreValidationReport[]): string {
  const header = '파일 | 앱 ID | 형식/tier | 권한 | 심사 예상 | 보안 | 크기(압축/해제) | 판정';
  const divider = '---|---|---|---|---|---|---|---';
  const rows = reports.map((r) => {
    const security = r.securityFindings.length > 0 ? `주의 ${r.securityFindings.length}건` : '통과';
    const perms = r.permissions.length > 0 ? r.permissions.join(',') : '-';
    const review = r.reviewPolicyKo ?? '-';
    const fmtTier = `${r.format ?? '-'}/${r.tier ?? '-'}`;
    const size = `${formatBdmBytes(r.stats.archiveBytes)} / ${formatBdmBytes(r.stats.totalUncompressedBytes)}`;
    return [
      r.fileName,
      r.appId ?? '-',
      fmtTier,
      perms,
      review,
      security,
      size,
      r.verdictKo,
    ].join(' | ');
  });
  return [header, divider, ...rows].join('\n');
}

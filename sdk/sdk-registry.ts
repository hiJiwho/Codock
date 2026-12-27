/**
 * Codock Round 79 — PR-based SDK registry model (`sdks.codock.753210.xyz/registry.json`).
 *
 * The store is a static GitHub Pages catalog fed by pull requests:
 * a submission adds one entry to `registry.json` (plus the manifest repo) and CI
 * validates the entry with the same schema rules mirrored here.
 *
 * Pure module (zero Node/DOM imports), no network access.
 */
import type { CodockSdkManifest } from './codock-sdk-extension';
import { resolveBlockPlatform, STUDIO_MODES, type StudioMode } from './studio-mode';

export const CODOCK_SDK_REGISTRY_URL = 'https://sdks.codock.753210.xyz/registry.json';
export const CODOCK_SDK_REGISTRY_SCHEMA_VERSION = 1 as const;
export const CODOCK_SDK_STORE_REPO_URL = 'https://github.com/hiJiwho/Codock-sdk-store';
export const CODOCK_SDK_REGISTRY_MANIFEST_PATH = 'codock-sdk.json';

export const MAX_REGISTRY_ENTRIES = 200;
export const MAX_REGISTRY_TAGS = 8;

export type CodockSdkRegistryCategory = 'official' | 'hardware' | 'school' | 'utility' | 'community';
export type CodockSdkRegistryStatus = 'available' | 'beta' | 'roadmap';

export const REGISTRY_CATEGORIES: readonly CodockSdkRegistryCategory[] = [
  'official',
  'hardware',
  'school',
  'utility',
  'community',
];
export const REGISTRY_STATUSES: readonly CodockSdkRegistryStatus[] = ['available', 'beta', 'roadmap'];

export interface CodockSdkRegistryEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  repoUrl: string;
  ref: string;
  manifestUrl: string;
  homepage?: string;
  author?: string;
  category: CodockSdkRegistryCategory;
  status: CodockSdkRegistryStatus;
  official: boolean;
  platforms: StudioMode[];
  exportTargets?: string[];
  blockCount?: number;
  iconColor?: string;
  tags?: string[];
  submittedBy?: string;
  submittedAt?: string;
}

export interface CodockSdkRegistryIndex {
  schemaVersion: 1;
  updatedAt: string;
  entries: CodockSdkRegistryEntry[];
}

export interface RegistryValidationResult<T> {
  valid: boolean;
  errors: string[];
  value?: T;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const GITHUB_SEGMENT_RE = /^[A-Za-z0-9._-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9._-]{1,128}$/;
const TAG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
const EXPORT_TARGETS = new Set(['web-bdm', 'flutter-bdm', 'electron', 'flutter-app', 'web-deploy']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeText(value: unknown, minLen: number, maxLen: number): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return false;
  if (CONTROL_RE.test(trimmed)) return false;
  if (trimmed.includes('<') || trimmed.includes('>')) return false;
  return true;
}

/**
 * Parses `https://github.com/<owner>/<repo>` (optionally with `.git` or a trailing slash).
 * Rejects other hosts, credentials, ports, queries, fragments and path traversal.
 */
export function parseGitHubRepoUrl(raw: unknown): { owner: string; repo: string; repoUrl: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname.toLowerCase() !== 'github.com') return null;
  if (url.username || url.password || url.port) return null;
  if (url.search || url.hash) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  let [owner, repo] = parts;
  if (repo.endsWith('.git')) repo = repo.slice(0, -4);
  if (!GITHUB_SEGMENT_RE.test(owner) || !GITHUB_SEGMENT_RE.test(repo)) return null;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
  return { owner, repo, repoUrl: `https://github.com/${owner}/${repo}` };
}

/**
 * Builds the raw GitHub manifest URL for a registry entry:
 * `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/codock-sdk.json`.
 */
export function buildSdkManifestRawUrl(repoUrl: unknown, ref: unknown = 'HEAD'): string {
  const parsed = parseGitHubRepoUrl(repoUrl);
  if (!parsed) return '';
  let safeRef = 'HEAD';
  if (typeof ref === 'string') {
    const candidate = ref.trim();
    if (REF_RE.test(candidate) && candidate !== '.' && candidate !== '..') safeRef = candidate;
  }
  return `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${safeRef}/${CODOCK_SDK_REGISTRY_MANIFEST_PATH}`;
}

export function normalizePlatforms(raw: unknown): StudioMode[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const result: StudioMode[] = [];
  for (const entry of list) {
    const value = typeof entry === 'string' ? entry.trim().toLowerCase() : '';
    if ((value === 'web' || value === 'flutter') && !result.includes(value)) {
      result.push(value);
    }
  }
  // Stable canonical order: web, flutter.
  return STUDIO_MODES.filter((mode) => result.includes(mode));
}

/**
 * Validates a single registry submission entry. Returns a sanitized entry on success.
 */
export function validateSdkRegistryEntry(raw: unknown): RegistryValidationResult<CodockSdkRegistryEntry> {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return { valid: false, errors: ['registry 엔트리는 JSON 객체여야 합니다.'] };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID_RE.test(id)) errors.push('id는 소문자 영숫자와 하이픈(-) 2~64자여야 합니다.');
  else if (id.startsWith('sys-') || id.startsWith('mod-')) errors.push('id는 예약 접두사(sys-, mod-)로 시작할 수 없습니다.');

  if (!isSafeText(raw.name, 1, 48)) errors.push('name은 HTML 태그·제어 문자가 없는 1~48자 문자열이어야 합니다.');
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (!SEMVER_RE.test(version)) errors.push('version은 SemVer(예: 1.0.0) 형식이어야 합니다.');
  if (!isSafeText(raw.description, 1, 240)) errors.push('description은 1~240자의 안전한 문자열이어야 합니다.');

  const repo = parseGitHubRepoUrl(raw.repoUrl);
  if (!repo) errors.push('repoUrl은 https://github.com/<owner>/<repo> 형식의 GitHub 저장소여야 합니다.');

  let ref = 'HEAD';
  if (raw.ref !== undefined) {
    const candidate = typeof raw.ref === 'string' ? raw.ref.trim() : '';
    if (REF_RE.test(candidate) && candidate !== '.' && candidate !== '..') ref = candidate;
    else errors.push('ref는 1~128자의 영숫자/._- 이어야 하며 "."·".."는 허용되지 않습니다.');
  }

  let homepage: string | undefined;
  if (raw.homepage !== undefined) {
    if (typeof raw.homepage !== 'string') {
      errors.push('homepage는 https URL 문자열이어야 합니다.');
    } else {
      const candidate = raw.homepage.trim();
      if (candidate.length > 200 || candidate.includes('..')) {
        errors.push('homepage가 올바른 https URL이 아닙니다.');
      } else {
        try {
          const url = new URL(candidate);
          if (url.protocol !== 'https:' || url.username || url.password) {
            errors.push('homepage는 자격 증명 없는 https URL이어야 합니다.');
          } else {
            homepage = url.toString();
          }
        } catch {
          errors.push('homepage가 올바른 https URL이 아닙니다.');
        }
      }
    }
  }

  let author: string | undefined;
  if (raw.author !== undefined) {
    if (!isSafeText(raw.author, 1, 64)) errors.push('author는 1~64자의 안전한 문자열이어야 합니다.');
    else author = raw.author.trim();
  }

  const category = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
  if (!REGISTRY_CATEGORIES.includes(category as CodockSdkRegistryCategory)) {
    errors.push(`category는 ${REGISTRY_CATEGORIES.join(' | ')} 중 하나여야 합니다.`);
  }
  const status = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : 'available';
  if (!REGISTRY_STATUSES.includes(status as CodockSdkRegistryStatus)) {
    errors.push(`status는 ${REGISTRY_STATUSES.join(' | ')} 중 하나여야 합니다.`);
  }
  if (typeof raw.official !== 'boolean') errors.push('official은 boolean이어야 합니다.');

  const platforms = normalizePlatforms(raw.platforms);
  if (platforms.length === 0) errors.push('platforms는 ["web"] · ["flutter"] · ["web","flutter"] 중 하나여야 합니다.');

  let exportTargets: string[] | undefined;
  if (raw.exportTargets !== undefined) {
    if (!Array.isArray(raw.exportTargets) || raw.exportTargets.length === 0 || raw.exportTargets.length > 5) {
      errors.push('exportTargets는 1~5개의 내보내기 타깃 배열이어야 합니다.');
    } else {
      exportTargets = [];
      for (const t of raw.exportTargets) {
        if (typeof t !== 'string' || !EXPORT_TARGETS.has(t)) {
          errors.push(`exportTargets에 알 수 없는 타깃("${String(t)}")이 포함되어 있습니다.`);
        } else if (!exportTargets.includes(t)) {
          exportTargets.push(t);
        }
      }
    }
  }

  let blockCount: number | undefined;
  if (raw.blockCount !== undefined) {
    if (typeof raw.blockCount !== 'number' || !Number.isInteger(raw.blockCount) || raw.blockCount < 0 || raw.blockCount > 64) {
      errors.push('blockCount는 0~64의 정수여야 합니다.');
    } else {
      blockCount = raw.blockCount;
    }
  }

  let tags: string[] | undefined;
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.length > MAX_REGISTRY_TAGS) {
      errors.push(`tags는 최대 ${MAX_REGISTRY_TAGS}개의 소문자 태그 배열이어야 합니다.`);
    } else {
      tags = [];
      for (const tag of raw.tags) {
        if (typeof tag !== 'string' || !TAG_RE.test(tag)) {
          errors.push(`tags 항목("${String(tag)}")은 소문자 영숫자/하이픈 1~24자여야 합니다.`);
        } else if (!tags.includes(tag)) {
          tags.push(tag);
        }
      }
    }
  }

  let iconColor: string | undefined;
  if (raw.iconColor !== undefined) {
    if (typeof raw.iconColor !== 'string' || !HEX_COLOR_RE.test(raw.iconColor)) errors.push('iconColor는 #RRGGBB 형식이어야 합니다.');
    else iconColor = raw.iconColor;
  }

  let submittedBy: string | undefined;
  if (raw.submittedBy !== undefined) {
    if (!isSafeText(raw.submittedBy, 1, 39)) errors.push('submittedBy는 1~39자의 안전한 GitHub 핸들이어야 합니다.');
    else submittedBy = raw.submittedBy.trim();
  }
  let submittedAt: string | undefined;
  if (raw.submittedAt !== undefined) {
    if (typeof raw.submittedAt !== 'string' || !Number.isFinite(Date.parse(raw.submittedAt))) {
      errors.push('submittedAt은 ISO 8601 날짜 문자열이어야 합니다.');
    } else {
      submittedAt = raw.submittedAt;
    }
  }

  const manifestUrl =
    typeof raw.manifestUrl === 'string' && raw.manifestUrl.trim() === buildSdkManifestRawUrl(raw.repoUrl, ref)
      ? raw.manifestUrl.trim()
      : repo
        ? buildSdkManifestRawUrl(repo.repoUrl, ref)
        : '';
  if (raw.manifestUrl !== undefined && repo && typeof raw.manifestUrl === 'string' && raw.manifestUrl.trim() !== manifestUrl) {
    errors.push('manifestUrl이 repoUrl/ref에서 계산한 raw GitHub 주소와 일치하지 않습니다.');
  }

  if (errors.length > 0) return { valid: false, errors };

  const entry: CodockSdkRegistryEntry = {
    id,
    name: (raw.name as string).trim(),
    version,
    description: (raw.description as string).trim(),
    repoUrl: repo!.repoUrl,
    ref,
    manifestUrl,
    ...(homepage ? { homepage } : {}),
    ...(author ? { author } : {}),
    category: category as CodockSdkRegistryCategory,
    status: status as CodockSdkRegistryStatus,
    official: raw.official as boolean,
    platforms,
    ...(exportTargets ? { exportTargets } : {}),
    ...(blockCount !== undefined ? { blockCount } : {}),
    ...(iconColor ? { iconColor } : {}),
    ...(tags ? { tags } : {}),
    ...(submittedBy ? { submittedBy } : {}),
    ...(submittedAt ? { submittedAt } : {}),
  };
  return { valid: true, errors: [], value: entry };
}

/**
 * Validates the whole `registry.json` index: schemaVersion, updatedAt, entries (unique ids).
 */
export function validateSdkRegistryIndex(raw: unknown): RegistryValidationResult<CodockSdkRegistryIndex> {
  if (!isRecord(raw)) return { valid: false, errors: ['registry.json 최상위 값은 JSON 객체여야 합니다.'] };
  const errors: string[] = [];
  if (raw.schemaVersion !== CODOCK_SDK_REGISTRY_SCHEMA_VERSION) {
    errors.push(`schemaVersion은 ${CODOCK_SDK_REGISTRY_SCHEMA_VERSION}이어야 합니다.`);
  }
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt.trim() : '';
  if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) {
    errors.push('updatedAt은 ISO 8601 날짜 문자열이어야 합니다.');
  }
  const entries: CodockSdkRegistryEntry[] = [];
  if (!Array.isArray(raw.entries) || raw.entries.length === 0) {
    errors.push('entries는 1개 이상의 엔트리 배열이어야 합니다.');
  } else if (raw.entries.length > MAX_REGISTRY_ENTRIES) {
    errors.push(`entries는 최대 ${MAX_REGISTRY_ENTRIES}개까지 허용됩니다.`);
  } else {
    const seenIds = new Set<string>();
    const seenRepos = new Set<string>();
    for (let i = 0; i < raw.entries.length; i += 1) {
      const res = validateSdkRegistryEntry(raw.entries[i]);
      if (!res.valid || !res.value) {
        for (const err of res.errors) errors.push(`entries[${i}]: ${err}`);
        continue;
      }
      if (seenIds.has(res.value.id)) {
        errors.push(`entries[${i}]: 중복 id("${res.value.id}")`);
        continue;
      }
      const repoKey = res.value.repoUrl.toLowerCase();
      if (seenRepos.has(repoKey)) {
        errors.push(`entries[${i}]: 중복 repoUrl("${res.value.repoUrl}")`);
        continue;
      }
      seenIds.add(res.value.id);
      seenRepos.add(repoKey);
      entries.push(res.value);
    }
  }
  if (errors.length > 0) return { valid: false, errors };
  return { valid: true, errors: [], value: { schemaVersion: 1, updatedAt, entries } };
}

/**
 * Official SDK seeds listed in the store from day one:
 * `bodock-sdk` is live-tracked, and micro:bit · SPIKE Prime · Arduino are the public roadmap.
 */
export const OFFICIAL_SDK_REGISTRY_SEEDS: readonly CodockSdkRegistryEntry[] = [
  {
    id: 'bodock-sdk',
    name: 'Bo-dock 공식 SDK',
    version: '2.0.0',
    description: 'Bo-dock 공개 API(학교 프로필·NEIS 급식·학사일정·테마·홈 위젯)를 블록으로 확장하는 공식 SDK',
    repoUrl: 'https://github.com/hiJiwho/bodock-sdk',
    ref: 'HEAD',
    manifestUrl: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/HEAD/codock-sdk.json',
    author: 'hiJiwho',
    category: 'official',
    status: 'available',
    official: true,
    platforms: ['web', 'flutter'],
    exportTargets: ['web-bdm', 'flutter-bdm'],
    tags: ['official', 'bodock', 'school'],
  },
  {
    id: 'microbit',
    name: 'micro:bit 공식 SDK (로드맵)',
    version: '0.1.0',
    description: 'BBC micro:bit 센서·버튼·LED 블록을 코독 Web/Flutter 프로젝트에 연결하는 공식 SDK 로드맵',
    repoUrl: 'https://github.com/hiJiwho/microbit-sdk',
    ref: 'HEAD',
    manifestUrl: 'https://raw.githubusercontent.com/hiJiwho/microbit-sdk/HEAD/codock-sdk.json',
    author: 'hiJiwho',
    category: 'hardware',
    status: 'roadmap',
    official: true,
    platforms: ['web', 'flutter'],
    tags: ['official', 'hardware', 'microbit'],
  },
  {
    id: 'spike-prime',
    name: 'LEGO SPIKE Prime 공식 SDK (로드맵)',
    version: '0.1.0',
    description: 'LEGO Education SPIKE Prime 허브·모터·컬러 센서 블록을 연결하는 공식 SDK 로드맵',
    repoUrl: 'https://github.com/hiJiwho/spike-prime-sdk',
    ref: 'HEAD',
    manifestUrl: 'https://raw.githubusercontent.com/hiJiwho/spike-prime-sdk/HEAD/codock-sdk.json',
    author: 'hiJiwho',
    category: 'hardware',
    status: 'roadmap',
    official: true,
    platforms: ['web', 'flutter'],
    tags: ['official', 'hardware', 'spike-prime'],
  },
  {
    id: 'arduino',
    name: 'Arduino 공식 SDK (로드맵)',
    version: '0.1.0',
    description: 'Arduino 보드 디지털/아날로그 입출력·시리얼 블록을 연결하는 공식 SDK 로드맵',
    repoUrl: 'https://github.com/hiJiwho/arduino-sdk',
    ref: 'HEAD',
    manifestUrl: 'https://raw.githubusercontent.com/hiJiwho/arduino-sdk/HEAD/codock-sdk.json',
    author: 'hiJiwho',
    category: 'hardware',
    status: 'roadmap',
    official: true,
    platforms: ['web', 'flutter'],
    tags: ['official', 'hardware', 'arduino'],
  },
];

export interface BuildRegistryEntryOptions {
  repoUrl: string;
  ref?: string;
  category?: CodockSdkRegistryCategory;
  status?: CodockSdkRegistryStatus;
  official?: boolean;
  tags?: string[];
  submittedBy?: string;
  submittedAt?: string;
  iconColor?: string;
}

/**
 * Builds a registry submission entry from a validated `codock-sdk.json` manifest.
 * Platforms are derived from the manifest blocks (common → both studios).
 */
export function buildSdkRegistryEntryFromManifest(
  manifest: CodockSdkManifest,
  options: BuildRegistryEntryOptions,
): RegistryValidationResult<CodockSdkRegistryEntry> {
  const blocks = Array.isArray(manifest?.blocks) ? manifest.blocks : [];
  let hasWeb = false;
  let hasFlutter = false;
  for (const block of blocks) {
    // CDK-R80-07: resolve the canonical `platform` (plus the legacy `platforms[]` array form and
    // aliases) through the same model helper the studio filter uses, so raw manifests derive the
    // same registry platforms whether or not they went through `validateCodockSdkManifest`.
    const platform = resolveBlockPlatform(block);
    if (platform === 'web') hasWeb = true;
    else if (platform === 'flutter') hasFlutter = true;
    else {
      hasWeb = true;
      hasFlutter = true;
    }
  }
  const platforms: StudioMode[] = [];
  if (hasWeb) platforms.push('web');
  if (hasFlutter) platforms.push('flutter');
  const rawEntry = {
    id: manifest?.id,
    name: manifest?.name,
    version: manifest?.version,
    description: manifest?.description || `${manifest?.name ?? manifest?.id ?? 'Codock'} SDK`,
    repoUrl: options.repoUrl,
    ...(options.ref !== undefined ? { ref: options.ref } : {}),
    ...(manifest?.author ? { author: manifest.author } : {}),
    category: options.category ?? (options.official ? 'official' : 'community'),
    status: options.status ?? 'available',
    official: options.official === true,
    platforms: platforms.length > 0 ? platforms : ['web', 'flutter'],
    ...(manifest?.exportTarget?.targets ? { exportTargets: manifest.exportTarget.targets } : {}),
    blockCount: blocks.length,
    ...(options.tags ? { tags: options.tags } : {}),
    ...(options.submittedBy ? { submittedBy: options.submittedBy } : {}),
    ...(options.submittedAt ? { submittedAt: options.submittedAt } : {}),
    ...(options.iconColor ? { iconColor: options.iconColor } : {}),
  };
  return validateSdkRegistryEntry(rawEntry);
}

export interface RegistryFilterOptions {
  studioMode?: StudioMode | null;
  officialOnly?: boolean;
  includeRoadmap?: boolean;
  query?: string;
}

export function filterSdkRegistryEntries(
  entries: unknown,
  options: RegistryFilterOptions = {},
): CodockSdkRegistryEntry[] {
  if (!Array.isArray(entries)) return [];
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  const includeRoadmap = options.includeRoadmap !== false;
  return entries.filter((entry): entry is CodockSdkRegistryEntry => {
    if (!isRecord(entry)) return false;
    if (typeof entry.id !== 'string' || typeof entry.name !== 'string') return false;
    if (options.officialOnly === true && entry.official !== true) return false;
    if (!includeRoadmap && entry.status === 'roadmap') return false;
    if (options.studioMode) {
      const platforms = Array.isArray(entry.platforms) ? entry.platforms : [];
      if (!platforms.includes(options.studioMode)) return false;
    }
    if (tokens.length > 0) {
      const haystack = `${entry.id} ${entry.name} ${String(entry.description ?? '')} ${(Array.isArray(entry.tags) ? entry.tags.join(' ') : '')}`.toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) return false;
    }
    return true;
  });
}

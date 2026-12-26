/**
 * CDK-R70-02: Local project library ("내 프로젝트 (로컬 사본)").
 *
 * The web editor keeps the *working draft* in a single slot (`codock_draft_project`, see
 * `sdk/project-resilience.ts`). To let users keep a second version of the same project
 * ("모둠 편성기" → "모둠 편성기 (사본)") this module adds a small, size-capped list of
 * saved copies in localStorage. Every function here is pure (storage access stays in App.tsx)
 * so the copy naming, id de-duplication and corruption handling can be unit-tested.
 */
import { normalizeProjectId } from './bdm-manifest';

export const LOCAL_PROJECT_LIBRARY_KEY = 'codock_local_projects_v1';
export const LOCAL_PROJECT_LIBRARY_MAX_ITEMS = 20;
export const LOCAL_PROJECT_LIBRARY_MAX_BYTES = 3 * 1024 * 1024;
export const LOCAL_PROJECT_COPY_SUFFIX = '사본';
export const LOCAL_PROJECT_MAX_NAME_LENGTH = 80;
export const LOCAL_PROJECT_MAX_ID_LENGTH = 64;

export interface LocalProjectLibraryEntry {
  /** Stable key of this library slot (never reused for another copy). */
  slotId: string;
  /** Display name (mirrors `project.meta.name`). */
  name: string;
  /** ISO timestamp of when the copy was created. */
  savedAt: string;
  /** Deep-cloned project payload (CodockProject JSON). */
  project: Record<string, unknown>;
}

export interface CreateLocalProjectCopyOptions {
  existingNames?: readonly unknown[];
  existingIds?: readonly unknown[];
  now?: number;
  slotSeed?: string;
}

function cleanName(raw: unknown, fallback: string): string {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return (text || fallback).slice(0, LOCAL_PROJECT_MAX_NAME_LENGTH);
}

const COPY_NAME_SUFFIX_RE = /^(.*?)\s*\(\s*사본(?:\s*\d+)?\s*\)$/u;

const MAX_DATE_MS = 8_640_000_000_000_000;

/**
 * CDK-R78-04: `Number.isFinite` alone accepts timestamps `new Date(ms).toISOString()` rejects
 * (e.g. `1e20` → RangeError: Invalid time value). Out-of-range values fall back to now.
 */
function safeTimestampMs(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) <= MAX_DATE_MS ? raw : Date.now();
}

/**
 * Builds the next free copy name: `X (사본)`, `X (사본 2)`, `X (사본 3)` …
 * A previous `(사본 N)` suffix on the source name is replaced, never stacked twice.
 */
export function buildCopyName(baseName: unknown, existingNames: readonly unknown[] = []): string {
  const clean = cleanName(baseName, '새 프로젝트');
  const strippedMatch = clean.match(COPY_NAME_SUFFIX_RE);
  const base = (strippedMatch && strippedMatch[1] ? strippedMatch[1] : clean).trim().slice(0, 60) || '새 프로젝트';
  const taken = new Set<string>();
  // CDK-R76-06: tolerate a non-array caller value instead of throwing on iteration.
  for (const n of Array.isArray(existingNames) ? existingNames : []) {
    if (typeof n === 'string' && n.trim()) taken.add(n.trim().toLowerCase());
  }
  for (let i = 1; i <= 500; i += 1) {
    const candidate = i === 1 ? `${base} (${LOCAL_PROJECT_COPY_SUFFIX})` : `${base} (${LOCAL_PROJECT_COPY_SUFFIX} ${i})`;
    const clipped = candidate.slice(0, LOCAL_PROJECT_MAX_NAME_LENGTH);
    if (!taken.has(clipped.toLowerCase())) return clipped;
  }
  return `${base.slice(0, 48)} (${LOCAL_PROJECT_COPY_SUFFIX} ${Date.now().toString(36).slice(-4)})`;
}

/**
 * Builds a copy project id that does not collide with any existing id:
 * `<id>-copy`, `<id>-copy-2`, … (normalized via the shared `normalizeProjectId`, max 64 chars).
 */
export function buildLocalCopyProjectId(baseId: unknown, existingIds: readonly unknown[] = []): string {
  const normalized = normalizeProjectId(String(baseId ?? ''), { fallback: 'class-app' });
  const root = normalized.replace(/-copy(?:-\d+)?$/i, '') || 'class-app';
  const taken = new Set<string>();
  // CDK-R76-06: tolerate a non-array caller value instead of throwing on iteration.
  for (const id of Array.isArray(existingIds) ? existingIds : []) {
    if (typeof id === 'string' && id.trim()) taken.add(id.trim().toLowerCase());
  }
  for (let i = 1; i <= 500; i += 1) {
    const tag = i === 1 ? '-copy' : `-copy-${i}`;
    const maxBase = Math.max(2, LOCAL_PROJECT_MAX_ID_LENGTH - tag.length);
    const candidate = `${root.slice(0, maxBase).replace(/-+$/g, '') || 'class-app'}${tag}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  const fallbackTag = `-copy-${Date.now().toString(36).slice(-4)}`;
  return `${root.slice(0, Math.max(2, LOCAL_PROJECT_MAX_ID_LENGTH - fallbackTag.length))}${fallbackTag}`;
}

function createSlotId(now: number, seed?: string): string {
  const safeSeed =
    typeof seed === 'string' && /^[a-z0-9]{1,12}$/i.test(seed)
      ? seed.toLowerCase()
      : Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return `lp_${now.toString(36)}_${safeSeed}`;
}

function extractMeta(project: Record<string, unknown>): Record<string, unknown> {
  const meta = project.meta;
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {};
}

/**
 * Deep-clones the given project into a new library entry with a fresh copy name and id.
 * The Electron `workspaceDir` link is dropped so the copy never writes into the original folder.
 */
export function createLocalProjectCopy(
  project: unknown,
  options: CreateLocalProjectCopyOptions = {},
): LocalProjectLibraryEntry {
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new Error('사본으로 만들 프로젝트 데이터가 없습니다.');
  }
  let cloned: Record<string, unknown>;
  try {
    cloned = JSON.parse(JSON.stringify(project)) as Record<string, unknown>;
  } catch {
    throw new Error('프로젝트를 복사하지 못했습니다. (직렬화 오류)');
  }
  if (!cloned || typeof cloned !== 'object' || Array.isArray(cloned)) {
    throw new Error('사본으로 만들 프로젝트 데이터가 없습니다.');
  }
  const now = safeTimestampMs(options?.now);
  const meta = extractMeta(cloned);
  // CDK-R77-02: same non-array tolerance as buildCopyName/buildLocalCopyProjectId (CDK-R76-06) — the
  // `existingNames`/`existingIds` spread must not throw `TypeError: … is not iterable` for corrupted
  // caller values, and a null options object falls back to defaults.
  const existingNames = [
    ...(Array.isArray(options?.existingNames) ? options.existingNames : []),
    typeof meta.name === 'string' ? meta.name : '',
  ];
  const existingIds = [
    ...(Array.isArray(options?.existingIds) ? options.existingIds : []),
    typeof meta.id === 'string' ? meta.id : '',
  ];
  const name = buildCopyName(meta.name, existingNames);
  const id = buildLocalCopyProjectId(meta.id, existingIds);
  cloned.meta = { ...meta, id, name };
  delete cloned.workspaceDir;
  return {
    slotId: createSlotId(now, options?.slotSeed),
    name,
    savedAt: new Date(now).toISOString(),
    project: cloned,
  };
}

/** Validates one parsed entry; returns null for anything malformed. Never throws. */
export function sanitizeLocalProjectLibraryEntry(raw: unknown): LocalProjectLibraryEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const slotId = typeof rec.slotId === 'string' ? rec.slotId.trim().slice(0, 64) : '';
  if (!slotId) return null;
  const project = rec.project;
  if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
  const meta = extractMeta(project as Record<string, unknown>);
  const name = cleanName(meta.name ?? rec.name, '이름 없는 프로젝트');
  const savedAtRaw = typeof rec.savedAt === 'string' && Number.isFinite(Date.parse(rec.savedAt)) ? rec.savedAt : '';
  return {
    slotId,
    name,
    savedAt: savedAtRaw,
    project: project as Record<string, unknown>,
  };
}

/** Parses the localStorage payload safely: corrupted/legacy shapes yield `[]` (or the valid subset). */
export function parseLocalProjectLibrary(raw: string | null | undefined): LocalProjectLibraryEntry[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: LocalProjectLibraryEntry[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (out.length >= LOCAL_PROJECT_LIBRARY_MAX_ITEMS) break;
    const entry = sanitizeLocalProjectLibraryEntry(item);
    if (!entry || seen.has(entry.slotId)) continue;
    seen.add(entry.slotId);
    out.push(entry);
  }
  return out;
}

export function serializeLocalProjectLibrary(entries: readonly LocalProjectLibraryEntry[]): string {
  // CDK-R78-06: a non-array list (corrupted storage state / caller) serializes as an empty list.
  const list = Array.isArray(entries) ? entries.slice(0, LOCAL_PROJECT_LIBRARY_MAX_ITEMS) : [];
  return JSON.stringify(list);
}

/** Newest copy first; replaces an entry with the same slotId; caps the list length. */
export function upsertLocalProjectEntry(
  entries: readonly LocalProjectLibraryEntry[],
  entry: LocalProjectLibraryEntry,
): LocalProjectLibraryEntry[] {
  // CDK-R78-06: tolerate a non-array list / null entries instead of throwing on `.filter`.
  const list = (Array.isArray(entries) ? entries : []).filter(
    (e) => Boolean(e) && typeof e === 'object',
  );
  if (!entry || typeof entry !== 'object') {
    return list.slice(0, LOCAL_PROJECT_LIBRARY_MAX_ITEMS);
  }
  return [entry, ...list.filter((e) => e.slotId !== entry.slotId)].slice(0, LOCAL_PROJECT_LIBRARY_MAX_ITEMS);
}

export function removeLocalProjectEntry(
  entries: readonly LocalProjectLibraryEntry[],
  slotId: string,
): LocalProjectLibraryEntry[] {
  // CDK-R78-06: a non-array list has nothing to remove.
  if (!Array.isArray(entries)) return [];
  return entries.filter((e) => Boolean(e) && typeof e === 'object' && e.slotId !== slotId);
}

/**
 * CDK-R77-03: UTF-8 byte length of a serialized payload. `String.prototype.length` counts UTF-16
 * code units, so a Korean/emoji-heavy copy measures up to 3–4× smaller than its real storage size.
 */
function measureUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    try {
      return new TextEncoder().encode(text).byteLength;
    } catch {
      // fall through to the manual UTF-8 counter
    }
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < text.length &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff
    ) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Drops the oldest entries (tail of the array) until the serialized payload fits `maxBytes` (UTF-8). */
export function pruneLocalProjectLibraryBySize(
  entries: readonly LocalProjectLibraryEntry[],
  maxBytes: number = LOCAL_PROJECT_LIBRARY_MAX_BYTES,
): LocalProjectLibraryEntry[] {
  const list = Array.isArray(entries) ? entries.slice(0, LOCAL_PROJECT_LIBRARY_MAX_ITEMS) : [];
  const limit = typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : LOCAL_PROJECT_LIBRARY_MAX_BYTES;
  // CDK-R77-03: compare real UTF-8 storage bytes (not UTF-16 code units) against the byte cap.
  while (list.length > 0 && measureUtf8Bytes(serializeLocalProjectLibrary(list)) > limit) {
    list.pop();
  }
  return list;
}

/** Collects every project id currently known so a new copy never collides (library + draft + drive). */
export function collectKnownProjectIds(...sources: Array<readonly unknown[] | undefined>): string[] {
  const ids: string[] = [];
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (typeof item === 'string' && item.trim()) ids.push(item.trim());
    }
  }
  return ids;
}

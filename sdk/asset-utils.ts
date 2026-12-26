/**
 * Project-level Asset Studio utilities (100% browser- and Node-safe).
 * Handles validation, size limits/warnings, built-in classroom presets
 * (SVG icons, pure-JS RIFF/WAVE synthesized tones, chalkboard/grid backgrounds),
 * and data-URI inlining for .web.BDM export and live preview.
 */

export type CodockAssetKind = 'image' | 'audio' | 'background';

export interface CodockAsset {
  id: string;
  name: string;
  kind: CodockAssetKind;
  mimeType: string;
  /** data: URI stored in project state so exports remain fully self-contained */
  dataUri: string;
  /** Approximate raw payload size in bytes */
  sizeBytes: number;
  /** True when created from built-in Codock presets */
  builtin?: boolean;
  createdAt: number;
}

export const ASSET_MAX_FILE_BYTES = 512 * 1024; // 512 KB per asset
export const ASSET_RECOMMENDED_TOTAL_BYTES = 2 * 1024 * 1024; // 2 MB recommended total

export const SUPPORTED_IMAGE_MIME_TYPES = new Set(['image/svg+xml', 'image/png']);
export const SUPPORTED_AUDIO_MIME_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
]);

export interface AssetValidationResult {
  ok: boolean;
  kind?: CodockAssetKind;
  normalizedMime?: string;
  error?: string;
  warning?: string;
}

export interface AssetUsageSummary {
  count: number;
  totalBytes: number;
  maxFileBytes: number;
  recommendedTotalBytes: number;
  exceedsRecommendedTotal: boolean;
  oversizedAssets: CodockAsset[];
  warnings: string[];
}

export function formatAssetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function encodeBase64Bytes(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function encodeSvgDataUri(svg: string): string {
  // CDK-R78-07: non-string / null input must not throw on `.trim()`.
  const cleaned = (typeof svg === 'string' ? svg : String(svg ?? '')).trim();
  if (typeof Buffer !== 'undefined') {
    return `data:image/svg+xml;base64,${Buffer.from(cleaned, 'utf8').toString('base64')}`;
  }
  const bytes = new TextEncoder().encode(cleaned);
  return `data:image/svg+xml;base64,${encodeBase64Bytes(bytes)}`;
}

export function inferAssetMimeType(fileName: string, providedMime = ''): string {
  // CDK-R78-07: tolerate null / non-string upload fields (IPC payload, corrupted asset record).
  const safeFileName = typeof fileName === 'string' ? fileName : '';
  const safeProvidedMime = typeof providedMime === 'string' ? providedMime : '';
  const lowerMime = safeProvidedMime.trim().toLowerCase().split(';')[0].trim();
  if (lowerMime === 'image/svg+xml' || lowerMime === 'image/png') return lowerMime;
  if (lowerMime === 'audio/wav' || lowerMime === 'audio/x-wav' || lowerMime === 'audio/wave') {
    return 'audio/wav';
  }
  if (lowerMime === 'audio/mpeg' || lowerMime === 'audio/mp3') return 'audio/mpeg';

  const ext = safeFileName.trim().toLowerCase().split('.').pop() || '';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'png') return 'image/png';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'mp3') return 'audio/mpeg';
  return lowerMime;
}

export function validateAssetFile(opts: {
  name: string;
  mimeType: string;
  sizeBytes: number;
  existingAssets?: CodockAsset[];
}): AssetValidationResult {
  // CDK-R78-07: a missing/null payload is an invalid upload, not a TypeError.
  if (!opts || typeof opts !== 'object') {
    return { ok: false, error: '에셋 파일 정보가 올바르지 않습니다.' };
  }
  const normalizedMime = inferAssetMimeType(opts.name, opts.mimeType);
  let kind: CodockAssetKind | undefined;

  if (SUPPORTED_IMAGE_MIME_TYPES.has(normalizedMime)) {
    kind = 'image';
  } else if (SUPPORTED_AUDIO_MIME_TYPES.has(normalizedMime)) {
    kind = 'audio';
  } else {
    return {
      ok: false,
      error: `지원하지 않는 파일 형식입니다: ${opts.name || opts.mimeType}. 이미지(SVG/PNG) 또는 효과음(WAV/MP3)만 업로드할 수 있습니다.`,
    };
  }

  if (!Number.isFinite(opts.sizeBytes) || opts.sizeBytes < 0) {
    return {
      ok: false,
      error: `올바르지 않은 파일 크기입니다: ${opts.name || '알 수 없는 파일'}.`,
    };
  }

  if (opts.sizeBytes > ASSET_MAX_FILE_BYTES) {
    return {
      ok: false,
      error: `에셋 용량 초과 (${formatAssetBytes(opts.sizeBytes)}). 파일 1개당 최대 ${formatAssetBytes(ASSET_MAX_FILE_BYTES)} 이하만 업로드할 수 있습니다.`,
    };
  }

  const existingTotal = normalizeAssetList(opts.existingAssets).reduce((sum, a) => {
    const reported = Number.isFinite(Number(a.sizeBytes)) ? Math.max(0, Number(a.sizeBytes)) : 0;
    return sum + Math.max(reported, estimateDataUriBytes(a.dataUri || ''));
  }, 0);
  const nextTotal = existingTotal + Math.max(0, opts.sizeBytes);
  const warning =
    nextTotal > ASSET_RECOMMENDED_TOTAL_BYTES
      ? `프로젝트 에셋 총 용량이 권장 한도(${formatAssetBytes(ASSET_RECOMMENDED_TOTAL_BYTES)})를 초과했습니다 (현재 예상 ${formatAssetBytes(nextTotal)}).`
      : undefined;

  return { ok: true, kind, normalizedMime, warning };
}

export function isSafeAssetDataUri(uri: string | undefined): boolean {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(trimmed)) return false;
  if (
    !/^data:(?:image\/(?:svg\+xml|png|jpeg|jpg|webp|gif)|audio\/(?:wav|x-wav|wave|mpeg|mp3|ogg|mp4|webm))(?:;[a-z0-9._-]+=[a-z0-9._-]+)*(?:;base64)?,/i.test(
      trimmed
    )
  ) {
    return false;
  }
  const commaIdx = trimmed.indexOf(',');
  const header = trimmed.slice(0, commaIdx).toLowerCase();
  const payload = trimmed.slice(commaIdx + 1);
  const isSvg = header.startsWith('data:image/svg+xml');
  if (isSvg && !/^data:image\/svg\+xml(?:;charset=utf-8)?(?:;base64)?$/i.test(header)) {
    return false;
  }
  const UNSAFE_SVG_MARKUP_RE =
    /<\s*(?:[a-z0-9_.-]+:)?(?:script|foreignobject|iframe|object|embed|meta|link|base|animate|animatetransform|animatemotion|set|use|feimage|handler|listener)\b|<!(?:doctype|entity)\b|<\?xml-stylesheet\b|<!\[cdata\[|\bon[a-z]+\s*=|\b(?:javascript|vbscript)\s*:|\bdata\s*:(?!image\/(?:png|jpe?g|webp|gif)(?:;base64)?,)|@import\b|(?:^|[^a-z0-9-])(?:-[a-z]{1,16}-)?image-set\s*\(|url\s*\(\s*(?!(?:#[^)'"\s]+|'#[^)'"]+'|"#[^)"]+")\s*\))/i;
  // Linear-time O(N) tag scanner for <image> and <a>/<mpath>/<textpath> href attributes (prevents quadratic ReDoS)
  // CDK-R62-02: scan ALL SVG opening tags (including <pattern>, <linearGradient>, <radialGradient>, <filter>, <cursor>) for unsafe href/xlink:href
  const hasUnsafeSvgTagHref = (input: string): boolean => {
    const tagRe = /<\s*(?:[a-z0-9_.-]+:)?([a-z][a-z0-9_.-]*)(?=[\s/>])/gi;
    const len = input.length;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(input)) !== null) {
      const tagName = m[1].toLowerCase();
      let j = tagRe.lastIndex;
      let quote = '';
      while (j < len) {
        const ch = input[j];
        if (quote) {
          if (ch === quote) quote = '';
          j += 1;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          j += 1;
          continue;
        }
        if (ch === '>') break;
        j += 1;
      }
      const attrs = input.slice(tagRe.lastIndex, j);
      const hrefRe = /(?:^|[\s/])(?:[a-z0-9_.-]+:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi;
      let hm: RegExpExecArray | null;
      while ((hm = hrefRe.exec(attrs)) !== null) {
        // CDK-R58-02 / CDK-R60-02: strip internal control/Bidi/surrogates & block protocol-relative/backslash URLs
        const rawVal = (hm[1] ?? hm[2] ?? hm[3] ?? '').replace(/[\u0000-\u0020\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]+/g, '');
        if (tagName === 'image') {
          if (!/^(?:#|data:image\/(?:png|jpe?g|webp|gif)(?:;base64)?,)/i.test(rawVal)) {
            return true;
          }
        } else {
          if (/^(?:https?:|[\\/]{2}|ftp:|file:|blob:|filesystem:|electron:|chrome:|javascript:|vbscript:|data:(?!image\/(?:png|jpe?g|webp|gif)(?:;base64)?,))/i.test(rawVal)) {
            return true;
          }
        }
      }
      // Advance regex cursor past scanned tag to guarantee O(N) total work
      tagRe.lastIndex = j < len ? j + 1 : len;
    }
    return false;
  };
  const safeFromCodePoint = (cp: number): string =>
    Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)
      ? String.fromCodePoint(cp)
      : '\uFFFD';
  const decodeXmlEntities = (input: string): string => {
    let cur = input;
    for (let pass = 0; pass < 3; pass += 1) {
      const next = cur
        .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
          const cp = parseInt(hex, 16);
          return cp === 0 ? '' : safeFromCodePoint(cp);
        })
        .replace(/&#([0-9]+);?/g, (_, dec) => {
          const cp = parseInt(dec, 10);
          return cp === 0 ? '' : safeFromCodePoint(cp);
        })
        .replace(/&colon;/gi, ':')
        .replace(/&tab;/gi, '\t')
        .replace(/&newline;/gi, '\n')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&apos;/gi, "'")
        .replace(/&amp;/gi, '&');
      if (next === cur) break;
      cur = next;
    }
    return cur;
  };
  // Single-pass CSS escape decoder (prevents \\75rl double-decoding and surrogate/OOB issues)
  const decodeCssEscapesSinglePass = (input: string): string =>
    input.replace(
      /\\(?:\r\n|[\r\n\f])|\\([0-9a-fA-F]{1,6})(?:\r\n|[\t\n\f\r ])?|\\([^\r\n\f])/g,
      (match, hex: string | undefined, literal: string | undefined) => {
        if (hex !== undefined) {
          return safeFromCodePoint(parseInt(hex, 16));
        }
        if (literal !== undefined) {
          return literal;
        }
        // Line continuation (\\ followed by newline/formfeed)
        return '';
      }
    );
  // CDK-R61-02: linear O(N) CSS comment stripper to prevent quadratic ReDoS on unclosed /* markers
  const stripCssCommentsOnly = (input: string): string => {
    if (!input.includes('/*')) return input;
    let out = '';
    let idx = 0;
    while (idx < input.length) {
      const start = input.indexOf('/*', idx);
      if (start === -1) {
        out += input.slice(idx);
        break;
      }
      out += input.slice(idx, start);
      const end = input.indexOf('*/', start + 2);
      if (end === -1) break;
      idx = end + 2;
    }
    return out;
  };
  const hasUnsafeSvgContent = (svgText: string): boolean => {
    const noNul = svgText.replace(/\u0000+/g, '');
    const entityDecoded = decodeXmlEntities(noNul).replace(/\u0000+/g, '');
    // Scan BOTH comment-preserved and comment-stripped CSS-decoded passes so `/*`...`*/` across XML
    // elements (e.g. `<text>/*</text><style>\75\72\6c(...)</style><text>*/</text>`) can never mask escapes
    const cssEscapesOnly = decodeCssEscapesSinglePass(entityDecoded).replace(/\u0000+/g, '');
    const cssNoComments = decodeCssEscapesSinglePass(stripCssCommentsOnly(entityDecoded)).replace(/\u0000+/g, '');
    const candidates = [noNul];
    if (entityDecoded !== noNul) candidates.push(entityDecoded);
    if (cssEscapesOnly !== entityDecoded) candidates.push(cssEscapesOnly);
    if (cssNoComments !== cssEscapesOnly && cssNoComments !== entityDecoded) candidates.push(cssNoComments);
    for (const candidate of candidates) {
      if (UNSAFE_SVG_MARKUP_RE.test(candidate) || hasUnsafeSvgTagHref(candidate)) {
        return true;
      }
    }
    // Strip ASCII control/whitespace inside decoded text to catch schemes like `java\tscript:` or `data\n:text/html`
    // while keeping word boundaries before `data:` so text like `<text>Metadata: 2026</text>` is not falsely rejected.
    for (const src of [cssEscapesOnly, cssNoComments]) {
      const compact = src.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff\uD800-\uDFFF]+/g, '');
      if (/(?:^|[^a-z0-9_])(?:javascript|vbscript):|(?:^|[^a-z0-9_])data:(?!image\/(?:png|jpe?g|webp|gif)(?:;base64)?,)/i.test(compact)) {
        return true;
      }
    }
    return false;
  };

  if (header.endsWith(';base64')) {
    // RFC 2397 / RFC 4648 §4 standard Base64 (+, /, =); base64url (-, _) and impossible % 4 === 1 lengths are rejected
    const cleanB64 = payload.replace(/\s+/g, '');
    if (cleanB64.length === 0 || cleanB64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) {
      return false;
    }
    if (isSvg) {
      try {
        let decoded = '';
        if (typeof Buffer !== 'undefined') {
          const bytes = Buffer.from(cleanB64, 'base64');
          decoded = typeof TextDecoder !== 'undefined'
            ? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
            : bytes.toString('utf8');
        } else if (typeof atob === 'function') {
          const bin = atob(cleanB64);
          if (typeof TextDecoder !== 'undefined') {
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
            decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          } else {
            decoded = bin;
          }
        } else {
          // CDK-R61-02: fail closed if neither Buffer nor atob is available to inspect SVG payload
          return false;
        }
        if (hasUnsafeSvgContent(decoded)) {
          return false;
        }
      } catch {
        return false;
      }
    }
  } else {
    if (/["')<>\\;]/.test(payload)) {
      return false;
    }
    if (isSvg) {
      let decoded = payload;
      try {
        decoded = decodeURIComponent(payload);
      } catch {
        return false;
      }
      if (hasUnsafeSvgContent(decoded)) {
        return false;
      }
    }
  }
  return true;
}

export function estimateDataUriBytes(dataUri: string): number {
  // CDK-R78-07: null / non-string input counts as 0 bytes instead of throwing on `.indexOf`.
  const safeUri = typeof dataUri === 'string' ? dataUri : '';
  if (!safeUri) return 0;
  const commaIdx = safeUri.indexOf(',');
  if (commaIdx === -1) return safeUri.length;
  const header = safeUri.slice(0, commaIdx).toLowerCase();
  const payload = safeUri.slice(commaIdx + 1);
  if (header.endsWith(';base64')) {
    const clean = payload.replace(/\s+/g, '');
    const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  }
  return payload.length;
}

export function getAssetUsageSummary(assets: CodockAsset[] = []): AssetUsageSummary {
  // CDK-R77-05: tolerate a non-array list or null/garbage entries (corrupted project `assets`, IPC payload).
  const list = normalizeAssetList(assets);
  const actualBytes = (a: CodockAsset) => {
    const reported = Number.isFinite(Number(a.sizeBytes)) ? Math.max(0, Number(a.sizeBytes)) : 0;
    return Math.max(reported, estimateDataUriBytes(a.dataUri || ''));
  };
  const totalBytes = list.reduce((sum, a) => sum + actualBytes(a), 0);
  const oversizedAssets = list.filter((a) => actualBytes(a) > ASSET_MAX_FILE_BYTES);
  const exceedsRecommendedTotal = totalBytes > ASSET_RECOMMENDED_TOTAL_BYTES;
  const warnings: string[] = [];

  if (oversizedAssets.length > 0) {
    warnings.push(
      `개당 ${formatAssetBytes(ASSET_MAX_FILE_BYTES)}를 초과한 에셋이 ${oversizedAssets.length}개 있습니다: ${oversizedAssets.map((a) => a.name).join(', ')}`
    );
  }
  if (exceedsRecommendedTotal) {
    warnings.push(
      `프로젝트 에셋 총 용량(${formatAssetBytes(totalBytes)})이 권장 한도(${formatAssetBytes(ASSET_RECOMMENDED_TOTAL_BYTES)})를 초과했습니다. .web.BDM 패키지 크기가 커질 수 있습니다.`
    );
  }

  return {
    count: list.length,
    totalBytes,
    maxFileBytes: ASSET_MAX_FILE_BYTES,
    recommendedTotalBytes: ASSET_RECOMMENDED_TOTAL_BYTES,
    exceedsRecommendedTotal,
    oversizedAssets,
    warnings,
  };
}

export function makeAssetRef(assetId: string): string {
  return `asset:${assetId}`;
}

export function resolveAssetSrc(src: string | undefined, assets: CodockAsset[] = []): string {
  if (typeof src !== 'string' || !src) return '';
  const trimmed = src.trim();
  if (!trimmed) return '';
  // CDK-R77-05: a non-array / null asset list never throws on lookup.
  const assetList = normalizeAssetList(assets);
  // CDK-R60-02: reject C0/C1 control chars, Bidi override/isolate chars, and lone surrogates
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(trimmed)) return '';
  const entityDecodedScheme = trimmed
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n');
  const compactScheme = entityDecodedScheme.replace(/[\u0000-\u0020\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]+/g, '');
  if (/^data:/i.test(compactScheme)) return isSafeAssetDataUri(trimmed) ? trimmed : '';
  if (/^(?:[\\/]{2}|(?:javascript|vbscript|file|blob|filesystem|electron|ftp|chrome|chrome-extension|moz-extension|ms-appx|view-source|resource|about):)/i.test(compactScheme)) return '';
  if (trimmed.startsWith('asset:')) {
    const id = trimmed.slice('asset:'.length);
    const hit = assetList.find((a) => (a.id === id || a.name === id) && isSafeAssetDataUri(a.dataUri));
    if (hit) return hit.dataUri;
  }
  const normalized = trimmed.replace(/^\.?\//, '').replace(/^assets\//, '');
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // ignore malformed percent-encoding
  }
  const byName = assetList.find(
    (a) =>
      isSafeAssetDataUri(a.dataUri) &&
      (a.id === normalized || a.name === normalized || a.id === decoded || a.name === decoded)
  );
  return byName ? byName.dataUri : src;
}

/**
 * CDK-R77-05: normalizes an asset list argument — a non-array value (`null`, a corrupted object) becomes
 * `[]` and null/primitive entries are skipped, so list helpers never throw `TypeError: … of null`.
 */
function normalizeAssetList(assets: unknown): CodockAsset[] {
  if (!Array.isArray(assets)) return [];
  return assets.filter((a): a is CodockAsset => Boolean(a) && typeof a === 'object');
}

/**
 * Replaces asset references (`asset:<id>`, `./assets/<name>`, `assets/<name>`,
 * `./<name>`, `<name>`) inside HTML attributes and CSS `url(...)` declarations
 * with embedded `data:` URIs. Existing `data:` URIs are left untouched.
 */
/**
 * Length-preserving ASCII case folding (A-Z -> a-z only).
 * Unlike String.prototype.toLowerCase(), never expands code-unit length on
 * characters like U+0130 ('İ' -> 'i\u0307'), keeping indices aligned with input.
 */
export function foldAsciiLower(input: string): string {
  // CDK-R78-07: non-string input folds to an empty string instead of throwing on `.replace`.
  if (typeof input !== 'string') return '';
  return input.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

export function inlineAssetDataUris(html: string, assets: CodockAsset[] = []): string {
  // CDK-R78-03: R77-05 hardened the other asset-list helpers; a non-array `assets` value
  // (corrupted project JSON) still threw `TypeError: assets is not iterable` in the loops below.
  const list = normalizeAssetList(assets);
  if (typeof html !== 'string' || !html || list.length === 0) return html;

  const lookup = new Map<string, string>();
  // Register name-based keys first, then id-based keys so an asset.id is never overwritten by another asset's name
  for (const asset of list) {
    if (!asset?.dataUri || !isSafeAssetDataUri(asset.dataUri)) continue;
    lookup.set(`asset:${asset.name}`, asset.dataUri);
    lookup.set(`assets/${asset.name}`, asset.dataUri);
    lookup.set(`./assets/${asset.name}`, asset.dataUri);
    lookup.set(asset.name, asset.dataUri);
    lookup.set(`./${asset.name}`, asset.dataUri);
  }
  for (const asset of list) {
    if (!asset?.dataUri || !isSafeAssetDataUri(asset.dataUri)) continue;
    lookup.set(`asset:${asset.id}`, asset.dataUri);
    lookup.set(`assets/${asset.id}`, asset.dataUri);
    lookup.set(`./assets/${asset.id}`, asset.dataUri);
  }

  const resolveKey = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('data:')) return null;
    if (lookup.has(trimmed)) return lookup.get(trimmed)!;
    try {
      const decoded = decodeURIComponent(trimmed);
      if (lookup.has(decoded)) return lookup.get(decoded)!;
    } catch {
      // ignore malformed URI escape sequences
    }
    return null;
  };

  const rewriteNonScriptChunk = (chunk: string): string => {
    // 1. HTML src / poster / SVG href attributes (img, audio, source, video, image, etc.)
    let out = chunk.replace(
      /\b(src|poster|xlink:href|href)\s*=\s*(["'])([^"']+)\2/gi,
      (match, attr: string, quote: string, val: string) => {
        if (/^(?:https?:|mailto:|tel:|#|javascript:)/i.test(val.trim())) return match;
        const dataUri = resolveKey(val);
        return dataUri ? `${attr}=${quote}${dataUri}${quote}` : match;
      }
    );

    // 2. CSS url(...) declarations (both inline style="..." and <style> blocks)
    // CDK-R62-02 / CDK-R63-02: linear-time O(N) url(...) scanner with length-preserving ASCII folding
    const lowerOut = foldAsciiLower(out);
    if (lowerOut.length !== out.length || !lowerOut.includes('url(')) return out;
    let rewritten = '';
    let pos = 0;
    const n = out.length;
    let noCloseDoubleQuote = false;
    let noCloseSingleQuote = false;
    while (pos < n) {
      const idx = lowerOut.indexOf('url(', pos);
      if (idx === -1) {
        rewritten += out.slice(pos);
        break;
      }
      rewritten += out.slice(pos, idx);
      let cursor = idx + 4;
      while (cursor < n && (out[cursor] === ' ' || out[cursor] === '\t' || out[cursor] === '\n' || out[cursor] === '\r' || out[cursor] === '\f')) {
        cursor += 1;
      }
      let quote = '';
      if (cursor < n && (out[cursor] === '"' || out[cursor] === "'")) {
        quote = out[cursor];
        cursor += 1;
      }
      const valStart = cursor;
      let valEnd = -1;
      let closeIdx = -1;
      if (quote) {
        const skipQuoteScan = (quote === '"' && noCloseDoubleQuote) || (quote === "'" && noCloseSingleQuote);
        let qEnd = -1;
        if (!skipQuoteScan) {
          const quoteLimit = Math.min(n, valStart + 2049);
          for (let k = valStart; k < quoteLimit; k += 1) {
            if (out[k] === quote) {
              qEnd = k;
              break;
            }
          }
          if (qEnd === -1 && quoteLimit === n) {
            if (quote === '"') noCloseDoubleQuote = true;
            else noCloseSingleQuote = true;
          }
        }
        if (qEnd !== -1 && qEnd > valStart && qEnd - valStart <= 2048) {
          valEnd = qEnd;
          let afterQ = qEnd + 1;
          while (afterQ < n && (out[afterQ] === ' ' || out[afterQ] === '\t' || out[afterQ] === '\n' || out[afterQ] === '\r' || out[afterQ] === '\f')) {
            afterQ += 1;
          }
          if (afterQ < n && out[afterQ] === ')') {
            closeIdx = afterQ;
          }
        }
      } else {
        let k = valStart;
        const limit = Math.min(n, valStart + 2048);
        while (k < limit) {
          const ch = out[k];
          if (ch === ')' || ch === '(' || ch === '"' || ch === "'") break;
          k += 1;
        }
        if (k < n && out[k] === ')' && k > valStart) {
          valEnd = k;
          closeIdx = k;
        }
      }
      if (closeIdx !== -1 && valEnd > valStart) {
        const rawVal = out.slice(valStart, valEnd);
        const dataUri = resolveKey(rawVal);
        if (dataUri) {
          const outQuote = quote || "'";
          rewritten += `url(${outQuote}${dataUri}${outQuote})`;
          pos = closeIdx + 1;
          continue;
        }
      }
      rewritten += out.slice(idx, idx + 4);
      pos = idx + 4;
    }
    return rewritten;
  };

  // Preserve <script>...</script> blocks untouched using a linear-time O(N) scanner (CDK-R55-02 / CDK-R63-02)
  const lowerHtml = foldAsciiLower(html);
  let result = '';
  let lastIdx = 0;
  let scanFrom = 0;
  while (scanFrom < html.length) {
    const openIdx = lowerHtml.indexOf('<script', scanFrom);
    if (openIdx === -1) break;
    const afterName = openIdx + 7;
    const nextCh = lowerHtml.charCodeAt(afterName);
    const isWordBoundary =
      afterName >= html.length ||
      nextCh === 62 || // '>'
      nextCh === 47 || // '/'
      nextCh === 32 || nextCh === 9 || nextCh === 10 || nextCh === 13 || nextCh === 12;
    if (!isWordBoundary) {
      scanFrom = afterName;
      continue;
    }
    const openEnd = html.indexOf('>', afterName);
    if (openEnd === -1) break;
    let closeSearch = openEnd + 1;
    let closeEnd = -1;
    while (closeSearch < html.length) {
      const closeIdx = lowerHtml.indexOf('</script', closeSearch);
      if (closeIdx === -1) break;
      let k = closeIdx + 8;
      while (k < html.length && (html.charCodeAt(k) === 32 || html.charCodeAt(k) === 9 || html.charCodeAt(k) === 10 || html.charCodeAt(k) === 13 || html.charCodeAt(k) === 12)) {
        k += 1;
      }
      if (k < html.length && html.charCodeAt(k) === 62) {
        closeEnd = k + 1;
        break;
      }
      closeSearch = closeIdx + 8;
    }
    if (closeEnd === -1) break;
    if (openIdx > lastIdx) {
      result += rewriteNonScriptChunk(html.slice(lastIdx, openIdx));
    }
    result += html.slice(openIdx, closeEnd);
    lastIdx = closeEnd;
    scanFrom = closeEnd;
  }
  if (lastIdx < html.length) {
    result += rewriteNonScriptChunk(html.slice(lastIdx));
  }
  return result;
}

/** Pure-JS RIFF/WAVE mono 16-bit PCM synthesizer (zero WebAudio dependency). */
export function synthesizeWavDataUri(
  notes: Array<{ freq: number; durationSec: number; gain?: number }>,
  sampleRate = 16000
): string {
  const MAX_WAV_SAMPLE_RATE = 96000;
  const MAX_WAV_NOTES = 256;
  const MAX_WAV_DURATION_SEC = 60;
  const safeSampleRate =
    Number.isFinite(sampleRate) && sampleRate >= 8000
      ? Math.min(MAX_WAV_SAMPLE_RATE, Math.round(sampleRate))
      : 16000;
  // CDK-R77-04: skip non-object note entries (null/primitive/array) instead of throwing on `n.durationSec`.
  const safeNotes = (Array.isArray(notes) ? notes.slice(0, MAX_WAV_NOTES) : [])
    .filter((n): n is { freq: number; durationSec: number; gain?: number } => Boolean(n) && typeof n === 'object' && !Array.isArray(n));
  const noteSampleCount = (durationSec: number) => {
    const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(30, durationSec) : 0.01;
    return Math.max(1, Math.floor(safeDur * safeSampleRate));
  };
  const maxTotalSamples = safeSampleRate * MAX_WAV_DURATION_SEC;
  const rawTotalSamples = safeNotes.reduce((sum, n) => sum + noteSampleCount(n.durationSec), 0);
  const totalSamples = Math.min(maxTotalSamples, rawTotalSamples);
  const dataSize = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, safeSampleRate, true);
  view.setUint32(28, safeSampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let sampleOffset = 0;
  for (const note of safeNotes) {
    if (sampleOffset >= totalSamples) break;
    const count = Math.min(noteSampleCount(note.durationSec), totalSamples - sampleOffset);
    const rawGain = Number.isFinite(note.gain) ? (note.gain as number) : 0.35;
    const amp = Math.max(0, Math.min(0.85, rawGain));
    const freq = Number.isFinite(note.freq) && note.freq >= 0 ? note.freq : 0;
    for (let i = 0; i < count; i++) {
      const t = i / safeSampleRate;
      const progress = i / count;
      // Smooth attack / release envelope to avoid clicks
      const attack = Math.min(1, progress * 18);
      const release = Math.min(1, (1 - progress) * 8);
      const env = attack * release;
      const value = Math.sin(2 * Math.PI * freq * t) * amp * env;
      view.setInt16(44 + sampleOffset * 2, Math.round(value * 32767), true);
      sampleOffset += 1;
    }
  }

  return `data:audio/wav;base64,${encodeBase64Bytes(new Uint8Array(buf))}`;
}

function makeBuiltinAsset(
  id: string,
  name: string,
  kind: CodockAssetKind,
  mimeType: string,
  dataUri: string
): CodockAsset {
  return {
    id,
    name,
    kind,
    mimeType,
    dataUri,
    sizeBytes: estimateDataUriBytes(dataUri),
    builtin: true,
    createdAt: 0,
  };
}

export const BUILTIN_CODOCK_ASSETS: CodockAsset[] = [
  // 교실 아이콘 (SVG)
  makeBuiltinAsset(
    'preset-icon-book',
    '교과서 아이콘.svg',
    'image',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="24" fill="#EFF6FF"/>
      <path d="M26 30c0-4 3-7 7-7h22c5 0 9 3 10 8 1-5 5-8 10-8h22c4 0 7 3 7 7v56c0 4-3 7-7 7H75c-4 0-8 2-10 6-2-4-6-6-10-6H33c-4 0-7-3-7-7V30z" fill="#3B82F6"/>
      <path d="M34 32h19c4 0 7 3 7 7v44c-2-2-5-3-8-3H34V32zm52 0H67c-4 0-7 3-7 7v44c2-2 5-3 8-3h18V32z" fill="#FFFFFF"/>
      <path d="M40 44h14M40 54h14M66 44h14M66 54h14" stroke="#93C5FD" stroke-width="4" stroke-linecap="round"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-icon-bell',
    '알림종 아이콘.svg',
    'image',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="24" fill="#FEF3C7"/>
      <circle cx="60" cy="27" r="7" fill="#D97706"/>
      <path d="M60 28c-16 0-27 12-27 29v17l-9 12h72l-9-12V57c0-17-11-29-27-29z" fill="#F59E0B"/>
      <path d="M49 88a11 11 0 0 0 22 0H49z" fill="#B45309"/>
      <circle cx="46" cy="48" r="5" fill="#FDE68A" opacity="0.8"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-icon-timer',
    '타이머 아이콘.svg',
    'image',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="24" fill="#ECFEFF"/>
      <rect x="48" y="18" width="24" height="8" rx="4" fill="#0891B2"/>
      <circle cx="60" cy="64" r="34" fill="#06B6D4"/>
      <circle cx="60" cy="64" r="26" fill="#FFFFFF"/>
      <path d="M60 44v21l14 9" fill="none" stroke="#0E7490" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-icon-board',
    '칠판 아이콘.svg',
    'image',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="24" fill="#ECFDF5"/>
      <rect x="18" y="26" width="84" height="58" rx="8" fill="#14532D" stroke="#92400E" stroke-width="6"/>
      <path d="M32 45h38M32 58h24M32 70h46" stroke="#DCFCE7" stroke-width="4" stroke-linecap="round" opacity="0.9"/>
      <rect x="34" y="88" width="52" height="7" rx="3.5" fill="#B45309"/>
      <rect x="74" y="79" width="12" height="5" rx="2" fill="#F8FAFC"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-icon-star',
    '칭찬별 아이콘.svg',
    'image',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="24" fill="#FFFBEB"/>
      <path d="M60 19l11.8 23.9 26.4 3.8-19.1 18.6 4.5 26.3L60 79.2 36.4 91.6l4.5-26.3-19.1-18.6 26.4-3.8L60 19z" fill="#FACC15" stroke="#EAB308" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="52" cy="52" r="4" fill="#FEF9C3"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-icon-check',
    '출석체크 아이콘.svg',
    'image',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" rx="24" fill="#F0FDF4"/>
      <circle cx="60" cy="60" r="36" fill="#10B981"/>
      <path d="M43 61l11 12 24-26" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`)
  ),

  // 합성 톤 (WAV PCM)
  makeBuiltinAsset(
    'preset-sfx-chime',
    '알림 차임.wav',
    'audio',
    'audio/wav',
    synthesizeWavDataUri([
      { freq: 659.25, durationSec: 0.16, gain: 0.35 },
      { freq: 880.0, durationSec: 0.28, gain: 0.32 },
    ])
  ),
  makeBuiltinAsset(
    'preset-sfx-success',
    '성공 팡파르.wav',
    'audio',
    'audio/wav',
    synthesizeWavDataUri([
      { freq: 523.25, durationSec: 0.12, gain: 0.3 },
      { freq: 659.25, durationSec: 0.12, gain: 0.3 },
      { freq: 783.99, durationSec: 0.12, gain: 0.3 },
      { freq: 1046.5, durationSec: 0.26, gain: 0.34 },
    ])
  ),
  makeBuiltinAsset(
    'preset-sfx-click',
    '버튼 클릭.wav',
    'audio',
    'audio/wav',
    synthesizeWavDataUri([{ freq: 740, durationSec: 0.06, gain: 0.28 }])
  ),
  makeBuiltinAsset(
    'preset-sfx-timer',
    '타이머 종료음.wav',
    'audio',
    'audio/wav',
    synthesizeWavDataUri([
      { freq: 987.77, durationSec: 0.14, gain: 0.32 },
      { freq: 0, durationSec: 0.06, gain: 0 },
      { freq: 987.77, durationSec: 0.14, gain: 0.32 },
      { freq: 0, durationSec: 0.06, gain: 0 },
      { freq: 1318.51, durationSec: 0.22, gain: 0.35 },
    ])
  ),

  // 칠판 / 모눈 배경 (SVG)
  makeBuiltinAsset(
    'preset-bg-chalkboard-green',
    '초록 칠판 배경.svg',
    'background',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480">
      <defs>
        <linearGradient id="cb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#1E4D36"/>
          <stop offset="50%" stop-color="#183F2D"/>
          <stop offset="100%" stop-color="#133324"/>
        </linearGradient>
      </defs>
      <rect width="800" height="480" fill="url(#cb)"/>
      <g opacity="0.06" stroke="#FFFFFF" stroke-width="1">
        <line x1="0" y1="96" x2="800" y2="96"/>
        <line x1="0" y1="192" x2="800" y2="192"/>
        <line x1="0" y1="288" x2="800" y2="288"/>
        <line x1="0" y1="384" x2="800" y2="384"/>
      </g>
      <rect x="0" y="458" width="800" height="22" fill="#78350F"/>
      <rect x="0" y="454" width="800" height="5" fill="#B45309"/>
      <rect x="520" y="448" width="54" height="7" rx="3" fill="#F8FAFC"/>
      <rect x="585" y="448" width="38" height="7" rx="3" fill="#FDE68A"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-bg-chalkboard-dark',
    '다크 칠판 배경.svg',
    'background',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480">
      <defs>
        <radialGradient id="dk" cx="50%" cy="35%" r="70%">
          <stop offset="0%" stop-color="#1E293B"/>
          <stop offset="100%" stop-color="#0B1120"/>
        </radialGradient>
      </defs>
      <rect width="800" height="480" fill="url(#dk)"/>
      <g opacity="0.08" stroke="#94A3B8" stroke-width="1">
        <path d="M0 80H800M0 160H800M0 240H800M0 320H800M0 400H800"/>
      </g>
      <rect x="14" y="14" width="772" height="452" rx="16" fill="none" stroke="#334155" stroke-width="3"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-bg-grid-paper',
    '모눈 노트 배경.svg',
    'background',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
      <rect width="40" height="40" fill="#F8FAFC"/>
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#CBD5E1" stroke-width="1"/>
      <path d="M 20 0 L 20 40 M 0 20 L 40 20" fill="none" stroke="#E2E8F0" stroke-width="0.6"/>
    </svg>`)
  ),
  makeBuiltinAsset(
    'preset-bg-dot-matrix',
    '도트 모눈 배경.svg',
    'background',
    'image/svg+xml',
    encodeSvgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
      <rect width="24" height="24" fill="#0F172A"/>
      <circle cx="12" cy="12" r="1.5" fill="#475569"/>
    </svg>`)
  ),
];

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const MAX_EXPORT_BUNDLE_BYTES = 50 * 1024 * 1024; // 50 MB

const WINDOWS_RESERVED_NAMES =
  /^(con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])(\s*\.|$)/i;

export function sanitizeExportFilename(raw: string, fallback = 'codock-app'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[\\/]+/g, '-')
    .replace(/\.\.+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  if (!cleaned || WINDOWS_RESERVED_NAMES.test(cleaned)) {
    const trimmed = String(raw ?? '').trim();
    if (trimmed && !WINDOWS_RESERVED_NAMES.test(trimmed)) {
      const suffix = crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 8);
      return `${fallback}-${suffix}`;
    }
    return fallback;
  }
  const truncated = cleaned.slice(0, 80).replace(/[.-]+$/, '');
  if (!truncated || WINDOWS_RESERVED_NAMES.test(truncated)) {
    return fallback;
  }
  return truncated;
}

/**
 * Cross-platform strict child-path containment check (CDK-R56-03):
 * - handles filesystem roots (`/` or `C:\`) without doubling `path.sep`
 * - case-folds on `win32`
 * - does not false-reject legitimate names starting with `..` (e.g. `..notes.txt`)
 */
export function isStrictChildPath(parentDir: string, childPath: string): boolean {
  const resolvedParent = path.resolve(parentDir);
  const resolvedChild = path.resolve(childPath);
  const normParent = process.platform === 'win32' ? resolvedParent.toLowerCase() : resolvedParent;
  const normChild = process.platform === 'win32' ? resolvedChild.toLowerCase() : resolvedChild;
  const prefix = normParent.endsWith(path.sep) ? normParent : normParent + path.sep;
  if (!normChild.startsWith(prefix) || normChild === normParent) {
    return false;
  }
  const rel = path.relative(resolvedParent, resolvedChild);
  return Boolean(rel) && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function assertContainedInDir(resolvedDir: string, candidatePath: string): void {
  if (!isStrictChildPath(resolvedDir, candidatePath)) {
    const err = new Error(`안전하지 않은 출력 경로입니다: ${candidatePath}`) as NodeJS.ErrnoException;
    err.code = 'UNSAFE_PATH';
    throw err;
  }
}

export function resolveCollisionSafePath(
  dir: string,
  baseName: string,
  ext: string,
  options?: { avoidCollision?: boolean }
): { filePath: string; renamed: boolean } {
  if (typeof dir !== 'string' || !dir.trim() || dir.includes('\0')) {
    const err = new Error('안전하지 않은 출력 디렉터리입니다.') as NodeJS.ErrnoException;
    err.code = 'UNSAFE_PATH';
    throw err;
  }
  const safeExt = String(ext ?? '');
  if (/[\\/:*?"<>|\x00-\x1f\x7f]/.test(safeExt) || safeExt.includes('..') || /[ .]$/.test(safeExt)) {
    const err = new Error(`안전하지 않은 출력 확장자입니다: ${safeExt}`) as NodeJS.ErrnoException;
    err.code = 'UNSAFE_PATH';
    throw err;
  }
  const pathExistsNoFollow = (target: string): boolean => {
    try {
      fs.lstatSync(target);
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code !== 'ENOENT';
    }
  };
  const safeBase = sanitizeExportFilename(baseName);
  const resolvedDir = path.resolve(dir);
  const initial = path.resolve(resolvedDir, `${safeBase}${safeExt}`);
  assertContainedInDir(resolvedDir, initial);
  if (!options?.avoidCollision || !pathExistsNoFollow(initial)) {
    return { filePath: initial, renamed: false };
  }
  for (let i = 2; i <= 999; i += 1) {
    const candidate = path.resolve(resolvedDir, `${safeBase}-${i}${safeExt}`);
    assertContainedInDir(resolvedDir, candidate);
    if (!pathExistsNoFollow(candidate)) {
      return { filePath: candidate, renamed: true };
    }
  }
  const tsCandidate = path.resolve(
    resolvedDir,
    `${safeBase}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${safeExt}`
  );
  assertContainedInDir(resolvedDir, tsCandidate);
  return { filePath: tsCandidate, renamed: true };
}

export function checkExportAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('내보내기가 사용자에 의해 취소되었습니다.') as NodeJS.ErrnoException;
    err.name = 'AbortError';
    err.code = 'EXPORT_ABORTED';
    throw err;
  }
}

export function assertWithinBundleSizeLimit(
  bytes: number,
  maxBytes: number = MAX_EXPORT_BUNDLE_BYTES
): void {
  const safeMaxBytes =
    typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes >= 0
      ? maxBytes
      : MAX_EXPORT_BUNDLE_BYTES;
  if (!Number.isFinite(bytes) || bytes < 0) {
    const err = new Error('유효하지 않은 번들 크기입니다.') as NodeJS.ErrnoException;
    err.code = 'BUNDLE_TOO_LARGE';
    throw err;
  }
  if (bytes > safeMaxBytes) {
    const actualMb = (bytes / (1024 * 1024)).toFixed(1);
    const maxMb = (safeMaxBytes / (1024 * 1024)).toFixed(0);
    const err = new Error(
      `내보내기 번들 크기(${actualMb} MB)가 최대 허용 용량(${maxMb} MB)을 초과했습니다. 대용량 이미지/에셋을 줄인 뒤 다시 시도해 주세요.`
    ) as NodeJS.ErrnoException;
    err.code = 'BUNDLE_TOO_LARGE';
    throw err;
  }
}

export function writeBufferAtomic(
  filePath: string,
  data: Buffer,
  signal?: AbortSignal
): void {
  checkExportAbort(signal);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  let createdTmp = false;
  try {
    checkExportAbort(signal);
    fs.writeFileSync(tmpPath, data, { flag: 'wx' });
    createdTmp = true;
    checkExportAbort(signal);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    const errCode = (err as NodeJS.ErrnoException)?.code;
    if (createdTmp || (errCode && errCode !== 'EEXIST')) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

export function classifyExportFsError(err: unknown): {
  code: string;
  canceled: boolean;
  message: string;
} {
  const e = err as NodeJS.ErrnoException & { name?: string };
  const code = e?.code || (e?.name === 'AbortError' ? 'EXPORT_ABORTED' : 'EXPORT_FAILED');
  if (code === 'EXPORT_ABORTED' || e?.name === 'AbortError') {
    return {
      code: 'EXPORT_ABORTED',
      canceled: true,
      message: '내보내기가 취소되었습니다. 임시 파일은 자동으로 정리되었습니다.',
    };
  }
  if (code === 'BUNDLE_TOO_LARGE') {
    return {
      code,
      canceled: false,
      message: e.message || '번들 크기가 최대 허용 용량을 초과했습니다.',
    };
  }
  if (code === 'EMPTY_PROJECT') {
    return {
      code,
      canceled: false,
      message: e.message || '빈 프로젝트는 내보낼 수 없습니다.',
    };
  }
  if (code === 'UNSAFE_PATH') {
    return {
      code,
      canceled: false,
      message: e.message || '안전하지 않은 파일 경로가 감지되어 내보내기를 중단했습니다.',
    };
  }
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return {
      code,
      canceled: false,
      message: '출력 폴더에 쓰기 권한이 없습니다. 다른 저장 폴더를 선택하거나 폴더 권한을 확인해 주세요.',
    };
  }
  if (code === 'ENOSPC') {
    return {
      code,
      canceled: false,
      message: '디스크 공간이 부족하여 내보내기를 완료할 수 없습니다. 저장 공간을 확보한 뒤 다시 시도해 주세요.',
    };
  }
  if (code === 'ENAMETOOLONG') {
    return {
      code,
      canceled: false,
      message: '출력 파일 경로가 너무 깁니다. 프로젝트 ID를 짧게 변경하거나 상위 폴더에 저장해 주세요.',
    };
  }
  if (code === 'ENOENT') {
    return {
      code,
      canceled: false,
      message: '출력 경로를 찾을 수 없습니다. 선택한 폴더가 존재하는지 확인해 주세요.',
    };
  }
  if (code === 'EBUSY') {
    return {
      code,
      canceled: false,
      message: '대상 파일이 다른 프로그램에서 사용 중입니다. 해당 프로그램을 닫고 다시 시도해 주세요.',
    };
  }
  if (code === 'EMFILE' || code === 'ENFILE') {
    return {
      code,
      canceled: false,
      message: '시스템의 열린 파일 수 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
  return {
    code,
    canceled: false,
    message: `내보내기 중 오류가 발생했습니다: ${err instanceof Error ? err.message : String(err)}`,
  };
}

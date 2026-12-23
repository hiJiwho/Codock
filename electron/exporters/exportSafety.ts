import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const MAX_EXPORT_BUNDLE_BYTES = 50 * 1024 * 1024; // 50 MB

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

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
  return cleaned.slice(0, 80);
}

export function resolveCollisionSafePath(
  dir: string,
  baseName: string,
  ext: string,
  options?: { avoidCollision?: boolean }
): { filePath: string; renamed: boolean } {
  const safeBase = sanitizeExportFilename(baseName);
  const resolvedDir = path.resolve(dir);
  const initial = path.resolve(resolvedDir, `${safeBase}${ext}`);
  if (!initial.startsWith(resolvedDir + path.sep)) {
    const err = new Error(`안전하지 않은 출력 경로입니다: ${initial}`) as NodeJS.ErrnoException;
    err.code = 'UNSAFE_PATH';
    throw err;
  }
  if (!options?.avoidCollision || !fs.existsSync(initial)) {
    return { filePath: initial, renamed: false };
  }
  for (let i = 2; i <= 999; i += 1) {
    const candidate = path.resolve(resolvedDir, `${safeBase}-${i}${ext}`);
    if (!fs.existsSync(candidate)) {
      return { filePath: candidate, renamed: true };
    }
  }
  const tsCandidate = path.resolve(resolvedDir, `${safeBase}-${Date.now()}${ext}`);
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
  if (bytes > maxBytes) {
    const actualMb = (bytes / (1024 * 1024)).toFixed(1);
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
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
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    checkExportAbort(signal);
    fs.writeFileSync(tmpPath, data);
    checkExportAbort(signal);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup error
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
  return {
    code,
    canceled: false,
    message: `내보내기 중 오류가 발생했습니다: ${err instanceof Error ? err.message : String(err)}`,
  };
}

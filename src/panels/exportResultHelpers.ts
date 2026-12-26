import type { ElectronPlatform, ExportResult } from '../types/project';

export const ELECTRON_RUNTIME_DOWNLOAD_FALLBACK_GUIDANCE =
  '오프라인/프록시 환경에서는 런타임 자동 다운로드가 실패할 수 있습니다. 번들 ZIP으로 대체 내보내기 하면 다른 PC에서 패키징할 수 있습니다.';

const KNOWN_ELECTRON_PLATFORMS: readonly ElectronPlatform[] = [
  'win32-x64',
  'darwin-arm64',
  'linux-x64',
];

export interface ElectronRuntimeFallbackAction {
  showFallback: boolean;
  guidance?: string;
  platform?: ElectronPlatform;
}

export function extractElectronPlatformFromMessage(message?: string): ElectronPlatform | undefined {
  if (typeof message !== 'string' || !message) return undefined;
  const match = message.match(/^\s*\[(win32-x64|darwin-arm64|linux-x64)\]/);
  if (match && (KNOWN_ELECTRON_PLATFORMS as readonly string[]).includes(match[1])) {
    return match[1] as ElectronPlatform;
  }
  return undefined;
}

export function getElectronRuntimeFallbackAction(
  result: Pick<ExportResult, 'ok' | 'target' | 'errorCode' | 'message'>
): ElectronRuntimeFallbackAction {
  if (!result || result.ok || result.errorCode !== 'RUNTIME_DOWNLOAD_FAILED') {
    return { showFallback: false };
  }
  if (result.target !== 'electron') {
    return { showFallback: false };
  }
  return {
    showFallback: true,
    guidance: ELECTRON_RUNTIME_DOWNLOAD_FALLBACK_GUIDANCE,
    platform: extractElectronPlatformFromMessage(result.message),
  };
}

let exportRequestSeq = 0;

export function createExportRequestId(prefix = 'export'): string {
  exportRequestSeq += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${exportRequestSeq}-${rand}`;
}

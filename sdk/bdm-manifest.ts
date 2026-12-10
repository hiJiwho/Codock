/**
 * Canonical 4-Tier BoDockMod (.BDM) Manifest Schema v3
 * Unified inside Codock SDK (replaces legacy sdk/bodock-sdk + tools/bodock_cli specs).
 */

export type BodockTier = 'system' | 'first' | 'second' | 'third';
export type BodockModKind = 'sys' | 'flutter' | 'web';

export interface BodockWidgetManifest {
  id: string;
  name?: string;
  enabled: boolean;
  entry: string;
  defaultSpanX: number;
  defaultSpanY: number;
  minSpanX: number;
  minSpanY: number;
  maxSpanX: number;
  maxSpanY: number;
  refreshSec: number;
}

export interface BodockModuleManifest {
  schemaVersion: 3;
  id: string;
  name: string;
  version: string; // 4-digit Bo-dock SemVer, e.g., 0.1.0.0
  tier: BodockTier;
  kind: BodockModKind;
  category: string;
  description: string;
  author: string;
  entry: string;
  permissions: string[];
  widget?: BodockWidgetManifest;
  minKernelVersion?: string;
}

export function tierToExtension(tier: BodockTier): string {
  switch (tier) {
    case 'system':
      return '.sys.BDM';
    case 'first':
    case 'second':
      return '.flutter.BDM';
    case 'third':
      return '.web.BDM';
  }
}

export function tierToKind(tier: BodockTier): BodockModKind {
  switch (tier) {
    case 'system':
      return 'sys';
    case 'first':
    case 'second':
      return 'flutter';
    case 'third':
      return 'web';
  }
}

export function validateBdmManifest(manifest: Partial<BodockModuleManifest>): string[] {
  const errors: string[] = [];
  if (!manifest.id || !/^[a-z0-9][a-z0-9-_]{1,48}$/.test(manifest.id)) {
    errors.push('id는 영문 소문자/숫자/하이픈 2~49자여야 합니다.');
  }
  if (!manifest.name?.trim()) {
    errors.push('name이 비어 있습니다.');
  }
  if (!manifest.version || !/^\d+\.\d+\.\d+(\.\d+)?$/.test(manifest.version)) {
    errors.push('version은 3~4자리 SemVer 형식(예: 0.1.0.0)이어야 합니다.');
  }
  if (!manifest.tier || !['system', 'first', 'second', 'third'].includes(manifest.tier)) {
    errors.push('tier는 system | first | second | third 중 하나여야 합니다.');
  }
  if (!manifest.entry?.trim()) {
    errors.push('entry 파일 경로가 필요합니다.');
  }
  return errors;
}

/**
 * Infers required Bo-dock permissions by scanning generated TypeScript/Dart source code.
 */
export function inferPermissionsFromCode(code: string): string[] {
  const perms = new Set<string>();
  if (/\b(kvGet|kvSet|kvRemove|codock\.kv)\b/.test(code)) perms.add('kv');
  if (/\b(netFetch|fetch\(|codock\.net)\b/.test(code)) perms.add('net');
  if (/\b(fsRead|fsWrite|fsList|codock\.fs)\b/.test(code)) perms.add('fs');
  if (/\b(callIpc|codock\.neis|sys-neis)\b/.test(code)) perms.add('ipc:sys-neis');
  if (/\b(codock\.timetable|comcigan)\b/.test(code)) perms.add('ipc:sys-school');
  if (/\b(osClipboard|codock\.clipboard)\b/.test(code)) perms.add('clipboard');
  if (/\b(osLaunchProcess|codock\.os)\b/.test(code)) perms.add('os.process');
  return Array.from(perms);
}

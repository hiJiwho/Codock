/**
 * Codock Project Kind & Export Target Conversion Rules.
 *
 * Enforces runtime boundary integrity:
 * - Web projects (`bodock-web`, `electron-app`): Web BDM, Web Deploy, Electron allowed; Flutter blocked.
 * - Flutter projects (`bodock-flutter`): Flutter BDM, Flutter Standalone App allowed; Web/Electron blocked.
 * - Legacy callers with `projectKind === undefined` remain allowed for backwards compatibility.
 */

export type ConversionProjectKind = 'bodock-web' | 'electron-app' | 'bodock-flutter';
export type ConversionExportTarget =
  | 'web-bdm'
  | 'web-deploy'
  | 'electron'
  | 'flutter-bdm'
  | 'flutter-app';

export interface ConversionRuleCheck {
  allowed: boolean;
  reason?: string;
}

export const WEB_TO_FLUTTER_BLOCKED_REASON =
  '웹 프로젝트는 Flutter(.flutter.BDM / Flutter 독립 앱)로 전환할 수 없습니다. 웹 → Electron 또는 .web.BDM 내보내기를 사용하거나, 처음부터 Flutter 프로젝트로 생성해 주세요.';

export const FLUTTER_TO_WEB_BLOCKED_REASON =
  'Flutter 프로젝트는 웹(.web.BDM / 웹 배포 / Electron)으로 전환할 수 없습니다. Flutter 독립 앱 ↔ .flutter.BDM 내보내기를 사용하거나, 처음부터 웹 프로젝트로 생성해 주세요.';

export const NODEJS_ELECTRON_ONLY_BLOCKED_REASON =
  'Node.js 사용(Electron 전용) 프로젝트는 웹(.web.BDM / 웹 배포)으로 내보낼 수 없습니다. Electron 독립 앱으로 내보내거나 프로젝트 설정에서 Node.js 사용을 해제해 주세요.';

export interface ConversionRuleOptions {
  useNodeJs?: boolean;
}

export function isNodeJsElectronOnly(meta?: { projectKind?: string; useNodeJs?: boolean }): boolean {
  return Boolean(meta?.useNodeJs === true && meta?.projectKind !== 'bodock-flutter');
}

export const CONVERSION_RULES_SUMMARY = [
  {
    id: 'web-to-electron',
    allowed: true,
    label: '웹 → 일렉트론 허용',
    detail: '웹 모듈(.web.BDM)과 Electron 독립 앱은 동일한 웹 런타임을 공유하므로 상호 전환 및 내보내기가 가능합니다.',
  },
  {
    id: 'flutter-parity',
    allowed: true,
    label: '플러터 앱 ↔ 플러터 BDM 허용',
    detail: 'Flutter 프로젝트는 Flutter 독립 앱(*-flutter-app.zip)과 Bo-dock Flutter 모듈(.flutter.BDM) 모두로 내보낼 수 있습니다.',
  },
  {
    id: 'web-to-flutter-blocked',
    allowed: false,
    label: '웹 → 플러터 전환 차단',
    detail: '웹/Electron 프로젝트는 Flutter(.flutter.BDM / Flutter 독립 앱)로 전환할 수 없습니다. 처음부터 Flutter 프로젝트로 생성해 주세요.',
  },
] as const;

const ALLOWED_TARGETS_BY_KIND: Record<ConversionProjectKind, ReadonlySet<ConversionExportTarget>> = {
  'bodock-web': new Set<ConversionExportTarget>(['web-bdm', 'web-deploy', 'electron']),
  'electron-app': new Set<ConversionExportTarget>(['electron', 'web-bdm', 'web-deploy']),
  'bodock-flutter': new Set<ConversionExportTarget>(['flutter-app', 'flutter-bdm']),
};

/**
 * Checks whether a project of `projectKind` is allowed to export to `target`.
 * Legacy callers with `projectKind === undefined` are allowed for backwards compatibility.
 */
const VALID_EXPORT_TARGETS = new Set<ConversionExportTarget>([
  'web-bdm',
  'web-deploy',
  'electron',
  'flutter-bdm',
  'flutter-app',
]);

export function canExportTarget(
  projectKind: ConversionProjectKind | undefined,
  target: ConversionExportTarget,
  opts?: ConversionRuleOptions,
): ConversionRuleCheck {
  if (!VALID_EXPORT_TARGETS.has(target)) {
    return {
      allowed: false,
      reason: `알 수 없는 내보내기 대상입니다: ${String(target)}`,
    };
  }
  const nodeJsLocked = Boolean(opts?.useNodeJs === true && projectKind !== 'bodock-flutter');
  if (projectKind === undefined) {
    if (nodeJsLocked && (target === 'web-bdm' || target === 'web-deploy')) {
      return { allowed: false, reason: NODEJS_ELECTRON_ONLY_BLOCKED_REASON };
    }
    return { allowed: true };
  }

  if (!Object.prototype.hasOwnProperty.call(ALLOWED_TARGETS_BY_KIND, projectKind)) {
    return {
      allowed: false,
      reason: `알 수 없는 프로젝트 유형입니다: ${String(projectKind)}`,
    };
  }
  const allowedSet = ALLOWED_TARGETS_BY_KIND[projectKind];

  if (allowedSet.has(target)) {
    if (nodeJsLocked && (target === 'web-bdm' || target === 'web-deploy')) {
      return { allowed: false, reason: NODEJS_ELECTRON_ONLY_BLOCKED_REASON };
    }
    return { allowed: true };
  }

  if (projectKind === 'bodock-web' || projectKind === 'electron-app') {
    return {
      allowed: false,
      reason: WEB_TO_FLUTTER_BLOCKED_REASON,
    };
  }

  return {
    allowed: false,
    reason: FLUTTER_TO_WEB_BLOCKED_REASON,
  };
}

/**
 * Throws an Error with a localized Korean reason if exporting `projectKind` to `target` is blocked.
 */
export function assertExportTargetAllowed(
  projectKind: ConversionProjectKind | undefined,
  target: ConversionExportTarget,
  opts?: ConversionRuleOptions,
): void {
  const check = canExportTarget(projectKind, target, opts);
  if (!check.allowed) {
    throw new Error(
      check.reason ??
        `현재 프로젝트 유형(${projectKind})에서는 ${target} 내보내기를 지원하지 않습니다.`,
    );
  }
}

/**
 * Checks whether a project can change its `projectKind` from `fromKind` to `toKind`.
 * - `bodock-web` ↔ `electron-app`: ALLOWED
 * - `bodock-web` / `electron-app` → `bodock-flutter`: BLOCKED
 * - `bodock-flutter` → `bodock-web` / `electron-app`: BLOCKED
 */
export function canConvertProjectKind(
  fromKind: ConversionProjectKind | undefined,
  toKind: ConversionProjectKind,
  opts?: ConversionRuleOptions,
): ConversionRuleCheck {
  if (fromKind === undefined) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_TARGETS_BY_KIND, toKind)) {
      return { allowed: false, reason: `알 수 없는 프로젝트 유형입니다: ${String(toKind)}` };
    }
    if (opts?.useNodeJs === true && toKind === 'bodock-web') {
      return { allowed: false, reason: NODEJS_ELECTRON_ONLY_BLOCKED_REASON };
    }
    return { allowed: true };
  }
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_TARGETS_BY_KIND, fromKind)) {
    return { allowed: false, reason: `알 수 없는 프로젝트 유형입니다: ${String(fromKind)}` };
  }
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_TARGETS_BY_KIND, toKind)) {
    return { allowed: false, reason: `알 수 없는 프로젝트 유형입니다: ${String(toKind)}` };
  }
  if (fromKind === toKind) {
    return { allowed: true };
  }

  const isFromWeb = fromKind === 'bodock-web' || fromKind === 'electron-app';
  const isToWeb = toKind === 'bodock-web' || toKind === 'electron-app';

  if (isFromWeb && isToWeb) {
    if (opts?.useNodeJs === true && toKind === 'bodock-web') {
      return {
        allowed: false,
        reason: NODEJS_ELECTRON_ONLY_BLOCKED_REASON,
      };
    }
    return { allowed: true };
  }

  if (isFromWeb && toKind === 'bodock-flutter') {
    return {
      allowed: false,
      reason: WEB_TO_FLUTTER_BLOCKED_REASON,
    };
  }

  return {
    allowed: false,
    reason: FLUTTER_TO_WEB_BLOCKED_REASON,
  };
}

export type FlutterBdmAvailabilityStatus =
  | 'ready'
  | 'blocked-kind'
  | 'coming-soon-web'
  | 'coming-soon-compiler';

export interface FlutterBdmAvailability {
  available: boolean;
  status: FlutterBdmAvailabilityStatus;
  badgeLabel?: string;
  reason?: string;
}

export const FLUTTER_BDM_WEB_UNAVAILABLE_REASON =
  '.flutter.BDM 내보내기 준비 중(컴파일러 미설정) · 웹에서는 .web.BDM만 생성 가능합니다. 활성화하려면 Codock 데스크톱 앱에서 ① dart_eval(module.evc) 컴파일러를 설치하고 CODOCK_EVC_COMPILER 환경변수에 실행 파일 경로를 지정하거나(Windows 예: setx CODOCK_EVC_COMPILER C:\\path\\to\\evc-compiler.exe) ② 내장 컴파일러(tools/evc_compiler + Flutter SDK의 flutter 실행 파일을 FLUTTER_ROOT 또는 PATH에 등록, 첫 실행 전 tools/evc_compiler 폴더에서 flutter pub get으로 의존성 설치)가 인식되게 한 뒤 Codock Studio를 재시작해 주세요. 지금은 Flutter 독립 앱(*-flutter-app.zip) 또는 .web.BDM 내보내기를 이용해 주세요.';

export const FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON =
  '.flutter.BDM 내보내기 준비 중(컴파일러 미설정) — BDM 필수 파일(module.evc) 컴파일러가 설정되지 않았습니다. 활성화 방법: ① dart_eval(module.evc) 컴파일러 설치 → ② CODOCK_EVC_COMPILER 환경변수에 실행 파일 경로 설정(Windows 예: setx CODOCK_EVC_COMPILER C:\\path\\to\\evc-compiler.exe) → ③ Codock Studio 재시작. 또는 내장 컴파일러 경로 사용: tools/evc_compiler가 포함된 Codock 설치본에서 Flutter SDK의 flutter 실행 파일이 FLUTTER_ROOT 또는 PATH에 있으면 자동 인식되며, 첫 실행 전 tools/evc_compiler 폴더에서 flutter pub get(네트워크 필요)으로 의존성을 받아 두어야 합니다. 지금은 Flutter 독립 앱(*-flutter-app.zip) 또는 .web.BDM 내보내기를 이용해 주세요.';

/**
 * Evaluates whether `.flutter.BDM` (tier: second) build/export is currently available.
 * Shared across desktop/web UI (HomeScreen, ExportModal) so disabled state, "준비 중" badge,
 * tooltip, and reason stay consistent everywhere.
 */
export function getFlutterBdmAvailability(options: {
  projectKind?: ConversionProjectKind;
  useNodeJs?: boolean;
  isElectronEnv: boolean;
  evcCompilerConfigured: boolean;
  evcCompilerReason?: string;
}): FlutterBdmAvailability {
  const kindCheck = canExportTarget(options.projectKind, 'flutter-bdm', { useNodeJs: Boolean(options.useNodeJs) });
  if (!kindCheck.allowed) {
    return {
      available: false,
      status: 'blocked-kind',
      reason: kindCheck.reason ?? WEB_TO_FLUTTER_BLOCKED_REASON,
    };
  }
  if (!options.isElectronEnv) {
    return {
      available: false,
      status: 'coming-soon-web',
      badgeLabel: '준비 중',
      reason: FLUTTER_BDM_WEB_UNAVAILABLE_REASON,
    };
  }
  if (!options.evcCompilerConfigured) {
    return {
      available: false,
      status: 'coming-soon-compiler',
      badgeLabel: '준비 중',
      reason: options.evcCompilerReason?.trim() || FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
    };
  }
  return {
    available: true,
    status: 'ready',
  };
}

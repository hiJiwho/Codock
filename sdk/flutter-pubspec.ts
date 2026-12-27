/**
 * Browser- and Node-safe helpers for generating valid Flutter standalone `pubspec.yaml` files.
 */

const FLUTTER_SDK_RESERVED_PACKAGES = new Set<string>([
  'flutter',
  'flutter_test',
  'flutter_driver',
  'flutter_web_plugins',
  'flutter_localizations',
  'sky_engine',
  'test',
  'dart',
  'http',
  'integration_test',
  'flutter_goldens',
]);

const DART_RESERVED_WORDS = new Set<string>([
  'assert',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'default',
  'do',
  'else',
  'enum',
  'extends',
  'false',
  'final',
  'finally',
  'for',
  'if',
  'in',
  'is',
  'new',
  'null',
  'rethrow',
  'return',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'var',
  'void',
  'while',
  'with',
]);

/**
 * Sanitizes an arbitrary project ID or title into a valid Dart/Flutter package name.
 */
export function sanitizeDartPackageName(raw: string): string {
  const normalized = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!normalized) {
    return 'codock_app';
  }

  if (/^[0-9]/.test(normalized)) {
    return `app_${normalized}`.slice(0, 64).replace(/_+$/, '');
  }

  const bounded = normalized.slice(0, 64).replace(/_+$/, '') || 'codock_app';

  if (
    FLUTTER_SDK_RESERVED_PACKAGES.has(bounded) ||
    DART_RESERVED_WORDS.has(bounded) ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(bounded)
  ) {
    return `codock_${bounded}`.slice(0, 64).replace(/_+$/, '');
  }

  return bounded;
}

/**
 * Formats a string as a safe double-quoted YAML scalar so colons, quotes,
 * backslashes, and line breaks can never break YAML parsing.
 */
export function formatYamlScalar(raw: string): string {
  // CDK-R67-02: escape Bidi/zero-width/BOM alongside DEL/C1/LS/PS for YAML scalar parity
  return JSON.stringify(String(raw ?? ''))
    .replace(
      /[\x7f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    )
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface FlutterStandalonePubspecOptions {
  packageName: string;
  description?: string;
  sdkConstraint?: string;
}

/**
 * Builds a valid standalone Flutter `pubspec.yaml` document.
 * F5 (Track 34 / Round 84): generated standalone Dart never imports `package:http`, so no
 * unconstrained `http: any` dependency is emitted (it only forced unnecessary downloads).
 * `http` stays in FLUTTER_SDK_RESERVED_PACKAGES so a project id can never collide with it.
 */
export function buildFlutterStandalonePubspecYaml(options: FlutterStandalonePubspecOptions): string {
  const safeName = sanitizeDartPackageName(options.packageName);
  const rawDescription = String(options.description ?? '').trim() || safeName;
  const safeDescription = formatYamlScalar(rawDescription);
  const sdkConstraint = String(options.sdkConstraint ?? '').trim() || '>=3.0.0 <4.0.0';

  return [
    `name: ${safeName}`,
    `description: ${safeDescription}`,
    'publish_to: none',
    'environment:',
    `  sdk: ${formatYamlScalar(sdkConstraint)}`,
    'dependencies:',
    '  flutter:',
    '    sdk: flutter',
    'flutter:',
    '  uses-material-design: true',
    '',
  ].join('\n');
}

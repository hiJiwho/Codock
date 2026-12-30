'use strict';

/**
 * CDX-11: Conditional Electron code signing, macOS notarization, and
 * auto-update publish configuration resolver.
 *
 * When signing/notarization environment variables are absent (the default),
 * builds proceed unsigned exactly as before so local dev, PR checks, and
 * existing release pipelines are never disrupted.
 */

const DEFAULT_WIN_TIMESTAMP_SERVER = 'https://timestamp.digicert.com';
const DEFAULT_GITHUB_OWNER = 'hiJiwho';
const DEFAULT_GITHUB_REPO = 'Codock';
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const GITHUB_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const WIN_CERT_SHA1_RE = /^[0-9A-Fa-f]{40}$/;
const SIGNING_NAME_RE = /^[A-Za-z0-9 .,:()'_+/-]{1,256}$/;

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : '';
}

function isTruthyFlag(value) {
  const normalized = nonEmpty(value).toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function hasUserinfoMarker(raw) {
  const match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]*)/.exec(raw);
  return Boolean(match && match[1].includes('@'));
}

function sanitizeHttpsUpdateUrl(raw) {
  const trimmed = nonEmpty(raw);
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || hasUserinfoMarker(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    return trimmed;
  } catch {
    return '';
  }
}

function sanitizeTimestampServerUrl(raw) {
  const trimmed = nonEmpty(raw);
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || hasUserinfoMarker(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    return trimmed;
  } catch {
    return '';
  }
}

function sanitizeWinCertSha1(raw) {
  const trimmed = nonEmpty(raw);
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return '';
  const normalized = trimmed.replace(/[\s:]/g, '');
  return WIN_CERT_SHA1_RE.test(normalized) ? normalized.toUpperCase() : '';
}

function sanitizeSigningName(raw) {
  const trimmed = nonEmpty(raw);
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return '';
  return SIGNING_NAME_RE.test(trimmed) ? trimmed : '';
}

function sanitizeGithubOwner(raw) {
  const trimmed = nonEmpty(raw);
  return GITHUB_OWNER_RE.test(trimmed) && !trimmed.includes('--') ? trimmed : '';
}

function sanitizeGithubRepo(raw) {
  const trimmed = nonEmpty(raw);
  if (!GITHUB_REPO_RE.test(trimmed)) return '';
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('..')) return '';
  return trimmed;
}

/**
 * Resolve macOS signing, macOS notarization, Windows signing, and publish
 * capabilities purely from an environment dictionary.
 *
 * @param {Record<string, string | undefined>} [env]
 */
function resolveSigningAndUpdateState(env = process.env) {
  const warnings = [];

  // 1) macOS code signing
  const cscLink = nonEmpty(env.CSC_LINK);
  const cscKeyPassword = nonEmpty(env.CSC_KEY_PASSWORD);
  const rawCscName = nonEmpty(env.CSC_NAME);
  const cscName = sanitizeSigningName(rawCscName);
  if (rawCscName && !cscName) {
    warnings.push(
      'CSC_NAME contains invalid characters or exceeds length limit; ignoring CSC_NAME.'
    );
  }

  let macSigningEnabled = false;
  let macSigningMode = 'unsigned';
  if (cscLink && cscKeyPassword) {
    macSigningEnabled = true;
    macSigningMode = 'csc-link';
  } else if (cscName) {
    macSigningEnabled = true;
    macSigningMode = 'keychain-name';
  } else if (cscLink && !cscKeyPassword) {
    warnings.push(
      'CSC_LINK is set without CSC_KEY_PASSWORD; falling back to unsigned macOS build.'
    );
  }

  // 2) macOS notarization (only active when macOS code signing is also enabled)
  const hasAppleApiKey =
    Boolean(nonEmpty(env.APPLE_API_KEY)) &&
    Boolean(nonEmpty(env.APPLE_API_KEY_ID)) &&
    Boolean(nonEmpty(env.APPLE_API_ISSUER));
  const hasAppleId =
    Boolean(nonEmpty(env.APPLE_ID)) &&
    Boolean(nonEmpty(env.APPLE_APP_SPECIFIC_PASSWORD)) &&
    Boolean(nonEmpty(env.APPLE_TEAM_ID));
  const hasAppleKeychain =
    Boolean(nonEmpty(env.APPLE_KEYCHAIN)) &&
    Boolean(nonEmpty(env.APPLE_KEYCHAIN_PROFILE));

  let macNotarizeAuthMode = 'none';
  if (hasAppleApiKey) {
    macNotarizeAuthMode = 'api-key';
  } else if (hasAppleId) {
    macNotarizeAuthMode = 'apple-id';
  } else if (hasAppleKeychain) {
    macNotarizeAuthMode = 'keychain-profile';
  }

  let macNotarizeEnabled = false;
  if (macNotarizeAuthMode !== 'none') {
    if (macSigningEnabled) {
      macNotarizeEnabled = true;
    } else {
      warnings.push(
        `macOS notarization credentials (${macNotarizeAuthMode}) are set without macOS signing credentials; keeping notarize=false.`
      );
    }
  }

  // 3) Windows code signing
  const winCscLink = nonEmpty(env.WIN_CSC_LINK);
  const winCscKeyPassword = nonEmpty(env.WIN_CSC_KEY_PASSWORD);
  const rawWinCertSha1 = nonEmpty(env.WIN_CERTIFICATE_SHA1);
  const winCertSha1 = sanitizeWinCertSha1(rawWinCertSha1);
  if (rawWinCertSha1 && !winCertSha1) {
    warnings.push(
      'WIN_CERTIFICATE_SHA1 must be a valid 40-character hexadecimal SHA-1 thumbprint; ignoring WIN_CERTIFICATE_SHA1.'
    );
  }
  const rawWinTimestampServer = nonEmpty(env.WIN_TIMESTAMP_SERVER);
  const sanitizedWinTimestampServer = sanitizeTimestampServerUrl(rawWinTimestampServer);
  if (rawWinTimestampServer && !sanitizedWinTimestampServer) {
    warnings.push(
      'WIN_TIMESTAMP_SERVER must be a valid https:// URL without embedded credentials or control characters; falling back to default timestamp server.'
    );
  }
  const winTimestampServer = sanitizedWinTimestampServer || DEFAULT_WIN_TIMESTAMP_SERVER;
  const rawWinPublisherName = nonEmpty(env.WIN_PUBLISHER_NAME);
  const winPublisherName = sanitizeSigningName(rawWinPublisherName);
  if (rawWinPublisherName && !winPublisherName) {
    warnings.push(
      'WIN_PUBLISHER_NAME contains invalid characters or exceeds length limit; ignoring WIN_PUBLISHER_NAME.'
    );
  }

  let winSigningEnabled = false;
  let winSigningMode = 'unsigned';
  if (winCscLink && winCscKeyPassword) {
    winSigningEnabled = true;
    winSigningMode = 'win-csc-link';
  } else if (winCertSha1) {
    winSigningEnabled = true;
    winSigningMode = 'certificate-sha1';
  } else if (cscLink && cscKeyPassword) {
    winSigningEnabled = true;
    winSigningMode = 'shared-csc-link';
  } else if (winCscLink && !winCscKeyPassword) {
    warnings.push(
      'WIN_CSC_LINK is set without WIN_CSC_KEY_PASSWORD; falling back to unsigned Windows build.'
    );
  }

  // 4) Auto-update publish metadata (disabled by default until CDX-11 decision)
  const updateProvider = nonEmpty(env.CODOCK_AUTO_UPDATE_PROVIDER).toLowerCase();
  const rawUpdateUrl = nonEmpty(env.CODOCK_AUTO_UPDATE_URL);
  const updateUrl = sanitizeHttpsUpdateUrl(rawUpdateUrl);
  const updateOptIn = isTruthyFlag(env.CODOCK_ENABLE_AUTO_UPDATE);

  /** @type {Array<Record<string, unknown>> | null} */
  let publishConfig = null;
  let publishMode = 'disabled';

  if (updateProvider === 'github') {
    const rawOwner = nonEmpty(env.CODOCK_UPDATE_GITHUB_OWNER);
    const rawRepo = nonEmpty(env.CODOCK_UPDATE_GITHUB_REPO);
    const owner = rawOwner ? sanitizeGithubOwner(rawOwner) : DEFAULT_GITHUB_OWNER;
    const repo = rawRepo ? sanitizeGithubRepo(rawRepo) : DEFAULT_GITHUB_REPO;
    if (!owner || !repo) {
      warnings.push(
        'CODOCK_UPDATE_GITHUB_OWNER / CODOCK_UPDATE_GITHUB_REPO format is invalid; keeping publish=null.'
      );
    } else {
      publishConfig = [
        {
          provider: 'github',
          owner,
          repo,
        },
      ];
      publishMode = 'github';
    }
  } else if (updateProvider === 'generic') {
    if (updateUrl) {
      publishConfig = [
        {
          provider: 'generic',
          url: updateUrl,
        },
      ];
      publishMode = 'generic';
    } else if (rawUpdateUrl) {
      warnings.push(
        'CODOCK_AUTO_UPDATE_URL must be a valid https:// URL without embedded credentials or control characters; keeping publish=null.'
      );
    } else {
      warnings.push(
        'CODOCK_AUTO_UPDATE_PROVIDER=generic requires CODOCK_AUTO_UPDATE_URL; keeping publish=null.'
      );
    }
  } else if (updateProvider) {
    warnings.push(
      `Unsupported CODOCK_AUTO_UPDATE_PROVIDER "${updateProvider}" (expected "github" or "generic"); keeping publish=null.`
    );
  }

  return {
    mac: {
      signingEnabled: macSigningEnabled,
      signingMode: macSigningMode,
      identity: macSigningEnabled ? (cscName || undefined) : null,
      notarizeEnabled: macNotarizeEnabled,
      notarizeAuthMode: macNotarizeAuthMode,
    },
    win: {
      signingEnabled: winSigningEnabled,
      signingMode: winSigningMode,
      certificateSha1: winCertSha1 || undefined,
      timestampServer: winTimestampServer,
      publisherName: winPublisherName || undefined,
    },
    updater: {
      optInFlag: updateOptIn,
      publishMode,
      publishConfig,
    },
    warnings,
  };
}

/**
 * Build the complete electron-builder configuration object from environment variables.
 *
 * @param {Record<string, string | undefined>} [env]
 */
function createElectronBuilderConfig(env = process.env) {
  const state = resolveSigningAndUpdateState(env);

  /** @type {Record<string, unknown>} */
  const macConfig = {
    target: [
      {
        target: 'zip',
        arch: ['arm64', 'x64'],
      },
      {
        target: 'dmg',
        arch: ['arm64', 'x64'],
      },
    ],
    hardenedRuntime: true,
    gatekeeperAssess: false,
    notarize: state.mac.notarizeEnabled,
  };

  if (state.mac.signingEnabled) {
    macConfig.entitlements = 'build/entitlements.mac.plist';
    macConfig.entitlementsInherit = 'build/entitlements.mac.plist';
    if (state.mac.identity) {
      macConfig.identity = state.mac.identity;
    }
  } else {
    macConfig.identity = null;
  }

  /** @type {Record<string, unknown>} */
  const winConfig = {
    target: [
      {
        target: 'nsis',
        arch: ['x64'],
      },
      {
        target: 'zip',
        arch: ['x64'],
      },
    ],
  };

  if (state.win.signingEnabled) {
    /** @type {Record<string, unknown>} */
    const signtoolOptions = {
      signingHashAlgorithms: ['sha256'],
      rfc3161TimeStampServer: state.win.timestampServer,
    };
    if (state.win.certificateSha1) {
      signtoolOptions.certificateSha1 = state.win.certificateSha1;
    }
    if (state.win.publisherName) {
      signtoolOptions.publisherName = [state.win.publisherName];
    }
    winConfig.signtoolOptions = signtoolOptions;
  }

  /** @type {Record<string, unknown>} */
  const config = {
    appId: 'com.bodock.codock',
    productName: 'Codock Studio',
    directories: {
      output: 'release',
    },
    files: [
      'dist/**/*',
      'dist-electron/**/*',
      'cli/**/*',
      'sdk/**/*',
      'package.json',
    ],
    // Codock CLI (`cli/codock-cli.mjs`) is executed by an external Node runtime
    // (for example the `codock` wrapper installed by the Bodock installer), which
    // cannot read inside `app.asar`. Unpack the CLI entrypoint and every module it
    // resolves relative to its own directory (`../dist-electron`, `../sdk`) into
    // `resources/app.asar.unpacked/` so plain Node can run the installed CLI.
    asarUnpack: [
      'cli/**/*',
      'dist-electron/**/*',
      'sdk/**/*',
      // Plain Node resolves `require()` from `app.asar.unpacked/` upwards, so the
      // production npm dependencies loaded by the unpacked CLI modules must also
      // live outside `app.asar`:
      //   - jszip (+ its transitive deps) — BDM / Electron exporters, web-bdm-browser
      //   - typescript — irTranspiler / ts-transpiler-browser
      'node_modules/jszip/**/*',
      'node_modules/lie/**/*',
      'node_modules/immediate/**/*',
      'node_modules/pako/**/*',
      'node_modules/readable-stream/**/*',
      'node_modules/core-util-is/**/*',
      'node_modules/inherits/**/*',
      'node_modules/isarray/**/*',
      'node_modules/process-nextick-args/**/*',
      'node_modules/safe-buffer/**/*',
      'node_modules/string_decoder/**/*',
      'node_modules/util-deprecate/**/*',
      'node_modules/setimmediate/**/*',
      'node_modules/typescript/**/*',
    ],
    extraResources: [
      {
        from: 'vendor/bin',
        to: 'bin',
        filter: ['**/*'],
      },
      {
        from: 'tools/evc_compiler',
        to: 'evc_compiler',
        filter: ['**/*', '!.dart_tool/**', '!build/**'],
      },
    ],
    win: winConfig,
    nsis: {
      oneClick: false,
      allowToChangeInstallationDirectory: true,
    },
    mac: macConfig,
    linux: {
      target: [
        {
          target: 'AppImage',
          arch: ['x64'],
        },
        {
          target: 'tar.gz',
          arch: ['x64'],
        },
      ],
      category: 'Development',
    },
    publish: state.updater.publishConfig,
  };

  return config;
}

/**
 * Format a human-readable status summary for build logs and `npm run signing:status`.
 *
 * @param {ReturnType<typeof resolveSigningAndUpdateState>} state
 */
function formatSigningStatusSummary(state) {
  const lines = [
    '[Codock CDX-11] Electron Signing / Notarization / Auto-Update Status:',
    `  - macOS signing     : ${state.mac.signingEnabled ? `ENABLED (${state.mac.signingMode})` : 'UNSIGNED (set CSC_LINK + CSC_KEY_PASSWORD or CSC_NAME to enable)'}`,
    `  - macOS notarization: ${state.mac.notarizeEnabled ? `ENABLED (${state.mac.notarizeAuthMode})` : 'DISABLED (set APPLE_API_KEY/ID/ISSUER or APPLE_ID/APP_SPECIFIC_PASSWORD/TEAM_ID with signing)'}`,
    `  - Windows signing   : ${state.win.signingEnabled ? `ENABLED (${state.win.signingMode})` : 'UNSIGNED (set WIN_CSC_LINK + WIN_CSC_KEY_PASSWORD or WIN_CERTIFICATE_SHA1 to enable)'}`,
    `  - Auto-update feed  : ${state.updater.publishMode === 'disabled' ? 'DISABLED (scaffold only; see docs/SIGNING_AND_UPDATES.md)' : `CONFIGURED (${state.updater.publishMode})`}`,
  ];
  for (const warning of state.warnings) {
    lines.push(`  ! Warning: ${warning}`);
  }
  lines.push('  - Guide & decisions : docs/SIGNING_AND_UPDATES.md');
  return lines.join('\n');
}

module.exports = {
  DEFAULT_WIN_TIMESTAMP_SERVER,
  DEFAULT_GITHUB_OWNER,
  DEFAULT_GITHUB_REPO,
  resolveSigningAndUpdateState,
  createElectronBuilderConfig,
  formatSigningStatusSummary,
};

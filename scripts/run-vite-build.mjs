#!/usr/bin/env node
/**
 * Cross-platform Vite build wrapper (CDK-R56-01).
 *
 * On low-RAM devices (<= 4 GB RAM), Node's default V8 heap ceiling (~1.5-2 GB)
 * frequently causes `vite build` to abort with OOM (exit 134).
 * Real-device verification across 3 low-RAM machines (3.8 GB / 3.1 GB / 2.5 GB)
 * confirmed that `--max-old-space-size=3072` completes `build:web` cleanly
 * without regressing CI build time.
 *
 * Works identically on Windows (cmd / PowerShell) and POSIX shells without
 * POSIX-only `VAR=... cmd` npm script syntax, preserves any user-supplied
 * `NODE_OPTIONS` (including an explicit `--max-old-space-size`), and forwards
 * all CLI arguments and the child exit code verbatim.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_VITE_MAX_OLD_SPACE_MB = 3072;

// CDK-R57-01 / CDK-R59-01 / CDK-R60-01 / CDK-R62-01: quote-aware tokenizer + positive integer validation (allows leading-zero positive ints like 03072, rejects 0 and embedded flag text inside other quoted options)
const POSITIVE_INT_TOKEN_RE = /^(?:0*[1-9]\d*|"0*[1-9]\d*"|'0*[1-9]\d*')$/;
const MAX_OLD_SPACE_EQ_TOKEN_RE = /^(?:--max[-_]old[-_]space[-_]size=(?:0*[1-9]\d*|"0*[1-9]\d*"|'0*[1-9]\d*')|"--max[-_]old[-_]space[-_]size=0*[1-9]\d*"|'--max[-_]old[-_]space[-_]size=0*[1-9]\d*')$/;
const MAX_OLD_SPACE_BARE_TOKEN_RE = /^--max[-_]old[-_]space[-_]size$/;

function tokenizeNodeOptions(raw) {
  const tokens = [];
  let i = 0;
  const n = raw.length;
  while (i < n) {
    while (i < n && /\s/.test(raw[i])) i += 1;
    if (i >= n) break;
    const start = i;
    let quote = '';
    while (i < n) {
      const ch = raw[i];
      if (quote) {
        if (quote === '"' && ch === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = '';
        i += 1;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
      } else if (/\s/.test(ch)) {
        break;
      } else {
        i += 1;
      }
    }
    if (quote) {
      // Unclosed quote in token: still push raw slice so strict token regexes reject it
      tokens.push(raw.slice(start, i));
      break;
    }
    tokens.push(raw.slice(start, i));
  }
  return tokens;
}

export function signalToExitCode(signal) {
  if (typeof signal === 'string' && signal) {
    const sigNum = os.constants?.signals?.[signal];
    if (typeof sigNum === 'number' && Number.isFinite(sigNum) && sigNum > 0) {
      return 128 + sigNum;
    }
  }
  return 1;
}

/**
 * Returns true if `nodeOptions` already specifies `--max-old-space-size`
 * (either `--max-old-space-size=N` or `--max-old-space-size N`).
 */
export function hasMaxOldSpaceFlag(nodeOptions) {
  if (typeof nodeOptions !== 'string' || !nodeOptions.trim()) {
    return false;
  }
  const tokens = tokenizeNodeOptions(nodeOptions);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (MAX_OLD_SPACE_EQ_TOKEN_RE.test(tok)) return true;
    if (MAX_OLD_SPACE_BARE_TOKEN_RE.test(tok) && i + 1 < tokens.length && POSITIVE_INT_TOKEN_RE.test(tokens[i + 1])) {
      return true;
    }
  }
  return false;
}

/**
 * Merges a default `--max-old-space-size=<MB>` flag into `NODE_OPTIONS`
 * unless the caller already configured `--max-old-space-size`.
 */
export function buildViteNodeOptions(
  existingNodeOptions = '',
  defaultMaxOldSpaceMb = DEFAULT_VITE_MAX_OLD_SPACE_MB
) {
  const safeMb =
    Number.isFinite(defaultMaxOldSpaceMb) && defaultMaxOldSpaceMb >= 512
      ? Math.floor(defaultMaxOldSpaceMb)
      : DEFAULT_VITE_MAX_OLD_SPACE_MB;
  const trimmed = typeof existingNodeOptions === 'string' ? existingNodeOptions.trim() : '';
  if (hasMaxOldSpaceFlag(trimmed)) {
    return trimmed;
  }
  const heapFlag = `--max-old-space-size=${safeMb}`;
  return trimmed ? `${trimmed} ${heapFlag}` : heapFlag;
}

export function resolveViteCliPath(repoRoot) {
  return path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
}

export function runViteBuild(extraArgs = process.argv.slice(2), env = process.env) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '..');
  const viteCliPath = resolveViteCliPath(repoRoot);

  if (!fs.existsSync(viteCliPath)) {
    console.error(`[run-vite-build] Vite CLI not found at: ${viteCliPath}`);
    return 1;
  }

  // CDK-R60-01: avoid duplicate case-insensitive NODE_OPTIONS keys on Windows
  const nodeOptionsKeys = Object.keys(env).filter((k) => k.toLowerCase() === 'node_options');
  const existingNodeOptionsKey =
    nodeOptionsKeys.find((k) => typeof env[k] === 'string' && env[k].trim().length > 0) ?? nodeOptionsKeys[0];
  const existingNodeOptions = existingNodeOptionsKey ? env[existingNodeOptionsKey] : env.NODE_OPTIONS;
  const mergedNodeOptions = buildViteNodeOptions(existingNodeOptions);
  const childEnv = { ...env };
  for (const key of Object.keys(childEnv)) {
    if (key.toLowerCase() === 'node_options') {
      delete childEnv[key];
    }
  }
  childEnv.NODE_OPTIONS = mergedNodeOptions;

  const result = spawnSync(process.execPath, [viteCliPath, 'build', ...extraArgs], {
    cwd: repoRoot,
    env: childEnv,
    stdio: 'inherit',
    shell: false,
  });

  if (result.error) {
    console.error('[run-vite-build] Failed to spawn Vite build:', result.error);
    return 1;
  }
  if (typeof result.status === 'number') {
    return result.status;
  }
  if (result.signal) {
    console.error(`[run-vite-build] Vite build terminated by signal: ${result.signal}`);
    return signalToExitCode(result.signal);
  }
  return 1;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  process.exit(runViteBuild());
}

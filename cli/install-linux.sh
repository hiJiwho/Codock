#!/usr/bin/env bash
# Codock Linux CLI installer.
# Links <prefix>/bin/codock -> <repo>/cli/bin/codock. No sudo is required and
# nothing outside <prefix>/bin is written.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
CLI_LAUNCHER="$SCRIPT_DIR/bin/codock"
CLI_ENTRY="$SCRIPT_DIR/codock-cli.mjs"
REQUIRED_NODE_MAJOR=22

PREFIX="${CODOCK_PREFIX:-$HOME/.local}"
DRY_RUN=0
FORCE=0

usage() {
  cat <<'EOF'
Codock Linux CLI installer

Usage:
  bash cli/install-linux.sh [--prefix <dir>] [--dry-run] [--force] [--help]

Options:
  --prefix <dir>   Install prefix (default: $HOME/.local)
                   The symlink is created at <prefix>/bin/codock
  --prefix=<dir>   Same as --prefix <dir>
  --dry-run        Print planned actions without creating or changing files
  --force          Back up an existing regular file at <prefix>/bin/codock before linking
  -h, --help       Show this help

Notes:
  - No sudo is required. Files are written only under <prefix>/bin.
  - Node.js 22+ must be available when running `codock` (CODOCK_NODE overrides it).
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --prefix)
      if [ $# -lt 2 ] || [ -z "${2:-}" ]; then
        printf '[codock] --prefix requires a directory.\n' >&2
        exit 2
      fi
      PREFIX="$2"
      shift 2
      ;;
    --prefix=*)
      PREFIX="${1#--prefix=}"
      if [ -z "$PREFIX" ]; then
        printf '[codock] --prefix= requires a directory.\n' >&2
        exit 2
      fi
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf '[codock] Unknown option: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

# Expand a leading ~ (when the value was quoted) and make the prefix absolute.
case "$PREFIX" in
  "~") PREFIX="$HOME" ;;
  "~/"*) PREFIX="$HOME/${PREFIX#\~/}" ;;
esac
case "$PREFIX" in
  /*) ;;
  *) PREFIX="$(pwd)/$PREFIX" ;;
esac

BIN_DIR="$PREFIX/bin"
TARGET="$BIN_DIR/codock"
SOURCE_REAL="$(readlink -f "$CLI_LAUNCHER" 2>/dev/null || printf '%s' "$CLI_LAUNCHER")"

if [ ! -f "$CLI_LAUNCHER" ]; then
  printf '[codock] Launcher not found: %s\n' "$CLI_LAUNCHER" >&2
  exit 1
fi
if [ ! -f "$CLI_ENTRY" ]; then
  printf '[codock] CLI entry not found: %s\n' "$CLI_ENTRY" >&2
  exit 1
fi

# Optional Node.js probe: report only, installation still proceeds.
NODE_STATUS="not-found"
NODE_DETAIL=""
for cand in "${CODOCK_NODE:-}" "$(command -v node 2>/dev/null || true)" /usr/local/bin/node /usr/bin/node; do
  if [ -z "$cand" ] || [ ! -x "$cand" ]; then
    continue
  fi
  ver="$("$cand" --version 2>/dev/null || true)"
  major="$(printf '%s' "$ver" | sed -nE 's/^v?([0-9]+).*/\1/p')"
  case "$major" in
    ''|*[!0-9]*) continue ;;
  esac
  NODE_DETAIL="$cand ($ver)"
  if [ "$major" -ge "$REQUIRED_NODE_MAJOR" ]; then
    NODE_STATUS="ok"
  else
    NODE_STATUS="old"
  fi
  break
done

# Inspect the current state of the link target.
EXISTING_KIND="none"
ALREADY=0
if [ -L "$TARGET" ]; then
  EXISTING_KIND="symlink"
  CURRENT_REAL="$(readlink -f "$TARGET" 2>/dev/null || true)"
  if [ "$CURRENT_REAL" = "$SOURCE_REAL" ]; then
    ALREADY=1
  fi
elif [ -e "$TARGET" ]; then
  EXISTING_KIND="file"
fi

if [ "$EXISTING_KIND" = "file" ] && [ "$FORCE" -ne 1 ]; then
  printf '[codock] A regular file already exists at %s.\n' "$TARGET" >&2
  printf '[codock] Re-run with --force to back it up (codock.bak.<timestamp>) and replace it, or choose another --prefix.\n' >&2
  exit 1
fi

if [ "$DRY_RUN" -eq 1 ]; then
  printf '[codock] dry-run: no files will be changed\n'
  printf '[dry-run] mkdir -p %s\n' "$BIN_DIR"
  printf '[dry-run] chmod +x %s\n' "$CLI_LAUNCHER"
  if [ "$ALREADY" -eq 1 ]; then
    printf '[dry-run] symlink already up to date: %s -> %s\n' "$TARGET" "$CLI_LAUNCHER"
  else
    if [ "$EXISTING_KIND" = "file" ]; then
      printf '[dry-run] mv %s %s.bak.<timestamp>\n' "$TARGET" "$TARGET"
    fi
    printf '[dry-run] ln -sfn %s %s\n' "$CLI_LAUNCHER" "$TARGET"
  fi
  case "$NODE_STATUS" in
    ok) printf '[dry-run] Node.js check: ok (%s)\n' "$NODE_DETAIL" ;;
    old) printf '[dry-run] Node.js check: WARN %s is older than %s+\n' "$NODE_DETAIL" "$REQUIRED_NODE_MAJOR" ;;
    *) printf '[dry-run] Node.js check: WARN Node.js %s+ not found on PATH\n' "$REQUIRED_NODE_MAJOR" ;;
  esac
  case ":$PATH:" in
    *":$BIN_DIR:"*) printf '[dry-run] PATH check: ok (%s is on PATH)\n' "$BIN_DIR" ;;
    *) printf '[dry-run] PATH check: WARN %s is not on PATH\n' "$BIN_DIR" ;;
  esac
  exit 0
fi

if [ "$ALREADY" -eq 1 ]; then
  printf '[codock] Already installed: %s -> %s\n' "$TARGET" "$CLI_LAUNCHER"
else
  if ! mkdir -p "$BIN_DIR" 2>/dev/null; then
    printf '[codock] Cannot create %s. Choose a writable --prefix (for example --prefix "$HOME/.local"); sudo is not required.\n' "$BIN_DIR" >&2
    exit 1
  fi
  if [ ! -w "$BIN_DIR" ]; then
    printf '[codock] Directory is not writable: %s. Choose another --prefix; sudo is not required.\n' "$BIN_DIR" >&2
    exit 1
  fi
  if [ "$EXISTING_KIND" = "file" ]; then
    BACKUP="$TARGET.bak.$(date +%Y%m%d%H%M%S)"
    mv -- "$TARGET" "$BACKUP"
    printf '[codock] Backed up existing file: %s\n' "$BACKUP"
  fi
  ln -sfn "$CLI_LAUNCHER" "$TARGET"
  printf '[codock] Installed: %s -> %s\n' "$TARGET" "$CLI_LAUNCHER"
fi

if [ -w "$CLI_LAUNCHER" ]; then
  chmod +x "$CLI_LAUNCHER" 2>/dev/null || true
fi

case "$NODE_STATUS" in
  ok) printf '[codock] Node.js check: ok (%s)\n' "$NODE_DETAIL" ;;
  old)
    printf '[codock] WARN: %s is older than Node.js %s. Install Node.js %s+ or set CODOCK_NODE.\n' "$NODE_DETAIL" "$REQUIRED_NODE_MAJOR" "$REQUIRED_NODE_MAJOR" >&2
    ;;
  *)
    printf '[codock] WARN: Node.js %s+ was not found. `codock` needs Node.js %s+ at runtime (or CODOCK_NODE).\n' "$REQUIRED_NODE_MAJOR" "$REQUIRED_NODE_MAJOR" >&2
    ;;
esac

case ":$PATH:" in
  *":$BIN_DIR:"*)
    printf '[codock] PATH check: ok (%s is on PATH)\n' "$BIN_DIR"
    ;;
  *)
    printf '[codock] PATH check: %s is not on PATH yet.\n' "$BIN_DIR"
    printf '[codock] Add it to your shell profile (e.g. ~/.bashrc or ~/.zshrc):\n'
    printf '  export PATH="%s:$PATH"\n' "$BIN_DIR"
    ;;
esac

printf '[codock] Run `codock help` to get started.\n'

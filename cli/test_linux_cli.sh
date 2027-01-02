#!/usr/bin/env bash
# Codock Linux CLI smoke test.
#
# Covers: launcher help/version, Node.js 22+ guard, init/validate/build/pack/sdk list
# behavior through the launcher, install-linux.sh (--dry-run, --prefix, --force),
# and a zero-hit scan for forbidden strings in the Linux CLI files added by this change.
#
# Requirements: Linux, bash, Node.js 22+ (set CODOCK_NODE if node is not on PATH).
# Project command tests need `npm run build:electron` first; set
# CODOCK_TEST_SKIP_BUILD=1 to skip them when dist-electron/ is not built.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
LAUNCHER="$SCRIPT_DIR/bin/codock"
INSTALLER="$SCRIPT_DIR/install-linux.sh"
DOC="$SCRIPT_DIR/LINUX_CLI.md"
SELF="$SCRIPT_DIR/test_linux_cli.sh"
NODE_TEST="$REPO_ROOT/tests/codock-linux-cli.test.mjs"

PASS=0
FAIL=0
SKIP=0

pass() { PASS=$((PASS + 1)); printf '[PASS] %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '[FAIL] %s\n' "$1"; }
skip() { SKIP=$((SKIP + 1)); printf '[SKIP] %s\n' "$1"; }

NODE_BIN="${CODOCK_NODE:-$(command -v node 2>/dev/null || true)}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  printf '[codock-test] Node.js 22+ is required to run this test (set CODOCK_NODE).\n' >&2
  exit 2
fi
NODE_VERSION="$("$NODE_BIN" --version 2>/dev/null || true)"
NODE_MAJOR="$(printf '%s' "$NODE_VERSION" | sed -nE 's/^v?([0-9]+).*/\1/p')"
case "$NODE_MAJOR" in
  ''|*[!0-9]*)
    printf '[codock-test] Could not read Node.js version from %s (%s).\n' "$NODE_BIN" "$NODE_VERSION" >&2
    exit 2
    ;;
esac
if [ "$NODE_MAJOR" -lt 22 ]; then
  printf '[codock-test] Node.js 22+ is required, found %s (%s).\n' "$NODE_VERSION" "$NODE_BIN" >&2
  exit 2
fi
# Use the same Node.js binary for the launcher and the assertions.
export CODOCK_NODE="$NODE_BIN"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/codock-linux-cli.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

OUT_FILE="$TMP/out.txt"
ERR_FILE="$TMP/err.txt"
OUT=""
ERR=""
CODE=0

run_launcher() {
  "$LAUNCHER" "$@" >"$OUT_FILE" 2>"$ERR_FILE"
  CODE=$?
  OUT="$(cat "$OUT_FILE")"
  ERR="$(cat "$ERR_FILE")"
}

run_installer() {
  bash "$INSTALLER" "$@" >"$OUT_FILE" 2>"$ERR_FILE"
  CODE=$?
  OUT="$(cat "$OUT_FILE")"
  ERR="$(cat "$ERR_FILE")"
}

contains() {
  case "$1" in
    *"$2"*) return 0 ;;
    *) return 1 ;;
  esac
}

assert_contains() {
  if contains "$OUT" "$1"; then pass "$2"; else fail "$2 (stdout missing: $1)"; fi
}

# ---------------------------------------------------------------------------
# 1. Files, executable bits, syntax
# ---------------------------------------------------------------------------
for f in "$LAUNCHER" "$INSTALLER" "$SELF" "$DOC" "$SCRIPT_DIR/codock-cli.mjs"; do
  if [ -f "$f" ]; then pass "exists: ${f#"$REPO_ROOT"/}"; else fail "missing: ${f#"$REPO_ROOT"/}"; fi
done
for f in "$LAUNCHER" "$INSTALLER" "$SELF"; do
  if [ -x "$f" ]; then pass "executable: ${f#"$REPO_ROOT"/}"; else fail "not executable: ${f#"$REPO_ROOT"/}"; fi
done
for f in "$LAUNCHER" "$INSTALLER" "$SELF"; do
  if bash -n "$f" 2>"$ERR_FILE"; then pass "bash -n: ${f#"$REPO_ROOT"/}"; else fail "bash -n: ${f#"$REPO_ROOT"/}: $(cat "$ERR_FILE")"; fi
done
if [ -f "$NODE_TEST" ]; then pass "exists: ${NODE_TEST#"$REPO_ROOT"/}"; else fail "missing: ${NODE_TEST#"$REPO_ROOT"/}"; fi

# ---------------------------------------------------------------------------
# 2. Forbidden-string scan on the files added by this change (must be 0 hits)
# ---------------------------------------------------------------------------
KO_WORD_1="$(printf '\xEB\xB3\xB4\xEB\x8F\x85')"
KO_WORD_2="$(printf '\xEB\xA3\xA8\xED\x94\x84\xEB\xB0\xB1')"
BAN_PAT="$(printf '%s\n' "$KO_WORD_1" "$KO_WORD_2" "bo""dock" "bo""-""dock" "board""est" "oo""be" "loop""back" | paste -sd '|' -)"

scan_file() {
  local f="$1"
  local hits
  if [ ! -f "$f" ]; then
    fail "forbidden-string scan: missing ${f#"$REPO_ROOT"/}"
    return
  fi
  hits="$(grep -Ein "$BAN_PAT" "$f" 2>/dev/null | head -n 5 || true)"
  if [ -z "$hits" ]; then
    pass "forbidden strings 0: ${f#"$REPO_ROOT"/}"
  else
    fail "forbidden strings found: ${f#"$REPO_ROOT"/}: $hits"
  fi
}

scan_file "$LAUNCHER"
scan_file "$INSTALLER"
scan_file "$DOC"
scan_file "$SELF"
scan_file "$NODE_TEST"

# ---------------------------------------------------------------------------
# 3. help / version
# ---------------------------------------------------------------------------
run_launcher help
if [ "$CODE" -eq 0 ]; then pass "codock help exit 0"; else fail "codock help exit $CODE"; fi
for needle in "codock init" "codock validate" "codock build" "codock pack" "codock sdk list" "codock version" "codock edit"; do
  assert_contains "$needle" "codock help lists: $needle"
done
if printf '%s\n' "$OUT" | grep -Ein "$BAN_PAT" >/dev/null 2>&1; then
  fail "codock help output contains forbidden strings"
else
  pass "codock help output has 0 forbidden strings"
fi

run_launcher --help
if [ "$CODE" -eq 0 ] && contains "$OUT" "Usage:"; then pass "codock --help exit 0"; else fail "codock --help failed"; fi

run_launcher
if [ "$CODE" -eq 0 ] && contains "$OUT" "Codock CLI"; then pass "codock (no args) prints help"; else fail "codock (no args) failed"; fi

EXPECTED_VERSION="$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "$REPO_ROOT/package.json" | head -n 1)"
run_launcher version
if [ "$CODE" -eq 0 ] && [ "$OUT" = "codock $EXPECTED_VERSION" ]; then
  pass "codock version = codock $EXPECTED_VERSION"
else
  fail "codock version mismatch (code=$CODE, out=$OUT, expected=codock $EXPECTED_VERSION)"
fi
if printf '%s\n' "$OUT" | grep -Ein "$BAN_PAT" >/dev/null 2>&1; then
  fail "codock version output contains forbidden strings"
else
  pass "codock version output has 0 forbidden strings"
fi

run_launcher --version
if [ "$CODE" -eq 0 ] && [ "$OUT" = "codock $EXPECTED_VERSION" ]; then pass "codock --version exit 0"; else fail "codock --version failed"; fi

# ---------------------------------------------------------------------------
# 4. Node.js 22+ guard
# ---------------------------------------------------------------------------
FAKE_NODE="$TMP/fake-node-v20"
cat >"$FAKE_NODE" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = "--version" ]; then
  echo "v20.18.1"
  exit 0
fi
exit 1
EOF
chmod +x "$FAKE_NODE"
CODOCK_NODE="$FAKE_NODE" "$LAUNCHER" init "$TMP/never-created" --json >"$OUT_FILE" 2>"$ERR_FILE"
CODE=$?
OUT="$(cat "$OUT_FILE")"
ERR="$(cat "$ERR_FILE")"
if [ "$CODE" -ne 0 ] && contains "$ERR" "22"; then
  pass "Node.js 20 is rejected with exit $CODE"
else
  fail "Node.js 20 guard failed (code=$CODE, err=$ERR)"
fi
if [ ! -e "$TMP/never-created" ]; then pass "Node.js 20 guard does not create project dir"; else fail "Node.js 20 guard created project dir"; fi

# unknown command (does not need dist-electron)
run_launcher definitely-not-a-codock-command
if [ "$CODE" -eq 1 ] && contains "$ERR" "알 수 없는"; then pass "unknown command -> exit 1"; else fail "unknown command handling failed (code=$CODE, err=$ERR)"; fi

# ---------------------------------------------------------------------------
# 5. Project commands (need dist-electron)
# ---------------------------------------------------------------------------
BUILT=0
if [ -f "$REPO_ROOT/dist-electron/electron/mcp/mcpServer.js" ] && [ -f "$REPO_ROOT/dist-electron/sdk/surfaces.js" ] && [ -f "$REPO_ROOT/dist-electron/sdk/sdk-registry-client.js" ]; then
  BUILT=1
fi

if [ "${CODOCK_TEST_SKIP_BUILD:-0}" = "1" ]; then
  skip "project command tests (CODOCK_TEST_SKIP_BUILD=1)"
elif [ "$BUILT" -ne 1 ]; then
  skip "project command tests (dist-electron not built; run npm run build:electron)"
else
  PROJ="$TMP/proj"
  run_launcher init "$PROJ" --json
  if [ "$CODE" -eq 0 ] && [ -f "$PROJ/codock.project.json" ] && \
    "$NODE_BIN" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j.ok===true&&j.schemaVersion===3?0:1)' "$OUT_FILE"; then
    pass "codock init creates codock.project.json (schemaVersion 3)"
  else
    fail "codock init failed (code=$CODE, err=$ERR)"
  fi

  run_launcher validate "$PROJ" --json
  if [ "$CODE" -eq 0 ] && \
    "$NODE_BIN" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j.ok===true?0:1)' "$OUT_FILE"; then
    pass "codock validate passes on initialized project"
  else
    fail "codock validate failed (code=$CODE, err=$ERR)"
  fi

  mkdir -p "$TMP/bad" "$TMP/empty"
  printf '{ not valid json' >"$TMP/bad/codock.project.json"
  run_launcher validate "$TMP/bad" --json
  if [ "$CODE" -eq 2 ] && \
    "$NODE_BIN" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j.ok===false?0:1)' "$OUT_FILE"; then
    pass "codock validate -> exit 2 on malformed JSON"
  else
    fail "codock validate malformed JSON handling failed (code=$CODE)"
  fi

  run_launcher validate "$TMP/empty" --json
  if [ "$CODE" -eq 2 ]; then pass "codock validate -> exit 2 when project file is missing"; else fail "codock validate missing-project exit $CODE"; fi

  BUILD_OUT="$TMP/build-out"
  run_launcher build "$PROJ" --out "$BUILD_OUT" --json
  if [ "$CODE" -eq 0 ] && [ -f "$BUILD_OUT/build-manifest.json" ] && [ -f "$BUILD_OUT/main/index.html" ] && [ -f "$BUILD_OUT/main/app.js" ] && [ -f "$BUILD_OUT/main/styles.css" ]; then
    pass "codock build writes separated main/ bundle and build-manifest.json"
  else
    fail "codock build failed (code=$CODE, err=$ERR)"
  fi

  run_launcher pack "$PROJ" --target not-a-target --json
  if [ "$CODE" -eq 1 ]; then pass "codock pack invalid --target -> exit 1"; else fail "codock pack invalid target exit $CODE"; fi

  run_launcher sdk list --offline --json
  if [ "$CODE" -eq 0 ] && \
    "$NODE_BIN" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j.ok===true&&j.sources.lang.status==="offline-fallback"&&j.sources.ext.status==="offline-fallback"?0:1)' "$OUT_FILE"; then
    pass "codock sdk list --offline falls back to the bundled snapshot"
  else
    fail "codock sdk list --offline failed (code=$CODE, err=$ERR)"
  fi

  run_launcher sdk list --offline --lang-registry-file "$TMP/no-such-registry.json" --json
  if [ "$CODE" -eq 3 ]; then pass "codock sdk list with a missing registry file -> exit 3"; else fail "codock sdk list missing registry file exit $CODE"; fi
fi

# ---------------------------------------------------------------------------
# 6. install-linux.sh
# ---------------------------------------------------------------------------
run_installer --help
if [ "$CODE" -eq 0 ] && contains "$OUT" "--prefix"; then pass "install-linux.sh --help exit 0"; else fail "install-linux.sh --help failed"; fi

run_installer --definitely-unknown
if [ "$CODE" -eq 2 ]; then pass "install-linux.sh unknown option -> exit 2"; else fail "install-linux.sh unknown option exit $CODE"; fi

DRY_PREFIX="$TMP/dry/prefix"
run_installer --dry-run --prefix "$DRY_PREFIX"
if [ "$CODE" -eq 0 ] && contains "$OUT" "[dry-run]" && contains "$OUT" "ln -sfn"; then
  pass "install-linux.sh --dry-run prints planned actions"
else
  fail "install-linux.sh --dry-run failed (code=$CODE, out=$OUT, err=$ERR)"
fi
if [ ! -e "$DRY_PREFIX" ]; then pass "install-linux.sh --dry-run creates nothing"; else fail "install-linux.sh --dry-run created $DRY_PREFIX"; fi

PREFIX_DIR="$TMP/prefix"
run_installer --prefix "$PREFIX_DIR"
LINK="$PREFIX_DIR/bin/codock"
if [ "$CODE" -eq 0 ] && [ -L "$LINK" ] && [ "$(readlink -f "$LINK")" = "$(readlink -f "$LAUNCHER")" ]; then
  pass "install-linux.sh links $LINK -> cli/bin/codock"
else
  fail "install-linux.sh install failed (code=$CODE, err=$ERR)"
fi
if [ -x "$LINK" ]; then pass "installed symlink is executable"; else fail "installed symlink is not executable"; fi

if [ -L "$LINK" ]; then
  "$LINK" help >"$OUT_FILE" 2>"$ERR_FILE"
  CODE=$?
  OUT="$(cat "$OUT_FILE")"
  if [ "$CODE" -eq 0 ] && contains "$OUT" "codock init"; then pass "installed codock symlink runs help"; else fail "installed symlink run failed (code=$CODE)"; fi
fi

run_installer --prefix "$PREFIX_DIR"
if [ "$CODE" -eq 0 ] && contains "$OUT" "Already installed"; then pass "install-linux.sh is idempotent"; else fail "install-linux.sh re-run failed (code=$CODE, out=$OUT)"; fi

CONFLICT_PREFIX="$TMP/conflict"
mkdir -p "$CONFLICT_PREFIX/bin"
printf 'existing regular file\n' >"$CONFLICT_PREFIX/bin/codock"
run_installer --prefix "$CONFLICT_PREFIX"
if [ "$CODE" -ne 0 ] && [ ! -L "$CONFLICT_PREFIX/bin/codock" ]; then
  pass "install-linux.sh refuses to overwrite a regular file without --force"
else
  fail "install-linux.sh regular-file conflict was not refused (code=$CODE)"
fi
run_installer --prefix "$CONFLICT_PREFIX" --force
if [ "$CODE" -eq 0 ] && [ -L "$CONFLICT_PREFIX/bin/codock" ] && ls "$CONFLICT_PREFIX/bin/codock.bak."* >/dev/null 2>&1; then
  pass "install-linux.sh --force backs up the existing file and links"
else
  fail "install-linux.sh --force failed (code=$CODE, err=$ERR)"
fi

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
printf '\n=== Codock Linux CLI test summary: PASS=%d FAIL=%d SKIP=%d ===\n' "$PASS" "$FAIL" "$SKIP"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0

# Codock 20차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `d1ad99c` (PR #161 머지 직후)
- **브랜치**: `feat/codock-round20-audit`
- **범위**: CLI·브리지·서명/업데이터·내보내기 안전 헬퍼 (`sdk/codock-cli.mjs`, `electron/cli/antigravityBridge.ts`, `scripts/build-flutter-local.mjs`, `scripts/electron-signing-config.cjs`, `electron/updater.ts`, `electron/exporters/exportSafety.ts`, `electron/mcp/mcpServer.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R20-01` | `sdk/codock-cli.mjs` (`pack-electron`, `pack-web-deploy`) | **P2** | **수정 완료** | `pack-electron --out <dir>` 실행 시 `--out` 인자값이 첫 번째 positional 인자로 잘못 해석되어 `platforms`로 들어가던 버그를 수정하고 `--out=<dir>`을 지원했습니다. 또한 `pack-web-deploy`에서 번들 파일 기록 시 경로 탈출(`..`/절대경로) 차단 및 하위 디렉터리 자동 생성(`mkdirSync(..., { recursive: true })`)을 추가했습니다. |
| `CDK-R20-02` | `electron/cli/antigravityBridge.ts` (`startSession`, `sendInput`) | **P2** | **수정 완료** | `command`의 빈 문자열/제어 문자(`\r`, `\n`, `\0`)를 거부하고, `cwd`가 문자열이 아니거나 NUL 포함 또는 일반 파일일 때 `spawn`이 `ENOTDIR`/예외로 실패하지 않도록 `fs.statSync(cwd).isDirectory()` 검증 후 안전하게 폴백했습니다. `sendInput`의 비문자열/NUL 입력도 가드했습니다. |
| `CDK-R20-03` | `scripts/build-flutter-local.mjs` (`parseArgs`, `commandExists`) | **P2** | **수정 완료** | `--project=` / `--target=` 구문을 지원하고, `--target --check-only`처럼 플래그 뒤에 값이 누락되거나 다른 플래그가 올 때 조용히 오동작하던 문제를 명시적 오류 종료로 수정했습니다. `commandExists`에는 `timeout: 10000`을 추가해 응답 없는 툴체인에서 영구 대기하지 않도록 했습니다. |
| `CDK-R20-04` | `scripts/electron-signing-config.cjs` (`resolveSigningAndUpdateState`) | **P2** | **수정 완료** | `electron/updater.ts`는 `https:`/userinfo 없음/제어 문자 없음을 강제했으나 `electron-signing-config.cjs`는 `CODOCK_AUTO_UPDATE_URL`을 그대로 `publishConfig`에 반영하던 불일치를 해소했습니다. |
| `CDK-R20-05` | `electron/updater.ts` (`resolveUpdaterConfig`) | P3 | **수정 완료** | `CODOCK_AUTO_UPDATE_CHANNEL` 값을 `/^[a-zA-Z0-9._-]{1,64}$/`로 정제하고 위반 시 `'latest'`로 폴백해 제어 문자/로그 인젝션을 방지했습니다. |
| `CDK-R20-06` | `electron/exporters/exportSafety.ts` (`resolveCollisionSafePath`) | P3 | **수정 완료** | 확장자 검증에 Windows 금지 문자(`:`, `*`, `?`, `"`, `<`, `>`, `|`, `\r`, `\n`) 차단을 추가해 `UNSAFE_PATH`로 일관되게 거부합니다. |
| `CDK-R20-07` | `electron/mcp/mcpServer.ts` (standalone CLI) | P3 | **수정 완료** | 단독 CLI 실행 시 `--port` 값이 `1~65535` 정수가 아닐 경우 `server.listen`의 `RangeError` 대신 명확한 오류 메시지와 종료 코드 1로 중단합니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `electron/securityGuards.ts`: `isPathWithinAllowedRoots`가 후보 경로와 허용 루트 모두에 `resolveExistingRealPath`를 적용하므로 macOS `/var` → `/private/var` 심볼릭 링크 환경에서도 일관되게 동작(PR #161 `shell:openPath`와 정상 호환).
- `electron/exporters/exportCancelRegistry.ts`: 익명 요청 ID 분리, 중복 등록 시 이전 요청 abort, `cleanup` idempotent 처리 정상.
- `electron/preload.ts`, `electron/preload-preview.ts`: 프리뷰 창에는 최소 창 제어 API만 노출(최소 권한 유지).

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass**
- `npm test`: **630 / 630 pass** (`120 suites`, `0 fail`, `0 skipped`, `41.7s`)
  - 신규 회귀 테스트: [codock-round20-audit.test.mjs](file:///Users/jiwho/Codock/tests/codock-round20-audit.test.mjs) (8개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`

# Codock 28차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `847c221` (PR #169 머지 직후)
- **브랜치**: `feat/codock-round28-audit`
- **범위**: CLI·로컬 빌드 스크립트·서명 설정 리졸버 (`sdk/codock-cli.mjs`, `scripts/build-flutter-local.mjs`, `scripts/electron-signing-config.cjs`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R28-01` | `sdk/codock-cli.mjs` (명령어 디스패치) | **P2** | **수정 완료** | 알 수 없는 명령어 입력 시에도 `loadProjectFromDir(targetDir)`를 먼저 실행하던 문제를 `KNOWN_COMMANDS` 사전 검증으로 차단했습니다. |
| `CDK-R28-02` | `sdk/codock-cli.mjs` (`pack-electron`, `mcp`) | **P2** | **수정 완료** | `pack-electron --platforms ... [outDir]`에서 `--out` 미지정 시 positional `outDir`을 무시하던 문제를 수정하고, `mcp.start`가 `running: false`를 반환할 때 `process.exitCode = 1`을 설정하도록 보강했습니다. |
| `CDK-R28-03` | `sdk/codock-cli.mjs` (`mcp --port`) | **P2** | **수정 완료** | 값 없이 전달된 `--port`(예: `codock mcp dir --port`)가 조용히 `47821` 기본 포트로 폴백되던 문제를 명시적 오류 종료(`exit 1`)로 수정했습니다. |
| `CDK-R28-04` | `scripts/build-flutter-local.mjs` (`parseArgs`) | **P2** | **수정 완료** | `--targe linux` 같은 오타/알 수 없는 옵션(`-` 시작)을 조용히 무시하던 문제를 오류 출력 및 `exit 1`로 수정했습니다. |
| `CDK-R28-05` | `scripts/electron-signing-config.cjs` (`sanitizeTimestampServerUrl`) | **P2** | **수정 완료** | `WIN_TIMESTAMP_SERVER`를 `http:`/`https:`, 무인증(userinfo 없음), 무제어문자 URL로 검증하고 위반 시 경고와 함께 기본 타임스탬프 서버로 폴백하도록 강화했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **680 / 680 pass** (`128 suites`, `0 fail`, `0 skipped`, `55.5s`)
  - 신규 회귀 테스트: [codock-round28-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round28-audit.test.mjs) (6개 테스트, 실제 CLI 서브프로세스 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`

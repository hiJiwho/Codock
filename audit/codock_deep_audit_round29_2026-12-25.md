# Codock 29차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `8ed453f` (PR #170 머지 직후)
- **브랜치**: `feat/codock-round29-audit`
- **범위**: 내장 MCP 서버 및 단독 CLI·ExportModal (`electron/mcp/mcpServer.ts`, `src/panels/ExportModal.tsx`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R29-01` | `electron/mcp/mcpServer.ts` (standalone CLI) | **P2** | **수정 완료** | 값 없이 전달된 `--workspace`/`--port` 플래그가 기본값으로 조용히 폴백되던 문제를 명시적 오류 종료(`exit 1`)로 수정하고, `mcp.start(...)`에 `.catch()` 및 `!status?.running` 종료 코드 처리를 추가했습니다. |
| `CDK-R29-02` | `electron/mcp/mcpServer.ts` (`executeTool` `write_code`) | **P2** | **수정 완료** | 누락되거나 비문자열인 `args.code`가 `String(args.code ?? '')`로 변환되어 프로젝트 코드를 빈 문자열/`[object Object]`로 덮어쓰던 위험을 `typeof args.code !== 'string'` 거부로 차단했습니다. |
| `CDK-R29-03` | `electron/mcp/mcpServer.ts` (`executeTool` `update_manifest`) | **P2** | **수정 완료** | `name`/`version`/`description`/`category`/`author` 내 NUL 문자(`\0`)를 거부하고, 단일행 메타데이터 필드의 CR/LF를 공백으로 정규화했습니다. |
| `CDK-R29-04` | `src/panels/ExportModal.tsx` (`buildLocalReadmeMd`, `sanitizeDownloadName`) | P3 | **수정 완료** | `buildLocalReadmeMd` 제목에 `sanitizeBuildScriptComment`를 적용하고, `sanitizeDownloadName`에서 ASCII 제어문자(`0x00-0x1f`)를 제거하도록 강화했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **685 / 685 pass** (`129 suites`, `0 fail`, `0 skipped`, `56.3s`)
  - 신규 회귀 테스트: [codock-round29-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round29-audit.test.mjs) (5개 테스트, 실제 MCP HTTP JSON-RPC·CLI 서브프로세스 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`

# Codock 30차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `e3b15fa` (PR #171 머지 직후)
- **브랜치**: `feat/codock-round30-audit`
- **범위**: 블록 정의·에디터·Monaco 워커·Blockly 엔트리 CSS (`src/logic/codockBlocks.ts`, `src/editor/CodeEditor.tsx`, `src/editor/monacoSetup.ts`, `src/styles/blockly-entry.css`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R30-01` | `src/logic/codockBlocks.ts` (`setCodockCompIdOptions`) | **P2** | **수정 완료** | 비배열 입력이 전달될 경우 순회 중 `TypeError`가 발생할 수 있어 `!Array.isArray(entries)` 가드를 추가하고 기본 옵션(`DEFAULT_COMP_ID_OPTIONS`)으로 안전 초기화했습니다. |
| `CDK-R30-02` | `src/logic/codockBlocks.ts` (`codock_npm_import`) | **P2** | **수정 완료** | 정제된 패키지명(`rawPkg`)에 상위 경로(`..`), 선행 슬래시(`/`), 선행 하이픈(`-`)이 포함되거나 비어 있으면 기본값(`'dayjs'`)으로 폴백하도록 보강했습니다. |
| `CDK-R30-03` | `src/editor/CodeEditor.tsx` (컴포넌트 ID 복사 칩) | P3 | **수정 완료** | `navigator.clipboard`가 존재하지만 `writeText`가 없거나 비-Promise를 반환하는 환경에서 예외가 발생하지 않도록 `navigator.clipboard?.writeText?.(c.compId)?.catch?.(() => {})`로 옵셔널 체이닝을 보강했습니다. |
| `CDK-R30-04` | `src/editor/monacoSetup.ts` (`createMonacoTsWorkerTranspiler`) | **P2** | **수정 완료** | `timeoutMs`가 `0`, 음수, `NaN`, `Infinity` 등으로 전달되면 즉시 타임아웃되거나 무한 대기할 수 있어 `safeTimeoutMs`로 정규화(`MONACO_TRANSPILE_TIMEOUT_MS` 폴백)했습니다. |
| `CDK-R30-05` | `src/styles/blockly-entry.css` (`prefers-reduced-motion`) | P3 | **수정 완료** | 모션 축소 환경에서 `.codock-blockly-comp-chip`, `.codock-blockly-history-btn`, `.codock-blockly-canvas .codock-entry-cat-row`, `.codock-entry-cat-dot`, `.blocklyZoom > image/svg`의 `transform`/`transition`도 함께 비활성화했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **691 / 691 pass** (`130 suites`, `0 fail`, `0 skipped`, `56.1s`)
  - 신규 회귀 테스트: [codock-round30-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round30-audit.test.mjs) (6개 테스트, `createMonacoTsWorkerTranspiler` 비정상 타임아웃 동작 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`

# Codock Studio 오류 처리·오프라인 복원력·내보내기 무결성 가이드

이 문서는 Codock Studio(웹 스튜디오 및 Electron 데스크톱 앱)의 오프라인 동작, 자동 저장 및 손상 상태 복구, 내보내기 실패 처리, 그리고 접근성/키보드 탐색 규약을 정리합니다.

## 1. 오프라인 동작·자동 저장·손상 상태 복구 (P-1)

### 1.1 프로젝트 스키마 버전 관리 및 정제 (`sdk/project-resilience.ts`)
- 모든 프로젝트는 `schemaVersion: 2`(`CODOCK_PROJECT_SCHEMA_VERSION`)를 사용합니다.
- 구버전(v1 또는 `schemaVersion` 누락) 프로젝트나 필수 필드가 누락/손상된 JSON을 불러올 때 `migrateAndSanitizeProject()`가 다음 항목을 안전하게 보정합니다.
  - `meta` 누락 필드 기본값 보완 (`id`, `name`, `version`, `author`, `description`, `category`, `projectKind`, `widgetEnabled`, `defaultSpanX/Y`)
  - `uiJson` / `widgetUiJson` 파싱 실패 또는 `ROOT` 노드 누락 시 유효한 기본 캔버스 트리로 대체
  - `assets` 배열 내 손상된 항목 제거 및 `tsCode`/`dartCode`/`blocklyXml` 타입 정규화
  - 원본 `project` 객체를 변형(mutate)하지 않고 새 객체를 반환합니다.

### 1.2 브라우저 `localStorage` 안전 저장 및 쿼터 복구
- `safeWriteLocalDraft()`는 저장 전 기존 정상 초안을 롤링 백업 키(`codock_draft_recovery_backup` / `codock_draft_recovery_saved_at`)에 보관합니다.
- `QuotaExceededError` 발생 시 백업 키를 정리한 뒤 자동으로 1회 재시도합니다.
- 재시도에도 실패하거나 `SecurityError`(프라이빗 브라우징/저장소 차단)가 발생하면:
  - 상단 상태 표시와 `role="alert"` 복구 배너에 한국어 원인 안내를 표시합니다.
  - 사용자는 **다시 시도** 또는 **백업 정리** 버튼으로 즉시 복구할 수 있습니다.
- `pagehide` 및 `visibilitychange(hidden)` 이벤트에서 디바운스 대기 중인 변경사항을 즉시 플러시하여 탭 종료 시 데이터 유실을 최소화합니다.
- 손상된 초안(JSON 파싱 실패 또는 필수 구조 손상)이 감지되면 `safeReadLocalDraft()`가 손상 원문을 격리 키(`codock_draft_corrupt_backup` / `codock_draft_corrupt_saved_at`)에 best-effort로 보관한 뒤 손상된 기본 초안 키(`codock_draft_project`)를 제거하고 정상 백업본(`codock_draft_recovery_backup`)으로 자동 복원합니다. 치명적 렌더링 오류 시 `CodockErrorBoundary`에서 **손상된 초안 초기화** 버튼을 제공합니다.

### 1.3 Electron 데스크톱 원자적 파일 쓰기 및 크래시 복구
- `electron/mcp/mcpServer.ts`의 `saveProjectToDir()`는 임시 파일(`.tmp-<pid>-<ts>`)에 먼저 기록한 뒤 `fs.renameSync`로 원자적 교체를 수행하며, 직전 정상본을 `codock.project.json.bak`에 보관합니다.
- `loadProjectFromDir()`에서 메인 JSON 파싱이 실패하면 손상 파일을 `codock.project.json.corrupt.<timestamp>`로 격리하고 `.bak`에서 자동 복구합니다.
- 작업 중 변경사항은 `workspace:saveRecoverySnapshot` / `loadRecoverySnapshot` / `clearRecoverySnapshot` IPC를 통해 스냅샷으로 저장·복구할 수 있습니다.

### 1.4 에디터·블록·클라우드 동기화 오프라인 복원력
- **Blockly**: 손상된 `blocklyXml` 로드 실패 시 빈 워크스페이스로 안전 폴백하고 `codock-blockly-recovery-notice` 안내 배너를 표시합니다. 블록 직렬화·코드 생성·자동 연결(`blocklyAutoConnect.ts`)과 클립보드 복사는 모두 예외를 포착해 크래시를 방지합니다.
- **Monaco / 트랜스파일러**: `sdk/ts-transpiler-browser.ts`는 오프라인 등으로 TypeScript 동적 임포트가 실패할 경우 캐시된 실패 Promise를 초기화(`tsModulePromise = null`)해 네트워크 복구 후 재시도가 가능하도록 합니다. `CodeEditor.tsx`는 실시간 트랜스파일 예외를 안전하게 처리합니다.
- **Google Drive 동기화**: 15초 `AbortController` 타임아웃, 오프라인/권한/쿼터/429 오류의 한국어 분류, 만료된 `existingFileId`(404) 시 신규 파일 생성 자동 폴백을 제공합니다.

## 2. 내보내기 실패 처리 및 무결성 보장 (P-2)

### 2.1 사전 검증 및 Bo-dock / Codock 분리 가드
- **필수 메타데이터 누락**: `formatMissingBdmMetaKo()`가 누락 필드를 한국어 라벨(`프로젝트 ID`, `프로젝트 이름` 등)로 안내합니다.
- **빈 프로젝트 감지**: `checkEmptyProject()`가 UI 노드·코드·커스텀 HTML이 모두 비어 있는 경우 경고를 표시하며, `rejectEmpty: true` 옵션 시 내보내기를 차단합니다.
- **Store PR 분리 가드**: `validateForStorePr()`는 `id === 'codock'` 또는 `id.startsWith('codock-')` 모듈의 Bo-dock Store PR 제출을 명시적으로 차단해 Bo-dock과 Codock의 경계를 유지합니다.

### 2.2 파일 시스템 안전성·취소·용량 상한 (`electron/exporters/exportSafety.ts`)
- **원자적 쓰기 & 임시 파일 정리**: `.web.BDM`, `.flutter.BDM`, Electron 번들 ZIP 및 `store-pr` 스테이징 디렉터리는 임시 경로에 작성 후 원자적으로 교체하며, 오류·취소 시 `.tmp-*` 및 `.staging-*`를 반드시 삭제합니다.
- **경로 순회 및 충돌 방지**: `sanitizeExportFilename()`이 `..`, `/`, `\`, Windows 예약어(`CON`, `NUL` 등)를 제거하고, `resolveCollisionSafePath()`가 `avoidCollision: true` 시 `-2`, `-3` 접미사로 기존 파일 덮어쓰기를 방지합니다.
- **오류 코드 한국어 매핑**: `EACCES`/`EPERM`/`EROFS`(권한 부족), `ENOSPC`(디스크 공간 부족), `ENAMETOOLONG`, `ENOENT`, `EXPORT_ABORTED`, `BUNDLE_TOO_LARGE`를 구조화된 결과(`ok: false`, `errorCode`, `canceled`)로 반환하며 편집 중인 프로젝트 상태를 절대 훼손하지 않습니다.
- **번들 크기 상한**: 기본 50 MB(`MAX_EXPORT_BUNDLE_BYTES` / `MAX_BROWSER_BUNDLE_BYTES`) 초과 시 명확한 안내와 함께 중단합니다.
- **중단 및 재시도 UI**: `ExportModal`은 진행 중 **취소**(`AbortController`), 실패 시 **다시 시도** 버튼, 언마운트 시 상태 업데이트 차단, 지연 `URL.revokeObjectURL` 정리를 제공합니다.

## 3. 접근성 및 키보드 탐색 규약 (P-3)

- **모달 포커스 트랩 (`useModalA11y`)**: 최신 `onClose` 참조를 `useRef`로 안정화하고, `getComputedStyle`로 숨겨진 요소를 제외한 가시적 포커스 대상만 순환합니다. 덮어쓰기 확인 모달 및 Command Palette에도 적용되었습니다.
- **빌더 키보드 조작 (`CraftCanvas`)**:
  - 툴바(`role="toolbar"`), 좌측 패널 탭(`role="tablist"` / `role="tab"`), 레이어 트리(`role="tree"` / `aria-selected`) ARIA 역할을 제공합니다.
  - 컴포넌트 카드(`.fb-asset-card`)와 아트보드 헤더(`.fb-artboard-header`)는 `Tab` 포커스 및 `Enter`/`Space` 실행을 지원합니다.
  - `Escape` 선택 해제, `Ctrl/Cmd+Z` 실행 취소, `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` 다시 실행, `Delete`/`Backspace` 삭제, `Ctrl/Cmd+D` 복제를 지원합니다.
- **고대비·강제 색상·모션 감소·확대 대응**:
  - `studio.css`, `figma-builder.css`, `blockly-entry.css`에 `@media (prefers-contrast: more)`, `@media (forced-colors: active)`, `@media (prefers-reduced-motion: reduce)` 규칙과 `:focus-visible` 포커스 링을 적용했습니다.
  - 상단바/상태바에 `min-height`와 유동 높이를 적용해 200% 텍스트 확대 시 잘림을 방지합니다.

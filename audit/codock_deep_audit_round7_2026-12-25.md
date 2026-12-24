# Codock 7차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `8de41bd` (PR #148 머지 후)
참조 저장소: `~/Bodock` (읽기 참고만, 수정 없음; PR #310 `clipboard.write` 동기 브리지 기준)

## 1. 2갈래 API + `.flutter.BDM` 브리지 정합성 대조표

| 기능 / API | Codock 생성 호출 (`sdk/flutter-logic-codegen.ts`, `sdk/ir-core.ts`) | `BodockRootBridge` 대응 (`bodock_root_bridge.dart`) | 동기/비동기 | 정합성 / 조치 |
|---|---|---|---|---|
| Host mode 판별 | `bodockCallSync('bridge.hostMode', '{}')` | `invokeBridgeSync` `case 'bridge.hostMode'` → `{ ok, hostMode, ... }` | Sync | 일치 |
| 토스트 | `bodockCallSync('toast.show', { message, level })` | `invokeBridgeSync` `case 'toast.show'` → `{ ok: true }` | Sync | 일치 |
| 클립보드 쓰기 | `bodockCallSync('clipboard.write', { text })` | `invokeBridgeSync` `case 'clipboard.write'` → `{ ok: true }` (Bodock PR #310) | Sync | 일치 |
| 이벤트 발행 | `_bodockSync('event.emit', { event, payload })` (수정 전: `topic`) | `invokeBridgeSync` `case 'event.emit'` → `params['event']` | Sync | **CDK-R7-01 수정** (`topic` → `event`) |
| 모듈 열기 | `_bodockSync('module.open', { moduleId })` | `invokeBridgeSync` 미정의 (`event.emit`/`ipc.call` 위임 대상) | Sync | 후속 호스트 연동 확인 필요 (관찰) |
| Storage (`kv.set`/`get`/`remove`) | `_bodockIpcCall('kv.*', { key, value? })` | `invokeBridge` `kv.get` → `{ ok: true, value }` | Async | **CDK-R7-02 수정** (`decoded['value']` 언래핑 추가) |
| `cloud.*` | `_bodockIpcCall('cloud-core.*', params)` | `ipc.call` → `cloud-core.*` | Async | 일치 |
| `tbp.*` | `_bodockIpcCall('sys-tbp.*', params)` | `ipc.call` → `sys-tbp.*` | Async | 일치 |
| `school.*` / `neis.*` / `sysApi.*` | `_bodockIpcCall('<channel>', params)` | `ipc.call` → 해당 채널 | Async | 일치 |
| Raw `fetch(...)` | Dart 미변환 | `net.fetch` 브리지 사용 권장 | Async | **CDK-R7-03** 문서화 (관찰) |

## 2. 복합 시나리오 `.evc` 실컴파일 매트릭스 (`tools/evc_compiler`)

| 시나리오 | 결과 | 비고 |
|---|---|---|
| `r7_storage_combo` (`storage.set/get/remove`) | PASS | 787,955 B |
| `r7_clipboard_toast` (`clipboard.write` + `toast`) | PASS | 783,685 B |
| `r7_school_tbp_cloud` (`school.getInfo` + `cloud` + `tbp`) | PASS | 787,310 B |
| `r7_dual_all` (`codock.dual` + `school` + `cloud` + `toast`) | PASS | 787,196 B |
| `r7_event_emit_open` (`codock.bodock.emit`) | FAIL (비공식 네임스페이스) | 공식 API는 `codock.emit` / `codock.openModule` |
| `r7_http_fetch` (raw `fetch()`) | FAIL (JS 전용 전역) | `codock.dual` / `net.fetch` 사용 필요 |

## 3. Electron / MCP / CLI 보안·안정성 점검

| 영역 | 점검 항목 | 상태 |
|---|---|---|
| `electron/main.ts` | 모든 `ipcMain.handle`에 `requireMainSender` 적용 여부 (`window-controls`는 main/preview만 허용) | OK |
| `electron/main.ts` | `export:saveArchive` 크기(1B~100MB)·확장자 allowlist·원자적 저장 | OK |
| `electron/main.ts` | `export:webBdm` / `export:flutterBdm` / `export:electronApp` `outDir` 타입 가드 | **CDK-R7-04 수정** |
| `electron/main.ts` | `will-download` 미완료/취소 시 잔여 파일 정리 | OK (PR #148 `CDK-R6-03`) |
| `electron/cli/antigravityBridge.ts` | `ALLOWED_CLI_COMMANDS`, `validateCliArgs`, `shell: false`, Windows 인자 이스케이프, `stdin` EPIPE 가드 | OK |
| `electron/main.ts` | `shell:openPath` `isPathWithinAllowedRoots` 경로 경계 검사 | OK |

## 4. 발견 티켓 (`CDK-R7-xx`) 요약

| ID | 우선순위 | 위치 | 근거 / 증상 | 조치 및 반영 |
|---|---|---|---|---|
| **CDK-R7-01** | **P1** | `sdk/flutter-logic-codegen.ts` | `event.emit` 페이로드 키를 `'topic'`으로 전송하나 Bodock `BodockRootBridge`는 `params['event']`를 읽어 빈 이벤트명으로 발행됨 | `'topic'` → `'event'`로 수정 완료 |
| **CDK-R7-02** | **P1** | `sdk/flutter-logic-codegen.ts` | `_bodockIpcCall`이 `decoded['data']`만 언래핑해 `{ ok: true, value }` 응답(`kv.get`)에서 맵 전체가 반환될 수 있음 | `decoded['value']` 언래핑 fallback 추가 완료 |
| **CDK-R7-03** | **P3** | 문서/가이드 | raw JS `fetch()`는 Dart/EVC에서 미지원 | 감사 문서 기록 (`codock.dual` / `net.fetch` 권장) |
| **CDK-R7-04** | **P3** | `electron/main.ts` | `export:webBdm`/`export:flutterBdm`/`export:electronApp`가 `outDir`의 `typeof === 'string'`을 검사하지 않음 | `typeof outDir === 'string' && outDir.trim()` 가드 통일 완료 |

## 5. 비고
- P0 신규 취약점은 발견되지 않음.
- `~/Bodock` 저장소는 읽기 참고만 하고 수정하지 않음.

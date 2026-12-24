# Codock 5차 심층 감사 리포트 (2026-12-24)

기준 커밋: `main` @ `f6e7b75` (PR #143·#144 머지 완료 후)

## 점검 범위
1. `electron/main.ts`, `electron/preload.ts`, `electron/securityGuards.ts`, `electron/exporters/exportSafety.ts`
   - IPC `requireMainSender`, 파일 확장자/경로 경계, `BrowserWindow` 샌드박스, 외부 URL 열기(`shell.openExternal`)
2. 대용량·경계값·입력 검증
   - `export:saveArchive`, `cli:sendInput`, `cli:kill`, `export:cancel`, `resolveCollisionSafePath`
3. 실기 UX/안정성 후보
   - `ExportModal.tsx` 다운로드 완료/실패 처리, `will-download` 파일명 정규화

## 발견 티켓 (P2~P3)

| ID | 우선순위 | 위치 | 요약 | 조치 계획 |
|---|---|---|---|---|
| **CDK-R5-01** | **P2** | `electron/main.ts` (`splitSafeArchiveFilename`, `export:saveArchive`, `will-download`) | 임의 확장자(`.exe`, `.bat`, `.ps1`, `.msi`, `.lnk` 등)가 허용되어 `Downloads` 폴더에 그대로 저장될 수 있음 | `electron/securityGuards.ts`에 `ALLOWED_ARCHIVE_EXTENSIONS`(`.zip`, `.web.bdm`, `.flutter.bdm`, `.bdm`) allowlist 및 `resolveSafeArchiveFilename` 도입. `export:saveArchive`는 미허용 확장자 거부(`ok: false`), `will-download`는 안전 확장자(`.zip`)로 정규화 |
| **CDK-R5-02** | **P2** | `electron/main.ts` (`createMainWindow`, `will-navigate`, `setWindowOpenHandler`) | `mainWindow`에 `sandbox: true` 미설정(프리로드가 `electron`만 사용하므로 활성화 가능). `shell.openExternal`도 정규식(`/^https?:\/\//i`)만 검사해 자격증명 포함 URL·제어문자 필터링 미흡 | `mainWindow` `webPreferences.sandbox: true` 추가 및 `isSafeExternalHttpUrl` 헬퍼(`new URL` 파싱, `http:`/`https:`, 자격증명·제어문자 차단) 적용 |
| **CDK-R5-03** | **P3** | `electron/main.ts` (`export:saveArchive`, `cli:sendInput`, `cli:kill`, `export:cancel`) | `outDir` 타입 가드 미흡, `cli:sendInput` 문자열/크기(64KB) 상한 부재, `cli:kill`·`export:cancel` `typeof === 'string'` 가드 부재 | 각 IPC 핸들러에 타입 및 길이 경계 가드 추가 |
| **CDK-R5-04** | **P3** | `electron/exporters/exportSafety.ts` (`resolveCollisionSafePath`) | `ext` 검증 정규식이 `/`와 `..`만 차단하고 Windows 구분자(`\`) 및 `\0`을 사전 차단하지 않음 | `[\\/]` 및 `\0` 사전 거부(`UNSAFE_PATH`) |

## 비고
- P0/P1 신규 취약점은 본 5차 범위에서 발견되지 않음 (CDK-R3-01 팝업 샌드박스, CDK-R3-02 `mkdtemp`, CDK-R4-01 `getDefaultOutDir`, Sp11 `.tmp` 원자적 저장 모두 반영 완료).
- 본 PR에서 CDK-R5-01~04를 회귀 테스트와 함께 일괄 처리한다.

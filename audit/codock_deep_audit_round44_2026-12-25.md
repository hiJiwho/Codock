# Codock Studio Deep Audit — Round 44 (2026-12-25)

- **기준 커밋**: `7503ade877565bb53cef2a4f1b88b97149a37f52` (PR #185 / Round 43 squash merge)
- **작업 브랜치**: `feat/codock-round44-audit`
- **감사 방식**: 9개 병렬 서브에이전트 트랙 기반 심층 감사 (R43 38개 변경 파일 교차 회귀·우회 경로·TOCTOU 경쟁 조건·Windows edge case·실제 런타임 실행 테스트)

---

## 1. Round 43 (`CDK-R43-01..10`) 교차 검증 요약

| R43 ID | R43 조치 내용 | R44 재검증 결과 |
|---|---|---|
| CDK-R43-01 | Standalone `main.js` `appDataRoot` 미정의 ReferenceError 수정 | **완전 종결** (단, 인접 `safePath` 템플릿 이스케이프 버그를 `CDK-R44-01`에서 추가 수정) |
| CDK-R43-02 | `injectCspMetaSafe` / `main.ts` / `securityGuards.ts` 강화 | **우회 보강 (`CDK-R44-02`)** — `--!>`, bogus comment, unquoted attr quote, `<template>`, `<script>` double-escape, `SystemRoot` 검증, dev URL loopback 제한 추가 |
| CDK-R43-03 | Exporters `flag: 'wx'`, `If-Range`, compiler env allowlist | **우회 보강 (`CDK-R44-03`, `CDK-R44-01`)** — `EEXIST` 시 기존 `.tmp` 삭제 방지, weak ETag/`Last-Modified` 불일치 감지, `ComSpec` → System32 `cmd.exe`, 대소문자 환경변수 중복 제거 |
| CDK-R43-04 | `mcpServer` / `tunnelManager` / `antigravityBridge` 강화 | **우회 보강 (`CDK-R44-04`)** — `CODOCK_` 대소문자/로더/시크릿 env 차단 확대, `process.cwd()` 바이너리/문서 폴백 제거, CORS 헤더 전 Host 검증 선행 |
| CDK-R43-05 | `asset-utils` CSS 이스케이프 및 SVG `<image>`/`<a>` 검사 | **우회 보강 (`CDK-R44-05`)** — CSS hex+`\r\n`/`\f` 및 `\f` 줄연속, `<image>` `data:image/` RFC 2397 구분자 엄격화 |
| CDK-R43-06 | `bdm-manifest` / `dual-runtime-guard` 우회 차단 | **우회 보강 (`CDK-R44-06`)** — `window`/`Reflect`/`constructor.constructor`/`(import)`/`Worker`/백틱 폴딩, `if (x) /regex/` desync 수정 |
| CDK-R43-07 | `project-resilience` / `codock-sdk` / `ir-core` 강화 | **우회 보강 (`CDK-R44-07`)** — `sysApi`/`tbp` 인자 검증, `blob`/`image-set` 차단, `inlineHtmlAssets` 순서 보정, 필드별 sanitize 예산 분리 |
| CDK-R43-08 | `flutter-logic-codegen` `?.[]`, `?.()`, `async`, `_startInterval` | **우회 보강 (`CDK-R44-08`)** — bare `fn?.()`, `??=`/`||=`/`&&=`, expression-body arrow `return`, `DART_RESERVED` 내부 심볼 추가 |
| CDK-R43-09 | Studio `App` / 패널 / `BlocklyWorkspace` 경합 보강 | **우회 보강 (`CDK-R44-09`)** — `emitSync` 지연 XML 재적용, Drive 열기/저장 세대 가드, `McpPanel` JSON 기반 토큰 마스킹 |
| CDK-R43-10 | `CDK-R37-03` 하위호환 및 공개 픽스처 SHA-256 보존 | **완전 유지 (`CDK-R44-11`)** |

---

## 2. Round 44 발견 및 수정 항목 (`CDK-R44-01..11`)

### CDK-R44-01 (P1, 최우선 — Sp11 실기 16차 Windows 실호출 회귀 포함) — Standalone `main.js` `safePath` Windows 회귀·우회, 비제한 읽기, Atomic 쓰기 `EEXIST` 정리
- **파일**: `electron/exporters/electronExporter.ts`, `electron/exporters/exportSafety.ts`, `scripts/pack-self-bdm.mjs`
- **원인**:
  1. `buildStandaloneMainJs` 템플릿 리터럴(기준 커밋 `7503ade8` 635·637행)의 백슬래시 이스케이프가 템플릿 평가 시 축약되어 생성된 `main.js`에 `split(/[\/]/)`(백슬래시 분리 소실)와 `(.|$)`(`\.`가 `.` 와일드카드로 변질)가 출력됨.
     - **Sp11 실기 16차 Windows 실호출 피해**: 루트 정상 파일(`console.txt`, `config.json`, `console.log`, `nul-x.txt`, `aux1.txt`)이 `path not allowed`로 과차단되고, 반대로 Windows `path.relative`가 `\`를 반환하는 중첩 경로(`dir/CON.txt`, `dir/con.txt`, `sub/nul`, `sub/nul.any`, `sub\CON`)는 세그먼트 분리가 깨져 예약 장치명 검사를 우회해 디스크 쓰기까지 성공함(루트 `console.txt`는 막히고 `sub/console.txt`는 통과하는 비일관성 발생).
     - **템플릿 리터럴 전수 스캔 결과 (`electron/exporters/electronExporter.ts` 전체 TypeScript AST 검사)**: `buildStandaloneMainJs` 549~550행(`/[\\u0000-\\u001f\\u007f]/`, `/^https?:\\/\\//i`, `/^https?:[\\\\/]{2}[^/?#]*@/i`) 및 `buildStandalonePreloadJs`·기타 템플릿 리터럴은 모두 정상. 647행(구 630행)의 `raw.includes('\\0')`는 생성 `main.js`에서 `raw.includes('\0')`로 평가되어 실제 NUL 바이트(`U+0000`, `\x00`) 차단을 수행하는 의도된 정상 동작임을 확인(만약 `'\\\\0'`로 바꾸면 생성 코드가 `raw.includes('\\0')`가 되어 2글자 `\`+`0`만 비교하고 실제 NUL 바이트를 놓치므로 `'\\0'` 유지 및 런타임 NUL 바이트 차단 회귀 테스트로 고정).
  2. `readRegularUtf8Bounded`가 `fs.readFileSync(fd)`로 상한 없이 메모리 전체를 읽었으며, `writeFileAtomic`은 상위 디렉터리 심볼릭 링크 containment 재검증 및 `EEXIST` 시 기존 `.tmp` 보존 가드가 부족함.
  3. `exportSafety.ts`의 `writeBufferAtomic`과 `pack-self-bdm.mjs`도 `EEXIST` 발생 시 기존 `.tmp` 파일을 `unlinkSync`할 수 있었음.
- **조치**:
  - `safePath` 템플릿 리터럴을 `split(/[\\\\/]/)` → 생성 `split(/[\\/]/)`, `(\\.|$)` → 생성 `(\.|$)`로 교정하고 `CONIN$`/`CONOUT$`/`COM0`/`LPT0`를 추가.
  - VM에서 `process.platform = 'win32'`로 스텁해 생성된 standalone `main.js`를 실호출 검증하는 회귀 테스트 추가 (`console.txt`/`config.json`/`console.log`/`nul-x.txt`/`aux1.txt`/`sub/console.txt` 허용, `dir/CON.txt`/`dir/con.txt`/`dir\CON.txt`/`sub/nul`/`sub\nul`/`sub/nul.any`/`sub\nul.any`/`sub\CON`/`CONIN$`/`CONOUT$`/`COM0`/`LPT0`/`foo:stream`/`bad\x00name.txt` 차단).
  - `readRegularUtf8Bounded`를 `maxBytes + 1` 상한 청크 `fs.readSync` 루프로 교체.
  - `writeFileAtomic`에 `allowedRoot` 상위 `realpathSync` containment 검증 및 `createdTmp` 플래그 추가.
  - `writeBufferAtomic`(`exportSafety.ts`, `pack-self-bdm.mjs`)에 `createdTmp` 및 `EEXIST` 보호 적용.

### CDK-R44-02 (P1) — HTML5 CSP 파서 탈동기화, `SystemRoot` 하이재킹, Windows 경로 세그먼트, Dev URL 제한
- **파일**: `electron/securityGuards.ts`, `electron/main.ts`
- **원인**:
  1. `maskHtmlForCspInjection`이 HTML5 `--!>` 주석 종료, bogus comment(`<!foo>`/`<?...>`), 비인용 속성 내 따옴표(`<div a=b">`), `<template>` 내부 가짜 `<head>`, `<script>` 이중 이스케이프(`<!-- <script>...</script> -->`)에서 파서 탈동기화 가능.
  2. `resolveWindowsSystem32Exe`가 `exeName` 및 `SystemRoot`의 UNC/traversal을 검증하지 않음.
  3. `isPathWithinAllowedRoots`가 Windows ADS(`:`), 예약 장치명, 후행 `.`/` ` 세그먼트를 차단하지 않음.
  4. `electron/main.ts`의 `getTrustedDevServerUrl()`이 비루프백 호스트나 userinfo 포함 URL을 허용할 여지가 있었음.
- **조치**:
  - `maskHtmlForCspInjection`에 HTML5 속성 상태 머신, `--!>`/bogus comment 종료, 중첩 `<template>` 마스킹, HTML5 raw-text 종료 태그 및 `<script>` 이중 이스케이프 추적 도입.
  - `resolveWindowsSystem32Exe`에 `exeName` 화이트리스트와 `SystemRoot` 드라이브 경로 검증(실패 시 `C:\Windows` 폴백) 추가.
  - `isPathWithinAllowedRoots`에 `hasUnsafeWin32PathSegment` 및 `path.win32.resolve` 적용.
  - `getTrustedDevServerUrl()`을 `localhost`, `127.0.0.1`, `::1`, `[::1]`(userinfo 금지)로 제한.

### CDK-R44-03 (P1) — Exporter·빌드 헬퍼 보안 및 Windows 호환성 강화
- **파일**: `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts`, `electron/exporters/webBdmExporter.ts`, `sdk/web-bdm-browser.ts`, `sdk/flutter-pubspec.ts`
- **조치**:
  - `electronExporter.ts`: HTTP 206 `If-Range` 검증에 weak ETag(`W/"..."`) 및 `Last-Modified` 불일치 감지 추가; `extractZipFileToDir` 예약 장치명 목록을 `CONIN$`/`CONOUT$`/`COM0`/`LPT0`까지 확장.
  - `flutterBdmExporter.ts`: `process.env.ComSpec` 대신 `resolveWindowsSystem32Exe('cmd.exe')` 사용; `buildSafeCompilerEnv`를 export하고 대소문자 무관 키(`path`/`PATH`) 중복 제거.
  - `webBdmExporter.ts`: 스테이징 파일 쓰기에 `{ flag: 'wx' }` 적용 및 `renameSync` 직전 `storePrRootCheck`/`storePrDir` `lstatSync` 심볼릭 링크 재검증.
  - `sdk/web-bdm-browser.ts`: `sanitizeShellDoubleQuoted`에서 `!` 및 ASCII 제어문자(`[\x00-\x1f\x7f]`) 제거.
  - `sdk/flutter-pubspec.ts`: `formatYamlScalar`에서 `\u0085`(NEL) 이스케이프; `sanitizeDartPackageName`에서 Windows 예약 장치명을 `codock_*`로 리매핑.

### CDK-R44-04 (P1) — MCP/Tunnel/CLI 경계 강화 및 `process.cwd()` 의존 제거
- **파일**: `electron/cli/antigravityBridge.ts`, `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts`, `sdk/codock-cli.mjs`
- **조치**:
  - `antigravityBridge.ts`: `CODOCK_` 대소문자 무관 차단(`upper.startsWith('CODOCK_')`) 및 `LD_`/`DYLD_`/`NPM_CONFIG_`/`GIT_`/`_PASSWORD`/`_PRIVATE_KEY`/`PERL5OPT`/`RUBYOPT`/`GOOGLE_APPLICATION_CREDENTIALS`/`DATABASE_URL` 등 민감·로더 환경변수 차단 확대.
  - `tunnelManager.ts`: 신뢰할 수 없는 `process.cwd()/vendor/bin/cloudflared` 폴백 제거 및 터널 연결 완료 시 `lastStderrLine` 초기화.
  - `mcpServer.ts`: `isAllowedHostHeader()` 검증을 `Access-Control-Allow-Origin` 헤더 설정 이전으로 이동; `process.cwd()/docs/CODOCK_API_REFERENCE.md` 폴백 제거 및 `readRegularFileUtf8` 사용.
  - `sdk/codock-cli.mjs`: 빈 `--platforms=` 인자 시 exit code 1로 거부.

### CDK-R44-05 (P2) — SVG/CSS 새니타이저 우회 차단
- **파일**: `sdk/asset-utils.ts`
- **조치**:
  - `decodeCssForSvgScan`에서 `\r\n` 및 `\f`(form feed) 종결 16진수 이스케이프와 `\\\f` 줄연속을 정확히 디코딩.
  - SVG `<image>` 내부 `data:image/...` 허용 목록에 엄격한 RFC 2397 `(?:;base64)?,` 구분자 요구.

### CDK-R44-06 (P1) — 정적 권한/듀얼 런타임 가드 우회 차단
- **파일**: `sdk/bdm-manifest.ts`, `sdk/dual-runtime-guard.ts`
- **조치**:
  - `bdm-manifest.ts`: `window` 글로벌, `Reflect.get`/`Object.getOwnPropertyDescriptor`, `module.constructor`, `.constructor.constructor`, `(import)`/`(require)`, `import.meta.resolve`, `new Worker`, `Reflect.construct(Function)`, `process._linkedBinding`/`exit`/`cwd`/`argv`, 백틱 템플릿 폴딩 및 `cloud-core`/`ipc`/`net`/`os` 브래킷/구조분해 탐지 보강.
  - `dual-runtime-guard.ts`: `parenIsControlHeaderStack`을 도입하여 `if (cond) /regex/` 직후 정규식 리터럴을 나눗셈으로 오인하던 파서 탈동기화 수정; `globalThis['codock']` 및 백틱 폴딩 반영.

### CDK-R44-07 (P2) — 런타임 심·SDK·프로젝트 복원력 강화
- **파일**: `sdk/ir-core.ts`, `sdk/codock-sdk.ts`, `sdk/project-resilience.ts`
- **조치**:
  - `ir-core.ts`: 생성 런타임 심 `sysApi.call`/`tbp.call`의 `sysModId`/`action` 검증 추가; `blob|filesystem|electron` 스킴 및 `image-set|-webkit-image-set|src` CSS 차단; `inlineHtmlAssets`에서 `<script>` 주입 전에 `inlineAssetDataUris`를 실행해 JS 문자열 리터럴 손상 방지.
  - `codock-sdk.ts`: `ui.setStyle`/`setBg` CSS 검증, `sysApi.call`/`getModuleUrl` 엄격 검증, `kv.set`/`storage.set` 순환 참조 `JSON.stringify` 예외 가드.
  - `project-resilience.ts`: `MAX_SANITIZE_NODES` 예산을 최상위 필드별로 분리해 대용량 `uiJson`이 `assets`를 비우지 않도록 수정.

### CDK-R44-08 (P2) — Flutter Dart 코드젠 & 브라우저 TS 트랜스파일러 보강
- **파일**: `sdk/flutter-logic-codegen.ts`, `sdk/ts-transpiler-browser.ts`
- **조치**:
  - `flutter-logic-codegen.ts`: bare optional call(`fn?.(x)`, `a?.[0]?.()`), 논리 할당 연산자(`??=`, `||=`, `&&=`), expression-body arrow helper의 `return` 방출, 내부 헬퍼(`_startInterval`, `_isTruthy`, `_toSafeInt`, `_add`, `_typeof`, `_o`)의 `DART_RESERVED` 등록.
  - `ts-transpiler-browser.ts`: 비문자열 입력에 대한 방어 가드 추가.

### CDK-R44-09 (P2) — Studio UI 경합 조건 및 토큰 마스킹 보강
- **파일**: `src/logic/BlocklyWorkspace.tsx`, `src/App.tsx`, `src/panels/McpPanel.tsx`
- **조치**:
  - `BlocklyWorkspace.tsx`: `emitSync` 마이크로태스크 완료 후 `hasDeferredExternalXmlRef`가 남아 있으면 재적용 트리거.
  - `App.tsx`: `handleOpenDriveProject`에서 `popupRunGenRef` 증가 및 `tabConflictRaw` 초기화; `handleSave` Drive 동기화에 `reqAuthGen` 가드 적용; `writeRes.savedAt` 파싱값으로 `setLastAutoSavedAt` 갱신.
  - `McpPanel.tsx`: `displayedConfigSnippet`을 원시 `.replace()` 대신 `JSON.stringify`와 `maskedToken`으로 생성해 특수문자 포함 토큰도 안전하게 마스킹.

### CDK-R44-10 (P1) — CI 워크플로 최소 권한 및 `release_tag` 인젝션 차단
- **파일**: `.github/workflows/build.yml`
- **조치**:
  - 최상위 `permissions`를 `contents: read`로 축소하고, `release` 및 `attach-macos-release` 잡에만 `contents: write` 부여.
  - `inputs.release_tag`를 셸 직접 보간 대신 `env: INPUT_RELEASE_TAG` + 엄격한 SemVer 정규식 검증 + `printf 'tag=%s\n'`으로 처리.

### CDK-R44-11 — `CDK-R37-03` 하위호환 및 공개 픽스처 무결성 보존
- `src/utils/googleDriveSync.ts`: **변경 없음 (`git diff` 0줄)** — 라이브 OAuth 브로커(`login.bodock.753210.xyz`)가 `state` 미에코 상태이므로 `console.warn` 후 계속 진행하는 하위호환 동작을 그대로 유지.
- 공개 `.flutter.BDM` 픽스처 2종 SHA-256 일치 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`

---

## 3. 검증 결과

- `npm ci`: PASS
- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS
- `npm test`: **831 / 831 PASS** (기존 820개 + Round 44 신규 11개, 모두 Windows CRLF 안전)
- `git diff src/utils/googleDriveSync.ts`: 비어 있음 (0 변경)

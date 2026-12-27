# 코독 공식 SDK 규격 (`CODOCK_SDK_SPEC` · schemaVersion 1)

> 적용 버전: Codock `0.9.8+` · Round 79 확정 (2026-12-27)
> 이 문서는 **코독 호환 SDK**를 만드는 모든 제작자(공식·교내·하드웨어·커뮤니티)를 위한 단일 기준 문서입니다.
> 참고 샘플: [`samples/codock-sdk-sample/`](../samples/codock-sdk-sample/README.md) ·
> 레거시 확장 가이드: [`docs/codock_sdk_guide.md`](./codock_sdk_guide.md)

---

## 0. 한눈에 보기

| 항목 | 규격 |
| --- | --- |
| 매니페스트 파일 | `codock-sdk.json` (저장소 루트) |
| 스키마 버전 | `schemaVersion: 1` (리터럴) |
| 실행 코드 | **금지** — 순수 JSON + 선언적 템플릿(`{{ARG}}`)만 사용 (`eval`/`new Function`/원격 `.js` 없음) |
| 배포 채널 | GitHub 공개 저장소 URL 직접 입력(`+ 확장(SDK) 추가`) + 스토어 `https://sdks.codock.753210.xyz/registry.json` |
| 스튜디오 | **Web**(React/TypeScript/npm) · **Flutter**(Flutter/Dart/pub.dev) 2개 스튜디오 |
| 블록 플랫폼 | `common`(공통 · 언어 자동 변환) · `web`(Web 전용) · `flutter`(Flutter 전용) |
| 공식 엔트리(로드맵) | `bodock-sdk`(제공 중) · `microbit` · `spike-prime` · `arduino`(로드맵) |
| 기준 구현 | `sdk/codock-sdk-extension.ts` · `sdk/studio-mode.ts` · `sdk/library-blockify.ts` · `sdk/sdk-registry.ts` |

---

## 1. 매니페스트 최상위 필드 (`codock-sdk.json`)

| 필드 | 필수 | 규칙 | 설명 |
| --- | :---: | --- | --- |
| `schemaVersion` | 예 | `1` | SDK 매니페스트 스키마 버전 |
| `id` | 예 | `^[a-z0-9][a-z0-9-]{1,63}$` (`sys-`, `mod-` 금지) | 확장 고유 ID (kebab-case) |
| `name` | 예 | 1~48자 안전 문자열(HTML 태그·제어문자 금지) | 블록함 카테고리 이름 |
| `version` | 예 | SemVer (`1.0.0`) | 확장 버전 |
| `description` | 아니오 | ≤ 240자 | 설명 |
| `author` | 아니오 | 1~64자 | 작성자 |
| `color` | 아니오 | `#RRGGBB` | 기본 카테고리 색 |
| `blocks` | 예 | 1~32개 | 블록 정의 목록 (§2) |
| `widgetSettings` | 아니오 | 객체 | 홈 위젯 기본 크기·설정 필드 스키마 |
| `exportTarget` | 아니오 | 객체 | 내보내기 타깃·권한·프로토콜 메타데이터 (§4) |

### 검증 상한 요약

| 항목 | 상한 |
| --- | --- |
| 페이로드 | 128 KiB · JSON 깊이 10 |
| 프로젝트당 확장 | 8개 · 프로젝트 전체 동적 블록 128개 · 누적 256 KiB |
| 확장당 블록 | 32개 · 블록당 인자 8개 · 드롭다운 옵션 24개 |
| 템플릿 | `codeTemplate` ≤ 512자 · `dartCodeTemplate` ≤ 512자 |
| 네트워크 | `https://` 전용 · 호스트 `github.com` / `raw.githubusercontent.com` · 타임아웃 10초 · `redirect: 'error'` |

---

## 2. 블록 정의 (`blocks[]`)

| 필드 | 필수 | 규칙 | 설명 |
| --- | :---: | --- | --- |
| `type` | 예 | `ext_<id의 -를 _로>_<이름>` · `^ext_[a-z0-9_]{2,32}_[a-z0-9_]{1,40}$` | 다른 블록 덮어쓰기 방지. 예: `id: codock-sdk-sample` → `ext_codock_sdk_sample_show_toast` |
| `label` | 예 | 1~120자 · Blockly `message0` (`%1`, `%2` …) | 블록 문구 |
| `category` | 아니오 | 1~32자 | 블록함 서브 라벨 |
| `color` | 예 | `#RRGGBB` | 블록 색 |
| `tooltip` | 아니오 | ≤ 200자 | 툴팁 · AI 설명 |
| `shape` | 예 | `hat` \| `statement` \| `value` | 이벤트 시작 · 명령문 · 값 |
| `output` | 아니오 | `String` \| `Number` \| `Boolean` \| `null` | `shape: "value"`일 때 반환 타입 |
| `args` | 예(빈 배열 가능) | ≤ 8개 | 인자 정의 (아래 표) |
| `platform` | 아니오 | `common` \| `web` \| `flutter` (생략 = `common`) | **블록 플랫폼** (§3) |
| `codeTemplate` | 조건부 | ≤ 512자 · `{{ARG}}` 치환 | **Web(TS/JS)** 코드 템플릿. `common`/`web` 블록에 필요 |
| `dartCodeTemplate` | 조건부 | ≤ 512자 · `{{ARG}}` 치환 | **Flutter(Dart)** 코드 템플릿. `common`/`flutter` 블록에 필요 |
| `irHint` | 아니오 | `{ targetApi?, dartEquivalent?, summary?, requiresPermission? }` | AI 컨텍스트 · Flutter 폴백 템플릿 |

### 인자(`args[]`)

| 필드 | 규칙 |
| --- | --- |
| `name` | `^[A-Z][A-Z0-9_]{0,31}$` (블록 내 중복 금지) |
| `type` | `string` \| `number` \| `boolean` \| `dropdown` \| `comp_id` \| `value` \| `statement` |
| `label` | 1~48자 (선택) |
| `default` | `string`(≤120자) \| 유한 `number` \| `boolean` |
| `options` | `dropdown`일 때 필수 · 1~24개의 `[표시명, 값]` |
| `min` / `max` | 유한 숫자 (선택) |
| `valueCheck` | `String` \| `Number` \| `Boolean` (선택) |

### 템플릿 문법 (`codeTemplate` · `dartCodeTemplate`)

1. 플레이스홀더는 `{{ARG_NAME}}` 형식이며 **선언된 `args[].name`만** 참조할 수 있습니다.
2. 플레이스홀더를 따옴표로 직접 감싸지 마세요. (`'{{ARG}}'` 금지 — 타입별 이스케이프가 이중 적용됩니다.)
3. **Web(JS/TS) 렌더링**: `string`/`dropdown`/`comp_id` → JSON 문자열 리터럴 (`<`, `>`, U+2028/2029, 제어·BiDi 문자 이스케이프), `number` → 유한 숫자 리터럴(아니면 `0`), `boolean` → `true`/`false`, `value`/`statement` → 원문 코드.
4. **Flutter(Dart) 렌더링**: 문자열 계열 → 작은따옴표 Dart 리터럴 (`\`, `'`, `$`, 개행 이스케이프), 단 `${{ARG}}`처럼 `$` 뒤에 바로 오면 **문자열 보간용 본문**으로 이스케이프해 삽입합니다. `number`/`boolean`은 리터럴, `value`/`statement`는 원문.
5. **Web 템플릿 금지 패턴**: `eval(`, `Function(`, `importScripts(`, `WebAssembly`, `window.`/`globalThis.`, `document.`, `location`, `localStorage`, `fetch(`, `innerHTML`, `<script`, `javascript:`, `require(`, `import(`, `import.meta`, `process.`, `child_process`, 템플릿 리터럴(`` ` ``/`${`), HTML 태그·엔티티, `__proto__`/`constructor`/`prototype`.
6. **Dart 템플릿 금지 패턴**: `import` 문, `dart:`/`package:` URI, `eval(`, `Function(`, `dart:io`·`ffi`·`mirrors`·`isolate`·`html`·`js`·`cli` 접근, `window.`/`document.`/`process.`, `<script`, `javascript:`, `__proto__`/`constructor`/`prototype`, 백틱.

---

## 3. 공통 블록 vs 전용 블록 (Web-only / Flutter-only)

### 3.1 플랫폼 선언

| `platform` | 표시 스튜디오 | 필요한 템플릿 | 규칙 |
| --- | --- | --- | --- |
| `common` (또는 생략) | Web + Flutter **모두** | `codeTemplate` **+** (`dartCodeTemplate` 또는 `irHint.dartEquivalent`) | 언어 자동 변환. 스튜디오 모드에 따라 TS ↔ Dart 코드가 자동 선택됩니다. |
| `web` | **Web 전용** (Flutter에서 숨김) | `codeTemplate` | `dartCodeTemplate`/`irHint.dartEquivalent`를 **지정할 수 없음**. |
| `flutter` | **Flutter 전용** (Web에서 숨김) | `dartCodeTemplate` 또는 `irHint.dartEquivalent` | `codeTemplate`을 **지정할 수 없음**. |

- `platform`을 **생략한 기존(v1 레거시) 블록**은 `common`으로 취급하되, 호환성을 위해 추가 템플릿을 강제하지 않습니다.
  새 블록은 항상 `platform`을 명시하세요.
- `platforms: ["web", "flutter"]` 배열 형태도 허용하며, 검증기(`validateCodockSdkManifest`)가 `platform`으로 정규화해 `platform` 키만 저장합니다(`platform`이 있으면 그 값이 우선). 모델(`sdk/studio-mode.ts`의 `resolveBlockPlatform`)도 배열을 직접 해석합니다.
- 배열이 없거나 알 수 없는 값이면 `common`으로 폴백합니다.

### 3.2 스튜디오 모드별 필터링

| 스튜디오 모드 | 표시 블록 | 숨김 블록 |
| --- | --- | --- |
| `web` (React/TypeScript/npm) | `common` + `web` | `flutter` |
| `flutter` (Flutter/Dart/pub.dev) | `common` + `flutter` | `web` |

- 필터는 순수 함수(`filterBlocksForStudio` · `filterManifestForStudio` · `filterExtensionsForStudio`)로 수행하며,
  모든 블록이 상대 스튜디오 전용인 확장은 목록에서 통째로 빠집니다.
- 블록함(툴박스)은 `src/logic/BlocklyWorkspace.tsx`의 `studioMode` prop으로 필터링된 확장 목록을 받습니다.
- 코드 생성은 `renderBlockCodeForStudio(block, mode, argValues)`가 담당하며, `eval` 없이 템플릿만 치환합니다.

### 3.3 검증기가 거부하는 조합

| 코드 | 조건 |
| --- | --- |
| `WEB_BLOCK_MISSING_WEB_TEMPLATE` | `platform: "web"`인데 `codeTemplate` 없음 |
| `WEB_BLOCK_HAS_DART_TEMPLATE` | `platform: "web"`인데 `dartCodeTemplate`/`irHint.dartEquivalent` 존재 |
| `FLUTTER_BLOCK_MISSING_DART_TEMPLATE` | `platform: "flutter"`인데 Dart 템플릿 없음 |
| `FLUTTER_BLOCK_HAS_WEB_TEMPLATE` | `platform: "flutter"`인데 `codeTemplate` 존재 |
| `COMMON_BLOCK_MISSING_WEB_TEMPLATE` | `platform: "common"`인데 `codeTemplate` 없음 |
| `COMMON_BLOCK_MISSING_DART_TEMPLATE` | `platform: "common"`인데 Dart 템플릿 없음 |

> `validateCodockSdkManifest(raw)` (매니페스트 전체)와 `validateBlockPlatformConsistency(block)` (블록 단위)가 같은 규칙을 적용합니다.

### 3.4 공통 블록 작성 예 (샘플의 `ext_codock_sdk_sample_show_toast`)

```json
{
  "type": "ext_codock_sdk_sample_show_toast",
  "label": "[샘플 SDK] 알림 표시 %1",
  "category": "코독 SDK 샘플",
  "color": "#7C3AED",
  "tooltip": "공통 블록: Web은 TS, Flutter는 Dart 코드로 자동 변환됩니다.",
  "shape": "statement",
  "platform": "common",
  "args": [{ "name": "MESSAGE", "type": "string", "label": "메시지", "default": "안녕하세요, 코독 SDK!" }],
  "codeTemplate": "codock.toast({{MESSAGE}}, \"info\");\n",
  "dartCodeTemplate": "codock.toast({{MESSAGE}}, 'info');\n",
  "irHint": { "targetApi": "codock.toast", "dartEquivalent": "codock.toast({{MESSAGE}}, 'info')", "summary": "알림 표시", "requiresPermission": ["toast"] }
}
```

렌더 결과 (기본 인자):

| 스튜디오 | 결과 코드 |
| --- | --- |
| Web | `codock.toast("안녕하세요, 코독 SDK!", "info");` |
| Flutter | `codock.toast('안녕하세요, 코독 SDK!', 'info');` |

### 3.5 전용 블록 예 (샘플의 `ext_codock_sdk_sample_web_copy_text`)

```json
{
  "type": "ext_codock_sdk_sample_web_copy_text",
  "label": "[샘플 SDK · Web 전용] 클립보드에 복사 %1",
  "color": "#2563EB",
  "shape": "statement",
  "platform": "web",
  "args": [{ "name": "TEXT", "type": "string", "label": "복사할 텍스트", "default": "Hello Codock!" }],
  "codeTemplate": "navigator.clipboard.writeText({{TEXT}});\n"
}
```

→ `web` 스튜디오에서만 보이고, `flutter` 스튜디오에서는 자동으로 숨겨집니다.

---

## 4. 출력물 / 익스포터 추가 규칙

SDK는 선언적 `exportTarget` 메타데이터로 “어떤 출력물로 내보낼 수 있는지”를 알립니다.

### 4.1 `exportTarget` 스키마

| 필드 | 규칙 | 설명 |
| --- | --- | --- |
| `targets` | `web-bdm` \| `flutter-bdm` \| `electron` \| `flutter-app` \| `web-deploy` 중 1개 이상 | 지원 출력물 |
| `bdmTier` | `second` \| `third` (`system`·`first` 금지) | Bo-dock BDM 등급 |
| `requiredPermissions` | ≤ 16개 · 웹/BDM 타깃 포함 시 `fs`, `net`, `os`, `ipc`, `sys.*` 등 금지 | 필요 권한 |
| `minCodockVersion` | SemVer | 최소 코독 버전 |
| `minKernelVersion` | SemVer | 최소 BDM 커널 |
| `bridgeProtocol` | `^[a-z0-9][a-z0-9._-]{0,63}$` (예: `bodock-ipc-v2`) | 호스트 브리지 프로토콜 |

### 4.2 새 익스포터(출력물)를 추가하려면

1. **출력물 ID 등록** — 코독 코어의 `ConversionExportTarget` (`sdk/conversion-rules.ts`)에 타깃 ID를 추가하고
   `VALID_EXPORT_TARGETS` (`sdk/codock-sdk-extension.ts`) · 레지스트리 `exportTargets` (`sdk/sdk-registry.ts`)를 함께 확장합니다.
2. **변환 규칙 추가** — `sdk/conversion-rules.ts`의 `canExportTarget` · `assertExportTargetAllowed`에 허용 조합을 명시합니다.
3. **익스포터 구현** — Electron 메인 `electron/exporters/`에 `xxxExporter.ts`를 추가하고 `electron/main.ts` IPC에 연결합니다.
   `dual-runtime-guard`(§5.3) · `detectPrivilegedApis` 검사를 내보내기 전처리에 반드시 통과시킵니다.
4. **메타데이터 전파** — `extractSdkExportMetadata`가 만든 SDK 출처(`id`, `name`, `version`, `sourceUrl`, `targets`, `requiredPermissions`)를
   출력물 매니페스트에 그대로 기록합니다.
5. **테스트** — `tests/`에 매니페스트 검증·차단 권한·플랫폼 필터링 회귀 테스트를 추가합니다.
6. **워크플로우 안전선** — `.github/workflows/*`는 자동 수정하지 않고, 배포 트리거 변경은 별도 사용자 승인 절차로 진행합니다.

### 4.3 익스포터별 SDK 호환 규칙

| 출력물 | 요구 사항 |
| --- | --- |
| `web-bdm` | `web`·`common` 블록만. `fs`/`net`/`os`/`ipc`/`sys.*` 권한 금지. `navigator.*` 같은 브라우저 API만 사용 |
| `flutter-bdm` | `flutter`·`common` 블록만. Dart 템플릿은 `dart:io` 등 플랫폼 라이브러리 접근 금지 |
| `electron` | Node.js 권한(`codock.node.*`)은 `targets: ["electron"]` 단독일 때만 허용 |
| `flutter-app` | `flutter`·`common` 블록 · `bridgeProtocol: "bodock-ipc-v2"` 권장 |
| `web-deploy` | 정적 웹 번들 — `web`·`common` 블록만, 원격 스크립트·`eval` 금지 |

---

## 5. 디바이스 / 프로토콜 확장

### 5.1 프로토콜 선언

- SDK는 `exportTarget.bridgeProtocol`(예: `bodock-ipc-v2`, `codock-device-v1`)로 통신 프로토콜을 선언합니다.
- 프로토콜 이름은 `^[a-z0-9][a-z0-9._-]{0,63}$`만 허용되며, 실행 코드가 아니라 **메타데이터**입니다.
- 호스트(보독 커널·Electron·Flutter 앱)는 선언된 `bridgeProtocol`과 `requiredPermissions`가 모두 지원될 때만 해당 SDK 블록을 활성화합니다.
- 장치 제어 권한은 `requiredPermissions`에 `device.serial`, `device.ble`, `device.usb`처럼 선언만 하며,
  실제 I/O는 호스트 브리지(네이티브 레이어)가 수행합니다. (SDK JSON에는 어떤 실행 코드도 넣지 않습니다.)

### 5.2 하드웨어 SDK 로드맵 (공식)

| SDK ID | 이름 | 상태 | 플랫폼 | 비고 |
| --- | --- | --- | --- | --- |
| `bodock-sdk` | Bo-dock 공식 SDK | `available` | `web` · `flutter` | 급식·시간표·학사일정·테마·위젯 API를 블록으로 제공 |
| `microbit` | micro:bit 공식 SDK | `roadmap` | `web` · `flutter` | 버튼·LED·센서 블록 + `device.ble`/`device.serial` 권한 |
| `spike-prime` | LEGO SPIKE Prime 공식 SDK | `roadmap` | `web` · `flutter` | 허브·모터·컬러 센서 블록 |
| `arduino` | Arduino 공식 SDK | `roadmap` | `web` · `flutter` | 디지털/아날로그 I/O·시리얼 블록 |

공식 시드 엔트리는 `sdk/sdk-registry.ts`의 `OFFICIAL_SDK_REGISTRY_SEEDS`에 정의되어 있습니다.

### 5.3 이중 런타임 · 권한 안전 규칙

- 웹/BDM으로 내보내는 코드는 `sdk/dual-runtime-guard.ts`와 `detectPrivilegedApis`를 통과해야 합니다.
- SDK 블록의 `codeTemplate`이 `codock.node.*`/`codock.os`/`codock.net`을 참조하면 웹 타깃 매니페스트 검증에서 차단됩니다.
- 장치/직렬 통신은 SDK 템플릿이 아니라 호스트 브리지 API(`codock.device` 예정)를 통해서만 접근합니다.

---

## 6. 스토어 `registry.json` PR 제출 스키마

스토어 주소: **`https://sdks.codock.753210.xyz/registry.json`**
저장소(PR 기반): `https://github.com/hiJiwho/Codock-sdk-store` · 기준 구현: `sdk/sdk-registry.ts`

### 6.1 인덱스 (`registry.json`)

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-27T09:00:00.000Z",
  "entries": []
}
```

| 필드 | 규칙 |
| --- | --- |
| `schemaVersion` | `1` |
| `updatedAt` | ISO 8601 날짜 문자열 |
| `entries` | 1~200개 · `id` 중복 금지 · `repoUrl` 중복 금지 |

### 6.2 엔트리 (`entries[]`)

| 필드 | 필수 | 규칙 | 설명 |
| --- | :---: | --- | --- |
| `id` | 예 | `^[a-z0-9][a-z0-9-]{1,63}$` (`sys-`/`mod-` 금지) | `codock-sdk.json`의 `id`와 동일 |
| `name` | 예 | 1~48자 안전 문자열 | 표시 이름 |
| `version` | 예 | SemVer | SDK 버전 |
| `description` | 예 | 1~240자 | 설명 |
| `repoUrl` | 예 | `https://github.com/<owner>/<repo>` (`.git`·끝 `/` 허용, 자격증명·포트·쿼리·해시 금지) | SDK 저장소 |
| `ref` | 아니오 | `^[A-Za-z0-9._-]{1,128}$` (`.`/`..` 금지), 기본 `HEAD` | 브랜치·태그 |
| `manifestUrl` | 아니오 | 생략 시 자동 계산. 지정 시 `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/codock-sdk.json`과 **정확히 일치**해야 함 | 매니페스트 주소 |
| `homepage` | 아니오 | `https://` URL (자격증명 금지, `..` 금지) | 소개 페이지 |
| `author` | 아니오 | 1~64자 | 작성자 |
| `category` | 예 | `official` \| `hardware` \| `school` \| `utility` \| `community` | 분류 |
| `status` | 예 | `available` \| `beta` \| `roadmap` | 상태 |
| `official` | 예 | `boolean` | 공식 여부 |
| `platforms` | 예 | `["web"]` · `["flutter"]` · `["web","flutter"]` | 지원 스튜디오 |
| `exportTargets` | 아니오 | `web-bdm` \| `flutter-bdm` \| `electron` \| `flutter-app` \| `web-deploy` (1~5개) | 출력물 |
| `blockCount` | 아니오 | 0~64 정수 | 블록 수 |
| `iconColor` | 아니오 | `#RRGGBB` | 아이콘 색 |
| `tags` | 아니오 | ≤ 8개 · 소문자 영숫자/하이픈 1~24자 | 검색 태그 |
| `submittedBy` | 아니오 | 1~39자 GitHub 핸들 | 제출자 |
| `submittedAt` | 아니오 | ISO 8601 | 제출 시각 |

### 6.3 공식 엔트리 (초기 시드)

| `id` | `name` | `category` | `status` | `official` | `platforms` |
| --- | --- | --- | --- | :---: | --- |
| `bodock-sdk` | Bo-dock 공식 SDK | `official` | `available` | `true` | `web`, `flutter` |
| `microbit` | micro:bit 공식 SDK (로드맵) | `hardware` | `roadmap` | `true` | `web`, `flutter` |
| `spike-prime` | LEGO SPIKE Prime 공식 SDK (로드맵) | `hardware` | `roadmap` | `true` | `web`, `flutter` |
| `arduino` | Arduino 공식 SDK (로드맵) | `hardware` | `roadmap` | `true` | `web`, `flutter` |

### 6.4 PR 제출 절차

1. `hiJiwho/Codock-sdk-store`를 fork하고 `registry.json`의 `entries`에 엔트리 1개를 추가합니다. (`updatedAt` 갱신)
2. 엔드포인트 검증: `validateSdkRegistryIndex(index)`(또는 저장소의 `scripts/validate-registry.mjs`)가 오류 0건이어야 합니다.
3. 매니페스트 원본(`manifestUrl`)이 `validateCodockSdkManifest`를 통과해야 합니다.
4. `category: "official"` · `official: true`는 메인테이너만 설정할 수 있습니다. 외부 기여는 `community`/`school`/`utility`/`hardware`를 사용합니다.
5. PR 본문에 SDK 저장소 URL · 스튜디오 지원(`web`/`flutter`) · 블록 수 · 테스트 결과를 적습니다.
6. CI 검증(스키마 + 중복 + URL) 통과 → 리뷰 → squash merge → GitHub Pages(`sdks.codock.753210.xyz`) 자동 반영.
7. 제출 예시: [`samples/codock-sdk-sample/registry-entry.json`](../samples/codock-sdk-sample/registry-entry.json)

---

## 7. 「코독 호환 SDK 만드는 방법」 가이드

### 7.1 최소 저장소 구조

```
my-codock-sdk/                 # 공개 GitHub 저장소
├── codock-sdk.json            # 필수 · 루트에 배치
├── README.md                  # 설치·블록 설명
└── docs/ (선택)
```

### 7.2 5단계 제작 순서

1. **ID 정하기** — `my-codock-sdk`처럼 소문자 kebab-case (`sys-`, `mod-` 금지). 블록 타입은 `ext_my_codock_sdk_<이름>`이 됩니다.
2. **블록 정의 쓰기** — `samples/codock-sdk-sample/codock-sdk.json`을 복사해 `id`·`name`·`blocks`를 수정합니다.
   - 양쪽 스튜디오에서 쓸 블록 → `platform: "common"` + `codeTemplate` + `dartCodeTemplate`
   - Web만 필요 → `platform: "web"` + `codeTemplate`
   - Flutter만 필요 → `platform: "flutter"` + `dartCodeTemplate`
3. **로컬 검증** —

   ```js
   const { validateCodockSdkManifest } = require('./sdk/codock-sdk-extension');
   const manifest = require('./codock-sdk.json');
   const result = validateCodockSdkManifest(manifest);
   if (!result.valid) console.error(result.errors);
   ```

   플랫폼 조합만 따로 보려면 `validateBlockPlatformConsistency(block)` (`sdk/studio-mode.ts`)을 사용합니다.
4. **코독에서 불러오기** — 저장소를 공개로 올린 뒤 블록 코딩 탭 → **`+ 확장(SDK) 추가`** →
   `https://github.com/<owner>/my-codock-sdk` 입력 → **불러오기**.
   Web 스튜디오에서는 `web`+`common`, Flutter 스튜디오에서는 `flutter`+`common` 블록만 보이는지 확인합니다.
5. **스토어 등재(선택)** — `registry-entry.json`을 만들고 `registry.json`에 PR을 올립니다 (§6).

### 7.3 라이브러리를 바로 블록으로: 즉석 블록화 (Round 79)

코독은 오프라인 카탈로그(`sdk/library-blockify.ts`)로 npm/React·pub.dev 위젯 라이브러리를 즉시 블록 JSON + 스니펫으로 바꿉니다.

| 입력 | 결과 |
| --- | --- |
| `npm:axios` · `pub.dev:http` · `https://pub.dev/packages/intl` | 카탈로그 항목 → 해당 스튜디오 전용 블록 |
| `common:format-date` · `common:http-get-text` · `common:kv-get-string` | Web+Flutter 라이브러리를 합친 **공통 블록** (자동 변환) |
| `npm:<미등록 패키지>` · `pub.dev:<미등록 패키지>` | 일반 호출 블록(사용자 지정) + import 스니펫 |
| `axios` 같은 자유 검색어 | 카탈로그 검색 → 1건이면 즉시 블록화, 여러 건이면 후보 목록 |

```js
const { blockifyFromQuery } = require('./sdk/library-blockify');
const res = blockifyFromQuery('common:format-date');
res.block.platform;          // 'common'
res.block.codeTemplate;      // "format(new Date(), {{FORMAT}})"
res.block.dartCodeTemplate;  // "DateFormat({{FORMAT}}).format(DateTime.now())"
res.snippets;                // [{ language: 'typescript', ... }, { language: 'dart', ... }]
```

스튜디오 UI에서는 **「라이브러리 → 블록」** 버튼(`src/panels/LibraryBlockifyPanel.tsx`)으로 열고,
결과 JSON/스니펫을 복사해 위 매니페스트에 붙이면 됩니다.

### 7.4 스튜디오 모드 & 레이아웃 (Round 79)

| 항목 | 값 | API (`sdk/studio-mode.ts`) |
| --- | --- | --- |
| 스튜디오 모드 | `web` (React/TS/npm) · `flutter` (Flutter/Dart/pub.dev) | `normalizeStudioMode` · `toggleStudioMode` · `getStudioModeDescriptor` |
| 에디터 레이아웃 | `classic`(3분할) · `figma`(자유 캔버스·레이어 트리·우측 인스펙터·프로토타입 토글) | `normalizeEditorLayout` · `toggleEditorLayout` · `getEditorLayoutDescriptor` |
| 블록 필터링 | `common`+현재 모드 전용만 표시 | `filterBlocksForStudio` · `filterExtensionsForStudio` |
| 코드 자동 변환 | 템플릿 선택 + 안전 치환 | `renderBlockCodeForStudio` |
| 환경설정 저장 | localStorage `codock.studio.preferences.v1` | `parseStudioPreferences` · `serializeStudioPreferences` |

---

## 8. 보안 체크리스트 (제출 전 확인)

- [ ] `codock-sdk.json`에 `eval`, `Function`, `script`, `entry`, `main`, `js`, `code`, `fn`, `handler`, `init`, `module` 같은 실행 의심 키가 없다.
- [ ] `__proto__`, `constructor`, `prototype` 키가 없다.
- [ ] `codeTemplate` / `dartCodeTemplate`이 512자 이하이고 금지 패턴(§2)이 없다.
- [ ] 플레이스홀더는 모두 `args`에 선언되어 있고 따옴표로 감싸지 않았다.
- [ ] `platform`별 템플릿 조합이 §3.1과 일치한다.
- [ ] `exportTarget.requiredPermissions`에 웹 타깃 금지 권한(`fs`, `net`, `os`, `ipc`, `sys.*`)이 없다.
- [ ] `registry.json` 엔트리의 `manifestUrl`이 `repoUrl`/`ref`로 계산한 주소와 같다.
- [ ] 매니페스트에 비밀값·개인정보(토큰, 전화번호, 주소)가 없다.

---

## 9. 관련 파일

| 경로 | 역할 |
| --- | --- |
| `sdk/codock-sdk-extension.ts` | 매니페스트 파싱·검증(플랫폼/템플릿 규칙 포함)·AI 컨텍스트·내보내기 메타데이터 |
| `sdk/studio-mode.ts` | 스튜디오 모드 · 레이아웃 · 블록 플랫폼 분류/필터 · 템플릿 렌더링(TS↔Dart) |
| `sdk/library-blockify.ts` | 오프라인 npm/pub.dev 카탈로그 · 검색 · 즉석 블록화(JSON + 스니펫) |
| `sdk/sdk-registry.ts` | `registry.json` 스키마 검증 · 공식 시드 엔트리 · 엔트리 빌더 |
| `samples/codock-sdk-sample/` | 작동하는 최소 샘플(공통 1 + Web 전용 1 + 레지스트리 엔트리 + README) |
| `src/panels/StudioModeBar.tsx` · `LibraryBlockifyPanel.tsx` | 스튜디오 모드/레이아웃 전환 UI · 즉석 블록화 패널 |
| `tests/codock-round79-sdk-studio.test.mjs` | 이 규격의 회귀 테스트 |

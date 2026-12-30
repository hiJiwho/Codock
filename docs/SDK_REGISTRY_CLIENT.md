# Codock 통합 SDK 레지스트리 클라이언트 & 검증 어댑터 (`SDK_REGISTRY_CLIENT`)

> 적용 브랜치: `feat/codock-sdk-registry-client` · 기준 Codock `0.9.8+`
> 대상 레포지토리: `Codock-lang-sdk` (`lang`) + `Codock-ext-sdk` (`ext`)

이 문서는 Codock 본체가 두 공식 SDK 레포지토리의 `registry.json`과 ZIP 패키지를 안전하게 소비하기 위한 통합 어댑터 레이어(S1~S4)의 규격과 보안 불변식을 정의합니다.

---

## 1. 아키텍처 개요

모든 신규 SDK 코어 모듈은 `node:*` 및 DOM 전용 API에 의존하지 않는 **웹(Vite) · Electron(CJS) 공용 순수 TypeScript**로 작성되어 `tsconfig.json`과 `tsconfig.electron.json` 양쪽에서 컴파일됩니다.

| 워크스트림 | 모듈 경로 | 책임 |
| --- | --- | --- |
| **S1** | `sdk/sdk-registry-client.ts` | 원격 `registry.json` 로더, 호스트 allowlist, 512 KiB 상한, 5분 TTL 캐시, single-flight, 10초 타임아웃, 오프라인 폴백 |
| **S2** | `sdk/sdk-package-verifier.ts` | 다운로드 ZIP 이중 SHA-256 검증, `sdk.manifest.json` 교차 검증, symlink/zipslip/ZIP bomb/ZIP64/암호화/CRC-32 차단 |
| **S3** | `sdk/sdk-block-namespace.ts` | `<sdk-id>.*` 블록 접두사 자동 등록, `blockPrefix` 일치 검사, 전역(교차 레포) 네임스페이스 충돌 거부 |
| **S4** | `sdk/sdk-trust-policy.ts`, `src/components/SdkTrustBadge.tsx`, `src/panels/SdkStorePanel.tsx` | 공식 1st-party allowlist, 3rd-party `"미검증"` 강제 강등, manifest 자가 선언 위조(`E_VERIFIED_SPOOFING`) 차단, 접근성 배지 UI |

---

## 2. S1 — 원격 `registry.json` 로더 & 폴백 계약

### 공식 엔드포인트
- **Language SDK (`lang`)**
  - Primary: `https://lang.sdks.codock.753210.xyz/registry.json`
  - Raw Fallback: `https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/feat/starter-lang-sdks-v1/registry.json`
- **Extension SDK (`ext`)**
  - Primary: `https://adds.sdks.codock.753210.xyz/registry.json`
  - Raw Fallback: `https://raw.githubusercontent.com/hiJiwho/Codock-ext-sdk/feat/ext-sdk-gemini-v1/registry.json`

### 네트워크·파싱 보안 규칙
- `https:` 프로토콜 전용, 호스트 allowlist(`lang.sdks.codock.753210.xyz`, `adds.sdks.codock.753210.xyz`, `raw.githubusercontent.com`), 자격증명·커스텀 포트·`..` 경로 금지.
- `fetch` 옵션 강제: `redirect: 'error'`, `credentials: 'omit'`, `AbortController` 타임아웃 **10초**.
- 응답 바이트 상한 **512 KiB** (`Content-Length` 선검사 + 스트리밍 실바이트 카운트).
- JSON 파싱 시 프로토타입 오염 키(`__proto__`, `constructor`, `prototype`) 차단 reviver + 최대 깊이(16) 검사.

### 캐시·폴백 상태 머신 (Throw 금지)
1. **TTL 캐시 (5분, clock/storage 주입 가능)**: 유효 캐시 적중 → `status: 'cache'`, `stale: false`.
2. **Single-flight**: 동일 kind(`lang` / `ext`) 동시 요청은 단일 네트워크 Promise 공유.
3. **네트워크 성공** (Primary → Raw Fallback 순): 캐시 갱신 후 `status: 'fresh'`, `stale: false`.
4. **네트워크 실패 + 이전 정상 캐시 존재**: `status: 'stale-cache'`, `stale: true`, `errors[]` 포함.
5. **네트워크 실패 + 캐시 없음 + 번들 스냅샷 사용**: `status: 'offline-fallback'`, `stale: true`, `errors[]` 포함.
6. **번들 스냅샷 비활성화 상태에서 전부 실패**: 예외를 던지지 않고 `status: 'error'`, `stale: true`, `registry: null`, `errors[]` 반환.

---

## 3. S2 — ZIP 이중 SHA-256 검증 & 구조 방어

### 이중 무결성 해시
1. **외부 ZIP 검증**: `zipBytes.byteLength === entry.sizeBytes` 및 `SHA-256(zipBytes) === entry.sha256` (64자리 0 플레이스홀더 거부).
2. **내부 페이로드/콘텐츠 해시** (`sdk.manifest.json` 제외, `globalThis.crypto.subtle` 사용):
   - **`lang` (`manifestPayloadSha256`)**:
     `'codock-lang-sdk-payload-v1\n'` + UTF-8 바이트 정렬된 `'<posix-path>\0<file sha256>\0<byte-length>\n'`의 SHA-256
   - **`ext` (`contentSha256`)**:
     사전식 정렬된 `'<posix-path>:<file sha256>:<byte-length>\n'`의 SHA-256
   - 계산값이 `sdk.manifest.json`의 `sha256`과 레지스트리 엔트리 해시 모두와 일치해야 통과합니다.
3. **`sdk.manifest.json` 교차 검증**:
   - `manifest.files[]`와 실제 ZIP 페이로드 엔트리가 1:1 완전 일치해야 함(누락·추가 파일 거부).
   - `blocks`의 모든 블록 ID가 `<sdk-id>.*` 규칙을 준수해야 함.
   - `manifest` 내 `verified`/`official`/`badge` 자가 선언은 1st-party 포함 예외 없이 `E_VERIFIED_SPOOFING` 거부.

### Fail-Closed ZIP 구조 방어
| 위협 | 탐지 조건 | 에러 코드 |
| --- | --- | --- |
| Unix Symlink | `(externalAttrs >>> 16) & 0o170000 === 0o120000` (`0xA000`) | `E_ZIP_SYMLINK` |
| Path Traversal | `..`, `.`, `/abs`, `C:\`, `\`, `//`, 제어·BiDi 문자 | `E_ZIP_PATH_TRAVERSAL` |
| 중복 엔트리 | 동일 정규화 경로 2회 이상 등장 | `E_ZIP_DUPLICATE_ENTRY` |
| ZIP Bomb | 엔트리 수(>256), 엔트리당(>2MiB), 총 비압축(>10MiB), 압축비(>100x) | `E_ZIP_BOMB` |
| ZIP64 / 멀티디스크 / 암호화 | `0xffff`/`0xffffffff`, extra tag `0x0001`, 멀티디스크, `flags & 0x0001/0x0040` | `E_ZIP64_FORBIDDEN`, `E_ZIP_MULTIDISK_FORBIDDEN`, `E_ZIP_ENCRYPTED_FORBIDDEN` |
| CRC-32 불일치 | 압축 해제 후 계산된 IEEE 802.3 CRC-32 != CDH/LFH CRC | `E_ZIP_CRC_MISMATCH` |

---

## 4. S3 — `<sdk-id>.*` 블록 네임스페이스 자동 등록

- `SdkBlockNamespaceRegistry`가 `lang`(`blocks/blocks.json`의 `blocks[].type`)과 `ext`(`registry.blocks[]` / `manifest.blocks[]`) 블록을 `<sdk-id>.` 접두사로 원자적(all-or-nothing) 등록합니다.
- `blockPrefix !== "${id}."` → `E_BLOCK_PREFIX_MISMATCH`
- 접두사 위반 또는 잘못된 접미사 → `E_BLOCK_NAMESPACE_VIOLATION`
- 동일 SDK 또는 타 SDK/타 레포 간 블록 ID 중복 → `E_BLOCK_COLLISION`
- 중복 패키지 ID → `E_DUPLICATE_PACKAGE_ID`
- 예약 접두사(`sys-`, `mod-`) → `E_RESERVED_SDK_ID`
- 프로토타입 오염 키(`__proto__`, `constructor`, `prototype`) → `E_PROTO_POLLUTION`

---

## 5. S4 — `"미검증"` 배지 UI 계약

- **공식 1st-party starter allowlist** (`hiJiwho`):
  - `lang`: `electron`, `flutter`, `html-ts`, `java`, `python-cef`
  - `ext`: `flutter-bdm`, `web-bdm`
- allowlist 외 모든 패키지는 `verified: false`, `badge: "미검증"`으로 강제 강등됩니다.
- 3rd-party가 `verified: true` 또는 `"공식 검증됨"` 배지를 주장하면 강제 강등 + `E_UNVERIFIED_SPOOFING_DEMOTED` 위반을 기록합니다.
- 공식 `verified: true` 엔트리의 배지가 기대 규격(`lang: "공식 검증됨"`, `ext: null | "공식 검증됨"`)과 다르면 `E_BADGE_TAMPER` 오류로 차단합니다.
- UI 컴포넌트 `src/components/SdkTrustBadge.tsx`와 `src/panels/SdkStorePanel.tsx`는 `role="status"` + `aria-label`을 제공하며, `dangerouslySetInnerHTML`/`innerHTML`을 일절 사용하지 않고, `https://` allowlist 호스트 링크만 허용합니다.

---

## 6. S11 — 독립 앱 vs 보독 모듈 경계 불변식

> **"독립 앱은 BodockSDK를 절대 사용하지 않는다."**

| 구분 | `kind` | 대상 | `requiresBodockSdk` | UI 경계 라벨 | BodockSDK 참조 허용 |
| --- | --- | --- | :---: | --- | :---: |
| **독립 앱** (`Codock-lang-sdk`) | `"lang"` | `html-ts`, `electron`, `flutter`, `java`, `python-cef` | `false` (강제) | `독립 앱 · BodockSDK 미사용` | **금지 (Fail-Closed)** |
| **보독 모듈·위젯** (`Codock-ext-sdk`) | `"ext"` | `.web.BDM`, `.flutter.BDM` | `true` | `보독 모듈 · BodockSDK 사용` | **허용** |

### 검증 규칙
- `assertSdkPlatformBoundary(kind, files, manifest)` 및 `verifySdkPackageZip`은 `kind: "lang"` 패키지 ZIP 내부의 모든 텍스트 파일(`templates/*`, `blocks/*`, `sdk.manifest.json`, `build/*` 등)을 스캔하여 `BodockSDK`, `window.BodockSDK`, `bodock-sdk`, `bodockSdk`, `bodock-sdk.js`, `bodock_sdk`, `@bodock` 참조가 발견되면 `E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP` 오류로 즉시 차단합니다.
- `lang` 레지스트리 엔트리·매니페스트·네임스페이스 등록 시 `requiresBodockSdk: true` 선언도 동일하게 `E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP`으로 거부하며, 모든 유효한 `lang` 패키지 메타에는 `requiresBodockSdk: false`가 강제됩니다.
- `kind: "ext"` 패키지는 Bo-dock 모듈/위젯이므로 `BodockSDK` 번들링 및 참조를 정상 허용합니다.

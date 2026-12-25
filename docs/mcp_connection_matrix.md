# Codock MCP 및 원격 연결 매트릭스

이 문서는 Codock 웹 버전과 Electron 데스크톱 앱의 AI/MCP 연결 경로별 요구사항, 제약 사항, 보안 경계를 **실제 코드 구현**(`src/panels/McpPanel.tsx`, `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts`, `electron/main.ts`, `electron/preload.ts`)과 대조해 정리한 레퍼런스입니다.

---

## 1. 연결 경로 전체 매트릭스

| 배포 형태 | 연결 경로 | 현재 코드 구현 상태 | 로그인 / 서버 필요 여부 | 기본 엔드포인트 / 주소 | 인증 및 핵심 보안 경계 |
| --- | --- | :---: | --- | --- | --- |
| **웹 버전** | **WebRTC P2P** | **시그널링 코덱·검증 코어 구현 (`sdk/p2p-mcp-protocol.ts`) / 실시간 전송 미구현** | 무로그인 · 무서버 (시그널링 최소화 설계) | `codock-p2p:v1:<base64url>` (오프라인/복사-붙여넣기 시그널링 코드; `RTCPeerConnection` 미연동) | 브라우저 샌드박스 내 동작. 시그널링 코드는 16 KiB 상한, SDP 구조(ICE/DTLS) 검증, TTL·클럭 스큐 제한, 정규화 Origin 허용목록, 프로토타입 키 차단을 강제. 현재 웹 버전에서는 로컬/드라이브 편집 및 `.web.BDM` 내보내기만 독립 동작하며 MCP 서버 실행 시 Electron 안내 표시 (`src/panels/McpPanel.tsx:98-102`). |
| **데스크톱 앱 (Electron)** | **로컬 MCP (Streamable HTTP / JSON-RPC 2.0)** | **구현 완료** | 무로그인 · 로컬 전용 | `http://127.0.0.1:<ephemeral>/mcp` (Electron IPC `preferredPort = 0`, `electron/main.ts:846`) / CLI 단독 실행 시 기본 `47821` (`mcpServer.ts:1258`) | `127.0.0.1` 루프백 전용 바인딩, 세션별 144-bit Bearer 토큰(`cdk_...`, SHA-256 + `timingSafeEqual`), `Host` 헤더 검증(DNS 리바인딩 차단), `Origin` 정규화 CORS 허용목록, 요청 본문 5 MiB / 동시 요청 32개 제한. |
| **데스크톱 앱 (Electron)** | **WebRTC P2P** | **시그널링 코덱·검증 코어 구현 (`sdk/p2p-mcp-protocol.ts`) / 실시간 전송 미구현** | 무로그인 · 무서버 | `codock-p2p:v1:<base64url>` (공유 시그널링 스키마) | 향후 데스크톱↔웹/모바일 직접 연동 시 `sdk/p2p-mcp-protocol.ts` 검증을 통과한 SDP/ICE + DTLS-SRTP + 세션 검증 코드(SAS/토큰) 기반 피어 인증 필요. |
| **데스크톱 앱 (Electron)** | **`*.trycloudflare.com` Quick Tunnel (게스트 임시 주소)** | **구현 완료** | 무로그인 (Cloudflare 계정 불필요) | `https://<random-label>.trycloudflare.com/mcp` | 내장/설치된 `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>` 실행 (`tunnelManager.ts:165-178`). 허용목록 최소 `env`만 상속(R46-04), `TRY_CF_REGEX`로 단일 라벨 `https://*.trycloudflare.com`만 수용, `Host` 헤더가 활성 터널 호스트와 정확히 일치해야 통과, 세션 Bearer 토큰 필수. |
| **데스크톱 앱 (Electron)** | **고급 설정: Cloudflare 직접 로그인 Named Tunnel (고정 도메인 URL)** | **설정 스키마·검증/마스킹 가드 구현 (`electron/mcp/namedTunnelConfig.ts`) / 실행 연동 미구현** | Cloudflare 계정 로그인 + 사용자 도메인 필요 | 사용자 지정 고정 도메인 (`https://mcp.<user-domain>/mcp`) | 현재 `tunnelManager.ts`는 Quick Tunnel 인자만 실행하며 Named Tunnel 설정 검증·토큰 마스킹/레드액션 가드만 재노출. 단일 고정 HTTPS FQDN(와일드카드·IP·`localhost`·`*.trycloudflare.com` 차단) 및 토큰 길이/문자 검증 강제. 향후 실행 연동 시 OS 키체인/안전 저장소 보관 및 단일 고정 호스트 바인딩 필수. |

---

## 2. 구현된 경로 상세 대조 (코드 근거)

### A. 로컬 MCP 서버 (`electron/mcp/mcpServer.ts`)
- **프로토콜**: Streamable HTTP over JSON-RPC 2.0 (`protocolVersion: '2025-03-26'`, `serverInfo.name: 'codock-studio-mcp'`).
- **엔드포인트**:
  - `GET /health` → `200 { "ok": true }` (`Host`·`Origin` 검증 적용, Bearer 불필요)
  - `POST /mcp` → `Content-Type: application/json` 필수 (미일치 시 `415`, 비-POST 시 `405`), Bearer 토큰 필수
  - `OPTIONS` → CORS 프리플라이트 (`204` 또는 비허용 시 `403`)
- **노출 도구 (14종)** (`electron/mcp/mcpServer.ts:341-463`):
  `get_project_info`, `read_ui_tree`, `update_ui_tree`, `read_code`, `write_code`, `read_widget_ui_tree`, `update_widget_ui_tree`, `list_components`, `get_api_reference`, `validate_store_pr`, `update_manifest`, `export_bdm`, `export_electron`, `get_cloud_status`.
- **Electron IPC 채널** (`electron/main.ts:836-858`, `electron/preload.ts:71-92`):
  - `mcp:start(workspaceDir, withTunnel, currentProject?)`
  - `mcp:stop()`
  - `mcp:status()`
  - 이벤트: `mcp:log`, `mcp:projectMutated` (렌더러 실시간 동기화)
- **보안 경계 및 리소스 제한**:
  - **IPC 발신자 검증**: `requireMainSender`로 메인 윈도우 메인 프레임 + 앱 URL만 허용 (`electron/main.ts:177-191`).
  - **세션 토큰**: 시작마다 `cdk_${randomBytes(18).toString('hex')}` 발급, `stop()` 시 즉시 폐기, UI(`McpPanel.tsx`)에서 기본 마스킹 및 세션 변경/종료 시 자동 재마스킹(R46-05).
  - **TOCTOU 방지**: 인증 직후 `authSeq`와 `authWorkspace`를 스냅샷하고 `dispatchRpc` / `executeTool` 직전 재검증.
  - **CORS & Host**: 루프백(`localhost`, `127.0.0.1`, `[::1]`) 및 `CODOCK_MCP_ALLOWED_ORIGINS`는 정규화된 `http:`/`https:` 오리진만 허용(경로·쿼리·자격증명 포함 오리진 거부, R46-05).
  - **DoS 방어**: `requestTimeout = 30s`, `headersTimeout = 15s`, `keepAliveTimeout = 5s`, `maxConnections = 64`, 동시 요청 `32` (`429`), 본문 `5 MiB` (`413`), 내보내기 큐 `4` 직렬화.
  - **파일시스템 경계**: 워크스페이스 루트 밖 탈출 및 심볼릭 링크 거부(`O_RDONLY | O_NOFOLLOW` + `fstatSync` dev/ino 일치 확인), 프로젝트 JSON 최대 `20 MiB`, 원자적 임시파일 쓰기(`0o600`).

### B. Cloudflare Quick Tunnel (`electron/mcp/tunnelManager.ts`)
- **UI 제어**: `McpPanel.tsx`의 `withTunnel` 체크박스(기본 `true`, 실행 중 비활성화).
- **바이너리 탐색 순서**:
  1. `process.env.CLOUDFLARED_BIN` (심볼릭 링크가 아닌 일반 파일)
  2. `<resourcesPath>/bin/cloudflared[.exe]` (패키징 번들)
  3. `<repo>/vendor/bin/cloudflared[.exe]` (개발 번들)
  4. POSIX 시스템 경로 (`/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`)
  5. `PATH` 상의 `cloudflared`
- **프로세스 격리 및 종료**:
  - 부모 `process.env` 전체를 상속하지 않고 최소 허용 키(`PATH`, `HOME`/`USERPROFILE`, `TMP`/`TEMP`, Windows `SystemRoot` 등)만 전달(R46-04).
  - 15초 내 `https://<label>.trycloudflare.com` URL 미검출 시 타임아웃 처리 후 프로세스 트리 종료(로컬 MCP는 유지).
  - 종료 시 `stopAsync()`로 프로세스 종료를 대기(타임아웃 시 `SIGKILL` 에스컬레이션)해 Windows/POSIX 고아 프로세스 방지(R46-04).
- **제약 사항**:
  - 재시작마다 임시 URL이 변경됩니다.
  - 예기치 않은 `cloudflared` 종료 시 자동 재연결하지 않고 오류 상태를 표시합니다.

### C. CLI 단독 실행 (`sdk/codock-cli.mjs`, `npm run mcp`)
- 기본 포트 `47821` (정수 `1..65535` 검증). Electron 없이 터미널에서 워크스페이스 기준 로컬 MCP 서버를 직접 기동할 수 있습니다.

---

## 3. 미구현 경로 설계 제약 (향후 구현 시 필수 보안 경계)

1. **WebRTC P2P (웹 버전 / 데스크톱 앱)**:
   - 무서버·무로그인 원칙을 지키려면 SDP 교환(QR/복사-붙여넣기 또는 경량 무상태 릴레이)과 별도로 데이터 채널 수립 직후 상호 인증(세션 토큰/확인 코드)이 필수입니다.
   - 브라우저 웹 버전에서는 로컬 파일시스템 접근 권한이 없으므로, P2P 피어에게 노출할 도구 범위를 메모리 내 프로젝트 상태(UI/블록/코드)로 엄격히 제한해야 합니다.
2. **Cloudflare 직접 로그인 Named Tunnel (데스크톱 고급 설정)**:
   - `cloudflared tunnel login` / `tunnel run --token` 연동 시 토큰·인증서(`cert.pem`, credentials JSON)는 절대 프로젝트 폴더나 `.codock.json`에 저장하지 않고 OS 안전 저장소(`safeStorage`) 또는 사용자 홈의 제한된 권한 경로(`0600`)에 격리해야 합니다.
   - `mcpServer.ts`의 `isAllowedHostHeader`에는 사용자가 등록한 단일 고정 도메인 호스트명만 정확 일치(exact match)로 추가해야 하며, 와일드카드 호스트 허용은 금지합니다.

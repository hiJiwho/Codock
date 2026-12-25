# Codock MCP 및 원격 연결 매트릭스

이 문서는 Codock 웹 버전과 Electron 데스크톱 앱의 AI/MCP 연결 경로별 요구사항, 제약 사항, 보안 경계를 **실제 코드 구현**(`src/panels/McpPanel.tsx`, `sdk/p2p-mcp-protocol.ts`, `sdk/p2p-mcp-transport.ts`, `sdk/p2p-qr-code.ts`, `sdk/named-tunnel-config.ts`, `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts`, `electron/main.ts`, `electron/preload.ts`)과 대조해 정리한 레퍼런스입니다.

---

## 1. 연결 경로 전체 매트릭스

| 배포 형태 | 연결 경로 | 현재 코드 구현 상태 | 로그인 / 서버 필요 여부 | 기본 엔드포인트 / 주소 | 인증 및 핵심 보안 경계 |
| --- | --- | :---: | --- | --- | --- |
| **웹 버전** | **WebRTC P2P (게스트)** | **구현 완료 (`sdk/p2p-mcp-protocol.ts`, `sdk/p2p-mcp-transport.ts`, `src/panels/McpPanel.tsx`)** | 무로그인 · 무서버 (복사-붙여넣기 시그널링) | `codock-p2p:v1:<base64url>` → `RTCPeerConnection` + `codock-mcp` DataChannel (JSON-RPC 2.0) | 브라우저 샌드박스 내 동작. 모든 송수신 시그널링 코드는 16 KiB 상한, 정규 base64url(트레일링 비트 0), JSON 중복 키·중첩 깊이(16)·프로토타입 키 차단, SDP(`m=application` 포트 `1..65535`, `a=setup`, 단일 `ice-ufrag`/`ice-pwd`/`fingerprint` 및 해시 길이) 구조 검증, ICE 후보(`sdpMLineIndex === 0`, 포트/우선순위) 구문 검증, TTL·클럭 스큐 제한, 정규화 Origin 검증 및 nonce 재전송(replay) 차단을 통과해야 수용. 무의존 QR 코드 표시(`sdk/p2p-qr-code.ts`, V1~V40 ECC L · ISO 8종 마스크 페널티 최적화 · 최대 2,953바이트 / 1,600바이트 초과 시 텍스트 복사 권장) 및 클립보드 폴백 지원. 게스트 피어 도구는 메모리 내 읽기 전용(`get_project_info`, `read_ui_tree`, `read_code`, `list_components`)으로 제한. |
| **데스크톱 앱 (Electron)** | **로컬 MCP (Streamable HTTP / JSON-RPC 2.0)** | **구현 완료** | 무로그인 · 로컬 전용 | `http://127.0.0.1:<ephemeral>/mcp` (Electron IPC에서 `preferredPort = 0` 전달 → `electron/mcp/mcpServer.ts` 바인딩) / CLI 단독 실행 시 기본 `47821` (`sdk/codock-cli.mjs`) | `127.0.0.1` 루프백 전용 바인딩, 세션별 144-bit Bearer 토큰(`cdk_...`, SHA-256 + `timingSafeEqual`), `Host` 헤더 검증(DNS 리바인딩 차단), `Origin` 정규화 CORS 허용목록, 요청 본문 5 MiB / 동시 요청 32개 제한. |
| **데스크톱 앱 (Electron)** | **WebRTC P2P (게스트)** | **구현 완료 (`sdk/p2p-mcp-transport.ts`, `src/panels/McpPanel.tsx`)** | 무로그인 · 무서버 | `codock-p2p:v1:<base64url>` → `RTCPeerConnection` + `codock-mcp` DataChannel | 웹 버전과 동일한 `sdk/p2p-mcp-protocol.ts` 검증 및 `P2pMcpTransport` DataChannel JSON-RPC 전송 계층 공유. 64 KiB 메시지 상한, 1 MiB 송신 백프레셔, 인바운드 레이트 리밋(초당 30건·무효 10건·동시 요청 8건) 및 56 KiB 스냅샷 상한 적용. |
| **데스크톱 앱 (Electron)** | **`*.trycloudflare.com` Quick Tunnel (게스트 임시 주소)** | **구현 완료** | 무로그인 (Cloudflare 계정 불필요) | `https://<random-label>.trycloudflare.com/mcp` | 내장/설치된 `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>` 실행 (`tunnelManager.ts`). 허용목록 최소 `env`만 상속(R46-04), `TRY_CF_REGEX`로 단일 라벨 `https://*.trycloudflare.com`만 수용, `Host` 헤더가 활성 터널 호스트와 정확히 일치해야 통과, 세션 Bearer 토큰 필수. `McpPanel.tsx`에서 실행 중/중지 상태 배지 표시. |
| **데스크톱 앱 (Electron)** | **고급 설정: Cloudflare 직접 로그인 Named Tunnel (고정 도메인 URL)** | **설정 스키마·검증·마스킹 UI/상태 배지 구현 (`sdk/named-tunnel-config.ts`, `electron/mcp/namedTunnelConfig.ts`, `src/panels/McpPanel.tsx`) / 실행·로그인 미구현** | Cloudflare 계정 로그인 + 사용자 도메인 필요 | 사용자 지정 고정 도메인 (`https://mcp.<user-domain>/mcp`) | 현재 `tunnelManager.ts`는 Quick Tunnel 인자만 실행하며 Named Tunnel 설정 검증·토큰 마스킹/레드액션 가드만 재노출. UI에서는 고정 HTTPS FQDN(ASCII/엄격 punycode TLD, 와일드카드·IP·`localhost`·`.arpa`·`.test`·`.invalid`·`.onion`·동적 DNS 와일드카드 도메인·`*.trycloudflare.com` 차단) 및 토큰 검증(선행 `-` 차단, 길이 32~4096, 최소 영숫자 8자 이상, URL 인코딩 변형 포함 레드액션)·마스킹·상태 배지(미설정/검증됨/오류)만 제공하며 실제 `cloudflared` 로그인·실행은 수행하지 않음. |

---

## 2. 구현된 경로 상세 대조 (코드 근거)

### A. WebRTC P2P 시그널링 및 DataChannel MCP JSON-RPC (`sdk/p2p-mcp-protocol.ts`, `sdk/p2p-mcp-transport.ts`, `src/panels/McpPanel.tsx`)
- **시그널링 흐름 (무서버 · 무로그인)**:
  1. **Offer 생성**: `P2pMcpTransport.createOffer()` → `codock-mcp` DataChannel 생성 → ICE gathering 완료 대기(최대 `3s`, `P2P_MAX_ICE_CANDIDATES = 32`) → `encodeP2pSignalingCode()`로 `codock-p2p:v1:...` 코드 표시·복사.
  2. **Offer 수락 / Answer 생성**: 상대방이 Offer 코드를 붙여넣으면 `decodeP2pSignalingCode()` 검증 후 `acceptOfferAndCreateAnswer()`가 `role: "answer"` 코드를 생성·복사.
  3. **Answer 적용 / 연결**: 최초 생성자가 Answer 코드를 붙여넣으면 `sessionId` 일치 검증 후 `acceptAnswer()`가 원격 SDP/ICE를 적용하고 DataChannel 연결 완료(`connected`).
- **JSON-RPC 2.0 전송 계층**:
  - `sdk/p2p-mcp-transport.ts`의 `parseP2pJsonRpcMessage()`로 `jsonrpc: "2.0"` 봉투(중복 키·깊이·프로토타입 키·`result`/`error` 배타성·`id` 형식)와 `64 KiB` 메시지 상한을 검증(`-32700`, `-32600`, `-32602`, `-32000`).
  - `createGuestMcpRequestHandler()`가 `initialize`, `notifications/initialized`, `tools/list`, `tools/call`(메모리 내 읽기 전용 4종: `get_project_info`, `read_ui_tree`, `read_code`, `list_components`)을 처리.

### B. 로컬 MCP 서버 (`electron/mcp/mcpServer.ts`)
- **프로토콜**: Streamable HTTP over JSON-RPC 2.0 (`protocolVersion: '2025-03-26'`, `serverInfo.name: 'codock-studio-mcp'`).
- **엔드포인트**:
  - `GET /health` → `200 { "ok": true }` (`Host`·`Origin` 검증 적용, Bearer 불필요)
  - `POST /mcp` → `Content-Type: application/json` 필수 (미일치 시 `415`, 비-POST 시 `405`), Bearer 토큰 필수
  - `OPTIONS` → CORS 프리플라이트 (`204` 또는 비허용 시 `403`)
- **노출 도구 (14종)** (`electron/mcp/mcpServer.ts`):
  `get_project_info`, `read_ui_tree`, `update_ui_tree`, `read_code`, `write_code`, `read_widget_ui_tree`, `update_widget_ui_tree`, `list_components`, `get_api_reference`, `validate_store_pr`, `update_manifest`, `export_bdm`, `export_electron`, `get_cloud_status`.
- **보안 경계 및 리소스 제한**:
  - **IPC 발신자 검증**: `requireMainSender`로 메인 윈도우 메인 프레임 + 앱 URL만 허용 (`electron/main.ts`).
  - **세션 토큰**: 시작마다 `cdk_${randomBytes(18).toString('hex')}` 발급, `stop()` 시 즉시 폐기, UI(`McpPanel.tsx`)에서 기본 마스킹 및 세션 변경/종료 시 자동 재마스킹(R46-05).
  - **TOCTOU 방지**: 인증 직후 `authSeq`와 `authWorkspace`를 스냅샷하고 `dispatchRpc` / `executeTool` 직전 재검증.
  - **DoS 방어**: `requestTimeout = 30s`, `headersTimeout = 15s`, `keepAliveTimeout = 5s`, `maxConnections = 64`, 동시 요청 `32` (`429`), 본문 `5 MiB` (`413`), 내보내기 큐 `4` 직렬화.

### C. Cloudflare Quick Tunnel (`electron/mcp/tunnelManager.ts`)
- **UI 제어**: `McpPanel.tsx`의 `withTunnel` 체크박스(기본 `true`, 실행 중 비활성화) + Quick Tunnel 실시간 상태 배지(`실행 중`/`중지됨`/`터널 오류`/`데스크톱 전용`).
- **프로세스 격리 및 종료**:
  - 부모 `process.env` 전체를 상속하지 않고 최소 허용 키(`PATH`, `HOME`/`USERPROFILE`, `TMP`/`TEMP`, Windows `SystemRoot` 등)만 전달(R46-04).
  - 15초 내 `https://<label>.trycloudflare.com` URL 미검출 시 타임아웃 처리 후 프로세스 트리 종료(로컬 MCP는 유지).
  - 종료 시 `stopAsync()`로 프로세스 종료를 대기(타임아웃 시 `SIGKILL` 에스컬레이션)해 Windows/POSIX 고아 프로세스 방지(R46-04).

### D. CLI 단독 실행 (`codock mcp` / `npm run mcp`)
- 기본 포트 `47821` (정수 `1..65535` 검증). `codock mcp [dir] [--tunnel] [--port 47821]` (`sdk/codock-cli.mjs`) 또는 `npm run build:electron && npm run mcp` (`dist-electron/electron/mcp/mcpServer.js`)로 Electron 없이 터미널에서 로컬 MCP 서버를 직접 기동할 수 있습니다.

---

## 3. 향후 Named Tunnel 실행 연동 시 필수 보안 경계

1. **Cloudflare 직접 로그인 Named Tunnel (데스크톱 고급 설정)**:
   - `cloudflared tunnel login` / `tunnel run --token` 연동 시 토큰·인증서(`cert.pem`, credentials JSON)는 절대 프로젝트 폴더나 `.codock.json`에 저장하지 않고 OS 안전 저장소(`safeStorage`) 또는 사용자 홈의 제한된 권한 경로(`0600`)에 격리해야 합니다.
   - `mcpServer.ts`의 `isAllowedHostHeader`에는 사용자가 등록한 단일 고정 도메인 호스트명만 정확 일치(exact match)로 추가해야 하며, 와일드카드 호스트 허용은 금지합니다.
   - CLI 인자 인젝션을 방지하기 위해 토큰은 `TUNNEL_TOKEN` 환경변수 또는 `--token=<val>` 형식으로만 전달하며, 로그 슬라이싱 전에 `redactNamedTunnelTokenInText()`를 반드시 적용합니다.

# Codock Studio 심층 감사 보고서 (Track U)

- 기준 커밋: `main` `5958296` (2026-12-21)
- 점검 범위: `index.html`, `src/`, `sdk/`, `electron/`, `scripts/`, `firebase.json`, `tests/` (총 97개 파일, 30개 JS/MJS/CJS 문법 검사)

## 1. 발견 및 수정 내역

| 항목 | 심각도 | 원인 | 수정 파일 | 회귀 테스트 |
|---|---|---|---|---|
| 웹 호스팅 `favicon.ico` 404 및 HTML 아이콘 부재 | 경미 | `public/favicon.ico` 부재 및 `index.html`에 `<link rel="icon">` 미선언 (`codock-edit-753210`, `codock-by-jiwho` 배포 시 404 발생) | `public/favicon.ico`, `index.html` (`pack-self-bdm` 상대경로 금지 규칙 호환용 인라인 SVG data URI 적용) | `tests/track-u-audit-sweep.test.mjs` |

## 2. 정상 검증 항목 (PASS)

- 전체 JS/MJS/CJS 30개 파일 `node --check` 0건 오류.
- `target="_blank"` 링크 `rel="noopener"` 누락 0건.
- `sdk/web-bdm-browser.ts`, `electron/exporters/webBdmExporter.ts`, `scripts/pack-self-bdm.mjs`: `manifest.json` (`format: "web.BDM"`, `entry: "index.html"`) 및 단일 파일 인라인 번들링(상대 `./assets/` 0건 단언) 정합성 확인.
- 미수정(의도된 보류): `electron/updater.ts`의 `TODO(CDX-11)` 2건은 업데이트 서버·코드 서명 인증서 확보 후 활성화 예정.

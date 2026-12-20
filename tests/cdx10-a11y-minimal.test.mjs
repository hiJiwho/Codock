import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function collectTsxFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Parse JSX <button ...>...</button> elements while respecting nested braces and string literals.
 */
function findJsxButtons(text) {
  const results = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const idx = text.indexOf('<button', i);
    if (idx === -1) break;
    if (idx + 7 < n && !/[\s>/]/.test(text[idx + 7])) {
      i = idx + 7;
      continue;
    }
    const line = text.slice(0, idx).split('\n').length;
    let j = idx + 7;
    let braceDepth = 0;
    let inStr = null;
    while (j < n) {
      const ch = text[j];
      if (inStr) {
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === inStr) inStr = null;
      } else {
        if (ch === '"' || ch === "'" || ch === '`') {
          inStr = ch;
        } else if (ch === '{') {
          braceDepth += 1;
        } else if (ch === '}') {
          if (braceDepth > 0) braceDepth -= 1;
        } else if (ch === '>' && braceDepth === 0) {
          break;
        }
      }
      j += 1;
    }
    const openTag = text.slice(idx, j + 1);
    const selfClosing = openTag.endsWith('/>');
    let inner = '';
    if (!selfClosing) {
      const endIdx = text.indexOf('</button>', j + 1);
      if (endIdx !== -1) {
        inner = text.slice(j + 1, endIdx);
      }
    }
    results.push({ line, openTag, inner });
    i = j + 1;
  }
  return results;
}

function isIconOnlyButton(inner) {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  // Remove self-closing JSX icon tags like <X size={14} /> or <Home size={14} />
  const withoutIcons = trimmed
    .replace(/<[A-Z][A-Za-z0-9]*\b[^>]*\/>/g, '')
    .replace(/\{\s*[^{}]*\?\s*<[A-Z][A-Za-z0-9]*\b[^>]*\/>\s*:\s*<[A-Z][A-Za-z0-9]*\b[^>]*\/>\s*\}/g, '')
    .replace(/\{\s*opt\.icon\s*\}/g, '')
    .trim();
  return withoutIcons.length === 0;
}

describe('CDX-10: Minimal Accessibility (aria-label / title & :focus-visible ring)', () => {
  it('ensures every icon-only <button> across src/**/*.tsx has both aria-label and title', () => {
    const files = collectTsxFiles(path.join(ROOT, 'src'));
    assert.ok(files.length > 0, 'Expected TSX files under src/');

    const violations = [];
    let iconOnlyCount = 0;

    for (const file of files) {
      const rel = path.relative(ROOT, file);
      const src = fs.readFileSync(file, 'utf8');
      const buttons = findJsxButtons(src);
      for (const btn of buttons) {
        if (!isIconOnlyButton(btn.inner)) continue;
        iconOnlyCount += 1;
        const hasAria = /\baria-label(?:ledby)?=/.test(btn.openTag);
        const hasTitle = /\btitle=/.test(btn.openTag);
        if (!hasAria || !hasTitle) {
          violations.push(
            `${rel}:${btn.line} missing ${!hasAria ? 'aria-label' : ''}${!hasAria && !hasTitle ? ' & ' : ''}${!hasTitle ? 'title' : ''}`
          );
        }
      }
    }

    assert.ok(iconOnlyCount >= 30, `Expected at least 30 icon-only buttons audited, found ${iconOnlyCount}`);
    assert.deepEqual(violations, [], `Icon-only buttons missing accessibility labels:\n${violations.join('\n')}`);
  });

  it('adds aria-label attributes to key interactive controls across HomeScreen, ExportModal, App, CraftCanvas, and panels', () => {
    const expectations = [
      {
        file: 'src/App.tsx',
        required: [
          'aria-label="홈 화면으로 돌아가기"',
          'aria-label="1. UI 설계"',
          'aria-label="2. 블록 코딩"',
          'aria-label="2. TS 코드"',
          'aria-label="분할 뷰"',
          'aria-label="Export / BDM 패키징"',
          'aria-label="저장 (Ctrl+S)"',
          'aria-label="폴더 열기"',
          'aria-label="Bo-dock 매니페스트 설정"',
          'aria-label="에셋 스튜디오 (이미지 / 효과음 / 프리셋)"',
          'aria-label="커맨드 팔레트 (⌘K)"',
          'aria-label="AI · MCP 패널 토글 (⌘B)"',
        ],
      },
      {
        file: 'src/panels/HomeScreen.tsx',
        required: [
          'aria-label="Google Drive 로그인"',
          'aria-label="기존 폴더 열기"',
          'aria-label="Google Drive 프로젝트 새로고침"',
          'aria-label="Google 계정 로그아웃"',
          'aria-label={isFlutterBdmDisabled ?',
          'aria-label={`템플릿으로 시작: ${tpl.name}`}',
        ],
      },
      {
        file: 'src/panels/ExportModal.tsx',
        required: [
          'aria-label="내보내기 모달 닫기"',
          'aria-label="Bo-dock Web 모듈 (.web.BDM) 빌드"',
          'aria-label={flutterBdmComingSoon ?',
          'aria-label="Electron 멀티 OS 빌드"',
          'aria-label="Flutter 독립 앱 패키지 빌드"',
          'aria-label="웹 배포 번들 빌드"',
          'aria-label="Store PR 생성 명령어 복사"',
        ],
      },
      {
        file: 'src/panels/ProjectSettingsModal.tsx',
        required: ['aria-label="프로젝트 설정 닫기"', 'aria-label="프로젝트 설정 적용 완료"'],
      },
      {
        file: 'src/panels/McpPanel.tsx',
        required: ['aria-label="MCP URL 복사"', 'aria-label="Bearer Token 복사"', 'aria-label="MCP 설정 JSON 복사"'],
      },
      {
        file: 'src/panels/AntigravityPanel.tsx',
        required: ['aria-label="명령 전송"', 'aria-label="터미널 세션 종료"'],
      },
      {
        file: 'src/panels/AssetStudioPanel.tsx',
        required: ['aria-label={`${asset.name} 참조 ID 복사`}', 'aria-label={`${asset.name} 에셋 삭제`}'],
      },
      {
        file: 'src/panels/PreviewPane.tsx',
        required: ['aria-label="프리뷰 다시 시작 (F5)"', 'aria-label="프리뷰 정지 (Shift+F5)"', 'aria-label="실행 로그 지우기"'],
      },
      {
        file: 'src/panels/OnboardingOverlay.tsx',
        required: ['aria-label="온보딩 건너뛰기"', 'aria-label="이전 단계"', 'aria-label="다음 단계"', 'aria-label="온보딩 완료하고 시작하기"'],
      },
      {
        file: 'src/builder/CraftCanvas.tsx',
        required: [
          'aria-label="실행 취소 (Undo)"',
          'aria-label="다시 실행 (Redo)"',
          'aria-label="선택 요소 삭제 (Delete)"',
          'aria-label="캔버스 비우기"',
          'aria-label="캔버스 축소"',
          'aria-label="캔버스 확대"',
          'aria-label="레이어 삭제"',
          'aria-label="컴포넌트 ID 복사"',
        ],
      },
      {
        file: 'src/editor/CodeEditor.tsx',
        required: ['aria-label="알림 닫기"', 'aria-label="Monaco 에디터 다시 시도"'],
      },
    ];

    let totalAriaLabels = 0;
    for (const { file, required } of expectations) {
      const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
      totalAriaLabels += (content.match(/\baria-label=/g) || []).length;
      for (const needle of required) {
        assert.ok(content.includes(needle), `${file} is missing expected attribute: ${needle}`);
      }
    }

    assert.ok(
      totalAriaLabels >= 80,
      `Expected broad aria-label coverage (>= 80 across core views), found ${totalAriaLabels}`
    );
  });

  it('defines visible :focus-visible keyboard focus rings in studio.css and figma-builder.css', () => {
    const studioCss = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf8');
    const figmaCss = fs.readFileSync(path.join(ROOT, 'src/styles/figma-builder.css'), 'utf8');

    // Global & core interactive controls in studio.css
    assert.match(studioCss, /button:focus-visible[\s\S]*?outline:\s*2px\s+solid/);
    assert.match(studioCss, /\.btn:focus-visible/);
    assert.match(studioCss, /\.mode-tab:focus-visible/);
    assert.match(studioCss, /\.ide-activity-btn:focus-visible/);
    assert.match(studioCss, /\.home-branch-card:focus-visible/);
    assert.match(studioCss, /\.home-template-card:focus-visible/);
    assert.match(studioCss, /\.preview-ctrl-btn:focus-visible/);

    // Existing custom titlebar focus-visible rules remain intact
    assert.match(studioCss, /\.codock-titlebar-brand:focus-visible/);
    assert.match(studioCss, /\.codock-titlebar-winbtn:focus-visible/);

    // Builder controls in figma-builder.css
    assert.match(figmaCss, /\.fb-root\s+button:focus-visible[\s\S]*?outline:\s*2px\s+solid/);
    assert.match(figmaCss, /\.fb-icon-btn:focus-visible/);
    assert.match(figmaCss, /\.fb-seg-btn:focus-visible/);
    assert.match(figmaCss, /\.fb-panel-tab:focus-visible/);
  });
});

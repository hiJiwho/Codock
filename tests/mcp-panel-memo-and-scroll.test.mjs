import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const panelPath = path.resolve(process.cwd(), 'src/panels/McpPanel.tsx');
const src = fs.readFileSync(panelPath, 'utf8');

test('McpPanel memoizes clientConfigSnippet on activeEndpoint and token', () => {
  assert.match(
    src,
    /const\s+clientConfigSnippet\s*=\s*useMemo\([\s\S]*JSON\.stringify\([\s\S]*\[activeEndpoint,\s*status\.token\]\s*\)/,
    'clientConfigSnippet must be memoized with useMemo([activeEndpoint, status.token]) so incoming log ticks do not re-stringify JSON',
  );
});

test('McpPanel adds smart bottom-pinned auto-scroll to live logs and aria-busy on server toggle', () => {
  assert.match(
    src,
    /const\s+logRef\s*=\s*useRef<HTMLDivElement\s*\|\s*null>\(null\)/,
    'McpPanel must attach a ref to the live log container',
  );
  assert.match(
    src,
    /const\s+autoScrollLogsRef\s*=\s*useRef\(true\)/,
    'McpPanel must track whether MCP logs are pinned to the bottom',
  );
  assert.match(
    src,
    /const\s+distanceFromBottom\s*=\s*el\.scrollHeight\s*-\s*el\.scrollTop\s*-\s*el\.clientHeight/,
    'handleLogScroll must pause auto-scroll when the user scrolls up past the threshold',
  );
  assert.match(
    src,
    /ref=\{logRef\}\s+onScroll=\{handleLogScroll\}/s,
    'MCP log container must wire logRef and handleLogScroll',
  );
  assert.match(
    src,
    /disabled=\{busy\}\s+aria-busy=\{busy\}/s,
    'MCP Start/Stop button must expose aria-busy={busy}',
  );
  assert.match(
    src,
    /disabled=\{status\.running\s*\|\|\s*busy\}/,
    'Cloudflare tunnel checkbox must be disabled while busy as well as while running',
  );
});

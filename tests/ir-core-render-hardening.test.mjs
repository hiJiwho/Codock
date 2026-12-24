import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  buildHtmlBodyFromUiJson,
  formatBgImageCss,
} = require('../dist-electron/sdk/ir-core.js');

test('formatBgImageCss escapes CSS url() breakout characters and strips newlines', () => {
  const malicious = "https://example.com/a.png');position:fixed;background:url('x\n";
  const css = formatBgImageCss(malicious);
  assert.ok(css.startsWith("background-image:url('"));
  assert.doesNotMatch(css, /[\r\n]/);
  // Closing paren and quotes must be backslash-escaped before HTML escaping
  assert.match(css, /\\&#39;\\\)/);
  assert.equal(formatBgImageCss('   '), '');
  assert.equal(formatBgImageCss(null), '');
});

test('renderNodeToHtml guards NaN/Infinity numeric props and adds ARIA progressbar to CodockProgress', () => {
  const uiJson = JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      props: { padding: 'invalid', gap: Number.NaN, backgroundImage: "a');color:red" },
      nodes: ['prog1', 'txt1', 'free1'],
    },
    prog1: {
      type: { resolvedName: 'CodockProgress' },
      props: { compId: 'prog_main', label: '과제 진행률', value: 'not-a-number' },
      nodes: [],
    },
    txt1: {
      type: { resolvedName: 'CodockText' },
      props: { compId: 'txt_main', text: '안녕', fontSize: '' },
      nodes: [],
    },
    free1: {
      type: { resolvedName: 'FreeItem' },
      props: { compId: 'free_btn', kind: 'button', x: 'bad', y: null, width: '', height: 'Infinity', text: '클릭' },
      nodes: [],
    },
  });

  const html = buildHtmlBodyFromUiJson(uiJson);
  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.match(html, /padding:24px;gap:14px;/);
  assert.match(html, /font-size:15px;/);
  assert.match(html, /left:0px;top:0px;width:180px;height:56px;/);
  assert.match(
    html,
    /role="progressbar" aria-label="과제 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="60"/,
  );
  assert.match(html, /width:60%;/);
});

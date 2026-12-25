import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function loadExportedFn(relPath, fnName) {
  const src = readTextLf(relPath);
  const start = src.indexOf(`export function ${fnName}(`);
  assert.ok(start > -1, `missing function ${fnName} in ${relPath}`);
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, `missing closing brace for ${fnName}`);
  const snippet = src.slice(start, end + 2).replace(/^export /, '');
  const js = ts.transpileModule(snippet, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const ctx = { exports: {} };
  vm.runInNewContext(`${js}\nexports.fn = ${fnName};`, ctx);
  return ctx.exports.fn;
}

describe('Codock Round 34 builder & ir-core URL/asset security regressions', () => {
  it('CDK-R34-01: toSafeCssBgUrl uses trimmed escaped URL, strips newlines, and blocks control chars', () => {
    const fn = loadExportedFn('src/builder/components/index.tsx', 'toSafeCssBgUrl');
    assert.equal(fn('  https://example.com/bg.png  '), 'url("https://example.com/bg.png")');
    assert.equal(fn('https://example.com/a"b\\c\n.png'), 'url("https://example.com/a\\"b\\\\c.png")');
    assert.equal(fn('https://example.com/a\x07.png'), undefined);
    assert.equal(fn('https://example.com/a\0.png'), undefined);
    assert.equal(fn('javascript:alert(1)'), undefined);
    assert.equal(fn(123), undefined);
  });

  it('CDK-R34-02: toSafeImgSrc blocks dangerous schemes/data URIs and CodockImage uses it', () => {
    const fn = loadExportedFn('src/builder/components/index.tsx', 'toSafeImgSrc');
    assert.equal(fn('javascript:alert(1)'), '');
    assert.equal(fn('vbscript:msgbox(1)'), '');
    assert.equal(fn('file:///etc/passwd'), '');
    assert.equal(fn('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(fn('https://example.com/a\0.png'), '');
    assert.equal(fn('https://example.com/pic.png'), 'https://example.com/pic.png');
    assert.equal(fn('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
    assert.equal(fn('data:image/svg+xml,%3Csvg/%3E'), 'data:image/svg+xml,%3Csvg/%3E');

    const src = readTextLf('src/builder/components/index.tsx');
    assert.ok(src.includes('const resolvedSrc = toSafeImgSrc(useResolvedAssetUrl(src)) || toSafeImgSrc(src);'));
    assert.ok(src.includes("if (typeof parsed?.id !== 'string' || !parsed.id.trim()) return null;"));
  });

  it('CDK-R34-03: ir-core formatBgImageCss and CodockImage HTML block unsafe schemes and control chars', () => {
    const { formatBgImageCss, renderNodeToHtml } = require(
      path.join(ROOT, 'dist-electron/sdk/ir-core.js'),
    );
    assert.equal(formatBgImageCss('javascript:alert(1)'), '');
    assert.equal(formatBgImageCss('vbscript:msgbox(1)'), '');
    assert.equal(formatBgImageCss('file:///etc/passwd'), '');
    assert.equal(formatBgImageCss('data:text/html;base64,PHNjcmlwdD4='), '');
    assert.equal(formatBgImageCss('https://example.com/a\0.png'), '');
    assert.ok(formatBgImageCss('asset:bg_1').includes('asset:bg_1'));
    assert.ok(formatBgImageCss('https://example.com/bg.png').includes('https://example.com/bg.png'));

    const badImgHtml = renderNodeToHtml(
      {
        ROOT: {
          type: { resolvedName: 'CodockImage' },
          props: { compId: 'img_x', src: 'javascript:alert(1)', alt: 'x' },
          nodes: [],
        },
      },
      'ROOT',
    );
    assert.ok(!badImgHtml.includes('javascript:'));
    assert.ok(badImgHtml.includes('data:image/svg+xml,'));
  });

  it('CDK-R34-04: codock.ui.setImage runtime shim rejects unsafe schemes and non-image data URIs', () => {
    const src = readTextLf('sdk/ir-core.ts');
    const idx = src.indexOf('setImage: (id, url) => {');
    assert.ok(idx > -1);
    const slice = src.slice(idx, idx + 440);
    assert.match(slice, /\/\^\(\?:javascript\|vbscript\|file(?:\|blob\|filesystem\|electron)?\):\/i\.test\(s\)/);
    assert.ok(slice.includes('/[\\\\u0000-\\\\u001f\\\\u007f]/.test(s)'));
    assert.ok(slice.includes('data:image\\\\/'));
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});

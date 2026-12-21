import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');

test('Track U: public/favicon.ico exists with valid ICO header', () => {
  const icoPath = path.join(repoRoot, 'public', 'favicon.ico');
  assert.ok(fs.existsSync(icoPath), 'public/favicon.ico must exist');
  const buf = fs.readFileSync(icoPath);
  assert.ok(buf.length > 22, 'favicon.ico must contain header + image');
  assert.equal(buf[0], 0);
  assert.equal(buf[1], 0);
  assert.equal(buf[2], 1);
  assert.equal(buf[3], 0);
});

test('Track U: index.html has lang="ko", viewport meta, and inline data-URI favicon (no relative asset ref)', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert.match(html, /<html\s+lang="ko">/i);
  assert.match(html, /<meta\s+name="viewport"/i);
  assert.match(html, /<link\s+rel="icon"[^>]+data:image\/svg\+xml/i);
  assert.doesNotMatch(html, /\b(?:href|src)\s*=\s*["']\.\/[^"']*["']/i);
});

test('Track U: no target="_blank" links missing rel="noopener" across src and index.html', () => {
  const files = [path.join(repoRoot, 'index.html')];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx?|html)$/.test(entry.name)) files.push(full);
    }
  };
  walk(path.join(repoRoot, 'src'));

  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const matches = content.match(/<a\b[^>]*target=["']_blank["'][^>]*>/gi) ?? [];
    for (const tag of matches) {
      assert.match(tag, /noopener/i, `Missing noopener in ${f}: ${tag}`);
    }
  }
});
